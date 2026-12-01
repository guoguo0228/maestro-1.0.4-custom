"use strict";
/**
 * GitHub poller provider for Maestro Cue github.pull_request, github.issue,
 * and github.label subscriptions.
 *
 * Polls GitHub CLI (`gh`) for new PRs/issues (and for label-add events), tracks
 * "seen" state in SQLite, and fires CueEvents for new items. Follows the same
 * factory pattern as cue-file-watcher.ts.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GITHUB_RATE_LIMIT_MAX_BACKOFF_MS = exports.DEFAULT_MAX_NOTIFICATIONS = exports.isGitHubAuthError = void 0;
exports.formatNewCommentsForTemplate = formatNewCommentsForTemplate;
exports.isGitHubRateLimitError = isGitHubRateLimitError;
exports.isGitHubConnectivityError = isGitHubConnectivityError;
exports.createCueGitHubPoller = createCueGitHubPoller;
const child_process_1 = require("child_process");
const cue_types_1 = require("./cue-types");
const cue_db_1 = require("./cue-db");
const cliDetection_1 = require("../utils/cliDetection");
const ghErrors_1 = require("../utils/ghErrors");
Object.defineProperty(exports, "isGitHubAuthError", { enumerable: true, get: function () { return ghErrors_1.isGitHubAuthError; } });
const sentry_1 = require("../utils/sentry");
/**
 * Default per-item re-trigger cap when `retrigger_on_comments` is enabled but
 * `max_notifications` is omitted. Counts re-fires only - the initial discovery
 * fire is always allowed. Set so a busy PR can't flood Cue indefinitely while
 * leaving plenty of room for legitimate back-and-forth between agents.
 */
exports.DEFAULT_MAX_NOTIFICATIONS = 10;
/**
 * Sentinel value for `max_notifications` meaning "no cap". Chosen over `null`
 * so the field stays a single numeric type for schema validation. The poller
 * treats `0` and any negative value as unlimited.
 */
const UNLIMITED_NOTIFICATIONS = 0;
/**
 * `item_key` of the single row a `github.label` subscription keeps in
 * `cue_github_seen`. Its `last_revision` holds the highest GitHub issue-event
 * id already processed; everything newer fires. A watermark beats per-item
 * label-set diffing here because the events feed reports the label add itself
 * (with its actor and timestamp), so a label removed and re-added is two
 * distinct events instead of one indistinguishable set difference.
 */
const LABEL_WATERMARK_KEY = '__label_watermark__';
/**
 * Pages of 100 issue events fetched per poll. The feed is repo-wide and
 * newest-first, and it carries every issue event (subscribed, mentioned,
 * renamed, ...), not just label changes, so a busy repo can bury a label add
 * quickly. Three pages covers ~300 events between polls; past that the poller
 * warns rather than silently skipping.
 */
const MAX_LABEL_EVENT_PAGES = 3;
/** Per-page size for the issue-events feed. GitHub's maximum. */
const LABEL_EVENT_PAGE_SIZE = 100;
/**
 * Render a comment list into the `{{CUE_NEW_COMMENTS}}` template variable.
 * Returns an empty string when there are no new comments so the prompt
 * substitution leaves a clean gap rather than emitting "no comments" filler.
 * Exported for the template context builder.
 */
function formatNewCommentsForTemplate(comments) {
    if (comments.length === 0)
        return '';
    return comments.map((c) => `[@${c.author} at ${c.createdAt}]\n${c.body}`).join('\n\n---\n\n');
}
/** Max backoff for GitHub rate-limit recovery. One hour is the standard
 * window for primary rate limits on personal tokens; secondary limits expire
 * sooner but we don't get reliable signals to distinguish them. */
exports.GITHUB_RATE_LIMIT_MAX_BACKOFF_MS = 60 * 60 * 1000;
/**
 * Heuristic rate-limit detector for `gh` CLI failures. GitHub surfaces rate
 * limits in stderr text rather than a structured error code, so we pattern
 * match the user-visible strings. Exported for tests.
 */
