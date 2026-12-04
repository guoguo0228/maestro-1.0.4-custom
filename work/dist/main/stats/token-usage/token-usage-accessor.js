"use strict";
/**
 * Token-Usage Accessor
 *
 * Builds the Cost & Tokens dashboard payload from each agent's own on-disk
 * session storage (the ground truth), not the stats SQLite DB. Flow:
 *
 * 1. Enumerate the distinct (agentType, projectPath) pairs Maestro has tracked,
 *    from the stats `session_lifecycle` table (skipping remote sessions).
 * 2. `listSessions(projectPath)` per pair - now carrying a per-model `byModel`
 *    split - and turn each into a {@link SessionTokenBreakdown}, served from the
 *    per-session {@link TokenUsageCache} when the fingerprint is unchanged.
 * 3. Aggregate into totals + by-agent / by-model / by-project / timeline series.
 *
 * A short in-memory TTL collapses repeated opens within one sitting; the IPC
 * layer adds stale-while-revalidate so the UI never blocks on a cold parse.
 * Cost math reuses `modelPricing` via the per-model split; each bucket already
 * carries whether its cost was provider-reported or rate-table estimated.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports._internal = void 0;
exports.invalidateTokenUsageMemo = invalidateTokenUsageMemo;
exports.getTokenUsageAggregate = getTokenUsageAggregate;
const singleton_1 = require("../singleton");
const agents_1 = require("../../agents");
const capabilities_1 = require("../../agents/capabilities");
const provider_account_dirs_1 = require("../../agents/provider-account-dirs");
const logger_1 = require("../../utils/logger");
const sentry_1 = require("../../utils/sentry");
const tokenUsage_1 = require("../../../shared/tokenUsage");
const agentMetadata_1 = require("../../../shared/agentMetadata");
const providerProfiles_1 = require("../../../shared/providerProfiles");
const modelPricing_1 = require("../../../shared/modelPricing");
const tokenSpeed_1 = require("../../../shared/tokenSpeed");
const token_usage_cache_1 = require("./token-usage-cache");
const LOG_CONTEXT = '[TokenUsageAccessor]';
/**
 * Per-agent base coverage, matching the Cue accessor's classification so both
 * dashboards label partial data identically. Agents absent here are reported as
 * `unsupported`.
 */
const COVERAGE_BY_AGENT = {
    'claude-code': 'full',
    opencode: 'full',
    'factory-droid': 'full',
    codex: 'partial',
    'copilot-cli': 'partial',
};
/**
 * Agents whose per-turn usage Maestro records into `query_events` but whose
 * provider ships no on-disk transcript this accessor could re-read. Their
 * totals are rebuilt from the recorded turn events instead (see
 * `loadEventBreakdowns`), which is also the only source that includes turns run
 * over SSH.
 *
 * The gate is still `getSessionStorage(agentId) === null`: if a provider ever
 * ships a transcript adapter, the event fallback steps aside for that provider
 * and cannot double count its sessions.
 */
const EVENT_COVERED_AGENTS = new Set(['antigravity', 'deepseek-harness']);
/** How long collected breakdowns stay fresh in memory before a re-collect. */
const MEMO_TTL_MS = 30000;
/**
 * The collected breakdowns, not the aggregate: collection is the expensive step
 * and is query-independent, while aggregating is pure in-memory math over the
 * same array. Memoizing here means flipping the dashboard's time range or
 * granularity re-buckets what we already have instead of re-walking storage.
 */
let memo = null;
/** Shared by concurrent callers so a double mount can't run two collections. */
let inflight = null;
/** Reset the in-memory memo (call on external stats changes / tests). */
function invalidateTokenUsageMemo() {
    memo = null;
}
// ---------------------------------------------------------------------------
// Enumeration
// ---------------------------------------------------------------------------
/** No exclusions: the default for callers (tests) that build breakdowns directly. */
function noExclusions() {
    return { unsupportedAgents: [], remoteProjects: 0 };
}
/**
 * Distinct (agentType -> set of projectPaths) Maestro has tracked locally.
 * Remote sessions are skipped (their transcripts live on the remote host), and
 * so are agent types with no transcript storage; both are counted into
 * `excluded` so the dashboard can say what its totals leave out.
 */
