"use strict";
/**
 * Agent Sessions IPC Handlers
 *
 * This module provides generic IPC handlers for agent session management
 * that work with any agent supporting the AgentSessionStorage interface.
 *
 * This is the preferred API for new code. The window.maestro.claude.* API
 * remains for backwards compatibility but logs deprecation warnings.
 *
 * Usage:
 * - window.maestro.agentSessions.list(agentId, projectPath)
 * - window.maestro.agentSessions.read(agentId, projectPath, sessionId)
 * - window.maestro.agentSessions.search(agentId, projectPath, query, mode)
 * - window.maestro.agentSessions.getGlobalStats() - aggregates from all providers
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isExpectedSessionReadError = void 0;
exports.registerAgentSessionsHandlers = registerAgentSessionsHandlers;
const electron_1 = require("electron");
const path_1 = __importDefault(require("path"));
const os_1 = __importDefault(require("os"));
const promises_1 = __importDefault(require("fs/promises"));
const logger_1 = require("../../utils/logger");
const ipcHandler_1 = require("../../utils/ipcHandler");
const safe_send_1 = require("../../utils/safe-send");
const agents_1 = require("../../agents");
const stores_1 = require("../../stores");
const pricing_1 = require("../../utils/pricing");
const statsCache_1 = require("../../utils/statsCache");
const cache_checkpointer_1 = require("../../utils/cache-checkpointer");
const transcript_parse_pool_1 = require("../../transcript-parse/transcript-parse-pool");
const stats_indexing_1 = require("../../stats/stats-indexing");
const sentry_1 = require("../../utils/sentry");
const session_read_errors_1 = require("../../utils/session-read-errors");
Object.defineProperty(exports, "isExpectedSessionReadError", { enumerable: true, get: function () { return session_read_errors_1.isExpectedSessionReadError; } });
const starred_transcript_mirror_1 = require("../../storage/starred-transcript-mirror");
const history_manager_1 = require("../../history-manager");
const concurrency_1 = require("../../utils/concurrency");
const provider_account_dirs_1 = require("../../agents/provider-account-dirs");
const LOG_CONTEXT = '[AgentSessions]';
/**
 * Resolve an enabled SSH remote by ID via the shared settings store.
 * Wrapper around the canonical getter; preserves the `enabled` filter that
 * this handler used historically so disabled remotes never silently route SSH.
 */
function getSshRemoteById(sshRemoteId) {
    const remote = (0, stores_1.getSshRemoteById)(sshRemoteId);
    return remote?.enabled ? remote : undefined;
}
/**
 * Helper function to create consistent handler options
 */
function handlerOpts(operation) {
    return { context: LOG_CONTEXT, operation, logSuccess: false };
}
/**
 * Claude fields a derivation upgrade rescales on archived sessions, whose
 * transcripts are gone and cannot be re-parsed.
 */
const GLOBAL_STATS_UPGRADE_FIELDS = [
    'inputTokens',
    'outputTokens',
    'cacheReadTokens',
    'cacheCreationTokens',
    'costUsd',
    'messages',
];
/**
 * Read a directory's entry names, or nothing when it is missing or not a
 * directory (readdir on a file throws ENOTDIR, which replaces a separate stat).
 */
async function readdirOrEmpty(dir) {
    try {
        return await promises_1.default.readdir(dir);
    }
    catch {
        return [];
    }
}
/**
 * Stat every candidate transcript in parallel, bounded, and keep the non-empty
 * ones. Discovery stats every transcript on disk before the first number can
 * reach the renderer; one at a time that was ~3.8s for 30k Claude sessions,
 * bounded-parallel it is ~0.5s.
 */
async function statSessionFiles(candidates) {
    const stats = await (0, concurrency_1.mapWithConcurrency)(candidates, concurrency_1.LOCAL_SESSION_READ_CONCURRENCY, async (c) => {
        try {
            const fileStat = await promises_1.default.stat(c.filePath);
            // Skip 0-byte sessions (created but abandoned before any content was written)
            if (fileStat.size === 0)
                return null;
            return { ...c, mtimeMs: fileStat.mtimeMs, sizeBytes: fileStat.size };
        }
        catch {
            // Skip files we can't stat
            return null;
        }
    });
    return stats.filter((f) => f !== null);
}
/**
 * Discover Claude Code session files from ~/.claude/projects/
 * Returns list of files with their mtime for cache comparison
 */
