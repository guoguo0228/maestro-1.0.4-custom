"use strict";
/**
 * Director's Notes IPC Handlers
 *
 * Provides IPC handlers for the Director's Notes feature:
 * - Unified history aggregation across all sessions
 * - AI synopsis generation via batch-mode agent (groomContext)
 *
 * Synopsis generation passes history file paths to the agent rather than
 * embedding data inline, allowing the agent to read files directly and
 * drill into fullResponse details as needed.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerDirectorNotesHandlers = registerDirectorNotesHandlers;
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const safe_send_1 = require("../../utils/safe-send");
const history_1 = require("../../../shared/history");
const history_manager_1 = require("../../history-manager");
const stores_1 = require("../../stores");
const ipcHandler_1 = require("../../utils/ipcHandler");
const context_groomer_1 = require("../../utils/context-groomer");
const director_notes_prompt_1 = require("../../utils/director-notes-prompt");
const director_notes_provider_1 = require("../../utils/director-notes-provider");
const prompt_manager_1 = require("../../prompt-manager");
const directorNotesNarrative_1 = require("../../../shared/directorNotesNarrative");
const history_bucket_cache_1 = require("../../utils/history-bucket-cache");
const history_bucket_builder_1 = require("../../utils/history-bucket-builder");
const cue_history_merge_1 = require("../../utils/cue-history-merge");
const director_notes_shared_history_1 = require("../../utils/director-notes-shared-history");
/** Corpus with no foreign-host contribution - the all-local case. */
const NO_SHARED_HISTORY = { entries: [], hosts: [], scopeCount: 0 };
const LOG_CONTEXT = '[DirectorNotes]';
/** Whether an entry's type passes the given filter. */
function entryPassesFilter(type, filter) {
    if (filter == null)
        return true;
    if (Array.isArray(filter))
        return filter.includes(type);
    return type === filter;
}
// Helper to create handler options with consistent context
const handlerOpts = (operation) => ({
    context: LOG_CONTEXT,
    operation,
});
/**
 * The user's per-agent entry cap (`maxLogBuffer`).
 *
 * Every Director's Notes read is bounded by this one number: it is what the
 * history file is trimmed to, so it is also how many Cue rows are worth
 * fetching for an agent and the count at which an agent reads as full. A
 * second, fixed cap here made an agent look truncated at 10,000 entries on a
 * machine configured to keep 25,000.
 */
function historyEntryLimit() {
    return (0, history_1.resolveHistoryEntryLimit)((0, stores_1.getSettingsStore)().get('maxLogBuffer'));
}
/**
 * Fold `cue_events` runs into the corpus, one agent at a time.
 *
 * Cue stopped writing to the agent's history file in CUE-HISTORY-02, so without
 * this every Director's Notes surface - the list, the CUE pill, the stats
 * header, Rich Mode - would report zero Cue activity on a fleet doing thousands
 * of runs a day.
 *
 * Two wrinkles the History panel's version also has to handle:
 *
 * - Runs recorded BEFORE the writes were removed are still in the JSONL file
 *   and stay there (past the Cue retention window they are the only record), so
 *   a DB row the file already carries is dropped rather than rendered twice.
 * - An agent whose only activity is Cue has no history file at all, so it is
 *   absent from `listSessionsWithHistory()` and has to be added here.
 */
function foldCueRunsIntoCorpus(corpus, cue) {
    const scopes = (0, cue_history_merge_1.cueScopeAgentsFromRecords)(readSessionRecords());
    // An agent deleted from the Left Bar keeps its history file, so the corpus
    // can name agents the store no longer does. Keep their runs in scope.
    const known = new Set(scopes.map((scope) => scope.id));
    for (const agent of corpus) {
        if (known.has(agent.sourceSessionId))
            continue;
        scopes.push({ id: agent.sourceSessionId, name: agent.agentName });
    }
    const limit = historyEntryLimit();
    const byId = new Map(corpus.map((agent) => [agent.sourceSessionId, agent]));
    for (const scope of scopes) {
        const rows = (0, cue_history_merge_1.readCueEntries)(cue.query, [scope], {
            since: cue.since,
            limit,
        });
        if (rows.length === 0)
            continue;
        const existing = byId.get(scope.id);
        if (existing) {
            existing.entries = (0, cue_history_merge_1.mergeEntriesById)(existing.entries, (0, cue_history_merge_1.dropCueRowsAlreadyInJsonl)(existing.entries, rows));
            continue;
        }
        const agent = {
            sourceSessionId: scope.id,
            agentName: scope.name,
            entries: (0, cue_history_merge_1.mergeEntriesById)([], rows),
            // The row cap, not file retention, is what could have trimmed this
            // one - but the effect on the count is the same: it is a floor.
            canBeTruncated: rows.length >= limit,
        };
        byId.set(scope.id, agent);
        corpus.push(agent);
    }
    return corpus;
}
/**
 * Load every agent's history - local JSONL store, Cue runs from `cue_events`,
 * plus foreign-host shared entries.
 *
 * `shared` is passed in rather than fetched here so callers that can prove
 * there is nothing shared (or that must not pay for an SSH round trip) can hand
 * over an empty collection.
 */