function enumerateAgentProjects() {
    const byAgent = new Map();
    const excluded = noExclusions();
    const db = (0, singleton_1.getStatsDB)();
    if (!db.isReady())
        return { byAgent, excluded };
    let events;
    try {
        events = db.getSessionLifecycleEvents('all');
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        return { byAgent, excluded };
    }
    const remote = new Set();
    const unsupported = new Set();
    for (const ev of events) {
        if (!ev.projectPath)
            continue;
        // Event-covered agents have no transcript to read, but they ARE counted
        // from `query_events` (SSH turns included), so neither "unsupported"
        // nor "remote projects left out" applies to them. If an adapter ships
        // later it takes over, and the normal transcript rules apply again.
        const eventCovered = EVENT_COVERED_AGENTS.has(ev.agentType) &&
            !(0, agents_1.getSessionStorage)(ev.agentType);
        if (ev.isRemote) {
            if (!eventCovered)
                remote.add(`${ev.agentType}|${ev.projectPath}`);
            continue;
        }
        if (!(0, agents_1.getSessionStorage)(ev.agentType)) {
            // The terminal is not an agent with a model behind it; leaving it
            // out is not a gap in the totals.
            if (ev.agentType !== 'terminal' && !eventCovered)
                unsupported.add(ev.agentType);
            continue;
        }
        let set = byAgent.get(ev.agentType);
        if (!set) {
            set = new Set();
            byAgent.set(ev.agentType, set);
        }
        set.add(ev.projectPath);
    }
    excluded.remoteProjects = remote.size;
    excluded.unsupportedAgents = [...unsupported].sort();
    return { byAgent, excluded };
}
// ---------------------------------------------------------------------------
// Derivation
// ---------------------------------------------------------------------------
/** Sum a per-model split into the four token totals. */
function sumModels(byModel) {
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheCreationTokens = 0;
    let costUsd = 0;
    let costEstimated = false;
    for (const m of byModel) {
        inputTokens += m.inputTokens;
        outputTokens += m.outputTokens;
        cacheReadTokens += m.cacheReadTokens;
        cacheCreationTokens += m.cacheCreationTokens;
        costUsd += m.costUsd;
        if (m.costEstimated)
            costEstimated = true;
    }
    return {
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheCreationTokens,
        costUsd,
        costEstimated,
    };
}
/**
 * Agents whose transcripts count cached input tokens INSIDE `inputTokens`
 * (`cacheReadTokens` is a subset of it, not an addition). Their input is
 * reduced to the fresh part so every provider's token fields add up the same
 * way: `input + output + cacheRead + cacheCreation` counts each token once.
 */
const CACHE_READ_INSIDE_INPUT = new Set(['codex', 'antigravity']);
/**
 * Rewrite one model bucket so its input is fresh tokens only. The cost was
 * computed from the provider's own counts (with subset-aware pricing) before
 * this point, so it is carried over untouched.
 */
function withFreshInput(m) {
    return { ...m, inputTokens: Math.max(0, m.inputTokens - m.cacheReadTokens) };
}
/**
 * Turn one `AgentSessionInfo` into a {@link SessionTokenBreakdown}. When the
 * storage supplied a per-model split we trust it (and its per-model cost);
 * otherwise we fall back to a single unknown-model bucket built from the session
 * totals, pricing it from the rate table so cost is never silently dropped.
 */