async function discoverClaudeSessionFiles() {
    const claudeProjectsDir = path_1.default.join(os_1.default.homedir(), '.claude', 'projects');
    const projectDirs = await readdirOrEmpty(claudeProjectsDir);
    const listings = await (0, concurrency_1.mapWithConcurrency)(projectDirs, concurrency_1.LOCAL_SESSION_READ_CONCURRENCY, async (projectDir) => {
        const projectPath = path_1.default.join(claudeProjectsDir, projectDir);
        return (await readdirOrEmpty(projectPath))
            .filter((f) => f.endsWith('.jsonl'))
            .map((filename) => ({
            filePath: path_1.default.join(projectPath, filename),
            sessionKey: `${projectDir}/${filename.replace('.jsonl', '')}`,
        }));
    });
    return statSessionFiles(listings.flat());
}
/**
 * Discover Codex session files from ~/.codex/sessions/YYYY/MM/DD/
 * Returns list of files with their mtime for cache comparison
 */
async function discoverCodexSessionFiles() {
    const codexSessionsDir = path_1.default.join(os_1.default.homedir(), '.codex', 'sessions');
    // Walk down to the day directories. The year and month levels are small, so
    // only the day listings and the per-file stats are worth running in parallel.
    const dayDirs = [];
    for (const year of await readdirOrEmpty(codexSessionsDir)) {
        if (!/^\d{4}$/.test(year))
            continue;
        const yearDir = path_1.default.join(codexSessionsDir, year);
        for (const month of await readdirOrEmpty(yearDir)) {
            if (!/^\d{2}$/.test(month))
                continue;
            const monthDir = path_1.default.join(yearDir, month);
            for (const day of await readdirOrEmpty(monthDir)) {
                if (!/^\d{2}$/.test(day))
                    continue;
                dayDirs.push({ dir: path_1.default.join(monthDir, day), prefix: `${year}/${month}/${day}` });
            }
        }
    }
    const listings = await (0, concurrency_1.mapWithConcurrency)(dayDirs, concurrency_1.LOCAL_SESSION_READ_CONCURRENCY, async ({ dir, prefix }) => (await readdirOrEmpty(dir))
        .filter((f) => f.endsWith('.jsonl'))
        .map((file) => ({
        filePath: path_1.default.join(dir, file),
        sessionKey: `${prefix}/${file.replace('.jsonl', '')}`,
    })));
    return statSessionFiles(listings.flat());
}
/**
 * Calculate aggregated stats from cached sessions for a provider
 */
function aggregateProviderStats(sessions, hasCostData) {
    let totalMessages = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCacheReadTokens = 0;
    let totalCacheCreationTokens = 0;
    let totalCachedInputTokens = 0;
    let totalSizeBytes = 0;
    let totalCostUsd = 0;
    for (const stats of Object.values(sessions)) {
        totalMessages += stats.messages;
        totalInputTokens += stats.inputTokens;
        totalOutputTokens += stats.outputTokens;
        totalCacheReadTokens += stats.cacheReadTokens;
        totalCacheCreationTokens += stats.cacheCreationTokens;
        totalCachedInputTokens += stats.cachedInputTokens;
        totalSizeBytes += stats.sizeBytes;
        // Prefer the per-model cost stored at parse time; fall back to flat-rate
        // pricing for cache entries written before per-model cost was tracked.
        totalCostUsd +=
            stats.costUsd ??
                (0, pricing_1.calculateModelCost)({
                    inputTokens: stats.inputTokens,
                    outputTokens: stats.outputTokens,
                    cacheReadTokens: stats.cacheReadTokens,
                    cacheCreationTokens: stats.cacheCreationTokens,
                });
    }
    const costUsd = hasCostData ? totalCostUsd : 0;
    return {
        sessions: Object.keys(sessions).length,
        messages: totalMessages,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        cacheReadTokens: totalCacheReadTokens,
        cacheCreationTokens: totalCacheCreationTokens,
        cachedInputTokens: totalCachedInputTokens,
        sizeBytes: totalSizeBytes,
        costUsd,
        hasCostData,
    };
}
/**
 * Register all agent sessions IPC handlers.
 */