async function loadUnifiedCorpus(historyManager, sessionNameMap, shared, cue = {}) {
    const sessionIds = await historyManager.listSessionsWithHistory();
    // Parallel reads - independent files.
    const sessionEntries = await Promise.all(sessionIds.map((sid) => historyManager.getEntries(sid)));
    let corpus = sessionIds.map((sid, i) => ({
        sourceSessionId: sid,
        agentName: sessionNameMap.get(sid),
        entries: sessionEntries[i],
        canBeTruncated: true,
    }));
    if (cue.query)
        corpus = foldCueRunsIntoCorpus(corpus, cue);
    if (shared.entries.length === 0)
        return corpus;
    // A run we already hold locally can also appear in a peer's mirror; entry
    // ids are stable across hosts, so they settle it.
    const localIds = new Set();
    for (const agent of corpus) {
        for (const entry of agent.entries)
            localIds.add(entry.id);
    }
    const foreignByAgent = new Map();
    for (const entry of shared.entries) {
        if (localIds.has(entry.id))
            continue;
        const key = (0, director_notes_shared_history_1.sharedEntryAgentKey)(entry);
        let agent = foreignByAgent.get(key);
        if (!agent) {
            agent = {
                sourceSessionId: key,
                agentName: (0, director_notes_shared_history_1.sharedEntryAgentName)(entry),
                entries: [],
                canBeTruncated: false,
            };
            foreignByAgent.set(key, agent);
        }
        agent.entries.push(entry);
    }
    return [...corpus, ...foreignByAgent.values()];
}
/**
 * Count distinct agents and provider sessions across the corpus.
 * Cheap (no bucketing) but unavoidable on a bucket-cache hit, because the
 * cache schema only stores per-type counts.
 */
function countAgentsAndSessions(corpus) {
    let agentCount = 0;
    const providerSessionSet = new Set();
    for (const agent of corpus) {
        if (agent.entries.length === 0)
            continue;
        agentCount++;
        for (const e of agent.entries) {
            if (e.agentSessionId)
                providerSessionSet.add(e.agentSessionId);
        }
    }
    return { agentCount, sessionCount: providerSessionSet.size };
}
/**
 * Every session record in the store, loosely typed.
 *
 * Both the display-name map and the Cue scope read the same list: an agent's
 * name and its directory live here and nowhere else, and a `cue_events` row
 * knows neither.
 */
function readSessionRecords() {
    const stored = (0, stores_1.getSessionsStore)().get('sessions', []);
    return stored.filter((s) => typeof s === 'object' && s !== null);
}
/**
 * Build a map of Maestro session ID -> session name from the sessions store.
 * Used to resolve the display name shown in the left bar for each session.
 */
function buildSessionNameMap() {
    const map = new Map();
    for (const record of readSessionRecords()) {
        const id = (0, cue_history_merge_1.sessionField)(record, 'id');
        const name = (0, cue_history_merge_1.sessionField)(record, 'name');
        if (id && name)
            map.set(id, name);
    }
    return map;
}
/**
 * Read the conductor's Ideal End State from settings, or '' when unset.
 *
 * Read at generation time rather than passed in from the renderer so the
 * web/CLI synopsis paths - which have no renderer to read settings for them -
 * get the same behavior from the same source.
 */