function toBreakdown(agentType, info, accountKey = tokenUsage_1.DEFAULT_ACCOUNT_KEY) {
    const coverage = COVERAGE_BY_AGENT[agentType] ?? 'unsupported';
    const timestampMs = Date.parse(info.modifiedAt || info.timestamp) || 0;
    let byModel;
    if (info.byModel && info.byModel.length > 0) {
        byModel = info.byModel;
    }
    else if (info.inputTokens ||
        info.outputTokens ||
        info.cacheReadTokens ||
        info.cacheCreationTokens) {
        // No model split available: one bucket, cost from the session's own figure
        // when the agent reports it, else rate-table estimated at aggregate time.
        const hasReportedCost = typeof info.costUsd === 'number';
        byModel = [
            {
                model: '',
                inputTokens: info.inputTokens,
                outputTokens: info.outputTokens,
                cacheReadTokens: info.cacheReadTokens,
                cacheCreationTokens: info.cacheCreationTokens,
                costUsd: hasReportedCost ? info.costUsd : 0,
                costEstimated: !hasReportedCost,
            },
        ];
    }
    else {
        byModel = [];
    }
    if (CACHE_READ_INSIDE_INPUT.has(agentType)) {
        byModel = byModel.map(withFreshInput);
    }
    const totals = sumModels(byModel);
    return {
        sessionId: info.sessionId,
        agentType,
        projectPath: info.projectPath,
        accountKey,
        timestampMs,
        origin: info.origin,
        byModel,
        inputTokens: totals.inputTokens,
        outputTokens: totals.outputTokens,
        cacheReadTokens: totals.cacheReadTokens,
        cacheCreationTokens: totals.cacheCreationTokens,
        costUsd: totals.costUsd,
        costEstimated: totals.costEstimated,
        coverage,
        ...(info.speed && info.speed.length > 0 ? { speed: info.speed } : {}),
    };
}
/**
 * Collect one breakdown per known session, using the cache for unchanged ones.
 * Live keys are tracked so the cache can prune sessions deleted on disk.
 */
async function collectBreakdowns(cache) {
    const { byAgent, excluded } = enumerateAgentProjects();
    const breakdowns = [];
    const liveKeys = new Set();
    for (const [agentType, projects] of byAgent) {
        const storage = (0, agents_1.getSessionStorage)(agentType);
        if (!storage)
            continue;
        // Users routinely run one provider under several accounts, each a separate
        // config dir with its own transcript tree. Reading only the default root
        // would undercount them, so fan out across every discovered account dir.
        // A provider with no account-selecting env var yields no dirs and gets a
        // single default pass, filed under DEFAULT_ACCOUNT_KEY.
        const accountDirs = await (0, provider_account_dirs_1.getProviderAccountDirs)(agentType);
        const accounts = accountDirs.length ? accountDirs : [undefined];
        for (const projectPath of projects) {
            for (const accountDir of accounts) {
                const accountKey = accountDir ?? tokenUsage_1.DEFAULT_ACCOUNT_KEY;
                let sessions;
                try {
                    sessions = await storage.listSessions(projectPath, undefined, accountDir);
                }
                catch (error) {
                    void (0, sentry_1.captureException)(error);
                    continue;
                }
                for (const info of sessions) {
                    // Key by account too: the same sessionId can't collide across
                    // accounts, but this keeps cache entries unambiguous.
                    const key = (0, token_usage_cache_1.tokenCacheKey)(`${agentType}@${accountKey}`, info.sessionId);
                    liveKeys.add(key);
                    const fingerprint = (0, token_usage_cache_1.sessionFingerprint)(info.modifiedAt, info.sizeBytes);
                    let breakdown = cache.get(key, fingerprint);
                    if (!breakdown) {
                        breakdown = toBreakdown(agentType, info, accountKey);
                        cache.set(key, fingerprint, breakdown);
                    }
                    breakdowns.push(breakdown);
                }
            }
        }
    }
    cache.prune(liveKeys);
    return { breakdowns, excluded };
}
/**
 * Group key and label for one session's account, via the canonical provider
 * profile helpers.
 *
 * Keyed by provider AND account because a bare account key collides: every
 * provider with no account split reports the same literal
 * {@link DEFAULT_ACCOUNT_KEY}, which used to merge Codex, OpenCode, Copilot and
 * Factory Droid into a single unlabelled "Default" row whose cost was the sum of
 * four different vendors. Labeling through the same helpers the Agents tab
 * filter and the quota badges use means those surfaces cannot disagree about
 * what an account is called.
 */
