"use strict";
/**
 * Codex Usage Sampler
 *
 * Reads Codex CLI OAuth metadata from CODEX_HOME/auth.json and asks the
 * ChatGPT quota metadata endpoint for the account's active rate-limit windows.
 * This is intentionally isolated from the renderer so auth tokens never leave
 * the main process.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.sampleCodexUsage = sampleCodexUsage;
const codexUsageStore_1 = require("../stores/codexUsageStore");
const codex_auth_1 = require("./codex-auth");
const sentry_1 = require("../utils/sentry");
const fetchWithTimeout_1 = require("../utils/fetchWithTimeout");
const duration_1 = require("../../shared/duration");
const CODEX_USAGE_ENDPOINT = 'https://chatgpt.com/backend-api/wham/usage';
const DEFAULT_TIMEOUT_MS = 15000;
/**
 * Longest `limit_window_seconds` still filed as the short "session" bucket.
 *
 * ChatGPT's session window is 5h today and its long window is 7d, so the
 * boundary sits well clear of both. The ceiling rather than an equality test
 * means a plan that reports a slightly different short window (3h, 6h) is still
 * a session rather than silently becoming a weekly.
 */
const SESSION_WINDOW_MAX_SECONDS = 6 * 60 * 60;
/**
 * HTTP statuses from the Codex quota endpoint that say nothing about Maestro.
 *
 * - 401/403: this CODEX_HOME isn't logged in. Surfaced to the UI as
 *   `unauthenticated`.
 * - 408/429/5xx: the upstream is throttling us or is degraded. The sampler runs
 *   on a timer, so a single ChatGPT outage reports once per tick per install -
 *   the dominant source of MAESTRO-RR volume.
 *
 * Anything else (a 4xx that implies we sent a malformed request) still reports,
 * because that would be our bug.
 */