function isGitHubRateLimitError(err) {
    const haystack = (0, ghErrors_1.ghErrorHaystack)(err);
    return (haystack.includes('api rate limit exceeded') ||
        haystack.includes('secondary rate limit') ||
        haystack.includes('rate limit has been reached') ||
        /\bhttp\s+(403|429)\b/.test(haystack));
}
/**
 * Detect connectivity failures from the GitHub CLI. These are operational
 * conditions (offline/VPN/DNS/GitHub unreachable), not app crashes.
 *
 * A 5xx from api.github.com counts: `HTTP 504: 504 Gateway Timeout` and friends
 * mean GitHub itself is degraded, which is the same "can't reach the API right
 * now" condition as a dropped socket. The poller retries on its own schedule, so
 * paging Sentry on every tick of a GitHub outage is pure noise (MAESTRO-KE).
 */
function isGitHubConnectivityError(err) {
    const haystack = (0, ghErrors_1.ghErrorHaystack)(err);
    return (haystack.includes('error connecting to api.github.com') ||
        haystack.includes('check your internet connection') ||
        haystack.includes('enotfound api.github.com') ||
        haystack.includes('econnreset') ||
        haystack.includes('etimedout') ||
        haystack.includes('network is unreachable') ||
        haystack.includes('could not resolve host: api.github.com') ||
        // `gh` is a Go binary, so a transport-level failure surfaces with Go's
        // wording rather than a libuv errno: `Post "https://api.github.com/graphql":
        // net/http: TLS handshake timeout`. Same unreachable-right-now condition as
        // the ECONNRESET/ETIMEDOUT spellings above, different vocabulary.
        haystack.includes('tls handshake timeout') ||
        haystack.includes('i/o timeout') ||
        haystack.includes('no such host') ||
        /\bhttp\s+5\d{2}\b/.test(haystack));
}
/** Expanded env so packaged Electron can find gh in /opt/homebrew/bin, /usr/local/bin, etc. */
const ghEnv = (0, cliDetection_1.getExpandedEnv)();
function execFileAsync(cmd, args, opts) {
    return new Promise((resolve, reject) => {
        (0, child_process_1.execFile)(cmd, args, { ...opts, env: ghEnv }, (error, stdout, stderr) => {
            if (error) {
                reject(error);
            }
            else {
                resolve({ stdout: stdout.toString(), stderr: stderr.toString() });
            }
        });
    });
}
/**
 * Creates a GitHub poller for a Cue subscription.
 * Returns a cleanup function to stop polling.
 */