function accountGroup(agentType, accountKey) {
    const resolved = accountKey === tokenUsage_1.DEFAULT_ACCOUNT_KEY ? null : accountKey;
    return {
        key: (0, providerProfiles_1.providerProfileKey)(agentType, resolved),
        label: (0, providerProfiles_1.providerProfileLabel)(agentType, resolved),
    };
}
// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------
function emptyTotals() {
    return {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        costUsd: 0,
        costEstimated: false,
        sessionCount: 0,
    };
}
/** Add a per-model bucket into a running totals object (session count added separately). */
function addModelToTotals(t, m) {
    t.inputTokens += m.inputTokens;
    t.outputTokens += m.outputTokens;
    t.cacheReadTokens += m.cacheReadTokens;
    t.cacheCreationTokens += m.cacheCreationTokens;
    t.costUsd += m.costUsd;
    if (m.costEstimated && m.costUsd > 0)
        t.costEstimated = true;
}
/** Round a timestamp down to the start of its hour/day/week/month (local time). */
function bucketStart(ms, granularity) {
    return (0, tokenSpeed_1.tokenSliceStart)(ms, granularity);
}
/**
 * The window a query covers, and the granularity its timelines use. An open
 * start (All Time) begins at the earliest activity in the data - a session's
 * last activity or a timed call, whichever is older - so the timeline spans the
 * history that exists rather than the epoch.
 */