function isExpectedQuotaStatus(status) {
    return status === 401 || status === 403 || status === 408 || status === 429 || status >= 500;
}
async function sampleCodexUsage(opts) {
    const codexHomeKey = (0, codexUsageStore_1.resolveCodexHomeKey)({ CODEX_HOME: opts.codexHome });
    const sampledAt = new Date().toISOString();
    const auth = await (0, codex_auth_1.readCodexAuth)(codexHomeKey);
    if (!auth.ok) {
        return {
            sampledAt,
            codexHomeKey,
            authState: auth.kind,
            ...(auth.email ? { email: auth.email } : {}),
            error: auth.error,
        };
    }
    let response;
    try {
        response = await (0, fetchWithTimeout_1.fetchWithTimeout)(CODEX_USAGE_ENDPOINT, { headers: (0, codex_auth_1.codexAuthHeaders)(auth) }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    }
    catch {
        // A thrown fetch means the request never completed: the user is offline,
        // DNS/TLS failed, the endpoint is unreachable, or our own abort timeout
        // fired. All are expected, recoverable, user-environment conditions - not
        // Maestro bugs - so don't report them to Sentry. The UI still reflects the
        // failure via the returned `error` field. (MAESTRO-RR)
        return {
            sampledAt,
            codexHomeKey,
            authState: 'error',
            email: auth.email,
            error: 'Failed to request Codex quota metadata.',
        };
    }
    if (!response.ok) {
        const status = response.status;
        // Un-logged-in CODEX_HOMEs and a throttled or degraded upstream are
        // expected, recoverable states we surface through the returned snapshot,
        // not failures worth a Sentry breadcrumb. Only report genuinely
        // unexpected HTTP errors. See isExpectedQuotaStatus (MAESTRO-RR).
        if (!isExpectedQuotaStatus(status)) {
            void reportCodexUsageFailure(codexHomeKey, `http ${status}`);
        }
        return {
            sampledAt,
            codexHomeKey,
            authState: status === 401 || status === 403 ? 'unauthenticated' : 'error',
            email: auth.email,
            error: status === 401 || status === 403
                ? 'Codex auth token was rejected. Run `codex login` for this CODEX_HOME.'
                : `Codex quota endpoint returned HTTP ${status}.`,
        };
    }
    let body;
    try {
        body = (await response.json());
    }
    catch (err) {
        void reportCodexUsageFailure(codexHomeKey, `json: ${formatError(err)}`);
        return {
            sampledAt,
            codexHomeKey,
            authState: 'error',
            email: auth.email,
            error: 'Codex quota endpoint returned malformed JSON.',
        };
    }
    const rateLimit = body.rate_limit ?? {};
    const { session, weekly } = classifyUsageWindows(rateLimit.primary_window, rateLimit.secondary_window);
    return {
        sampledAt,
        codexHomeKey,
        authState: 'authenticated',
        email: typeof body.email === 'string' && body.email.length > 0 ? body.email : auth.email,
        planType: typeof body.plan_type === 'string' ? body.plan_type : undefined,
        session,
        weekly,
        additionalLimits: parseAdditionalLimits(body.additional_rate_limits),
        resetCredits: parseResetCreditCounts(body.rate_limit_reset_credits),
    };
}
/**
 * The two reset-credit counts, kept apart deliberately.
 *
 * `available` is inventory; `applicable` is how many would take effect right
 * now, which the API reports as 0 whenever no window is consumed enough for a
 * reset to change anything. An absent `applicable` stays `undefined` rather
 * than becoming 0 - see `CodexResetCreditCounts`, where unknown and zero drive
 * different verdicts.
 */
function parseResetCreditCounts(raw) {
    if (!raw || typeof raw !== 'object')
        return undefined;
    const available = readCount(raw.available_count);
    if (available === undefined)
        return undefined;
    return { available, applicable: readCount(raw.applicable_available_count) };
}
function readCount(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}
function parseWindow(window) {
    if (!window)
        return null;
    if (typeof window.used_percent !== 'number' || !Number.isFinite(window.used_percent)) {
        return null;
    }
    const resetsAt = parseResetAt(window.reset_at);
    if (!resetsAt)
        return null;
    const windowSeconds = typeof window.limit_window_seconds === 'number' &&
        Number.isFinite(window.limit_window_seconds) &&
        window.limit_window_seconds > 0
        ? window.limit_window_seconds
        : undefined;
    return {
        percent: window.used_percent,
        resetsAt,
        ...(windowSeconds === undefined ? {} : { windowSeconds }),
    };
}
/**
 * File the account's two rate-limit windows into the session and weekly
 * buckets, by DURATION rather than by which slot they arrived in.
 *
 * Slot position is not the answer: a `team` plan reports
 * `primary_window` = 5h and `secondary_window` = 7d, while a `prolite` plan
 * reports `primary_window` = 7d and no secondary at all. Mapping by position
 * therefore filed a weekly window as a five-hour session on every plan of the
 * second shape, and left `weekly` empty on an account whose only limit is
 * weekly - so a consumer waiting on a "session" reset waited up to a week
 * (#1596).
 *
 * A window that does not declare `limit_window_seconds` keeps the old
 * positional meaning, since that is all older responses give us to go on. Only
 * those may spill into the other bucket when their own is taken - a declared
 * length is the one fact we have, and moving a 30d window into the session
 * bucket to avoid losing it would render it as `Session (30d)`, which is the
 * exact mislabel this function exists to prevent. Two declared windows on the
 * same side of the boundary is not a shape any Codex plan reports today.
 */
function classifyUsageWindows(primaryRaw, secondaryRaw) {
    const slots = [];
    const primary = parseWindow(primaryRaw);
    if (primary)
        slots.push({ window: primary, slotBucket: 'session' });
    const secondary = parseWindow(secondaryRaw);
    if (secondary)
        slots.push({ window: secondary, slotBucket: 'weekly' });
    const out = {};
    // A declared length decides its bucket outright, shortest first so the
    // shorter of a pair takes the session bucket. It never spills: a window is
    // filed where its length says it belongs, or not at all.
    const declared = slots
        .filter((slot) => slot.window.windowSeconds !== undefined)
        .sort((a, b) => (a.window.windowSeconds ?? 0) - (b.window.windowSeconds ?? 0));
    for (const slot of declared) {
        const seconds = slot.window.windowSeconds ?? 0;
        const bucket = seconds <= SESSION_WINDOW_MAX_SECONDS ? 'session' : 'weekly';
        if (!out[bucket])
            out[bucket] = slot.window;
    }
    // An undeclared window is a guess either way, so it prefers its slot's
    // historical meaning and takes whichever bucket is still free otherwise.
    for (const slot of slots) {
        if (slot.window.windowSeconds !== undefined)
            continue;
        const other = slot.slotBucket === 'session' ? 'weekly' : 'session';
        if (!out[slot.slotBucket])
            out[slot.slotBucket] = slot.window;
        else if (!out[other])
            out[other] = slot.window;
    }
    return out;
}
function parseAdditionalLimits(limits) {
    if (!Array.isArray(limits))
        return [];
    const parsed = [];
    for (const limit of limits) {
        const name = typeof limit.limit_name === 'string'
            ? limit.limit_name
            : typeof limit.metered_feature === 'string'
                ? limit.metered_feature
                : null;
        if (!name)
            continue;
        // A sublimit can carry both windows too, and the second one used to be
        // discarded outright. Each renders as its own row, so when a sublimit
        // yields two they are suffixed to keep the names distinct - the rows are
        // keyed by name, and two identical labels collapse into one.
        const windows = [
            { window: parseWindow(limit.rate_limit?.primary_window), slot: 'session' },
            { window: parseWindow(limit.rate_limit?.secondary_window), slot: 'weekly' },
        ].filter((entry) => {
            return entry.window !== null;
        });
        for (const { window, slot } of windows) {
            parsed.push({
                name: windows.length > 1 ? `${name} (${describeWindowLength(window, slot)})` : name,
                percent: window.percent,
                resetsAt: window.resetsAt,
                ...(window.windowSeconds === undefined ? {} : { windowSeconds: window.windowSeconds }),
            });
        }
    }
    return parsed;
}
/**
 * Short label for a window's length, used only to keep two rows of the same
 * sublimit apart. A window that never declared its length falls back to the
 * slot word, so the two suffixes can never come out identical and silently
 * collapse the pair into one row.
 */
function describeWindowLength(window, slot) {
    const seconds = window.windowSeconds;
    if (seconds === undefined)
        return slot;
    return (0, duration_1.humanizeDuration)(seconds * 1000, { units: duration_1.DURATION_LADDER_DAYS });
}
function parseResetAt(value) {
    if (typeof value !== 'number' || !Number.isFinite(value))
        return null;
    const milliseconds = value > 10000000000 ? value : value * 1000;
    const date = new Date(milliseconds);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
function formatError(err) {
    return err instanceof Error ? err.message : String(err);
}
async function reportCodexUsageFailure(codexHomeKey, reason) {
    await (0, sentry_1.captureMessage)('codex usage sample failed', 'warning', {
        codexHomeKey,
        reason,
    });
}