function getConfiguredIdealEndState() {
    const settingsStore = (0, stores_1.getSettingsStore)();
    const dn = (settingsStore.get('directorNotesSettings') ?? {});
    return typeof dn.idealEndState === 'string' ? dn.idealEndState : '';
}
/**
 * Register all Director's Notes IPC handlers.
 *
 * These handlers provide:
 * - Unified history aggregation across all sessions
 * - AI synopsis generation via batch-mode agent
 */
function registerDirectorNotesHandlers(deps) {
    const { getProcessManager, getAgentDetector, agentConfigsStore, getMainWindow } = deps;
    const safeSend = (0, safe_send_1.createSafeSend)(getMainWindow);
    const historyManager = (0, history_manager_1.getHistoryManager)();
    /** Cue read options for a corpus load bounded by `cutoffTime` (0 = all time). */
    const cueSince = (cutoffTime) => ({
        query: deps.getCueHistoryEntries,
        since: cutoffTime > 0 ? cutoffTime : undefined,
    });
    // Aggregate history from all sessions with pagination support
    electron_1.ipcMain.handle('director-notes:getUnifiedHistory', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getUnifiedHistory'), async (options) => {
        const { lookbackDays, filter, limit, offset, graphBucketCount } = options;
        const now = Date.now();
        // lookbackDays <= 0 means "all time" - no cutoff
        const cutoffTime = lookbackDays > 0 ? now - lookbackDays * 24 * 60 * 60 * 1000 : 0;
        // Local history plus anything a peer Maestro mirrored into the
        // shared project files. Names come from the left bar for local
        // agents, host-qualified for foreign ones.
        const corpus = await loadUnifiedCorpus(historyManager, buildSessionNameMap(), await (0, director_notes_shared_history_1.collectSharedHistoryEntries)(), cueSince(cutoffTime));
        // Collect all entries within time range (unfiltered by type for stats)
        const allEntries = [];
        const agentsWithEntries = new Set(); // track agents that have qualifying entries
        const uniqueAgentSessions = new Set(); // track unique provider sessions
        let autoCount = 0;
        let userCount = 0;
        let cueCount = 0;
        let agentEntryCount = 0;
        // Pre-compute graph bucketing parameters if requested
        // For "all time" (cutoffTime=0), we do a two-pass: first find earliest, then bucket
        let graphBuckets;
        let bucketStartTime = cutoffTime > 0 ? cutoffTime : 0;
        const bucketEndTime = now;
        const bucketCount = graphBucketCount || 0;
        let msPerBucket = 0;
        let earliestTimestamp = Infinity;
        if (bucketCount > 0 && cutoffTime > 0) {
            msPerBucket = (bucketEndTime - bucketStartTime) / bucketCount;
            graphBuckets = Array.from({ length: bucketCount }, () => ({
                auto: 0,
                user: 0,
                cue: 0,
                agent: 0,
            }));
        }
        for (const agent of corpus) {
            for (const entry of agent.entries) {
                if (cutoffTime > 0 && entry.timestamp < cutoffTime)
                    continue;
                // Track stats from all entries (before type filter)
                agentsWithEntries.add(agent.sourceSessionId);
                if (entry.type === 'AUTO')
                    autoCount++;
                else if (entry.type === 'USER')
                    userCount++;
                else if (entry.type === 'CUE')
                    cueCount++;
                else if (entry.type === 'AGENT')
                    agentEntryCount++;
                if (entry.agentSessionId)
                    uniqueAgentSessions.add(entry.agentSessionId);
                // Track earliest for "all time" bucketing
                if (bucketCount > 0 && cutoffTime === 0 && entry.timestamp < earliestTimestamp) {
                    earliestTimestamp = entry.timestamp;
                }
                // Bucket for graph (fixed-window mode, not "all time")
                if (graphBuckets && msPerBucket > 0) {
                    const idx = Math.min(bucketCount - 1, Math.floor((entry.timestamp - bucketStartTime) / msPerBucket));
                    if (idx >= 0 && idx < bucketCount) {
                        if (entry.type === 'AUTO')
                            graphBuckets[idx].auto++;
                        else if (entry.type === 'USER')
                            graphBuckets[idx].user++;
                        else if (entry.type === 'CUE')
                            graphBuckets[idx].cue++;
                        else if (entry.type === 'AGENT')
                            graphBuckets[idx].agent++;
                    }
                }
                // Apply type filter for the result set
                if (!entryPassesFilter(entry.type, filter ?? null))
                    continue;
                allEntries.push({
                    ...entry,
                    sourceSessionId: agent.sourceSessionId,
                    agentName: agent.agentName,
                });
            }
        }
        // For "all time" mode, do a second pass to bucket now that we know the earliest timestamp
        if (bucketCount > 0 && cutoffTime === 0) {
            if (earliestTimestamp === Infinity)
                earliestTimestamp = now - 24 * 60 * 60 * 1000;
            bucketStartTime = earliestTimestamp;
            msPerBucket = (bucketEndTime - bucketStartTime) / bucketCount;
            graphBuckets = Array.from({ length: bucketCount }, () => ({
                auto: 0,
                user: 0,
                cue: 0,
                agent: 0,
            }));
            if (msPerBucket > 0) {
                for (const entry of allEntries) {
                    const idx = Math.min(bucketCount - 1, Math.floor((entry.timestamp - bucketStartTime) / msPerBucket));
                    if (idx >= 0 && idx < bucketCount) {
                        if (entry.type === 'AUTO')
                            graphBuckets[idx].auto++;
                        else if (entry.type === 'USER')
                            graphBuckets[idx].user++;
                        else if (entry.type === 'CUE')
                            graphBuckets[idx].cue++;
                        else if (entry.type === 'AGENT')
                            graphBuckets[idx].agent++;
                    }
                }
            }
        }
        // Sort by timestamp (newest first)
        allEntries.sort((a, b) => b.timestamp - a.timestamp);
        // Apply pagination
        const result = (0, history_1.paginateEntries)(allEntries, { limit, offset });
        // Build stats from unfiltered data
        const stats = {
            agentCount: agentsWithEntries.size,
            sessionCount: uniqueAgentSessions.size,
            autoCount,
            userCount,
            cueCount,
            agentEntryCount,
            totalCount: autoCount + userCount + cueCount + agentEntryCount,
        };
        logger_1.logger.debug(`Unified history: ${result.entries.length}/${result.total} entries from ${corpus.length} sessions (offset=${result.offset}, hasMore=${result.hasMore})`, LOG_CONTEXT);
        return { ...result, stats, graphBuckets };
    }));
    // Graph data aggregated across every session with history. Cached on
    // disk keyed by (bucketCount, lookbackHours, composite mtime+size of
    // all source files). Each lookback window the user picks gets its own
    // cached aggregate; any source-file change invalidates them all.
    electron_1.ipcMain.handle('director-notes:getGraphData', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getGraphData'), async (bucketCount, lookbackHours) => {
        const safeBucketCount = Math.max(1, bucketCount | 0);
        const lookbackMs = lookbackHours !== null && lookbackHours > 0 ? lookbackHours * 60 * 60 * 1000 : null;
        // One `now` for the whole call, so the window the Cue query is asked
        // for is exactly the window the aggregate buckets.
        const now = Date.now();
        const cueSinceMs = lookbackMs !== null ? now - lookbackMs : undefined;
        const sessionIds = await historyManager.listSessionsWithHistory();
        const filePathsRaw = await Promise.all(sessionIds.map((sid) => historyManager.getHistoryFilePath(sid)));
        const filePaths = filePathsRaw.filter((p) => Boolean(p));
        const cache = (0, history_bucket_cache_1.getHistoryBucketCache)();
        const lookbackKey = lookbackHours === null ? 'all' : String(lookbackHours);
        const cacheKey = `unified:bc=${safeBucketCount}:lb=${lookbackKey}`;
        // The JSONL half of the key stopped moving for Cue when those writes
        // were removed, so the database contributes its own change-detector or
        // the CUE bars freeze at whatever was first computed.
        const fp = `${(0, history_bucket_cache_1.multiFileFingerprint)(filePaths)}|cue=${(0, cue_history_merge_1.readCueGraphFingerprint)(deps.getCueHistoryFingerprint)}`;
        // The fingerprint covers LOCAL history files only, so a cached
        // aggregate cannot see foreign-host entries. Skip the cache
        // whenever shared history could contribute - the probe is a
        // directory listing, not a network call, so an all-local setup
        // still takes the cached path. Mirrors `history:getGraphData`.
        const mayHaveSharedHistory = (0, director_notes_shared_history_1.hasSharedHistorySources)();
        // Stats need session/agent counts that aren't part of the bucket
        // aggregate. Compute them once per cache miss; on hit, derive
        // what we can from the cached aggregate and re-walk only when
        // stats are stale (rare - they invalidate with the buckets).
        const hit = mayHaveSharedHistory ? null : await cache.get(cacheKey, fp);
        if (hit) {
            // agent/session counts aren't in the cache schema - re-walk
            // once. Cheap relative to bucketing.
            const { agentCount, sessionCount } = countAgentsAndSessions(await loadUnifiedCorpus(historyManager, buildSessionNameMap(), NO_SHARED_HISTORY));
            return {
                buckets: hit.buckets,
                bucketCount: hit.bucketCount,
                earliestTimestamp: hit.earliestTimestamp,
                latestTimestamp: hit.latestTimestamp,
                totalCount: hit.totalCount,
                autoCount: hit.autoCount,
                userCount: hit.userCount,
                cueCount: hit.cueCount,
                agentCount: hit.agentCount,
                hostCounts: hit.hostCounts,
                cached: true,
                stats: {
                    agentCount,
                    sessionCount,
                    autoCount: hit.autoCount,
                    userCount: hit.userCount,
                    cueCount: hit.cueCount,
                    agentEntryCount: hit.agentCount,
                    totalCount: hit.autoCount + hit.userCount + hit.cueCount + hit.agentCount,
                },
            };
        }
        const corpus = await loadUnifiedCorpus(historyManager, buildSessionNameMap(), mayHaveSharedHistory ? await (0, director_notes_shared_history_1.collectSharedHistoryEntries)() : NO_SHARED_HISTORY);
        const allEntries = corpus.flatMap((agent) => agent.entries);
        const { agentCount, sessionCount } = countAgentsAndSessions(corpus);
        // Counts, not rows: this graph spans every agent, and an all-time read
        // would otherwise drag every run's stored output through memory just to
        // increment a bar. The corpus above is deliberately loaded WITHOUT Cue
        // rows for the same reason - which does mean `agentCount` misses an
        // agent whose only activity is Cue, unlike `getUnifiedHistory`'s stats.
        const agg = (0, history_bucket_builder_1.buildBucketAggregate)(allEntries, safeBucketCount, {
            lookbackMs,
            endTime: now,
            cueCounts: (0, cue_history_merge_1.readCueGraphBuckets)(deps.getCueHistoryBuckets, { since: cueSinceMs }),
        });
        // Fire-and-forget the disk write - the renderer doesn't need to
        // wait for it; the in-memory cache layer was already updated.
        // Skipped when shared history is in play: the fingerprint would
        // claim local files alone produced this aggregate, poisoning the
        // cache for the next all-local read.
        if (!mayHaveSharedHistory) {
            void cache.set({
                version: history_bucket_cache_1.HISTORY_BUCKET_CACHE_VERSION,
                cacheKey,
                sourceFingerprint: fp,
                bucketCount: safeBucketCount,
                buckets: agg.buckets,
                earliestTimestamp: agg.earliestTimestamp,
                latestTimestamp: agg.latestTimestamp,
                totalCount: agg.totalCount,
                autoCount: agg.autoCount,
                userCount: agg.userCount,
                cueCount: agg.cueCount,
                agentCount: agg.agentCount,
                hostCounts: agg.hostCounts,
                computedAt: Date.now(),
            });
        }
        return {
            buckets: agg.buckets,
            bucketCount: safeBucketCount,
            earliestTimestamp: agg.earliestTimestamp,
            latestTimestamp: agg.latestTimestamp,
            totalCount: agg.totalCount,
            autoCount: agg.autoCount,
            userCount: agg.userCount,
            cueCount: agg.cueCount,
            agentCount: agg.agentCount,
            hostCounts: agg.hostCounts,
            cached: false,
            stats: {
                agentCount,
                sessionCount,
                autoCount: agg.autoCount,
                userCount: agg.userCount,
                cueCount: agg.cueCount,
                agentEntryCount: agg.agentCount,
                totalCount: agg.autoCount + agg.userCount + agg.cueCount + agg.agentCount,
            },
        };
    }));
    // Find the offset (in newest-first sorted order) of the first unified
    // entry whose timestamp is <= the given timestamp. Used by the activity
    // graph's click handler to jump the paginated list to a bucket the user
    // hasn't scrolled into yet.
    electron_1.ipcMain.handle('director-notes:getOffsetForTimestamp', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getOffsetForTimestamp'), async (timestamp, options) => {
        const lookback = options?.lookbackDays ?? 0;
        const filter = options?.filter ?? null;
        const cutoff = lookback > 0 ? Date.now() - lookback * 24 * 60 * 60 * 1000 : 0;
        // Must aggregate exactly what `getUnifiedHistory` does, shared
        // entries included - this offset indexes into that list, so a
        // narrower corpus here scrolls the user to the wrong row.
        const corpus = await loadUnifiedCorpus(historyManager, buildSessionNameMap(), await (0, director_notes_shared_history_1.collectSharedHistoryEntries)(), cueSince(cutoff));
        const all = [];
        for (const agent of corpus) {
            for (const e of agent.entries) {
                if (cutoff > 0 && e.timestamp < cutoff)
                    continue;
                if (!entryPassesFilter(e.type, filter))
                    continue;
                all.push(e);
            }
        }
        all.sort((a, b) => b.timestamp - a.timestamp);
        let offset = 0;
        for (const entry of all) {
            if (entry.timestamp <= timestamp)
                return offset;
            offset++;
        }
        return Math.max(0, all.length - 1);
    }));
    // Deterministic Rich Mode stats: every number the Rich widgets render is
    // computed here over the raw history entries, never inferred by the AI
    // synopsis. Mirrors getUnifiedHistory's lookback cutoff and reuses
    // buildBucketAggregate for the timeline so there is a single bucketer.
    electron_1.ipcMain.handle('director-notes:getRichOverviewStats', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getRichOverviewStats'), async (options) => {
        const { lookbackDays } = options;
        const bucketCount = Math.max(1, (options.bucketCount ?? 24) | 0);
        const now = Date.now();
        // lookbackDays <= 0 means "all time" - no cutoff (matches getUnifiedHistory).
        const cutoffTime = lookbackDays > 0 ? now - lookbackDays * 24 * 60 * 60 * 1000 : 0;
        const lookbackMs = lookbackDays > 0 ? lookbackDays * 24 * 60 * 60 * 1000 : null;
        const corpus = await loadUnifiedCorpus(historyManager, buildSessionNameMap(), await (0, director_notes_shared_history_1.collectSharedHistoryEntries)(), cueSince(cutoffTime));
        const windowEntries = [];
        const agentSet = new Set();
        const providerSessionSet = new Set();
        let autoCount = 0;
        let userCount = 0;
        let cueCount = 0;
        let agentEntryCount = 0;
        let successCount = 0;
        let failureCount = 0;
        let totalElapsedMs = 0;
        let elapsedSampleCount = 0;
        const perAgentMap = new Map();
        const entryLimit = historyEntryLimit();
        for (const agent of corpus) {
            const sid = agent.sourceSessionId;
            const entries = agent.entries;
            for (const entry of entries) {
                if (cutoffTime > 0 && entry.timestamp < cutoffTime)
                    continue;
                windowEntries.push(entry);
                agentSet.add(sid);
                if (entry.agentSessionId)
                    providerSessionSet.add(entry.agentSessionId);
                if (entry.type === 'AUTO')
                    autoCount++;
                else if (entry.type === 'USER')
                    userCount++;
                else if (entry.type === 'CUE')
                    cueCount++;
                else if (entry.type === 'AGENT')
                    agentEntryCount++;
                // Only explicit booleans count; a missing success is neither.
                if (entry.success === true)
                    successCount++;
                else if (entry.success === false)
                    failureCount++;
                if (typeof entry.elapsedTimeMs === 'number') {
                    totalElapsedMs += entry.elapsedTimeMs;
                    elapsedSampleCount++;
                }
                let agentStat = perAgentMap.get(sid);
                if (!agentStat) {
                    agentStat = {
                        sessionId: sid,
                        agentName: agent.agentName ?? sid,
                        entryCount: 0,
                        successCount: 0,
                        failureCount: 0,
                        truncated: false,
                    };
                    perAgentMap.set(sid, agentStat);
                }
                agentStat.entryCount++;
                if (entry.success === true)
                    agentStat.successCount++;
                else if (entry.success === false)
                    agentStat.failureCount++;
            }
            // Retention already evicted this agent's older runs if the file is
            // full AND its oldest survivor is still inside the window - nothing
            // was dropped by the cutoff, so the cap is what bounded the count.
            // A file at the cap whose tail predates the window is fine: the
            // window did the trimming and the number is exact.
            const agentStat = agent.canBeTruncated ? perAgentMap.get(sid) : undefined;
            if (agentStat && entries.length >= entryLimit) {
                const oldest = entries.reduce((min, e) => Math.min(min, e.timestamp), Number.POSITIVE_INFINITY);
                if (oldest >= cutoffTime)
                    agentStat.truncated = true;
            }
        }
        // Reuse the shared bucketer for the timeline; derive each bucket's
        // startTime from the aggregate window endpoints. With lookbackMs set,
        // the window is [now - lookbackMs, now]; for "all time" it spans the
        // entries' [earliest, latest].
        const agg = (0, history_bucket_builder_1.buildBucketAggregate)(windowEntries, bucketCount, {
            lookbackMs,
            endTime: now,
        });
        const bucketSpan = (agg.latestTimestamp - agg.earliestTimestamp) / bucketCount;
        const timelineBuckets = agg.buckets.map((b, i) => ({
            startTime: Math.round(agg.earliestTimestamp + i * bucketSpan),
            auto: b.auto,
            user: b.user,
            cue: b.cue,
            agent: b.agent,
        }));
        const perAgent = Array.from(perAgentMap.values()).sort((a, b) => b.entryCount - a.entryCount);
        const outcomeTotal = successCount + failureCount;
        const successRate = outcomeTotal > 0 ? successCount / outcomeTotal : 0;
        const avgElapsedMs = elapsedSampleCount > 0 ? totalElapsedMs / elapsedSampleCount : 0;
        logger_1.logger.debug(`Rich overview stats: ${windowEntries.length} entries across ${agentSet.size} agents (lookback=${lookbackDays}d)`, LOG_CONTEXT);
        return {
            totalEntries: windowEntries.length,
            agentCount: agentSet.size,
            sessionCount: providerSessionSet.size,
            autoCount,
            userCount,
            cueCount,
            agentEntryCount,
            successCount,
            failureCount,
            successRate,
            totalElapsedMs,
            avgElapsedMs,
            timelineBuckets,
            perAgent,
            lookbackDays,
            generatedAt: now,
        };
    }));
    // Generate AI synopsis via batch-mode agent
    electron_1.ipcMain.handle('director-notes:generateSynopsis', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('generateSynopsis'), async (options) => {
        logger_1.logger.info(`Synopsis generation requested for ${options.lookbackDays} days via ${options.provider}`, LOG_CONTEXT);
        const processManager = (0, ipcHandler_1.requireDependency)(getProcessManager, 'Process manager');
        const agentDetector = (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector');
        // Resolve 'auto' to a concrete agent and verify it is available.
        const resolved = await (0, director_notes_provider_1.resolveSynopsisProvider)(options.provider, agentDetector);
        if ('error' in resolved) {
            return { success: false, synopsis: '', error: resolved.error };
        }
        const provider = resolved.provider;
        if (resolved.auto) {
            logger_1.logger.info(`Auto-selected synopsis provider: ${provider}`, LOG_CONTEXT);
        }
        // Build the synopsis prompt: a manifest of history file paths scoped
        // to the lookback window so the agent only reads files it needs.
        const cutoffTime = options.lookbackDays > 0 ? Date.now() - options.lookbackDays * 24 * 60 * 60 * 1000 : 0;
        const { prompt, agentCount, entryCount } = await (0, director_notes_prompt_1.buildDirectorNotesSynopsisPrompt)({
            historyManager,
            sessionNameMap: buildSessionNameMap(),
            lookbackDays: options.lookbackDays,
            basePrompt: (0, prompt_manager_1.getPrompt)('director-notes'),
            idealEndState: getConfiguredIdealEndState(),
            sharedHistoryFile: await (0, director_notes_shared_history_1.prepareSharedHistoryForSynopsis)(cutoffTime),
        });
        if (!prompt) {
            return {
                success: true,
                synopsis: `# Director's Notes\n\n*Generated for the past ${options.lookbackDays} days*\n\nNo history files found.`,
                generatedAt: Date.now(),
                stats: { agentCount: 0, entryCount: 0, durationMs: 0 },
            };
        }
        logger_1.logger.info(`Generating synopsis from ${agentCount} session files`, LOG_CONTEXT, {
            promptLength: prompt.length,
            sessionCount: agentCount,
        });
        try {
            // Look up agent-level config values for override resolution
            const allConfigs = agentConfigsStore.get('configs', {});
            const dnAgentConfigValues = allConfigs[provider] || {};
            // Send progress updates to the renderer and web-desktop bridge clients
            const sendProgress = (update) => {
                safeSend('director-notes:synopsisProgress', update);
            };
            // Intentionally local: the synopsis prompt is a manifest of history
            // file paths on THIS machine, so no `sessionSshRemoteConfig` is
            // passed and groomContext spawns locally. See issue #1416 - the
            // grooming path now honors SSH when a caller does supply a config.
            const result = await (0, context_groomer_1.groomContext)({
                projectRoot: process.cwd(),
                agentType: provider,
                prompt,
                readOnlyMode: true,
                sessionCustomPath: options.customPath,
                sessionCustomArgs: options.customArgs,
                sessionCustomEnvVars: options.customEnvVars,
                agentConfigValues: dnAgentConfigValues,
                onProgress: sendProgress,
            }, processManager, agentDetector);
            const synopsis = result.response.trim();
            if (!synopsis) {
                return {
                    success: false,
                    synopsis: '',
                    error: 'Agent returned an empty response. Try again or use a different provider.',
                };
            }
            logger_1.logger.info('Synopsis generation complete', LOG_CONTEXT, {
                responseLength: synopsis.length,
                durationMs: result.durationMs,
                completionReason: result.completionReason,
            });
            // Parse the raw output into the structured narrative every reading
            // surface renders. `synopsis` stays the verbatim raw string.
            //
            // Shape decides what a failed parse MEANS. The Director's Notes prompt
            // is a user-editable setting persisted to userData, so a profile can
            // hold a prompt written against the markdown contract while this build
            // expects JSON. Prose is not a broken narrative - the agent obeyed the
            // prompt it was given - so it ships with neither field and the reading
            // surfaces render it as markdown. Only JSON-shaped output that yields
            // nothing usable is reported as an error, and even then a best-effort
            // salvage runs first: a run costs minutes, so a cut-off response should
            // still be readable.
            const parsed = (0, directorNotesNarrative_1.parseDirectorNotesNarrative)(synopsis);
            let narrativeFields;
            if (parsed.ok) {
                narrativeFields = { narrative: parsed.narrative };
            }
            else if (!(0, directorNotesNarrative_1.looksLikeStructuredOutput)(synopsis)) {
                // Not a broken narrative - prose. See the shape note above.
                logger_1.logger.info('Synopsis is prose, not a structured narrative', LOG_CONTEXT, {
                    responseLength: synopsis.length,
                });
                narrativeFields = {};
            }
            else {
                const recovered = (0, directorNotesNarrative_1.recoverDirectorNotesNarrative)(synopsis);
                logger_1.logger.warn('Synopsis narrative parse failed', LOG_CONTEXT, {
                    narrativeError: parsed.error,
                    recovered: recovered.ok,
                    lossless: recovered.ok ? recovered.lossless : undefined,
                    recoveryReason: recovered.ok ? recovered.reason : undefined,
                });
                // A lossless repair (an agent that stopped one brace short of
                // finishing, a stray line break inside a string) produced the whole
                // report. Shipping the error fields anyway put a red banner over a
                // complete document and told the user it might be missing parts.
                if (recovered.ok && recovered.lossless) {
                    narrativeFields = { narrative: recovered.narrative };
                }
                else if (recovered.ok) {
                    narrativeFields = {
                        narrative: recovered.narrative,
                        narrativeError: parsed.error,
                        narrativeRecovery: recovered.reason,
                    };
                }
                else {
                    narrativeFields = { narrativeError: parsed.error };
                }
            }
            return {
                success: true,
                synopsis,
                generatedAt: Date.now(),
                provider,
                stats: {
                    agentCount,
                    entryCount,
                    durationMs: result.durationMs,
                },
                ...narrativeFields,
            };
        }
        catch (err) {
            const errorMsg = err instanceof Error ? err.message : String(err);
            logger_1.logger.error('Synopsis generation failed', LOG_CONTEXT, { error: errorMsg });
            return {
                success: false,
                synopsis: '',
                error: `Synopsis generation failed: ${errorMsg}`,
            };
        }
    }));
}