function resolveWindow(all, query, nowMs) {
    const endMs = query.untilMs ?? nowMs;
    let startMs = query.sinceMs;
    if (startMs === undefined) {
        let earliest = Infinity;
        for (const s of all) {
            if (s.byModel.length > 0 && s.timestampMs > 0 && s.timestampMs < earliest) {
                earliest = s.timestampMs;
            }
            for (const b of s.speed ?? []) {
                if (b.startMs < earliest)
                    earliest = b.startMs;
            }
        }
        startMs = Number.isFinite(earliest) ? Math.min(earliest, endMs) : endMs;
    }
    const granularity = query.granularity ?? (0, tokenSpeed_1.tokenGranularityFor)(Math.max(0, endMs - startMs));
    return { startMs, endMs, granularity };
}
function toGroups(map) {
    const groups = [];
    for (const [key, { total, label }] of map) {
        groups.push({ key, label, ...total });
    }
    // Highest spend first, tokens as tiebreak.
    groups.sort((a, b) => b.costUsd - a.costUsd || b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens));
    return groups;
}
/** Build the dashboard aggregate from raw breakdowns, honoring the query window. */
function aggregate(all, query, excluded = noExclusions(), nowMs = Date.now(), streamSpeed = []) {
    const window = resolveWindow(all, query, nowMs);
    const granularity = window.granularity;
    const sinceMs = query.sinceMs ?? -Infinity;
    const untilMs = query.untilMs ?? Infinity;
    const totals = emptyTotals();
    const byAgent = new Map();
    const byModel = new Map();
    const byProject = new Map();
    const byAccount = new Map();
    const timeline = new Map();
    const coverageByAgent = {};
    /** Get-or-create a group entry, so callers can bump tokens or session count. */
    const group = (map, key, label) => {
        let entry = map.get(key);
        if (!entry) {
            entry = { total: emptyTotals(), label };
            map.set(key, entry);
        }
        return entry;
    };
    for (const s of all) {
        if (s.timestampMs < sinceMs || s.timestampMs > untilMs)
            continue;
        if (s.byModel.length === 0)
            continue;
        // Session counts are bumped once per session; token/cost per model below.
        totals.sessionCount++;
        group(byAgent, s.agentType, (0, agentMetadata_1.getAgentDisplayName)(s.agentType)).total.sessionCount++;
        group(byProject, s.projectPath, projectLabel(s.projectPath)).total.sessionCount++;
        const account = accountGroup(s.agentType, s.accountKey);
        group(byAccount, account.key, account.label).total.sessionCount++;
        const bStart = bucketStart(s.timestampMs || nowMs, granularity);
        let tb = timeline.get(bStart);
        if (!tb) {
            tb = { startMs: bStart, ...emptyTotals() };
            timeline.set(bStart, tb);
        }
        tb.sessionCount++;
        // The breakdown's own coverage wins: event-derived sessions carry
        // `events` (they have no transcript), transcript sessions carry the
        // provider's static coverage.
        coverageByAgent[s.agentType] = s.coverage ?? COVERAGE_BY_AGENT[s.agentType] ?? 'unsupported';
        for (const m of s.byModel) {
            addModelToTotals(totals, m);
            addModelToTotals(group(byAgent, s.agentType, (0, agentMetadata_1.getAgentDisplayName)(s.agentType)).total, m);
            addModelToTotals(group(byModel, m.model || 'unknown', modelLabel(m.model)).total, m);
            addModelToTotals(group(byProject, s.projectPath, projectLabel(s.projectPath)).total, m);
            addModelToTotals(group(byAccount, account.key, account.label).total, m);
            addModelToTotals(tb, m);
        }
    }
    // Dense over the window: an idle slice is an explicit zero bar, so a quiet
    // week keeps its width on the axis instead of vanishing between its neighbours.
    // An open window with no activity has no start to fill from; leave it empty.
    const fillTimeline = query.sinceMs !== undefined || totals.sessionCount > 0;
    for (const start of fillTimeline
        ? (0, tokenSpeed_1.tokenSliceStarts)(window.startMs, window.endMs, granularity)
        : []) {
        if (!timeline.has(start))
            timeline.set(start, { startMs: start, ...emptyTotals() });
    }
    const timelineArr = Array.from(timeline.values()).sort((a, b) => a.startMs - b.startMs);
    return {
        totals,
        byAgent: toGroups(byAgent),
        byModel: toGroups(byModel),
        byProject: toGroups(byProject),
        byAccount: toGroups(byAccount),
        timeline: timelineArr,
        series: buildSeries(all, sinceMs, untilMs),
        speed: buildSpeed(all, query, window, streamSpeed),
        coverageByAgent,
        excluded,
        granularity,
        windowStartMs: window.startMs,
        windowEndMs: window.endMs,
        generatedAtMs: nowMs,
    };
}
/** Local `YYYY-MM-DD` for a timestamp, matching the format `StatsAggregation.byDay` uses. */
function localDayKey(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** Add `n` into `map[key]`, creating the entry when absent. */
function bump(map, key, n) {
    map[key] = (map[key] ?? 0) + n;
}
/**
 * Bucket session tokens into the shapes the existing dashboard charts already
 * consume for queries/duration, so each can offer a Tokens metric mode.
 *
 * See {@link TokenSeries} for the last-activity attribution caveat.
 */
function buildSeries(all, sinceMs, untilMs) {
    const series = {
        byDay: {},
        byHour: {},
        byAgentByDay: {},
        bySessionByDay: {},
        bySource: { user: 0, auto: 0 },
    };
    for (const s of all) {
        if (s.timestampMs < sinceMs || s.timestampMs > untilMs)
            continue;
        const tokens = s.inputTokens + s.outputTokens + s.cacheReadTokens + s.cacheCreationTokens;
        if (tokens <= 0)
            continue;
        // A session with no usable timestamp can still contribute to the
        // non-temporal splits, but must not pollute a specific day/hour.
        if (s.timestampMs > 0) {
            const day = localDayKey(s.timestampMs);
            bump(series.byDay, day, tokens);
            bump(series.byHour, String(new Date(s.timestampMs).getHours()), tokens);
            let agentDays = series.byAgentByDay[s.agentType];
            if (!agentDays) {
                agentDays = {};
                series.byAgentByDay[s.agentType] = agentDays;
            }
            bump(agentDays, day, tokens);
            let sessionDays = series.bySessionByDay[s.sessionId];
            if (!sessionDays) {
                sessionDays = {};
                series.bySessionByDay[s.sessionId] = sessionDays;
            }
            bump(sessionDays, day, tokens);
        }
        if (s.origin === 'user' || s.origin === 'auto') {
            series.bySource[s.origin] += tokens;
        }
    }
    return series;
}
/**
 * Token speed for the window. Filtered per BUCKET (the hour a call finished),
 * not per session: a session is skipped only when its last activity predates
 * the window, since then none of its calls can fall inside it.
 */
function buildSpeed(all, query, window, streamSpeed = []) {
    const sinceMs = query.sinceMs ?? -Infinity;
    const sources = [];
    for (const s of all) {
        if (!s.speed || s.speed.length === 0)
            continue;
        if (s.timestampMs > 0 && s.timestampMs < sinceMs)
            continue;
        sources.push({ agentType: s.agentType, buckets: s.speed });
    }
    // Calls timed off the live stream (providers with no timed transcript, and
    // transcript providers on an SSH host). They never overlap the transcript
    // buckets above: the stream sampler skips agents whose transcript it can read.
    sources.push(...streamSpeed);
    return (0, tokenSpeed_1.summarizeTokenSpeed)(sources, {
        measurableAgents: measurableTokenSpeedAgents(),
        sinceMs: query.sinceMs,
        untilMs: query.untilMs,
        // Same slices as the consumption timeline, so the two charts line up.
        granularity: window.granularity,
        windowStartMs: window.startMs,
        nowMs: window.endMs,
        agentLabel: agentMetadata_1.getAgentDisplayName,
        modelKey: (model) => (model ? (0, modelPricing_1.normalizeModelId)(model) : 'unknown'),
        modelLabel: (key) => (key === 'unknown' ? modelLabel('') : key),
    });
}
/** Provider ids whose capabilities say their token speed can be measured. */
function measurableTokenSpeedAgents() {
    return Object.entries(capabilities_1.AGENT_CAPABILITIES)
        .filter(([, caps]) => caps.tokenSpeedMeasurement !== 'none')
        .map(([agentId]) => agentId)
        .sort();
}
/**
 * The stream-timed speed buckets for a window, or none when the stats database
 * is unavailable (the transcript figures still stand on their own).
 */
function loadStreamSpeed(query) {
    const db = (0, singleton_1.getStatsDB)();
    if (!db.isReady())
        return [];
    try {
        return db.getTokenSpeedSources(query.sinceMs);
    }
    catch (error) {
        void (0, sentry_1.captureException)(error, { operation: 'loadStreamSpeed' });
        return [];
    }
}
/** Human label for a model bucket. */
function modelLabel(model) {
    if (!model)
        return 'Unknown model';
    return (0, modelPricing_1.normalizeModelId)(model);
}
/** Human label for a project path (basename, keeping the full path as the key). */
function projectLabel(projectPath) {
    if (!projectPath)
        return 'Unknown project';
    const parts = projectPath.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] || projectPath;
}
// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------
/**
 * Collected breakdowns for every known session, served from the memo when it is
 * still fresh. Concurrent callers share one collection.
 */
