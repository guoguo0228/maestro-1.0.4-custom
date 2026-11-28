"use strict";
/**
 * History IPC Handlers
 *
 * These handlers provide history persistence operations using the per-session
 * HistoryManager for improved scalability and session isolation.
 *
 * Features:
 * - A per-session cap set by `maxLogBuffer` (default 10,000, up from 1,000 global)
 * - Per-session file storage in history/ directory
 * - Cross-session queries for global views
 * - Pagination support for large datasets
 * - Context integration for AI agents via history:getFilePath
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerHistoryHandlers = registerHistoryHandlers;
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const history_1 = require("../../../shared/history");
const history_manager_1 = require("../../history-manager");
const acting_user_1 = require("../../web-server/auth/acting-user");
const turn_attribution_1 = require("../../web-server/auth/turn-attribution");
const shared_history_manager_1 = require("../../shared-history-manager");
const ipcHandler_1 = require("../../utils/ipcHandler");
const sentry_1 = require("../../utils/sentry");
const history_bucket_cache_1 = require("../../utils/history-bucket-cache");
const history_bucket_builder_1 = require("../../utils/history-bucket-builder");
const cue_history_merge_1 = require("../../utils/cue-history-merge");
const LOG_CONTEXT = '[History]';
function aggregateToGraphData(agg, bucketCount, cached) {
    return {
        buckets: agg.buckets,
        bucketCount,
        earliestTimestamp: agg.earliestTimestamp,
        latestTimestamp: agg.latestTimestamp,
        totalCount: agg.totalCount,
        autoCount: agg.autoCount,
        userCount: agg.userCount,
        cueCount: agg.cueCount,
        agentCount: agg.agentCount,
        hostCounts: agg.hostCounts,
        cached,
    };
}
function cachedToGraphData(cached, fromCache) {
    return {
        buckets: cached.buckets,
        bucketCount: cached.bucketCount,
        earliestTimestamp: cached.earliestTimestamp,
        latestTimestamp: cached.latestTimestamp,
        totalCount: cached.totalCount,
        autoCount: cached.autoCount,
        userCount: cached.userCount,
        cueCount: cached.cueCount,
        agentCount: cached.agentCount,
        hostCounts: cached.hostCounts,
        cached: fromCache,
    };
}
/**
 * Which agents' Cue runs belong in a given read.
 *
 * The single-session scope is the one the History panel uses; the project and
 * global scopes walk the sessions store because an agent's directory lives
 * there, not on the `cue_events` row.
 */
function cueScopeAgents(deps, sessionId, projectPath) {
    if (!deps.getCueHistoryEntries && !deps.getCueHistoryGroups)
        return [];
    if (sessionId) {
        return [(0, cue_history_merge_1.cueScopeAgentFromRecord)(sessionId, deps.getSessionById?.(sessionId), projectPath)];
    }
    return (0, cue_history_merge_1.cueScopeAgentsFromRecords)(deps.getAllSessions?.() ?? [], projectPath);
}
/** Cue rows for the agents in scope, capped by the user's history limit. */
function readCueEntries(deps, agents, options = {}) {
    return (0, cue_history_merge_1.readCueEntries)(deps.getCueHistoryEntries, agents, {
        since: options.since,
        limit: deps.getMaxEntries?.(),
    });
}
/** Cue rows for the agents in scope, collapsed to one row per trigger. */
function readCueGroupedEntries(deps, agents, options = {}) {
    return (0, cue_history_merge_1.readCueGroupedEntries)(deps.getCueHistoryGroups, agents, {
        since: options.since,
        limit: deps.getMaxEntries?.(),
    });
}
/** The individual runs behind one collapsed group, newest first. */
function readCueGroupRuns(deps, agent, options) {
    return (0, cue_history_merge_1.readCueGroupRuns)(deps.getCueHistoryGroupRuns, agent, options);
}
/** The Cue half of one agent's activity-graph cache key. */
function readCueGraphFingerprint(deps, sessionId) {
    return (0, cue_history_merge_1.readCueGraphFingerprint)(deps.getCueHistoryFingerprint, sessionId);
}
/** Per-minute Cue run counts for one agent's activity graph. */
function readCueGraphBuckets(deps, sessionId, options = {}) {
    return (0, cue_history_merge_1.readCueGraphBuckets)(deps.getCueHistoryBuckets, {
        sessionId,
        since: options.since,
    });
}
// Helper to create handler options with consistent context
const handlerOpts = (operation) => ({
    context: LOG_CONTEXT,
    operation,
});
/**
 * Register all History-related IPC handlers.
 *
 * These handlers provide history persistence operations:
 * - Get all history entries (with optional project/session filtering and pagination)
 * - Add new history entry
 * - Clear history (all, by project, or by session)
 * - Delete individual history entry
 * - Update history entry (e.g., setting validated flag)
 * - Get history file path (for AI context integration)
 * - List sessions with history
 */