function createCueGitHubPoller(config) {
    const { eventType, pollMinutes, projectRoot, onEvent, onLog, triggerName, subscriptionId, ghState, retriggerOnComments, maxNotifications, } = config;
    const stateFilter = ghState ?? 'open';
    const labelTarget = config.labelTarget ?? 'both';
    // Lowercased once so the per-event check is a plain Set lookup.
    const watchedLabels = new Set((config.watchLabels ?? []).map((l) => l.trim().toLowerCase()).filter(Boolean));
    const isActive = config.isActive ?? (() => true);
    const retrigger = retriggerOnComments === true;
    // Treat undefined as "use default 10". 0/negative = unlimited (sentinel
    // already chosen at schema level so `0` round-trips through YAML).
    const rawMax = maxNotifications ?? exports.DEFAULT_MAX_NOTIFICATIONS;
    const cap = rawMax <= UNLIMITED_NOTIFICATIONS ? Infinity : rawMax;
    let stopped = false;
    let initialTimeout = null;
    let pollTimer = null;
    let pruneInterval = null;
    // Cached state
    let ghCommand = null;
    let resolvedRepo = config.repo ?? null;
    /** Tracks whether a poll has been attempted (success or failure) to prevent event flooding on recovery */
    let firstPollAttempted = false;
    // Phase 12C - rate-limit backoff state
    const basePollMs = pollMinutes * 60 * 1000;
    let currentPollMs = basePollMs;
    async function resolveGh() {
        if (ghCommand !== null)
            return ghCommand;
        let cmd = null;
        try {
            cmd = await (0, cliDetection_1.resolveGhPath)();
            await execFileAsync(cmd, ['--version']);
            ghCommand = cmd;
        }
        catch (err) {
            // `gh` not being installed is expected in some environments, so the
            // Sentry report fires for every shape EXCEPT ENOENT. Errors without
            // a `code` (e.g. unexpected throws from `resolveGhPath`) used to slip
            // through the old `code && code !== 'ENOENT'` guard silently.
            const code = err?.code;
            // A NUMERIC code means the binary we resolved actually ran and exited
            // non-zero: the user's own gh install is broken, not our lookup. The
            // common case is a version-manager shim with no version selected
            // (asdf: "No version is set for command gh"), which fails identically
            // on every poll, so reporting it paged Sentry once per tick from a
            // single machine (MAESTRO-15J). Say what is wrong instead, quoting the
            // tool's own explanation so the user can act on it.
            if (typeof code === 'number') {
                const detail = err instanceof Error ? err.message.split('\n')[1]?.trim() : '';
                onLog('warn', `[CUE] GitHub CLI (gh) at "${cmd}" exited with code ${code} - skipping "${triggerName}"${detail ? `: ${detail}` : ''}`);
                return null;
            }
            onLog('warn', `[CUE] GitHub CLI (gh) not found - skipping "${triggerName}"`);
            if (code !== 'ENOENT') {
                void (0, sentry_1.captureException)(err, { operation: 'cue:github:resolveGh', triggerName });
            }
            return null;
        }
        return ghCommand;
    }
    async function resolveRepo() {
        if (resolvedRepo)
            return resolvedRepo;
        try {
            const { stdout } = await execFileAsync(ghCommand, ['repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner'], { cwd: projectRoot, timeout: 10000 });
            resolvedRepo = stdout.trim();
            return resolvedRepo;
        }
        catch (err) {
            // Rate-limited repo detection must bubble up so doPoll's outer
            // catch can apply exponential backoff - swallowing + returning null
            // here would make every poll immediately short-circuit while the
            // limit lasts, without ever bumping currentPollMs.
            if (isGitHubRateLimitError(err)) {
                throw err;
            }
            // A stale token fails here first, before `doPoll` ever gets a repo to
            // poll, so the auth guidance has to be repeated at this call site -
            // otherwise an auto-detect trigger only ever says "could not auto-detect
            // repo", which reads like a project problem rather than a login one.
            if ((0, ghErrors_1.isGitHubAuthError)(err)) {
                const message = err instanceof Error ? err.message : String(err);
                onLog('warn', `[CUE] GitHub poll skipped for "${triggerName}" - the GitHub CLI is not authenticated. Run \`gh auth login\` to reconnect: ${message}`);
                return null;
            }
            onLog('warn', `[CUE] Could not auto-detect repo for "${triggerName}" - skipping poll`);
            // GitHub being unreachable or degraded is the same expected operational
            // condition the doPoll catch below suppresses. Repo auto-detection runs
            // first, so without this a `gh repo view` 5xx during an outage would
            // still page Sentry once per tick for every auto-detect trigger
            // (MAESTRO-KE). Skipping the poll and returning null is unchanged.
            // A stale `gh` token is the same story with a different cause.
            if (!isGitHubConnectivityError(err) && !(0, ghErrors_1.isGitHubAuthError)(err)) {
                void (0, sentry_1.captureException)(err, { operation: 'cue:github:resolveRepo', triggerName });
            }
            return null;
        }
    }
    /**
     * Fetch issue-style top-level comments for a single PR or issue, filtered
     * to those created strictly after `sinceIso`. Returns at most 50 comments
     * (the most recent if the API caps us). Inline review comments / thread
     * replies on PRs are intentionally skipped for v1 - they require a
     * different API surface and the top-level stream is enough to drive
     * back-and-forth between agents.
     *
     * Errors are surfaced as `null` so callers can decide whether to suppress
     * a re-fire. Rate limit errors bubble up so the outer doPoll can apply
     * exponential backoff.
     */
    async function fetchNewComments(itemType, repo, itemNumber, sinceIso) {
        try {
            const { stdout } = await execFileAsync(ghCommand, [itemType, 'view', String(itemNumber), '--repo', repo, '--json', 'comments'], { cwd: projectRoot, timeout: 30000 });
            const parsed = JSON.parse(stdout);
            const rawComments = parsed.comments ?? [];
            const sinceMs = sinceIso ? Date.parse(sinceIso) : 0;
            const filtered = rawComments
                .filter((c) => {
                if (!c.createdAt)
                    return false;
                if (!sinceMs)
                    return true;
                const created = Date.parse(c.createdAt);
                return Number.isFinite(created) && created > sinceMs;
            })
                .slice(-50)
                .map((c) => ({
                author: c.author?.login ?? 'unknown',
                body: (c.body ?? '').slice(0, 5000),
                createdAt: c.createdAt ?? '',
                url: c.url ?? '',
            }));
            return filtered;
        }
        catch (err) {
            if (isGitHubRateLimitError(err))
                throw err;
            const message = err instanceof Error ? err.message : String(err);
            onLog('warn', `[CUE] "${triggerName}" failed to fetch comments for ${itemType}#${itemNumber}: ${message}`);
            return null;
        }
    }
    async function pollPRs(repo) {
        // For "merged" state, query closed PRs and filter by merge status client-side
        const ghStateArg = stateFilter === 'merged' ? 'closed' : stateFilter;
        const { stdout } = await execFileAsync(ghCommand, [
            'pr',
            'list',
            '--repo',
            repo,
            '--json',
            'number,title,author,url,body,state,isDraft,labels,headRefName,baseRefName,createdAt,updatedAt,mergedAt',
            '--state',
            ghStateArg,
            '--limit',
            '50',
        ], { cwd: projectRoot, timeout: 30000 });
        let items;
        try {
            items = JSON.parse(stdout);
        }
        catch {
            onLog('warn', `[CUE] "${triggerName}" received malformed JSON from gh pr list`);
            return;
        }
        // For "merged" state, filter to only merged PRs (have a mergedAt timestamp)
        if (stateFilter === 'merged') {
            items = items.filter((item) => !!item.mergedAt);
        }
        const isFirstRun = !(0, cue_db_1.hasAnyGitHubSeen)(subscriptionId);
        for (const item of items) {
            if (stopped)
                return;
            const itemKey = `pr:${repo}:${item.number}`;
            const updatedAt = item.updatedAt ?? '';
            if (isFirstRun) {
                (0, cue_db_1.markGitHubItemSeen)(subscriptionId, itemKey, updatedAt);
                continue;
            }
            if ((0, cue_db_1.isGitHubItemSeen)(subscriptionId, itemKey)) {
                if (!retrigger)
                    continue;
                const state = (0, cue_db_1.getGitHubItemState)(subscriptionId, itemKey);
                if (!state)
                    continue;
                // No new activity since last seen → nothing to do.
                if (!updatedAt || state.lastRevision === updatedAt)
                    continue;
                // Cap reached: freeze state so raising the cap later resumes
                // from the right point. Don't update last_revision.
                if (state.fireCount >= cap)
                    continue;
                const newComments = await fetchNewComments('pr', repo, item.number, state.lastRevision);
                if (stopped)
                    return;
                const event = (0, cue_types_1.createCueEvent)('github.pull_request', triggerName, {
                    type: 'pull_request',
                    number: item.number,
                    title: item.title,
                    author: item.author?.login ?? 'unknown',
                    url: item.url,
                    body: (item.body ?? '').slice(0, 5000),
                    state: item.mergedAt ? 'merged' : (item.state?.toLowerCase() ?? 'open'),
                    draft: item.isDraft ?? false,
                    labels: (item.labels ?? []).map((l) => l.name).join(','),
                    head_branch: item.headRefName ?? '',
                    base_branch: item.baseRefName ?? '',
                    repo,
                    created_at: item.createdAt ?? '',
                    updated_at: updatedAt,
                    merged_at: item.mergedAt ?? '',
                    is_retrigger: true,
                    retrigger_count: state.fireCount + 1,
                    new_comments: newComments ?? [],
                });
                onEvent(event);
                (0, cue_db_1.recordGitHubRetrigger)(subscriptionId, itemKey, updatedAt);
                continue;
            }
            const event = (0, cue_types_1.createCueEvent)('github.pull_request', triggerName, {
                type: 'pull_request',
                number: item.number,
                title: item.title,
                author: item.author?.login ?? 'unknown',
                url: item.url,
                body: (item.body ?? '').slice(0, 5000),
                state: item.mergedAt ? 'merged' : (item.state?.toLowerCase() ?? 'open'),
                draft: item.isDraft ?? false,
                labels: (item.labels ?? []).map((l) => l.name).join(','),
                head_branch: item.headRefName ?? '',
                base_branch: item.baseRefName ?? '',
                repo,
                created_at: item.createdAt ?? '',
                updated_at: updatedAt,
                merged_at: item.mergedAt ?? '',
                is_retrigger: false,
                retrigger_count: 0,
                new_comments: [],
            });
            onEvent(event);
            (0, cue_db_1.markGitHubItemSeen)(subscriptionId, itemKey, updatedAt);
        }
        if (isFirstRun) {
            onLog('info', `[CUE] "${triggerName}" seeded ${items.length} existing pull_request(s)`);
        }
    }
    async function pollIssues(repo) {
        const { stdout } = await execFileAsync(ghCommand, [
            'issue',
            'list',
            '--repo',
            repo,
            '--json',
            'number,title,author,url,body,state,labels,assignees,createdAt,updatedAt',
            '--state',
            stateFilter === 'merged' ? 'open' : stateFilter, // "merged" not valid for issues, fall back
            '--limit',
            '50',
        ], { cwd: projectRoot, timeout: 30000 });
        let items;
        try {
            items = JSON.parse(stdout);
        }
        catch {
            onLog('warn', `[CUE] "${triggerName}" received malformed JSON from gh issue list`);
            return;
        }
        const isFirstRun = !(0, cue_db_1.hasAnyGitHubSeen)(subscriptionId);
        for (const item of items) {
            if (stopped)
                return;
            const itemKey = `issue:${repo}:${item.number}`;
            const updatedAt = item.updatedAt ?? '';
            if (isFirstRun) {
                (0, cue_db_1.markGitHubItemSeen)(subscriptionId, itemKey, updatedAt);
                continue;
            }
            if ((0, cue_db_1.isGitHubItemSeen)(subscriptionId, itemKey)) {
                if (!retrigger)
                    continue;
                const state = (0, cue_db_1.getGitHubItemState)(subscriptionId, itemKey);
                if (!state)
                    continue;
                if (!updatedAt || state.lastRevision === updatedAt)
                    continue;
                if (state.fireCount >= cap)
                    continue;
                const newComments = await fetchNewComments('issue', repo, item.number, state.lastRevision);
                if (stopped)
                    return;
                const event = (0, cue_types_1.createCueEvent)('github.issue', triggerName, {
                    type: 'issue',
                    number: item.number,
                    title: item.title,
                    author: item.author?.login ?? 'unknown',
                    url: item.url,
                    body: (item.body ?? '').slice(0, 5000),
                    state: item.state?.toLowerCase() ?? 'open',
                    labels: (item.labels ?? []).map((l) => l.name).join(','),
                    assignees: (item.assignees ?? []).map((a) => a.login).join(','),
                    repo,
                    created_at: item.createdAt ?? '',
                    updated_at: updatedAt,
                    is_retrigger: true,
                    retrigger_count: state.fireCount + 1,
                    new_comments: newComments ?? [],
                });
                onEvent(event);
                (0, cue_db_1.recordGitHubRetrigger)(subscriptionId, itemKey, updatedAt);
                continue;
            }
            const event = (0, cue_types_1.createCueEvent)('github.issue', triggerName, {
                type: 'issue',
                number: item.number,
                title: item.title,
                author: item.author?.login ?? 'unknown',
                url: item.url,
                body: (item.body ?? '').slice(0, 5000),
                state: item.state?.toLowerCase() ?? 'open',
                labels: (item.labels ?? []).map((l) => l.name).join(','),
                assignees: (item.assignees ?? []).map((a) => a.login).join(','),
                repo,
                created_at: item.createdAt ?? '',
                updated_at: updatedAt,
                is_retrigger: false,
                retrigger_count: 0,
                new_comments: [],
            });
            onEvent(event);
            (0, cue_db_1.markGitHubItemSeen)(subscriptionId, itemKey, updatedAt);
        }
        if (isFirstRun) {
            onLog('info', `[CUE] "${triggerName}" seeded ${items.length} existing issue(s)`);
        }
    }
    /**
     * Fetch one page of label-add events, newest first. Projected with `--jq`
     * so the (very large) embedded issue objects never cross the pipe: a single
     * unprojected page of 100 events runs to several megabytes of bodies,
     * reactions, and user objects we would immediately discard.
     */
    async function fetchLabelEventPage(repo, page) {
        const { stdout } = await execFileAsync(ghCommand, [
            'api',
            `repos/${repo}/issues/events?per_page=${LABEL_EVENT_PAGE_SIZE}&page=${page}`,
            '--jq',
            `[.[] | select(.event == "labeled") | {
					id: .id,
					created_at: .created_at,
					label: (.label.name // ""),
					actor: (.actor.login // "unknown"),
					number: .issue.number,
					title: (.issue.title // ""),
					url: (.issue.html_url // ""),
					body: ((.issue.body // "")[0:5000]),
					state: (.issue.state // "open"),
					labels: [(.issue.labels // [])[].name],
					is_pr: (.issue.pull_request != null),
					merged: (.issue.pull_request.merged_at != null),
					author: (.issue.user.login // "unknown"),
					item_created_at: (.issue.created_at // ""),
					item_updated_at: (.issue.updated_at // "")
				}]`,
        ], { cwd: projectRoot, timeout: 30000 });
        const trimmed = stdout.trim();
        if (!trimmed)
            return [];
        try {
            const parsed = JSON.parse(trimmed);
            return Array.isArray(parsed) ? parsed : [];
        }
        catch {
            onLog('warn', `[CUE] "${triggerName}" received malformed JSON from gh api issues/events`);
            return [];
        }
    }
    /** True when this label event matches the subscription's kind + label + state filters. */
    function labelEventMatches(ev) {
        if (labelTarget === 'pr' && !ev.is_pr)
            return false;
        if (labelTarget === 'issue' && ev.is_pr)
            return false;
        if (watchedLabels.size > 0 && !watchedLabels.has((ev.label ?? '').toLowerCase()))
            return false;
        // `gh_state` is optional here (unlike the PR/issue pollers, which
        // default to "open"): a label subscription with no explicit state
        // should fire wherever the label lands.
        if (!ghState || stateFilter === 'all')
            return true;
        if (stateFilter === 'merged')
            return ev.is_pr && ev.merged;
        return (ev.state ?? '').toLowerCase() === stateFilter;
    }
    /**
     * Poll the repo-wide issue-events feed and fire for every `labeled` event
     * newer than the stored watermark.
     *
     * Paginates backwards from the newest page until it reaches an event at or
     * below the watermark, so a burst of unrelated issue activity between polls
     * cannot hide a label add inside page 1. The first run only records the
     * watermark - it never replays a repo's label history.
     */
    async function pollLabelEvents(repo) {
        const watermarkState = (0, cue_db_1.getGitHubItemState)(subscriptionId, LABEL_WATERMARK_KEY);
        const watermark = Number(watermarkState?.lastRevision ?? '');
        const isFirstRun = watermarkState?.lastRevision == null || !Number.isFinite(watermark);
        const collected = [];
        let highestId = Number.isFinite(watermark) ? watermark : 0;
        let reachedWatermark = false;
        for (let page = 1; page <= MAX_LABEL_EVENT_PAGES; page++) {
            if (stopped)
                return;
            const events = await fetchLabelEventPage(repo, page);
            for (const ev of events) {
                if (typeof ev.id !== 'number')
                    continue;
                if (ev.id > highestId)
                    highestId = ev.id;
                if (!isFirstRun && ev.id > watermark)
                    collected.push(ev);
            }
            // The first page alone establishes the watermark on a first run, and
            // a page that isn't full is the end of the feed either way.
            if (isFirstRun || events.length === 0) {
                reachedWatermark = true;
                break;
            }
            // `events` is the LABEL subset of the page, so an empty array does
            // not mean the page was empty. Stop only once a returned label event
            // sits at or below the watermark, which proves we crossed it.
            if (events.some((ev) => ev.id <= watermark)) {
                reachedWatermark = true;
                break;
            }
        }
        if (!reachedWatermark) {
            onLog('warn', `[CUE] "${triggerName}" scanned ${MAX_LABEL_EVENT_PAGES} pages of GitHub events without reaching its last-seen point - some label events may have been skipped. Lower poll_minutes to keep up.`);
        }
        if (isFirstRun) {
            (0, cue_db_1.setGitHubItemRevision)(subscriptionId, LABEL_WATERMARK_KEY, String(highestId));
            onLog('info', `[CUE] "${triggerName}" seeded GitHub label watermark at event ${highestId}`);
            return;
        }
        // Oldest first so a batch of label adds reaches the agent in the order
        // a human applied them.
        collected.sort((a, b) => a.id - b.id);
        for (const ev of collected) {
            if (stopped)
                return;
            if (!labelEventMatches(ev))
                continue;
            const event = (0, cue_types_1.createCueEvent)('github.label', triggerName, {
                type: ev.is_pr ? 'pull_request' : 'issue',
                label: ev.label,
                label_actor: ev.actor,
                labeled_at: ev.created_at,
                number: ev.number,
                title: ev.title,
                author: ev.author,
                url: ev.url,
                body: ev.body ?? '',
                state: ev.is_pr && ev.merged ? 'merged' : (ev.state ?? 'open'),
                labels: (ev.labels ?? []).join(','),
                repo,
                created_at: ev.item_created_at ?? '',
                updated_at: ev.item_updated_at ?? '',
                is_retrigger: false,
                retrigger_count: 0,
                new_comments: [],
            });
            onEvent(event);
        }
        // Advance past everything scanned, matched or not: an event filtered out
        // by kind/label must not be re-examined forever.
        if (highestId > watermark) {
            (0, cue_db_1.setGitHubItemRevision)(subscriptionId, LABEL_WATERMARK_KEY, String(highestId));
        }
    }
    async function doPoll() {
        if (stopped)
            return;
        // Visibility-aware pause: skip the gh CLI fetch when inactive. The
        // scheduleNextPoll loop keeps running so we resume cleanly when the
        // app becomes visible again.
        if (!isActive())
            return;
        if (!(0, cue_db_1.isCueDbReady)()) {
            onLog('warn', `[CUE] Cue database not ready - skipping GitHub poll for "${triggerName}"`);
            return;
        }
        try {
            if (!(await resolveGh()))
                return;
            const repo = await resolveRepo();
            if (!repo)
                return;
            if (eventType === 'github.pull_request') {
                await pollPRs(repo);
            }
            else if (eventType === 'github.label') {
                await pollLabelEvents(repo);
            }
            else {
                await pollIssues(repo);
            }
            // Success - reset backoff to baseline.
            currentPollMs = basePollMs;
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            if (isGitHubRateLimitError(err)) {
                // Exponential backoff capped at the max. Sentry is NOT called for
                // rate limits - they are expected operational conditions.
                currentPollMs = Math.min(currentPollMs * 2, exports.GITHUB_RATE_LIMIT_MAX_BACKOFF_MS);
                const backoffMin = Math.round(currentPollMs / 60000);
                const payload = {
                    type: 'rateLimitBackoff',
                    triggerName,
                    backoffMs: currentPollMs,
                };
                onLog('warn', `[CUE] "${triggerName}" rate-limited by GitHub - backing off to ${backoffMin}m`, payload);
            }
            else if (isGitHubConnectivityError(err)) {
                onLog('warn', `[CUE] GitHub poll skipped for "${triggerName}" because GitHub is unreachable: ${message}`);
            }
            else if ((0, ghErrors_1.isGitHubAuthError)(err)) {
                // Actionable by the user and only by the user, so say what to do
                // instead of filing a crash report on every tick (MAESTRO-KE).
                onLog('warn', `[CUE] GitHub poll skipped for "${triggerName}" - the GitHub CLI is not authenticated. Run \`gh auth login\` to reconnect: ${message}`);
            }
            else {
                // Emit typed payload so the metric interceptor bumps the
                // githubPollErrors counter; the engine narrows on `type` rather
                // than log level.
                const payload = { type: 'githubPollError', triggerName };
                onLog('error', `[CUE] GitHub poll error for "${triggerName}": ${message}`, payload);
                void (0, sentry_1.captureException)(err, { operation: 'cue:github:doPoll', triggerName });
            }
            // If the first poll ever fails, place a seed marker so the next successful
            // poll doesn't treat ALL existing items as new (which would swallow items
            // created during the outage by seeding them as "already seen")
            if (!firstPollAttempted) {
                try {
                    (0, cue_db_1.markGitHubItemSeen)(subscriptionId, '__seed_marker__');
                    onLog('info', `[CUE] First poll for "${triggerName}" failed - seed marker set to prevent silent event loss on recovery`);
                }
                catch (seedErr) {
                    // Non-fatal: DB may not be available. Surface to Sentry so we see
                    // when the "loss prevention" itself fails - previously silent.
                    void (0, sentry_1.captureException)(seedErr, {
                        operation: 'cue:github:seedMarker',
                        triggerName,
                        subscriptionId,
                    });
                }
            }
        }
        finally {
            firstPollAttempted = true;
        }
    }
    /**
     * Self-rescheduling poll loop. Reads `currentPollMs` fresh at each tick so
     * exponential backoff updates take effect immediately. Replaces the prior
     * setInterval-based loop, which could not honor a growing delay.
     */
    function scheduleNextPoll() {
        if (stopped)
            return;
        pollTimer = setTimeout(async () => {
            // Guard the loop: if doPoll throws (it shouldn't - it has its own
            // try/catch - but an unexpected rethrow would silently end the
            // schedule). try/finally here keeps the loop alive regardless.
            try {
                await doPoll();
            }
            catch (err) {
                onLog('error', `[CUE] Unexpected error in poll loop for "${triggerName}": ${err instanceof Error ? err.message : String(err)}`);
                void (0, sentry_1.captureException)(err, { operation: 'cue:github:pollLoop', triggerName });
            }
            finally {
                scheduleNextPoll();
            }
        }, currentPollMs);
    }
    // Initial poll after 2-second delay, then enter the rescheduling loop.
    initialTimeout = setTimeout(() => {
        if (stopped)
            return;
        doPoll()
            .then(() => {
            if (stopped)
                return;
            scheduleNextPoll();
        })
            .catch((err) => {
            onLog('error', `[CUE] Unexpected error in initial poll for "${triggerName}": ${err instanceof Error ? err.message : String(err)}`);
            void (0, sentry_1.captureException)(err, { operation: 'cue:github:initialPoll', triggerName });
            if (!stopped)
                scheduleNextPoll();
        });
    }, 2000);
    // Periodic prune every 24 hours (30-day retention)
    pruneInterval = setInterval(() => {
        if (!(0, cue_db_1.isCueDbReady)())
            return;
        (0, cue_db_1.pruneGitHubSeen)(30 * 24 * 60 * 60 * 1000);
        // Same retention as the seen-set above: both are per-item poll dedup
        // state, so an item aging out of one must age out of the other or a
        // rediscovered issue would be re-fired while still silently blocked.
        (0, cue_db_1.pruneSusFactorBlocks)(30 * 24 * 60 * 60 * 1000);
    }, 24 * 60 * 60 * 1000);
    // Expose pollNow so the engine can request an immediate poll (e.g. on
    // system wake) without waiting for the next scheduled tick. Errors are
    // logged but not rethrown - pollNow is fire-and-forget by contract.
    config.onReady?.({
        pollNow: () => {
            if (stopped)
                return;
            void doPoll().catch((err) => {
                const message = err instanceof Error ? err.message : String(err);
                onLog('error', `[CUE] pollNow failed for "${triggerName}": ${message}`);
                void (0, sentry_1.captureException)(err, { operation: 'cue:github:pollNow', triggerName });
            });
        },
    });
    // Cleanup function
    return () => {
        stopped = true;
        if (initialTimeout) {
            clearTimeout(initialTimeout);
            initialTimeout = null;
        }
        if (pollTimer) {
            clearTimeout(pollTimer);
            pollTimer = null;
        }
        if (pruneInterval) {
            clearInterval(pruneInterval);
            pruneInterval = null;
        }
    };
}