async function loadBreakdowns(force) {
    if (!force && memo && Date.now() - memo.computedAt < MEMO_TTL_MS) {
        return memo;
    }
    if (inflight)
        return inflight;
    inflight = (async () => {
        const cache = (0, token_usage_cache_1.getTokenUsageCache)();
        await cache.load();
        const collection = await collectBreakdowns(cache);
        await cache.persist();
        memo = { computedAt: Date.now(), ...collection };
        return collection;
    })();
    try {
        return await inflight;
    }
    finally {
        inflight = null;
    }
}
/**
 * Rebuild per-session breakdowns from recorded `query_events` rows, for agents
 * with no transcript storage. One breakdown per session: `sessionCount` must
 * not grow with the number of turns, and the aggregate's own window filter
 * keeps a session's contribution on the turns that actually fall inside it.
 *
 * Cost stays at zero and is NOT rate-table estimated: Antigravity is
 * subscription-billed and DeepSeek Harness routes through an arbitrary
 * provider, so a Sonnet-rate guess would be invented spend. Callers surface the
 * `events` coverage instead.
 */
function buildEventBreakdowns(rows, sessionsById = new Map(), query = {}) {
    const bySession = new Map();
    for (const row of rows) {
        if (!row || typeof row.sessionId !== 'string' || typeof row.agentType !== 'string')
            continue;
        if (typeof row.startTime !== 'number' || !Number.isFinite(row.startTime))
            continue;
        if (query.sinceMs !== undefined && row.startTime < query.sinceMs)
            continue;
        if (query.untilMs !== undefined && row.startTime > query.untilMs)
            continue;
        let agg = bySession.get(row.sessionId);
        if (!agg) {
            agg = {
                sessionId: row.sessionId,
                agentType: row.agentType,
                projectPath: row.projectPath,
                inputTokens: 0,
                outputTokens: 0,
                cacheReadTokens: 0,
                cacheCreationTokens: 0,
                pricedQueries: 0,
                user: 0,
                auto: 0,
                lastStart: 0,
            };
            bySession.set(row.sessionId, agg);
        }
        if (!agg.projectPath && row.projectPath)
            agg.projectPath = row.projectPath;
        const rowInputTokens = row.inputTokens || 0;
        const rowCacheReadTokens = row.cacheReadTokens || 0;
        // Event rows are provider-native: Codex/Antigravity put cache INSIDE
        // input. Normalize to fresh input here so the Tokens tab, export and
        // CLI agree with the transaction-breakdown path (v8 already does this
        // for transcripts) and never add the cache twice.
        agg.inputTokens += CACHE_READ_INSIDE_INPUT.has(row.agentType)
            ? Math.max(0, rowInputTokens - rowCacheReadTokens)
            : rowInputTokens;
        agg.outputTokens += row.outputTokens || 0;
        agg.cacheReadTokens += row.cacheReadTokens || 0;
        agg.cacheCreationTokens += row.cacheCreationTokens || 0;
        // Same definition as the per-agent aggregation: a turn that reported
        // ANY usage is priced; a turn with no usage columns is not.
        if (row.inputTokens != null ||
            row.outputTokens != null ||
            row.cacheReadTokens != null ||
            row.cacheCreationTokens != null ||
            row.costUsd != null) {
            agg.pricedQueries++;
        }
        if (row.source === 'auto')
            agg.auto++;
        else
            agg.user++;
        if (row.startTime > agg.lastStart)
            agg.lastStart = row.startTime;
    }
    const breakdowns = [];
    for (const agg of bySession.values()) {
        if (agg.pricedQueries === 0)
            continue;
        const session = sessionsById.get(agg.sessionId);
        const model = session && typeof session.customModel === 'string' ? session.customModel : '';
        // Only claim a source when every counted turn agrees. A mixed session
        // has no single origin, and guessing one would move tokens between the
        // user/Auto Run split.
        const origin = agg.auto === 0 && agg.user > 0
            ? 'user'
            : agg.user === 0 && agg.auto > 0
                ? 'auto'
                : undefined;
        breakdowns.push({
            sessionId: agg.sessionId,
            agentType: agg.agentType,
            projectPath: agg.projectPath,
            accountKey: tokenUsage_1.DEFAULT_ACCOUNT_KEY,
            timestampMs: agg.lastStart,
            origin,
            byModel: [
                {
                    model,
                    inputTokens: agg.inputTokens,
                    outputTokens: agg.outputTokens,
                    cacheReadTokens: agg.cacheReadTokens,
                    cacheCreationTokens: agg.cacheCreationTokens,
                    costUsd: 0,
                    costEstimated: false,
                },
            ],
            inputTokens: agg.inputTokens,
            outputTokens: agg.outputTokens,
            cacheReadTokens: agg.cacheReadTokens,
            cacheCreationTokens: agg.cacheCreationTokens,
            costUsd: 0,
            costEstimated: false,
            coverage: 'events',
        });
    }
    return breakdowns;
}
/**
 * Session rows for the event fallback, keyed by id, from the live sessions
 * store. Lazy-required because the CLI can read token usage before the stores
 * are wired; a missing store only costs the model label.
 */