function registerAgentSessionsHandlers(deps) {
    const getMainWindow = deps?.getMainWindow;
    const safeSend = (0, safe_send_1.createSafeSend)(getMainWindow ?? (() => null));
    // ============ List Sessions ============
    electron_1.ipcMain.handle('agentSessions:list', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('list'), async (agentId, projectPath, sshRemoteId) => {
        const storage = (0, agents_1.getSessionStorage)(agentId);
        if (!storage) {
            logger_1.logger.warn(`No session storage available for agent: ${agentId}`, LOG_CONTEXT);
            return [];
        }
        // Get SSH config if provided
        const sshConfig = sshRemoteId ? getSshRemoteById(sshRemoteId) : undefined;
        const sessions = await storage.listSessions(projectPath, sshConfig);
        logger_1.logger.info(`Listed ${sessions.length} sessions for agent ${agentId} at ${projectPath}${sshRemoteId ? ' (remote via SSH)' : ''}`, LOG_CONTEXT);
        return sessions;
    }));
    // ============ List Sessions Paginated ============
    electron_1.ipcMain.handle('agentSessions:listPaginated', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('listPaginated'), async (agentId, projectPath, options, sshRemoteId) => {
        const storage = (0, agents_1.getSessionStorage)(agentId);
        if (!storage) {
            logger_1.logger.warn(`No session storage available for agent: ${agentId}`, LOG_CONTEXT);
            return { sessions: [], hasMore: false, totalCount: 0, nextCursor: null };
        }
        // Get SSH config if provided
        const sshConfig = sshRemoteId ? getSshRemoteById(sshRemoteId) : undefined;
        // List the pool of the account this agent actually runs under: its
        // provider only resumes sessions from that config dir.
        const listOptions = {
            cursor: options?.cursor,
            limit: options?.limit,
            configDir: options?.ownerAgentId
                ? (0, provider_account_dirs_1.resolveAgentAccountDir)(options.ownerAgentId)
                : undefined,
        };
        const result = await storage.listSessionsPaginated(projectPath, listOptions, sshConfig);
        logger_1.logger.info(`Listed paginated sessions for agent ${agentId}: ${result.sessions.length} of ${result.totalCount}${sshRemoteId ? ' (remote via SSH)' : ''}`, LOG_CONTEXT);
        return result;
    }));
    // ============ Read Session Messages ============
    electron_1.ipcMain.handle('agentSessions:read', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('read'), async (agentId, projectPath, sessionId, options, sshRemoteId) => {
        const storage = (0, agents_1.getSessionStorage)(agentId);
        if (!storage) {
            logger_1.logger.warn(`No session storage available for agent: ${agentId}`, LOG_CONTEXT);
            return { messages: [], total: 0, hasMore: false };
        }
        // Get SSH config if provided
        const sshConfig = sshRemoteId ? getSshRemoteById(sshRemoteId) : undefined;
        // Rehydrate an aged-out starred session: on the initial load of a LOCAL
        // session, if the provider transcript is gone but we hold a mirror, copy
        // it back to the provider's path so the read below (and a later native
        // --resume) finds it. No-op/cheap when the provider file still exists.
        if (!sshConfig && !options?.offset) {
            await (0, starred_transcript_mirror_1.restoreStarredTranscript)({ agentId, projectPath, sessionId });
        }
        const result = await storage.readSessionMessages(projectPath, sessionId, options, sshConfig);
        logger_1.logger.info(`Read ${result.messages.length} messages for session ${sessionId} (agent: ${agentId})${sshRemoteId ? ' (remote via SSH)' : ''}`, LOG_CONTEXT);
        return result;
    }));
    // ============ Search Sessions ============
    electron_1.ipcMain.handle('agentSessions:search', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('search'), async (agentId, projectPath, query, searchMode, sshRemoteId) => {
        const storage = (0, agents_1.getSessionStorage)(agentId);
        if (!storage) {
            logger_1.logger.warn(`No session storage available for agent: ${agentId}`, LOG_CONTEXT);
            return [];
        }
        // Get SSH config if provided
        const sshConfig = sshRemoteId ? getSshRemoteById(sshRemoteId) : undefined;
        const results = await storage.searchSessions(projectPath, query, searchMode, sshConfig);
        logger_1.logger.info(`Found ${results.length} matching sessions for query "${query}" (agent: ${agentId})${sshRemoteId ? ' (remote via SSH)' : ''}`, LOG_CONTEXT);
        return results;
    }));
    // ============ Get Session Path ============
    electron_1.ipcMain.handle('agentSessions:getPath', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getPath'), async (agentId, projectPath, sessionId) => {
        const storage = (0, agents_1.getSessionStorage)(agentId);
        if (!storage) {
            logger_1.logger.warn(`No session storage available for agent: ${agentId}`, LOG_CONTEXT);
            return null;
        }
        return storage.getSessionPath(projectPath, sessionId);
    }));
    // ============ Delete Message Pair ============
    electron_1.ipcMain.handle('agentSessions:deleteMessagePair', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('deleteMessagePair'), async (agentId, projectPath, sessionId, userMessageUuid, fallbackContent) => {
        const storage = (0, agents_1.getSessionStorage)(agentId);
        if (!storage) {
            logger_1.logger.warn(`No session storage available for agent: ${agentId}`, LOG_CONTEXT);
            return { success: false, error: `No session storage available for agent: ${agentId}` };
        }
        return storage.deleteMessagePair(projectPath, sessionId, userMessageUuid, fallbackContent);
    }));
    // ============ Check Storage Availability ============
    electron_1.ipcMain.handle('agentSessions:hasStorage', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('hasStorage'), async (agentId) => {
        return (0, agents_1.hasSessionStorage)(agentId);
    }));
    // ============ Get Available Storages ============
    electron_1.ipcMain.handle('agentSessions:getAvailableStorages', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getAvailableStorages'), async () => {
        const storages = (0, agents_1.getAllSessionStorages)();
        return storages.map((s) => s.agentId);
    }));
    // ============ Get All Named Sessions ============
    electron_1.ipcMain.handle('agentSessions:getAllNamedSessions', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getAllNamedSessions'), async () => {
        // Aggregate named sessions from all providers that support it
        const allNamedSessions = [];
        const storages = (0, agents_1.getAllSessionStorages)();
        for (const storage of storages) {
            if ('getAllNamedSessions' in storage &&
                typeof storage.getAllNamedSessions === 'function') {
                try {
                    const sessions = await storage.getAllNamedSessions();
                    allNamedSessions.push(...sessions.map((session) => ({
                        agentId: storage.agentId,
                        ...session,
                    })));
                }
                catch (error) {
                    // Walks every provider's transcript tree, so an unreadable one
                    // lands here on every call. That is environmental, not a bug -
                    // warn locally and keep aggregating the providers that do work.
                    if (!(0, session_read_errors_1.isExpectedSessionReadError)(error)) {
                        void (0, sentry_1.captureException)(error);
                    }
                    logger_1.logger.warn(`Failed to get named sessions from ${storage.agentId}: ${error}`, LOG_CONTEXT);
                }
            }
        }
        // Also check the generic origins store for named sessions not found
        // in provider-specific stores (e.g., sessions named via the generic API)
        if (originsStore) {
            const seenIds = new Set(allNamedSessions.map((s) => `${s.agentId}:${s.projectPath}:${s.agentSessionId}`));
            const genericOrigins = originsStore.get('origins', {});
            for (const [agentId, projectEntries] of Object.entries(genericOrigins)) {
                if (!projectEntries || typeof projectEntries !== 'object')
                    continue;
                for (const [projectPath, sessions] of Object.entries(projectEntries)) {
                    if (!sessions || typeof sessions !== 'object')
                        continue;
                    for (const [sessionId, info] of Object.entries(sessions)) {
                        if (!info?.sessionName)
                            continue;
                        const key = `${agentId}:${projectPath}:${sessionId}`;
                        if (seenIds.has(key))
                            continue;
                        // Validate file exists via the storage provider
                        const storage = (0, agents_1.getSessionStorage)(agentId);
                        if (storage) {
                            try {
                                const sessionPath = storage.getSessionPath(projectPath, sessionId);
                                if (sessionPath) {
                                    await promises_1.default.stat(sessionPath);
                                    allNamedSessions.push({
                                        agentId,
                                        agentSessionId: sessionId,
                                        projectPath,
                                        sessionName: info.sessionName,
                                        starred: info.starred,
                                    });
                                }
                            }
                            catch {
                                // File doesn't exist, skip stale entry
                            }
                        }
                    }
                }
            }
        }
        // Fallback: pull names from history entries for sessions whose names were
        // auto-set at synopsis time but never persisted to an origins store. This
        // covers historical entries written before the synopsis-time persist call
        // landed. We attribute each entry to the storage that actually contains
        // the underlying session file; if no storage owns it, the entry is stale
        // and skipped.
        try {
            const historyManager = (0, history_manager_1.getHistoryManager)();
            const seenIdsAfterOrigins = new Set(allNamedSessions.map((s) => `${s.projectPath}:${s.agentSessionId}`));
            const seenAcrossAgents = new Set();
            const storages = (0, agents_1.getAllSessionStorages)();
            const historyEntries = (await historyManager.getAllEntriesPaginated()).entries;
            for (const entry of historyEntries) {
                if (!entry.sessionName || !entry.agentSessionId || !entry.projectPath)
                    continue;
                const projectKey = `${entry.projectPath}:${entry.agentSessionId}`;
                if (seenIdsAfterOrigins.has(projectKey) || seenAcrossAgents.has(projectKey))
                    continue;
                for (const storage of storages) {
                    const sessionPath = storage.getSessionPath(entry.projectPath, entry.agentSessionId);
                    if (!sessionPath)
                        continue;
                    try {
                        const stats = await promises_1.default.stat(sessionPath);
                        allNamedSessions.push({
                            agentId: storage.agentId,
                            agentSessionId: entry.agentSessionId,
                            projectPath: entry.projectPath,
                            sessionName: entry.sessionName,
                            lastActivityAt: stats.mtime.getTime(),
                        });
                        seenAcrossAgents.add(projectKey);
                        break;
                    }
                    catch {
                        // Not in this storage, try next
                    }
                }
            }
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.warn(`Failed to merge history-derived named sessions: ${error}`, LOG_CONTEXT);
        }
        // Merge in starred sessions whose provider transcript has aged out but
        // which we still hold a mirror for. Without this they'd be dropped by the
        // fs.stat gates above and vanish from the Starred list; the mirror lets
        // the row survive (and rehydrate on click). Keyed by projectPath:sessionId
        // to match the dedupe used above.
        try {
            const seenFinal = new Set(allNamedSessions.map((s) => `${s.projectPath}:${s.agentSessionId}`));
            for (const entry of await (0, starred_transcript_mirror_1.listMirroredStarredSessions)()) {
                const key = `${entry.projectPath}:${entry.sessionId}`;
                if (seenFinal.has(key))
                    continue;
                seenFinal.add(key);
                allNamedSessions.push({
                    agentId: entry.agentId,
                    agentSessionId: entry.sessionId,
                    projectPath: entry.projectPath,
                    sessionName: entry.sessionName ?? entry.sessionId,
                    starred: true,
                    lastActivityAt: entry.mirroredAtMs,
                });
            }
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.warn(`Failed to merge mirrored starred sessions: ${error}`, LOG_CONTEXT);
        }
        logger_1.logger.info(`Found ${allNamedSessions.length} named sessions across all providers`, LOG_CONTEXT);
        return allNamedSessions;
    }));
    // ============ Session Origins (Generic - for non-Claude agents) ============
    // These handlers manage session metadata like names and starred status for all agents
    const originsStore = deps?.agentSessionOriginsStore;
    electron_1.ipcMain.handle('agentSessions:getOrigins', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getOrigins'), async (agentId, projectPath) => {
        if (!originsStore) {
            logger_1.logger.warn('Origins store not available for getOrigins', LOG_CONTEXT);
            return {};
        }
        const allOrigins = originsStore.get('origins', {});
        const agentOrigins = allOrigins[agentId] || {};
        const result = agentOrigins[projectPath] || {};
        logger_1.logger.info(`getOrigins(${agentId}, ${projectPath}): found ${Object.keys(result).length} entries`, LOG_CONTEXT);
        return result;
    }));
    electron_1.ipcMain.handle('agentSessions:setSessionName', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('setSessionName'), async (agentId, projectPath, sessionId, sessionName) => {
        if (!originsStore) {
            logger_1.logger.warn('Origins store not available', LOG_CONTEXT);
            return;
        }
        const allOrigins = originsStore.get('origins', {});
        if (!allOrigins[agentId])
            allOrigins[agentId] = {};
        if (!allOrigins[agentId][projectPath])
            allOrigins[agentId][projectPath] = {};
        if (sessionName) {
            allOrigins[agentId][projectPath][sessionId] = {
                ...allOrigins[agentId][projectPath][sessionId],
                sessionName,
            };
        }
        else {
            // Remove sessionName
            const existing = allOrigins[agentId][projectPath][sessionId];
            if (existing) {
                delete existing.sessionName;
                // Clean up if empty
                if (!existing.starred && !existing.origin) {
                    delete allOrigins[agentId][projectPath][sessionId];
                }
            }
        }
        originsStore.set('origins', allOrigins);
        logger_1.logger.info(`Set session name for ${agentId}/${sessionId}: ${sessionName}`, LOG_CONTEXT);
    }));
    electron_1.ipcMain.handle('agentSessions:setSessionStarred', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('setSessionStarred'), async (agentId, projectPath, sessionId, starred) => {
        if (!originsStore) {
            logger_1.logger.warn('Origins store not available', LOG_CONTEXT);
            return;
        }
        const allOrigins = originsStore.get('origins', {});
        if (!allOrigins[agentId])
            allOrigins[agentId] = {};
        if (!allOrigins[agentId][projectPath])
            allOrigins[agentId][projectPath] = {};
        if (starred) {
            allOrigins[agentId][projectPath][sessionId] = {
                ...allOrigins[agentId][projectPath][sessionId],
                starred: true,
            };
        }
        else {
            // Remove starred
            const existing = allOrigins[agentId][projectPath][sessionId];
            if (existing) {
                delete existing.starred;
                // Clean up if empty
                if (!existing.sessionName && !existing.origin) {
                    delete allOrigins[agentId][projectPath][sessionId];
                }
            }
        }
        originsStore.set('origins', allOrigins);
        logger_1.logger.info(`Set session starred for ${agentId}/${sessionId}: ${starred}`, LOG_CONTEXT);
        // Keep Maestro's own transcript mirror in sync with the star: snapshot
        // on star so the conversation survives provider-side deletion, drop the
        // mirror on unstar so it ages out naturally again. Fire-and-forget - the
        // star toggle must not block on disk I/O.
        if (starred) {
            const sessionName = allOrigins[agentId]?.[projectPath]?.[sessionId]?.sessionName;
            void (0, starred_transcript_mirror_1.snapshotStarredTranscript)({ agentId, projectPath, sessionId, sessionName });
        }
        else {
            void (0, starred_transcript_mirror_1.releaseTranscriptMirror)({ agentId, sessionId });
        }
    }));
    // ============ Snapshot Transcript (mirror on tab close / snooze) ============
    electron_1.ipcMain.handle('agentSessions:snapshotStarredTranscript', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('snapshotStarredTranscript'), async (agentId, projectPath, sessionId, sessionName, reason) => {
        await (0, starred_transcript_mirror_1.snapshotStarredTranscript)({ agentId, projectPath, sessionId, sessionName, reason });
    }));
    // ============ Release Snoozed Transcript (mirror on wake / dismiss) ============
    electron_1.ipcMain.handle('agentSessions:releaseSnoozedTranscript', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('releaseSnoozedTranscript'), async (agentId, projectPath, sessionId) => {
        await (0, starred_transcript_mirror_1.releaseSnoozedTranscriptMirror)({ agentId, projectPath, sessionId });
    }));
    // ============ Get Global Stats (All Providers) ============
    // One scan at a time. The About modal and the Usage Dashboard both ask, and
    // two concurrent scans would parse every transcript twice, race each other
    // writing the same cache file, and count double on the indexing bar.
    let globalStatsScan = null;
    electron_1.ipcMain.handle('agentSessions:getGlobalStats', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getGlobalStats'), () => {
        globalStatsScan ?? (globalStatsScan = scanGlobalStats().finally(() => {
            globalStatsScan = null;
        }));
        return globalStatsScan;
    }));
    async function scanGlobalStats() {
        // Helper to build result from cache
        const buildResultFromCache = (cache, isComplete) => {
            const result = {
                totalSessions: 0,
                totalMessages: 0,
                totalInputTokens: 0,
                totalOutputTokens: 0,
                totalCacheReadTokens: 0,
                totalCacheCreationTokens: 0,
                totalCostUsd: 0,
                hasCostData: false,
                totalSizeBytes: 0,
                isComplete,
                byProvider: {},
            };
            // Aggregate Claude Code stats
            const claudeSessions = cache.providers['claude-code']?.sessions || {};
            const claudeAgg = aggregateProviderStats(claudeSessions, true);
            if (claudeAgg.sessions > 0) {
                result.byProvider['claude-code'] = {
                    sessions: claudeAgg.sessions,
                    messages: claudeAgg.messages,
                    inputTokens: claudeAgg.inputTokens,
                    outputTokens: claudeAgg.outputTokens,
                    costUsd: claudeAgg.costUsd,
                    hasCostData: true,
                };
                result.totalSessions += claudeAgg.sessions;
                result.totalMessages += claudeAgg.messages;
                result.totalInputTokens += claudeAgg.inputTokens;
                result.totalOutputTokens += claudeAgg.outputTokens;
                result.totalCacheReadTokens += claudeAgg.cacheReadTokens;
                result.totalCacheCreationTokens += claudeAgg.cacheCreationTokens;
                result.totalCostUsd += claudeAgg.costUsd;
                result.totalSizeBytes += claudeAgg.sizeBytes;
                result.hasCostData = true;
            }
            // Aggregate Codex stats
            const codexSessions = cache.providers['codex']?.sessions || {};
            const codexAgg = aggregateProviderStats(codexSessions, false);
            if (codexAgg.sessions > 0) {
                result.byProvider['codex'] = {
                    sessions: codexAgg.sessions,
                    messages: codexAgg.messages,
                    inputTokens: codexAgg.inputTokens,
                    outputTokens: codexAgg.outputTokens,
                    costUsd: 0,
                    hasCostData: false,
                };
                result.totalSessions += codexAgg.sessions;
                result.totalMessages += codexAgg.messages;
                result.totalInputTokens += codexAgg.inputTokens;
                result.totalOutputTokens += codexAgg.outputTokens;
                result.totalCacheReadTokens += codexAgg.cachedInputTokens;
                result.totalSizeBytes += codexAgg.sizeBytes;
            }
            return result;
        };
        // Helper to send progressive updates
        const sendUpdate = (cache, isComplete) => {
            const stats = buildResultFromCache(cache, isComplete);
            safeSend('agentSessions:globalStatsUpdate', stats);
        };
        // Load existing cache or create new one. An older-but-compatible cache
        // holds Claude entries from an earlier parser: every live Claude session
        // is re-parsed and the archived ones rescaled once that is done. The
        // upgrade is resumable - see `DerivationUpgrade`.
        const cache = (await (0, statsCache_1.loadGlobalStatsCache)()) ?? {
            version: statsCache_1.GLOBAL_STATS_CACHE_VERSION,
            lastUpdated: Date.now(),
            providers: {},
        };
        // Ensure provider entries exist
        if (!cache.providers['claude-code']) {
            cache.providers['claude-code'] = { sessions: {} };
        }
        if (!cache.providers['codex']) {
            cache.providers['codex'] = { sessions: {} };
        }
        // Discover all session files
        logger_1.logger.info('Discovering session files for global stats', LOG_CONTEXT);
        const [claudeFiles, codexFiles] = await Promise.all([
            discoverClaudeSessionFiles(),
            discoverCodexSessionFiles(),
        ]);
        // Build sets of current session keys for archive detection
        const currentClaudeKeys = new Set(claudeFiles.map((f) => f.sessionKey));
        const currentCodexKeys = new Set(codexFiles.map((f) => f.sessionKey));
        // Mark deleted sessions as archived (preserve stats for lifetime cost tracking)
        for (const key of Object.keys(cache.providers['claude-code'].sessions)) {
            const session = cache.providers['claude-code'].sessions[key];
            if (!currentClaudeKeys.has(key)) {
                // Source file deleted - mark as archived to preserve stats
                session.archived = true;
            }
            else if (session.archived) {
                // Source file reappeared - mark as active (will be re-parsed below)
                session.archived = false;
            }
        }
        for (const key of Object.keys(cache.providers['codex'].sessions)) {
            const session = cache.providers['codex'].sessions[key];
            if (!currentCodexKeys.has(key)) {
                // Source file deleted - mark as archived to preserve stats
                session.archived = true;
            }
            else if (session.archived) {
                // Source file reappeared - mark as active (will be re-parsed below)
                session.archived = false;
            }
        }
        // A Claude entry derived by an earlier parser is re-parsed even though
        // its transcript is unchanged. Staleness is per entry, so a checkpoint
        // saved part way through still knows what is left.
        const claudeSessions = cache.providers['claude-code'].sessions;
        const loadedVersion = cache.version;
        const isClaudeStale = (entry) => (0, statsCache_1.isDerivationStale)(entry, loadedVersion, statsCache_1.GLOBAL_STATS_CACHE_VERSION);
        const upgrade = loadedVersion < statsCache_1.GLOBAL_STATS_CACHE_VERSION
            ? cache.upgrade?.toVersion === statsCache_1.GLOBAL_STATS_CACHE_VERSION
                ? cache.upgrade
                : { toVersion: statsCache_1.GLOBAL_STATS_CACHE_VERSION, baseline: {} }
            : undefined;
        cache.upgrade = upgrade;
        // Find sessions that need processing (new, modified, or derived by an older parser)
        const claudeToProcess = claudeFiles.filter((f) => {
            const cached = claudeSessions[f.sessionKey];
            return !cached || cached.fileMtimeMs < f.mtimeMs || isClaudeStale(cached);
        });
        const codexToProcess = codexFiles.filter((f) => {
            const cached = cache.providers['codex'].sessions[f.sessionKey];
            return !cached || cached.fileMtimeMs < f.mtimeMs;
        });
        const totalToProcess = claudeToProcess.length + codexToProcess.length;
        const cachedCount = claudeFiles.length + codexFiles.length - totalToProcess;
        logger_1.logger.info(`Global stats: ${totalToProcess} to process (${claudeToProcess.length} Claude, ${codexToProcess.length} Codex), ${cachedCount} cached`, LOG_CONTEXT);
        // Send initial update with cached data
        sendUpdate(cache, totalToProcess === 0);
        // Parse new and modified transcripts on the worker pool, bounded so at
        // most a few whole transcripts (some run to hundreds of MB) are in
        // memory at once. Progress is checkpointed, so a scan the user kills
        // resumes where it stopped instead of starting over.
        const toProcess = [
            ...claudeToProcess.map((file) => ({ file, provider: 'claude-code' })),
            ...codexToProcess.map((file) => ({ file, provider: 'codex' })),
        ];
        const checkpoint = (0, cache_checkpointer_1.createCacheCheckpointer)(() => {
            cache.lastUpdated = Date.now();
            return (0, statsCache_1.saveGlobalStatsCache)(cache);
        });
        let processedCount = 0;
        await (0, stats_indexing_1.withStatsIndexing)({ id: 'global-stats', label: 'Usage totals', reason: upgrade ? 'upgrade' : 'index' }, async (progress) => {
            progress.addWork(toProcess.length, toProcess.reduce((sum, { file }) => sum + file.sizeBytes, 0));
            await (0, concurrency_1.mapWithConcurrency)(toProcess, concurrency_1.LOCAL_SESSION_PARSE_CONCURRENCY, async ({ file, provider }) => {
                try {
                    await parseGlobalStatsFile(file, provider);
                    processedCount++;
                    // Stream an update every 10 sessions; the final one is sent below
                    if (processedCount % 10 === 0) {
                        sendUpdate(cache, false);
                    }
                }
                finally {
                    // A failed file counts as done: it is not retried in this run.
                    progress.advance(1, file.sizeBytes);
                    checkpoint.maybe();
                }
            });
        });
        await checkpoint.settle();
        if (upgrade) {
            // Live entries that failed to parse keep their old stamp, so the next
            // scan retries them rather than treating them as upgraded.
            for (const entry of Object.values(claudeSessions)) {
                if (!entry.archived && isClaudeStale(entry))
                    entry.derivedVersion = loadedVersion;
            }
            (0, statsCache_1.finishDerivationUpgrade)(claudeSessions, loadedVersion, statsCache_1.GLOBAL_STATS_CACHE_VERSION, upgrade.baseline, GLOBAL_STATS_UPGRADE_FIELDS, ['costUsd']);
            delete cache.upgrade;
        }
        // Update cache timestamp and save
        cache.version = statsCache_1.GLOBAL_STATS_CACHE_VERSION;
        cache.lastUpdated = Date.now();
        await (0, statsCache_1.saveGlobalStatsCache)(cache);
        // Build final result
        const result = buildResultFromCache(cache, true);
        logger_1.logger.info(`Global stats complete: ${result.totalSessions} sessions, ${result.totalMessages} messages, $${result.totalCostUsd.toFixed(2)} (${totalToProcess} processed, ${cachedCount} cached)`, LOG_CONTEXT);
        // Send final update
        sendUpdate(cache, true);
        return result;
        async function parseGlobalStatsFile(file, provider) {
            const label = provider === 'claude-code' ? 'Claude' : 'Codex';
            try {
                const stats = await (0, transcript_parse_pool_1.runTranscriptParse)({
                    kind: provider === 'claude-code' ? 'claude-usage-stats' : 'codex-usage-stats',
                    filePath: file.filePath,
                    sizeBytes: file.sizeBytes,
                });
                const sessions = cache.providers[provider].sessions;
                const previous = sessions[file.sessionKey];
                const next = {
                    ...stats,
                    fileMtimeMs: file.mtimeMs,
                    archived: false,
                };
                if (provider === 'claude-code') {
                    next.derivedVersion = statsCache_1.GLOBAL_STATS_CACHE_VERSION;
                    if (upgrade && previous && isClaudeStale(previous)) {
                        (0, statsCache_1.accumulateUpgradeBaseline)(upgrade.baseline, previous, next, GLOBAL_STATS_UPGRADE_FIELDS);
                    }
                }
                sessions[file.sessionKey] = next;
            }
            catch (error) {
                // A session file too large to read into a single V8 string throws
                // `RangeError: Invalid string length` (MAESTRO-M9). That's an expected
                // boundary for huge sessions, not a bug - skip it and keep aggregating
                // the rest. Mirrors the storage-layer carve-out in
                // claude-/codex-session-storage.ts.
                if (error instanceof RangeError) {
                    logger_1.logger.warn(`${label} session file too large to parse: ${file.sessionKey}`, LOG_CONTEXT);
                }
                else if ((0, session_read_errors_1.isExpectedSessionReadError)(error)) {
                    // Unreadable or vanished transcript - environmental, see
                    // EXPECTED_SESSION_READ_ERROR_CODES (MAESTRO-W9).
                    logger_1.logger.warn(`${label} session file not readable: ${file.sessionKey}`, LOG_CONTEXT, {
                        error,
                    });
                }
                else {
                    void (0, sentry_1.captureException)(error);
                    logger_1.logger.warn(`Failed to parse ${label} session: ${file.sessionKey}`, LOG_CONTEXT, {
                        error,
                    });
                }
            }
        }
    }
}