function registerHistoryHandlers(deps) {
    const historyManager = (0, history_manager_1.getHistoryManager)();
    // Get all history entries, optionally filtered by project and/or session
    // Legacy handler - returns all entries (use history:getAllPaginated for large datasets)
    electron_1.ipcMain.handle('history:getAll', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getAll'), async (projectPath, sessionId, sharedContext) => {
        const maxEntries = deps.getMaxEntries?.();
        let localEntries;
        if (sessionId) {
            // Get entries for specific session only - don't include orphaned entries
            // to prevent history bleeding across different agent sessions in the same directory
            localEntries = await historyManager.getEntries(sessionId);
            localEntries.sort((a, b) => b.timestamp - a.timestamp);
        }
        else if (projectPath) {
            localEntries = await historyManager.getEntriesByProjectPath(projectPath);
        }
        else {
            localEntries = await historyManager.getAllEntries();
        }
        // Merge shared history entries from other hosts
        let sharedEntries = [];
        try {
            if (sharedContext?.sshRemoteId && sharedContext?.remoteCwd) {
                // SSH session with syncHistory enabled: read shared files from remote host
                const sshRemote = deps.getSshRemoteById?.(sharedContext.sshRemoteId);
                if (sshRemote) {
                    sharedEntries = await (0, shared_history_manager_1.readRemoteEntriesSsh)(sharedContext.remoteCwd, sshRemote, maxEntries);
                }
            }
            else if (projectPath) {
                // Local session: read .maestro/history/ from project dir
                // to see entries written by remote SSH operators
                sharedEntries = (0, shared_history_manager_1.readRemoteEntriesLocal)(projectPath, maxEntries);
            }
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.warn(`Failed to read shared history: ${error}`, LOG_CONTEXT);
        }
        // Merge and deduplicate by entry ID, then sort
        const jsonlEntries = (0, cue_history_merge_1.mergeEntriesById)(localEntries, sharedEntries);
        // Cue runs live in `cue_events`, not in the JSONL file, so they
        // are merged in here rather than read off disk.
        const cueEntries = (0, cue_history_merge_1.dropCueRowsAlreadyInJsonl)(jsonlEntries, readCueEntries(deps, cueScopeAgents(deps, sessionId, projectPath)));
        return (0, cue_history_merge_1.mergeEntriesById)(jsonlEntries, cueEntries);
    }));
    // Get history entries with pagination support.
    //
    // Accepts an optional `lookbackHours` to filter entries to the last N
    // hours before pagination - keeps page boundaries meaningful when the
    // renderer's lookback is tighter than the on-disk window. Also accepts
    // `sharedContext` so SSH-shared history is merged in before paging,
    // matching `history:getAll`'s behavior.
    electron_1.ipcMain.handle('history:getAllPaginated', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getAllPaginated'), async (options) => {
        const { projectPath, sessionId, pagination, lookbackHours, sharedContext, types, hostKey, groupCue, } = options || {};
        const cutoffTime = lookbackHours !== null && lookbackHours !== undefined && lookbackHours > 0
            ? Date.now() - lookbackHours * 60 * 60 * 1000
            : 0;
        // Type filter runs server-side (before pagination) so the loaded
        // window holds the newest N entries OF THE SELECTED TYPES rather
        // than the newest N of all types. Without this, a Cue-heavy agent
        // (heartbeats + agent.completed firing constantly) fills the whole
        // window with CUE entries and toggling CUE off shows nothing even
        // though USER/AUTO history exists further back. `undefined` means
        // "no type filter" (backward compatible); an empty array correctly
        // yields no entries.
        const typeSet = types ? new Set(types) : null;
        // Host filter also runs server-side (mirroring the type filter)
        // so the loaded window holds the newest N entries OF THE SELECTED
        // HOST. Without it the host filter was applied client-side over
        // only the loaded page, so picking a host whose entries fell
        // outside that page showed nothing despite the picker count
        // (which comes from the full-source graph aggregate). The key
        // must match the aggregate / renderer: `hostname` or the
        // synthetic `LOCAL_HOST_AGG_KEY` for entries with no hostname.
        const applyFilters = (entries) => {
            let out = cutoffTime > 0 ? entries.filter((e) => e.timestamp >= cutoffTime) : entries;
            if (typeSet)
                out = out.filter((e) => typeSet.has(e.type));
            if (hostKey) {
                out = out.filter((e) => (e.hostname ?? history_bucket_builder_1.LOCAL_HOST_AGG_KEY) === hostKey);
            }
            return out;
        };
        // Cue runs come from `cue_events`, so they are merged in before
        // the filters and pagination run - a page must hold the newest N
        // entries of BOTH sources, not the newest N of the JSONL file
        // with Cue rows sprinkled on afterwards.
        //
        // The query is skipped when the request has already filtered Cue
        // rows out: the CUE pill being off, or a host filter naming a
        // foreign host (Cue rows carry no hostname, so they only ever
        // belong to the local bucket).
        const wantsCue = (!typeSet || typeSet.has('CUE')) && (!hostKey || hostKey === history_bucket_builder_1.LOCAL_HOST_AGG_KEY);
        //
        // `groupCue` (the user's `groupCueEntries` setting) picks the
        // collapsed read instead: one row per pipeline-level trigger,
        // rolled up in SQL. The rollup has to happen HERE rather than in
        // the renderer because the renderer only ever holds a page of
        // 100 entries - grouping that would report "100 runs" for a
        // trigger that actually ran 1,382 times, which is the exact
        // number the row exists to tell the user.
        const mergeCueEntries = (jsonlEntries) => {
            if (!wantsCue)
                return jsonlEntries;
            const since = cutoffTime > 0 ? cutoffTime : undefined;
            const agents = cueScopeAgents(deps, sessionId, projectPath);
            const cueEntries = groupCue
                ? readCueGroupedEntries(deps, agents, { since })
                : (0, cue_history_merge_1.dropCueRowsAlreadyInJsonl)(jsonlEntries, readCueEntries(deps, agents, { since }));
            return (0, cue_history_merge_1.mergeEntriesById)(jsonlEntries, cueEntries);
        };
        // Single-session path: optionally merge shared (SSH or local
        // project-mirrored) entries before applying lookback + pagination.
        if (sessionId) {
            let local = await historyManager.getEntries(sessionId);
            local = (0, history_1.sortEntriesByTimestamp)(local);
            const hasShared = Boolean(sharedContext?.sshRemoteId && sharedContext?.remoteCwd);
            if (hasShared || projectPath) {
                const maxEntries = deps.getMaxEntries?.();
                let sharedEntries = [];
                try {
                    if (hasShared) {
                        const sshRemote = deps.getSshRemoteById?.(sharedContext.sshRemoteId);
                        if (sshRemote) {
                            sharedEntries = await (0, shared_history_manager_1.readRemoteEntriesSsh)(sharedContext.remoteCwd, sshRemote, maxEntries);
                        }
                    }
                    else if (projectPath) {
                        sharedEntries = (0, shared_history_manager_1.readRemoteEntriesLocal)(projectPath, maxEntries);
                    }
                }
                catch (error) {
                    void (0, sentry_1.captureException)(error);
                    logger_1.logger.warn(`Failed to read shared history (paginated): ${error}`, LOG_CONTEXT);
                }
                local = (0, cue_history_merge_1.mergeEntriesById)(local, sharedEntries);
            }
            return (0, history_1.paginateEntries)(applyFilters(mergeCueEntries(local)), pagination);
        }
        if (projectPath) {
            const result = await historyManager.getEntriesByProjectPathPaginated(projectPath, undefined);
            return (0, history_1.paginateEntries)(applyFilters(mergeCueEntries(result.entries)), pagination);
        }
        const result = await historyManager.getAllEntriesPaginated(undefined);
        return (0, history_1.paginateEntries)(applyFilters(mergeCueEntries(result.entries)), pagination);
    }));
    // The individual runs behind ONE collapsed Cue row, for the History
    // panel's expander. Scoped to the agent that ran them (the row carries
    // its `sessionId`) and to the same lookback the grouped read used, so the
    // runs returned are exactly the ones the group counted.
    electron_1.ipcMain.handle('history:getCueGroupRuns', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getCueGroupRuns'), async (options) => {
        const { sessionId, projectPath, groupKey, lookbackHours, limit } = options || {};
        if (!sessionId || !groupKey)
            return [];
        const since = lookbackHours !== null && lookbackHours !== undefined && lookbackHours > 0
            ? Date.now() - lookbackHours * 60 * 60 * 1000
            : undefined;
        const agent = (0, cue_history_merge_1.cueScopeAgentFromRecord)(sessionId, deps.getSessionById?.(sessionId), projectPath);
        return readCueGroupRuns(deps, agent, {
            groupKey,
            since,
            limit: limit ?? deps.getMaxEntries?.(),
        });
    }));
    // Get graph data (buckets + counts) for a single session.
    // Cached on disk keyed by (sessionId, bucketCount, lookbackHours,
    // file mtime+size + Cue fingerprint). The lookback is part of the cache
    // key so each window the user picks gets its own cached aggregate; the
    // fingerprint invalidates them all at once when either source moves -
    // the JSONL file for USER/AUTO, `cue_events` for CUE.
    electron_1.ipcMain.handle('history:getGraphData', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getGraphData'), async (sessionId, bucketCount, lookbackHours, sharedContext, projectPath) => {
        const safeBucketCount = Math.max(1, bucketCount | 0);
        const lookbackMs = lookbackHours !== null && lookbackHours > 0 ? lookbackHours * 60 * 60 * 1000 : null;
        // One clock for the whole handler: the window the Cue query is
        // asked for has to be the window the aggregate buckets, or the
        // oldest bar loses runs to the gap between the two reads.
        const endTime = Date.now();
        const filePath = await historyManager.getHistoryFilePath(sessionId);
        const hasShared = Boolean(sharedContext?.sshRemoteId && sharedContext?.remoteCwd);
        // Local-shared overlay: a non-SSH session whose project dir
        // has foreign-host JSONL files in `.maestro/history/`.
        // Typical of an agent running directly on the remote machine
        // with `shareHistoryToProjectDir` on so a paired Maestro
        // (SSH'd in from elsewhere) can observe its work.
        const hasLocalShared = Boolean(!hasShared && projectPath && (0, shared_history_manager_1.hasLocalSharedHistory)(projectPath));
        // Cache only when there is no shared-history overlay (SSH or
        // local-mirror). Shared entries come from arbitrary files we
        // don't fingerprint, so the simple cached path can't see them.
        // Cue runs are no longer in the JSONL file, so the CUE series comes
        // from `cue_events` as per-minute counts. Read lazily - a cache
        // hit only needs the fingerprint.
        const cueSince = lookbackMs !== null ? endTime - lookbackMs : undefined;
        const aggregateOptions = () => ({
            lookbackMs,
            endTime,
            cueCounts: readCueGraphBuckets(deps, sessionId, { since: cueSince }),
        });
        if (filePath && !hasShared && !hasLocalShared) {
            const cache = (0, history_bucket_cache_1.getHistoryBucketCache)();
            const lookbackKey = lookbackHours === null ? 'all' : String(lookbackHours);
            const cacheKey = `single:${sessionId}:bc=${safeBucketCount}:lb=${lookbackKey}`;
            const fp = `${(0, history_bucket_cache_1.fileFingerprint)(filePath)}|cue=${readCueGraphFingerprint(deps, sessionId)}`;
            const hit = await cache.get(cacheKey, fp);
            if (hit) {
                return cachedToGraphData(hit, true);
            }
            const entries = await historyManager.getEntries(sessionId);
            const agg = (0, history_bucket_builder_1.buildBucketAggregate)(entries, safeBucketCount, aggregateOptions());
            // Fire-and-forget the disk write - the renderer doesn't need to
            // wait for it; the in-memory cache layer was already updated.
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
            return aggregateToGraphData(agg, safeBucketCount, false);
        }
        // Shared-history or missing-file path: compute inline, no cache.
        const entries = filePath ? await historyManager.getEntries(sessionId) : [];
        const maxEntries = deps.getMaxEntries?.();
        if (hasShared) {
            try {
                const sshRemote = deps.getSshRemoteById?.(sharedContext.sshRemoteId);
                if (sshRemote) {
                    const sharedEntries = await (0, shared_history_manager_1.readRemoteEntriesSsh)(sharedContext.remoteCwd, sshRemote, maxEntries);
                    const seen = new Set(entries.map((e) => e.id));
                    for (const e of sharedEntries) {
                        if (!seen.has(e.id)) {
                            entries.push(e);
                            seen.add(e.id);
                        }
                    }
                }
            }
            catch (err) {
                logger_1.logger.warn(`Failed to read shared history for graph: ${err}`, LOG_CONTEXT);
            }
        }
        else if (hasLocalShared) {
            try {
                const sharedEntries = (0, shared_history_manager_1.readRemoteEntriesLocal)(projectPath, maxEntries);
                const seen = new Set(entries.map((e) => e.id));
                for (const e of sharedEntries) {
                    if (!seen.has(e.id)) {
                        entries.push(e);
                        seen.add(e.id);
                    }
                }
            }
            catch (err) {
                logger_1.logger.warn(`Failed to read local shared history for graph: ${err}`, LOG_CONTEXT);
            }
        }
        const agg = (0, history_bucket_builder_1.buildBucketAggregate)(entries, safeBucketCount, aggregateOptions());
        return aggregateToGraphData(agg, safeBucketCount, false);
    }));
    // Find the offset of the first entry whose timestamp is <= the given
    // timestamp, in the newest-first sorted order (with the same lookback
    // filter the paginated list uses, so the offset lines up with the
    // rendered indices). Used by the activity-graph click handler to jump
    // the paginated list to a specific bucket.
    electron_1.ipcMain.handle('history:getOffsetForTimestamp', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getOffsetForTimestamp'), async (sessionId, timestamp, lookbackHours, types) => {
        const cutoffTime = lookbackHours !== null && lookbackHours !== undefined && lookbackHours > 0
            ? Date.now() - lookbackHours * 60 * 60 * 1000
            : 0;
        let entries = await historyManager.getEntries(sessionId);
        // Cue rows are part of the rendered list but not of the JSONL
        // file, so they have to be merged here too or every offset past
        // the first Cue run lands on the wrong entry.
        entries = (0, cue_history_merge_1.mergeEntriesById)(entries, (0, cue_history_merge_1.dropCueRowsAlreadyInJsonl)(entries, readCueEntries(deps, cueScopeAgents(deps, sessionId), {
            since: cutoffTime > 0 ? cutoffTime : undefined,
        })));
        if (cutoffTime > 0)
            entries = entries.filter((e) => e.timestamp >= cutoffTime);
        // Mirror the paginated list's type filter so the resolved offset
        // lines up with the rendered (type-filtered) indices.
        if (types) {
            const typeSet = new Set(types);
            entries = entries.filter((e) => typeSet.has(e.type));
        }
        if (entries.length === 0)
            return 0;
        const sorted = (0, history_1.sortEntriesByTimestamp)(entries);
        let offset = 0;
        for (const entry of sorted) {
            if (entry.timestamp <= timestamp)
                return offset;
            offset++;
        }
        return Math.max(0, sorted.length - 1);
    }));
    // Force reload history from disk (no-op for new format since we read fresh each time)
    // Kept for API compatibility
    electron_1.ipcMain.handle('history:reload', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('reload'), async () => {
        logger_1.logger.debug('history:reload called (no-op for per-session storage)', LOG_CONTEXT);
        return true;
    }));
    // Add a new history entry
    electron_1.ipcMain.handle('history:add', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('add'), async (incoming, sharedContext) => {
        // Web Login attribution. The caller almost never knows the answer:
        // this entry is written by the DESKTOP renderer's exit listener even
        // when a browser sent the turn, so `getActingUser()` is undefined
        // here and the account has to come from what the spawn noted (see
        // web-server/auth/turn-attribution). A call that DOES carry an acting
        // user came over the bridge, and that user is the answer whatever the
        // payload claims - a browser must not be able to file its work under
        // another account. Only the desktop's own calls may name a user
        // outright. A turn nobody signed in for stays bare.
        const entry = (() => {
            const acting = (0, acting_user_1.getActingUser)();
            if (!acting && incoming.userName)
                return incoming;
            const actor = acting ?? (0, turn_attribution_1.resolveTurnActor)(incoming.sessionId ?? '', incoming.tabId);
            if (!actor)
                return incoming;
            return {
                ...incoming,
                userName: actor.username,
                userDisplayName: actor.displayName,
            };
        })();
        const sessionId = entry.sessionId || history_1.ORPHANED_SESSION_ID;
        const maxEntries = deps.getMaxEntries?.();
        await historyManager.addEntry(sessionId, entry.projectPath, entry, maxEntries);
        logger_1.logger.info(`Added history entry: ${entry.type}`, LOG_CONTEXT, {
            summary: entry.summary,
        });
        // Shared history: write to remote .maestro/history/ (only for SSH sessions with syncHistory enabled)
        if (sharedContext?.sshRemoteId && sharedContext?.remoteCwd) {
            const sshRemote = deps.getSshRemoteById?.(sharedContext.sshRemoteId);
            if (sshRemote) {
                (0, shared_history_manager_1.writeEntryRemote)(sharedContext.remoteCwd, entry, sshRemote).catch((err) => logger_1.logger.warn(`Shared history remote write failed: ${err}`, LOG_CONTEXT));
            }
        }
        // Shared history: also mirror to the local project's .maestro/history/
        // when the source agent is flagged as "remote-controlled" - i.e. its
        // `sessionSshRemoteConfig.shareHistoryToProjectDir` is on. This is the
        // signal that another Maestro instance (typically SSH'd into this
        // machine) wants visibility into entries generated by *this* local
        // instance.
        const targetSession = deps.getSessionById?.(sessionId);
        const sshCfg = targetSession &&
            targetSession
                .sessionSshRemoteConfig;
        if (sshCfg?.shareHistoryToProjectDir && entry.projectPath) {
            (0, shared_history_manager_1.writeEntryLocal)(entry.projectPath, entry, maxEntries);
        }
        // Broadcast to renderer for real-time Director's Notes streaming
        deps.safeSend('history:entryAdded', entry, sessionId);
        // Surface a metadata-only history.entryAdded to subscribed plugins.
        // ids/classification ONLY per events.ts - never summary/fullResponse
        // or any other free-form content. The bus re-authorizes each delivery
        // against live grants (events:subscribe + history:read).
        deps.emitPluginEvent?.({
            topic: 'history.entryAdded',
            at: new Date().toISOString(),
            payload: {
                entryId: entry.id,
                ...(entry.sessionId ? { sessionId: entry.sessionId } : {}),
                ...(entry.projectPath ? { projectPath: entry.projectPath } : {}),
                kind: entry.type,
                createdAt: entry.timestamp,
            },
        });
        return true;
    }));
    // Clear history entries (all, by project, or by session)
    electron_1.ipcMain.handle('history:clear', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('clear'), async (projectPath, sessionId) => {
        if (sessionId) {
            await historyManager.clearSession(sessionId);
            logger_1.logger.info(`Cleared history for session: ${sessionId}`, LOG_CONTEXT);
            return true;
        }
        if (projectPath) {
            // Clear all sessions for this project
            await historyManager.clearByProjectPath(projectPath);
            logger_1.logger.info(`Cleared history for project: ${projectPath}`, LOG_CONTEXT);
            return true;
        }
        // Clear all history
        await historyManager.clearAll();
        return true;
    }));
    // Delete a single history entry by ID
    // If sessionId is provided, search only that session; otherwise search all sessions
    electron_1.ipcMain.handle('history:delete', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('delete'), async (entryId, sessionId) => {
        if (sessionId) {
            const deleted = await historyManager.deleteEntry(sessionId, entryId);
            if (deleted) {
                logger_1.logger.info(`Deleted history entry: ${entryId} from session ${sessionId}`, LOG_CONTEXT);
            }
            else {
                logger_1.logger.warn(`History entry not found: ${entryId} in session ${sessionId}`, LOG_CONTEXT);
            }
            return deleted;
        }
        // Search all sessions for the entry (slower, but works for legacy calls without sessionId)
        const sessions = await historyManager.listSessionsWithHistory();
        for (const sid of sessions) {
            if (await historyManager.deleteEntry(sid, entryId)) {
                logger_1.logger.info(`Deleted history entry: ${entryId} from session ${sid}`, LOG_CONTEXT);
                return true;
            }
        }
        logger_1.logger.warn(`History entry not found: ${entryId}`, LOG_CONTEXT);
        return false;
    }));
    // Update a history entry (for setting validated flag, etc.)
    // If sessionId is provided, search only that session; otherwise search all sessions
    electron_1.ipcMain.handle('history:update', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('update'), async (entryId, updates, sessionId) => {
        if (sessionId) {
            const updated = await historyManager.updateEntry(sessionId, entryId, updates);
            if (updated) {
                logger_1.logger.info(`Updated history entry: ${entryId} in session ${sessionId}`, LOG_CONTEXT, {
                    updates,
                });
            }
            else {
                logger_1.logger.warn(`History entry not found for update: ${entryId} in session ${sessionId}`, LOG_CONTEXT);
            }
            return updated;
        }
        // Search all sessions for the entry
        const sessions = await historyManager.listSessionsWithHistory();
        for (const sid of sessions) {
            if (await historyManager.updateEntry(sid, entryId, updates)) {
                logger_1.logger.info(`Updated history entry: ${entryId} in session ${sid}`, LOG_CONTEXT, {
                    updates,
                });
                return true;
            }
        }
        logger_1.logger.warn(`History entry not found for update: ${entryId}`, LOG_CONTEXT);
        return false;
    }));
    // Update sessionName for all entries matching a agentSessionId (used when renaming tabs)
    electron_1.ipcMain.handle('history:updateSessionName', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('updateSessionName'), async (agentSessionId, sessionName) => {
        const count = await historyManager.updateSessionNameByClaudeSessionId(agentSessionId, sessionName);
        logger_1.logger.info(`Updated sessionName for ${count} history entries with agentSessionId ${agentSessionId}`, LOG_CONTEXT);
        return count;
    }));
    // NEW: Get history file path for AI context integration
    electron_1.ipcMain.handle('history:getFilePath', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getFilePath'), async (sessionId) => {
        return historyManager.getHistoryFilePath(sessionId);
    }));
    // NEW: List sessions with history
    electron_1.ipcMain.handle('history:listSessions', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('listSessions'), async () => {
        return historyManager.listSessionsWithHistory();
    }));
}