function readSessionsById() {
    const map = new Map();
    try {
        const { getSessionsStore } = require('../../stores/getters');
        const sessions = getSessionsStore().get('sessions', []);
        if (Array.isArray(sessions)) {
            for (const session of sessions) {
                if (session && typeof session.id === 'string')
                    map.set(session.id, session);
            }
        }
    }
    catch {
        // Store not ready: model labels fall back to "Unknown model".
    }
    return map;
}
/**
 * Read the recorded turns for every event-covered agent that still has no
 * transcript storage, and shape them into breakdowns. Deliberately called from
 * `getTokenUsageAggregate` with the QUERY (not from the memoized
 * `loadBreakdowns`): the event read must follow the selected range while the
 * transcript memo stays query-independent.
 */
function loadEventBreakdowns(query = {}) {
    const db = (0, singleton_1.getStatsDB)();
    if (!db.isReady())
        return [];
    const sessionsById = readSessionsById();
    const rows = [];
    for (const agentId of EVENT_COVERED_AGENTS) {
        if ((0, agents_1.getSessionStorage)(agentId))
            continue; // A transcript adapter landed: it owns this provider now.
        let events;
        try {
            events = db.getQueryEvents('all', { agentType: agentId });
        }
        catch (error) {
            void (0, sentry_1.captureException)(error, { operation: 'loadEventBreakdowns', agentId });
            continue;
        }
        for (const event of events)
            rows.push(event);
    }
    return buildEventBreakdowns(rows, sessionsById, query);
}
/**
 * Compute the token-usage aggregate for a query. The underlying collection is
 * served from the in-memory memo within {@link MEMO_TTL_MS}, and each agent's
 * storage serves unchanged transcripts from its own on-disk parse cache, so a
 * recompute costs only what changed since the last one.
 *
 * Event-covered agents are merged in HERE, after the memo: their rows are range
 * dependent, so folding them into `collectBreakdowns` would poison the cache
 * with the window of whichever range asked first.
 *
 * @param force - bypass the memo (e.g. an explicit refresh).
 */
async function getTokenUsageAggregate(query = {}, force = false) {
    const { breakdowns, excluded } = await loadBreakdowns(force);
    // Event rows are range-scoped, so they are read per call, never memoized
    // with the query-independent transcript collection above.
    const eventBreakdowns = loadEventBreakdowns(query);
    const allBreakdowns = eventBreakdowns.length > 0 ? breakdowns.concat(eventBreakdowns) : breakdowns;
    // Read fresh on every call, outside the memo: stream samples land live.
    const result = aggregate(allBreakdowns, query, excluded, Date.now(), loadStreamSpeed(query));
    logger_1.logger.debug(`Computed token usage: ${result.totals.sessionCount} sessions, $${result.totals.costUsd.toFixed(2)}`, LOG_CONTEXT);
    return result;
}
/** Test seam: expose internals for unit tests. */
exports._internal = {
    toBreakdown,
    aggregate,
    enumerateAgentProjects,
    accountGroup,
    bucketStart,
    resolveWindow,
    buildSeries,
    buildSpeed,
    localDayKey,
    COVERAGE_BY_AGENT,
    EVENT_COVERED_AGENTS,
    buildEventBreakdowns,
    loadEventBreakdowns,
};
