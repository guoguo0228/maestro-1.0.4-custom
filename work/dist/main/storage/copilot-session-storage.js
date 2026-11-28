"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CopilotSessionStorage = void 0;
const path_1 = __importDefault(require("path"));
const os_1 = __importDefault(require("os"));
const promises_1 = __importDefault(require("fs/promises"));
const logger_1 = require("../utils/logger");
const sentry_1 = require("../utils/sentry");
const remote_fs_1 = require("../utils/remote-fs");
const concurrency_1 = require("../utils/concurrency");
const base_session_storage_1 = require("./base-session-storage");
const remote_error_utils_1 = require("./remote-error-utils");
const modelUsage_1 = require("../../shared/modelUsage");
const LOG_CONTEXT = '[CopilotSessionStorage]';
/**
 * Skip remote sessions whose `events.jsonl` exceeds this size - they can't be
 * read in a single `cat` without blowing past `EXEC_MAX_BUFFER`, and they're
 * almost always corrupted/runaway logs in practice.
 */
const MAX_REMOTE_EVENTS_FILE_SIZE = 100 * 1024 * 1024;
/**
 * Resolve the local Copilot session state directory.
 *
 * `accountDir` is the Copilot home an agent was pointed at (`COPILOT_HOME`),
 * not the `session-state` subdir; leaving it undefined reads the default
 * account. The env fallback reads Maestro's OWN environment, which only helps
 * a user who exported the var in their shell profile: a per-agent
 * `COPILOT_HOME` never lands in this process, and reaches here as `accountDir`.
 *
 * The var is `COPILOT_HOME`, not `COPILOT_CONFIG_DIR`. GitHub's CLI docs are
 * explicit: "By default this directory is `~/.copilot`. To override it, set
 * `COPILOT_HOME`." No release has ever read `COPILOT_CONFIG_DIR`.
 */
function getLocalCopilotSessionStateDir(accountDir) {
    const configDir = accountDir || process.env.COPILOT_HOME || path_1.default.join(os_1.default.homedir(), '.copilot');
    return path_1.default.join(configDir, 'session-state');
}
/** Strip surrounding quotes and unescape common YAML sequences in scalar values. */
function normalizeYamlScalar(value) {
    let trimmed = value.trim();
    if ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
        const inner = trimmed.slice(1, -1);
        // Unescape common sequences within double-quoted scalars
        return trimmed.startsWith('"') ? inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\') : inner;
    }
    const inlineCommentIndex = trimmed.search(/\s+#/);
    if (inlineCommentIndex >= 0) {
        trimmed = trimmed.slice(0, inlineCommentIndex).trim();
    }
    return trimmed;
}
const WORKSPACE_METADATA_KEYS = new Set([
    'id',
    'cwd',
    'git_root',
    'repository',
    'branch',
    'summary',
    'created_at',
    'updated_at',
]);
/** Normalize a workspace metadata key from camelCase/kebab-case to the canonical snake_case form. */
function normalizeWorkspaceMetadataKey(key) {
    const normalized = key
        .trim()
        .replace(/-/g, '_')
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .toLowerCase();
    return WORKSPACE_METADATA_KEYS.has(normalized)
        ? normalized
        : null;
}
/** Parse workspace.yaml content into typed metadata, tolerating format variations. */
function parseWorkspaceMetadata(content, sessionId) {
    const metadata = { id: sessionId };
    for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || line === '---' || line === '...')
            continue;
        const match = rawLine.match(/^\s*([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
        if (!match)
            continue;
        const key = normalizeWorkspaceMetadataKey(match[1]);
        if (!key)
            continue;
        const value = normalizeYamlScalar(match[2]);
        if (!value)
            continue;
        metadata[key] = value;
    }
    return metadata;
}
/** Normalize a filesystem path for cross-platform comparison. Case-folds Windows-style paths (drive letter prefix). */
function normalizePath(value) {
    if (!value)
        return null;
    let normalized = value.replace(/\\/g, '/').replace(/\/+$/, '');
    // Preserve POSIX root "/" - stripping its trailing slash would produce ""
    if (!normalized && value === '/')
        normalized = '/';
    // Case-fold Windows-style paths (e.g., C:/Users) for case-insensitive comparison
    if (/^[A-Za-z]:/.test(normalized)) {
        normalized = normalized.toLowerCase();
    }
    return normalized;
}
/** Check whether session metadata matches the given project path. */
function matchesProject(metadata, projectPath) {
    const normalizedProject = normalizePath(projectPath);
    const gitRoot = normalizePath(metadata.git_root);
    const cwd = normalizePath(metadata.cwd);
    if (!normalizedProject)
        return true;
    return (gitRoot === normalizedProject ||
        cwd === normalizedProject ||
        cwd?.startsWith(`${normalizedProject}/`) === true);
}
/** Convert Copilot tool requests into a normalized tool-use structure. */
function buildToolUse(toolRequests) {
    if (!toolRequests?.length)
        return undefined;
    const toolUse = toolRequests
        .filter((tool) => tool.name)
        .map((tool) => ({
        name: tool.name,
        id: tool.toolCallId,
        input: tool.arguments,
    }));
    return toolUse.length > 0 ? toolUse : undefined;
}
/** Parse events.jsonl content into messages, statistics, and content indicators. */
function parseEvents(content) {
    const messages = [];
    let firstAssistantMessage = '';
    let firstUserMessage = '';
    let parsedEventCount = 0;
    let malformedEventCount = 0;
    const stats = {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        durationSeconds: 0,
    };
    const modelAcc = new modelUsage_1.ModelUsageAccumulator();
    for (const line of content.split(/\r?\n/)) {
        if (!line.trim())
            continue;
        try {
            const entry = JSON.parse(line);
            parsedEventCount += 1;
            if (entry.type === 'user.message') {
                const contentText = entry.data?.content || '';
                if (contentText.trim()) {
                    firstUserMessage || (firstUserMessage = contentText);
                    messages.push({
                        type: 'user',
                        role: 'user',
                        content: contentText,
                        timestamp: entry.timestamp || '',
                        uuid: entry.id || `copilot-user-${messages.length}`,
                    });
                }
                continue;
            }
            if (entry.type === 'assistant.message') {
                const contentText = entry.data?.content || '';
                const toolUse = buildToolUse(entry.data?.toolRequests);
                if (contentText.trim() || toolUse) {
                    firstAssistantMessage || (firstAssistantMessage = contentText);
                    messages.push({
                        type: 'assistant',
                        role: 'assistant',
                        content: contentText,
                        timestamp: entry.timestamp || '',
                        uuid: entry.id || `copilot-assistant-${messages.length}`,
                        toolUse,
                    });
                }
                continue;
            }
            if (entry.type === 'session.shutdown') {
                const modelMetrics = entry.data?.modelMetrics || {};
                for (const [modelId, metric] of Object.entries(modelMetrics)) {
                    stats.inputTokens += metric.usage?.inputTokens || 0;
                    stats.outputTokens += metric.usage?.outputTokens || 0;
                    stats.cacheReadTokens += metric.usage?.cacheReadTokens || 0;
                    stats.cacheCreationTokens += metric.usage?.cacheWriteTokens || 0;
                    modelAcc.add(modelId, {
                        inputTokens: metric.usage?.inputTokens || 0,
                        outputTokens: metric.usage?.outputTokens || 0,
                        cacheReadTokens: metric.usage?.cacheReadTokens || 0,
                        cacheCreationTokens: metric.usage?.cacheWriteTokens || 0,
                    });
                }
                if (entry.data?.sessionDurationMs) {
                    stats.durationSeconds = Math.max(0, Math.floor(entry.data.sessionDurationMs / 1000));
                }
                continue;
            }
            if (entry.type === 'result' && entry.usage?.sessionDurationMs) {
                stats.durationSeconds = Math.max(0, Math.floor(entry.usage.sessionDurationMs / 1000));
            }
        }
        catch {
            malformedEventCount += 1;
            // Ignore malformed lines so a single bad event does not hide the whole session.
        }
    }
    const hasMeaningfulContent = messages.length > 0 ||
        stats.inputTokens > 0 ||
        stats.outputTokens > 0 ||
        stats.cacheReadTokens > 0 ||
        stats.cacheCreationTokens > 0 ||
        stats.durationSeconds > 0;
    return {
        messages,
        firstAssistantMessage,
        firstUserMessage,
        stats,
        parsedEventCount,
        malformedEventCount,
        hasMeaningfulContent,
        byModel: modelAcc.isEmpty ? undefined : modelAcc.finalize(),
    };
}
/** Recursively calculate the total size of a local directory in bytes. */
async function getLocalDirectorySize(sessionDir) {
    try {
        const entries = await promises_1.default.readdir(sessionDir, { withFileTypes: true });
        let total = 0;
        for (const entry of entries) {
            const entryPath = path_1.default.join(sessionDir, entry.name);
            if (entry.isDirectory()) {
                total += await getLocalDirectorySize(entryPath);
            }
            else {
                const stat = await promises_1.default.stat(entryPath);
                total += stat.size;
            }
        }
        return total;
    }
    catch (error) {
        const code = error?.code;
        if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM') {
            return 0;
        }
        (0, sentry_1.captureException)(error, { operation: 'copilotStorage:getLocalDirectorySize', sessionDir });
        return 0;
    }
}
/**
 * Session storage implementation for GitHub Copilot CLI.
 *
 * Reads session metadata from `~/.copilot/session-state/<sessionId>/workspace.yaml`
 * and conversation history from `events.jsonl`. Supports both local and SSH remote access.
 */
class CopilotSessionStorage extends base_session_storage_1.BaseSessionStorage {
    constructor() {
        super(...arguments);
        this.agentId = 'copilot-cli';
    }
    /** Remote session state directory path using POSIX tilde expansion. */
    getRemoteSessionStateDir() {
        return '~/.copilot/session-state';
    }
    /**
     * Resolve the session state base directory (local or remote).
     *
     * `accountDir` only applies locally: a remote agent's `COPILOT_HOME` names a
     * directory on THAT host, and the remote path already expands `~` there.
     */
    getSessionStateDir(sshConfig, accountDir) {
        return sshConfig ? this.getRemoteSessionStateDir() : getLocalCopilotSessionStateDir(accountDir);
    }
    /** Resolve the directory path for a specific session. */
    getSessionDir(sessionId, sshConfig, accountDir) {
        return sshConfig
            ? path_1.default.posix.join(this.getRemoteSessionStateDir(), sessionId)
            : path_1.default.join(getLocalCopilotSessionStateDir(accountDir), sessionId);
    }
    /** Resolve the workspace.yaml path for a specific session. */
    getWorkspacePath(sessionId, sshConfig, accountDir) {
        return sshConfig
            ? path_1.default.posix.join(this.getSessionDir(sessionId, sshConfig), 'workspace.yaml')
            : path_1.default.join(this.getSessionDir(sessionId, undefined, accountDir), 'workspace.yaml');
    }
    /** Resolve the events.jsonl path for a specific session. */
    getEventsPath(sessionId, sshConfig, accountDir) {
        return sshConfig
            ? path_1.default.posix.join(this.getSessionDir(sessionId, sshConfig), 'events.jsonl')
            : path_1.default.join(this.getSessionDir(sessionId, undefined, accountDir), 'events.jsonl');
    }
    /**
     * List all Copilot sessions matching the given project path.
     *
     * `accountDir` selects which `COPILOT_HOME` account's sessions to read;
     * undefined reads the default account. See {@link AgentSessionStorage}.
     */
    async listSessions(projectPath, sshConfig, accountDir) {
        if (sshConfig) {
            return this.listSessionsRemote(projectPath, sshConfig);
        }
        const sessionIds = await this.listSessionIds(undefined, accountDir);
        const sessions = await Promise.all(sessionIds.map((sessionId) => this.loadSessionInfo(projectPath, sessionId, undefined, undefined, accountDir)));
        return sessions
            .filter((session) => session !== null)
            .sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
    }
    /**
     * List sessions on a remote host via SSH.
     *
     * Three changes from the local path that all come from sshd's `MaxStartups`
     * cap: (1) bulk-stat every session's `events.jsonl` in a single round-trip
     * so we can drop oversized logs before reading them; (2) cap the per-session
     * fan-out to {@link REMOTE_SESSION_READ_CONCURRENCY} so a project with many
     * sessions doesn't burst past the connection limit and silently lose
     * entries; (3) reuse the bulk-stat size for `sizeBytes` instead of issuing
     * an extra `du` call per session.
     */
    async listSessionsRemote(projectPath, sshConfig) {
        const sessionIds = await this.listSessionIds(sshConfig);
        if (sessionIds.length === 0)
            return [];
        const eventsStats = await this.bulkStatEventsRemote(sshConfig);
        // Filter out sessions whose events.jsonl exceeds the read budget. Sessions
        // without an entry (no events.jsonl yet) are kept and let `loadSessionInfo`
        // classify them - bulk stat output is best-effort metadata, not gating.
        const eligibleIds = sessionIds.filter((id) => {
            const stat = eventsStats.get(id);
            if (!stat)
                return true;
            if (stat.size > MAX_REMOTE_EVENTS_FILE_SIZE) {
                logger_1.logger.info(`Skipping oversized Copilot session ${id} (${stat.size} bytes > ${MAX_REMOTE_EVENTS_FILE_SIZE})`, LOG_CONTEXT);
                return false;
            }
            return true;
        });
        const sessions = await (0, concurrency_1.mapWithConcurrency)(eligibleIds, concurrency_1.REMOTE_SESSION_READ_CONCURRENCY, (sessionId) => this.loadSessionInfo(projectPath, sessionId, sshConfig, eventsStats.get(sessionId)?.size));
        return sessions
            .filter((session) => session !== null)
            .sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
    }
    /**
     * Cursor-paginated listing optimized for hosts with thousands of sessions.
     *
     * Copilot stores every session under a single global
     * `~/.copilot/session-state/<sessionId>/` directory regardless of project,
     * so the base-class "load everything, then slice" pattern reads
     * `workspace.yaml` AND `events.jsonl` for every session on the host before
     * returning a single page. Over SSH that's hundreds-to-thousands of
     * round-trips.
     *
     * This override:
     *   1. Bulk-stats every `events.jsonl` in one round-trip (sizes + mtimes).
     *   2. Sorts session ids by mtime descending - no file content read.
     *   3. Scans forward from the cursor in concurrency-bounded batches, doing
     *      the full `loadSessionInfo` only until the page is filled. Sessions
     *      that don't match the project bail out cheaply after the
     *      `workspace.yaml` read (no `events.jsonl` read or directory size).
     *
     * `nextCursor` is the id of the last *matched* session - the next call
     * resumes immediately after it. Non-matching sessions read past that
     * boundary in the final batch get re-scanned on the next page; that's
     * wasted work but keeps the cursor monotonic and correct.
     *
     * `totalCount` is the *unfiltered* candidate count. We don't know the
     * per-project total without a full scan, and the renderer treats this as
     * an upper bound for "X of Y" hints.
     */
    async listSessionsPaginated(projectPath, options, sshConfig) {
        const { cursor, limit = 100 } = options || {};
        const candidates = await this.collectCandidates(sshConfig);
        if (candidates.length === 0) {
            return { sessions: [], hasMore: false, totalCount: 0, nextCursor: null };
        }
        let scanIndex = 0;
        if (cursor) {
            const idx = candidates.findIndex((c) => c.sessionId === cursor);
            scanIndex = idx >= 0 ? idx + 1 : 0;
        }
        const totalCount = candidates.length;
        const matched = [];
        let lastMatchedIndex = scanIndex - 1;
        // Amortize SSH round-trip cost: scan more than `limit` per batch so
        // non-matching sessions don't serialize the fan-out. 4× concurrency is
        // a balance - bigger batches waste fewer batches when sparse matches,
        // but waste more reads when the page fills before the batch ends.
        const batchSize = concurrency_1.REMOTE_SESSION_READ_CONCURRENCY * 4;
        while (scanIndex < candidates.length && matched.length < limit) {
            const batchEnd = Math.min(scanIndex + batchSize, candidates.length);
            const batch = candidates.slice(scanIndex, batchEnd);
            const batchResults = await (0, concurrency_1.mapWithConcurrency)(batch, concurrency_1.REMOTE_SESSION_READ_CONCURRENCY, (c) => this.loadSessionInfo(projectPath, c.sessionId, sshConfig, c.size));
            for (let i = 0; i < batchResults.length; i++) {
                const info = batchResults[i];
                if (info) {
                    matched.push(info);
                    lastMatchedIndex = scanIndex + i;
                    if (matched.length >= limit)
                        break;
                }
            }
            if (matched.length >= limit)
                break;
            scanIndex = batchEnd;
        }
        const hasMore = lastMatchedIndex + 1 < candidates.length;
        const nextCursor = hasMore && lastMatchedIndex >= 0 ? candidates[lastMatchedIndex].sessionId : null;
        logger_1.logger.info(`Paginated Copilot sessions${sshConfig ? ' (remote via SSH)' : ''}: returned ${matched.length} of ${totalCount} candidates (cursor: ${cursor || 'null'}, nextCursor: ${nextCursor || 'null'}, hasMore: ${hasMore})`, LOG_CONTEXT);
        return {
            sessions: matched,
            hasMore,
            totalCount,
            nextCursor,
        };
    }
    /**
     * Build the sorted candidate list used by paginated listing. Joins the
     * session-id directory listing with the bulk events.jsonl stat so we
     * keep sessions whose events.jsonl is missing (they get mtime=0 and
     * `loadSessionInfo` will classify them) - matches the existing
     * "best-effort metadata, not gating" contract from listSessionsRemote.
     */
    async collectCandidates(sshConfig) {
        const sessionIds = await this.listSessionIds(sshConfig);
        if (sessionIds.length === 0)
            return [];
        const stats = sshConfig
            ? await this.bulkStatEventsRemote(sshConfig)
            : await this.bulkStatEventsLocal();
        const candidates = [];
        for (const sessionId of sessionIds) {
            const stat = stats.get(sessionId);
            if (stat && stat.size > MAX_REMOTE_EVENTS_FILE_SIZE) {
                logger_1.logger.info(`Skipping oversized Copilot session ${sessionId} (${stat.size} bytes > ${MAX_REMOTE_EVENTS_FILE_SIZE})`, LOG_CONTEXT);
                continue;
            }
            candidates.push({
                sessionId,
                mtime: stat?.mtime ?? 0,
                size: stat?.size ?? 0,
            });
        }
        candidates.sort((a, b) => b.mtime - a.mtime);
        return candidates;
    }
    /**
     * Local counterpart of {@link bulkStatEventsRemote}: stat every
     * `events.jsonl` under the session-state directory in parallel. Sessions
     * with missing events files are simply absent from the map (caller treats
     * that as "no stats").
     */
    async bulkStatEventsLocal() {
        const stats = new Map();
        const dir = getLocalCopilotSessionStateDir();
        let dirNames;
        try {
            const entries = await promises_1.default.readdir(dir, { withFileTypes: true });
            dirNames = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
        }
        catch (error) {
            const code = error?.code;
            if (code !== 'ENOENT' && code !== 'EACCES' && code !== 'EPERM') {
                (0, sentry_1.captureException)(error, { operation: 'copilotStorage:bulkStatEventsLocal' });
            }
            return stats;
        }
        await Promise.all(dirNames.map(async (name) => {
            const eventsPath = path_1.default.join(dir, name, 'events.jsonl');
            try {
                const stat = await promises_1.default.stat(eventsPath);
                stats.set(name, { size: stat.size, mtime: stat.mtimeMs });
            }
            catch {
                // No events.jsonl yet - leave the session out of stats; the
                // caller still keeps it as a candidate with mtime=0.
            }
        }));
        return stats;
    }
    /**
     * Bulk-stat every session's `events.jsonl` in one SSH call. Returns a map
     * keyed by session id. Empty on failure - the caller falls back to per-
     * session reads, so a stat outage degrades gracefully.
     */
    async bulkStatEventsRemote(sshConfig) {
        const result = await (0, remote_fs_1.bulkStatFileInSubdirsRemote)(this.getRemoteSessionStateDir(), 'events.jsonl', sshConfig);
        const stats = new Map();
        if (!result.success || !result.data) {
            if (result.error && !(0, remote_error_utils_1.isExpectedRemoteError)(result.error)) {
                logger_1.logger.warn(`Unexpected SSH failure bulk-stating Copilot events: ${result.error}`, LOG_CONTEXT);
            }
            return stats;
        }
        for (const entry of result.data) {
            stats.set(entry.name, { size: entry.size, mtime: entry.mtime });
        }
        return stats;
    }
    /** Read messages from a Copilot session's events.jsonl file. */
    async readSessionMessages(_projectPath, sessionId, options, sshConfig) {
        // Guard: verify session belongs to the requested project before returning content
        if (!(await this.sessionMatchesProject(sessionId, _projectPath, sshConfig))) {
            return { messages: [], total: 0, hasMore: false };
        }
        const eventsContent = await this.readEventsFile(sessionId, sshConfig);
        if (!eventsContent) {
            return { messages: [], total: 0, hasMore: false };
        }
        const { messages } = parseEvents(eventsContent);
        return base_session_storage_1.BaseSessionStorage.applyMessagePagination(messages, options);
    }
    /** Get searchable user/assistant messages for session search. */
    async getSearchableMessages(sessionId, _projectPath, sshConfig) {
        // Guard: verify session belongs to the requested project before returning content
        if (!(await this.sessionMatchesProject(sessionId, _projectPath, sshConfig))) {
            return [];
        }
        const eventsContent = await this.readEventsFile(sessionId, sshConfig);
        if (!eventsContent) {
            return [];
        }
        return parseEvents(eventsContent)
            .messages.filter((message) => message.role === 'user' || message.role === 'assistant')
            .map((message) => ({
            role: message.role,
            textContent: message.content,
        }))
            .filter((message) => message.textContent.trim().length > 0);
    }
    /** Get the filesystem path to a session's events.jsonl file. */
    getSessionPath(_projectPath, sessionId, sshConfig) {
        return this.getEventsPath(sessionId, sshConfig);
    }
    /** Delete a message pair. Not supported for Copilot sessions. */
    async deleteMessagePair(_projectPath, _sessionId, _userMessageUuid, _fallbackContent, _sshConfig) {
        return {
            success: false,
            error: 'Deleting Copilot session history is not supported.',
        };
    }
    /** Check whether a session belongs to the given project. Returns true if ownership cannot be determined (fail-open for missing metadata). */
    async sessionMatchesProject(sessionId, projectPath, sshConfig) {
        try {
            const workspacePath = this.getWorkspacePath(sessionId, sshConfig);
            const workspaceContent = sshConfig
                ? await this.readRemoteFile(workspacePath, sshConfig)
                : await promises_1.default.readFile(workspacePath, 'utf8');
            if (!workspaceContent)
                return false; // No metadata → can't verify ownership, fail-closed
            const metadata = parseWorkspaceMetadata(workspaceContent, sessionId);
            return matchesProject(metadata, projectPath);
        }
        catch {
            return false; // Missing/unreadable metadata → fail-closed
        }
    }
    /** List all session directory names from the session state directory. */
    async listSessionIds(sshConfig, accountDir) {
        const sessionStateDir = this.getSessionStateDir(sshConfig, accountDir);
        if (sshConfig) {
            const result = await (0, remote_fs_1.readDirRemote)(sessionStateDir, sshConfig);
            if (!result.success || !result.data) {
                if (!(0, remote_error_utils_1.isExpectedRemoteError)(result.error)) {
                    logger_1.logger.warn(`Unexpected SSH failure listing Copilot sessions: ${result.error}`, LOG_CONTEXT);
                    (0, sentry_1.captureException)(new Error(result.error || 'readDirRemote failed'), {
                        operation: 'copilotStorage:listSessionIds:remote',
                        sessionStateDir,
                    });
                }
                return [];
            }
            return result.data.filter((entry) => entry.isDirectory).map((entry) => entry.name);
        }
        try {
            const entries = await promises_1.default.readdir(sessionStateDir, { withFileTypes: true });
            return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
        }
        catch (error) {
            const code = error?.code;
            if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM') {
                return [];
            }
            (0, sentry_1.captureException)(error, { operation: 'copilotStorage:listSessionIds' });
            return [];
        }
    }
    /**
     * Load session metadata and event statistics for a single session.
     *
     * `precomputedSizeBytes` lets the SSH path inject the size we already
     * gathered via {@link bulkStatEventsRemote}, avoiding a redundant per-
     * session `du` round-trip. Local callers leave it undefined and we fall
     * back to the existing local/remote size helpers.
     */
    async loadSessionInfo(projectPath, sessionId, sshConfig, precomputedSizeBytes, accountDir) {
        const sessionDir = this.getSessionDir(sessionId, sshConfig, accountDir);
        const workspacePath = this.getWorkspacePath(sessionId, sshConfig, accountDir);
        try {
            const workspaceContent = sshConfig
                ? await this.readRemoteFile(workspacePath, sshConfig)
                : await promises_1.default.readFile(workspacePath, 'utf8');
            if (!workspaceContent) {
                return null;
            }
            const metadata = parseWorkspaceMetadata(workspaceContent, sessionId);
            if (!matchesProject(metadata, projectPath)) {
                return null;
            }
            const eventsContent = await this.readEventsFile(sessionId, sshConfig, accountDir);
            if (!eventsContent?.trim()) {
                logger_1.logger.debug(`Skipping Copilot session ${sessionId} with empty events log`, LOG_CONTEXT);
                return null;
            }
            const parsedEvents = parseEvents(eventsContent);
            if (!parsedEvents.hasMeaningfulContent) {
                logger_1.logger.debug(`Skipping Copilot session ${sessionId} without meaningful event content`, LOG_CONTEXT, {
                    parsedEventCount: parsedEvents.parsedEventCount,
                    malformedEventCount: parsedEvents.malformedEventCount,
                });
                return null;
            }
            let sizeBytes;
            if (precomputedSizeBytes !== undefined) {
                sizeBytes = precomputedSizeBytes;
            }
            else if (sshConfig) {
                sizeBytes = await this.getRemoteDirectorySize(sessionDir, sshConfig);
            }
            else {
                sizeBytes = await getLocalDirectorySize(sessionDir);
            }
            const projectRoot = metadata.git_root || metadata.cwd || projectPath;
            // Prefer metadata timestamps; fall back to workspace file mtime (local only)
            // before using current time as a last resort.
            let fallbackTimestamp;
            if (!metadata.created_at && !metadata.updated_at && !sshConfig) {
                try {
                    const workspaceStat = await promises_1.default.stat(workspacePath);
                    fallbackTimestamp = new Date(workspaceStat.mtimeMs).toISOString();
                }
                catch {
                    // stat failure is non-critical
                }
            }
            const timestamp = metadata.created_at || metadata.updated_at || fallbackTimestamp || new Date().toISOString();
            const modifiedAt = metadata.updated_at || timestamp;
            const preview = parsedEvents.firstAssistantMessage ||
                parsedEvents.firstUserMessage ||
                metadata.summary ||
                'Copilot session';
            return {
                sessionId: metadata.id,
                projectPath: projectRoot,
                timestamp,
                modifiedAt,
                firstMessage: preview.slice(0, 200),
                messageCount: parsedEvents.messages.length,
                sizeBytes,
                inputTokens: parsedEvents.stats.inputTokens,
                outputTokens: parsedEvents.stats.outputTokens,
                cacheReadTokens: parsedEvents.stats.cacheReadTokens,
                cacheCreationTokens: parsedEvents.stats.cacheCreationTokens,
                durationSeconds: parsedEvents.stats.durationSeconds,
                byModel: sshConfig ? undefined : parsedEvents.byModel,
            };
        }
        catch (error) {
            const code = error?.code;
            if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM') {
                logger_1.logger.debug(`Expected failure loading Copilot session ${sessionId}: ${code}`, LOG_CONTEXT);
            }
            else {
                logger_1.logger.warn(`Unexpected failure loading Copilot session ${sessionId}`, LOG_CONTEXT, {
                    error,
                });
                (0, sentry_1.captureException)(error, { operation: 'copilotStorage:loadSessionInfo', sessionId });
            }
            return null;
        }
    }
    /** Read the events.jsonl file content for a session. Returns null on missing/unreadable files. */
    async readEventsFile(sessionId, sshConfig, accountDir) {
        const eventsPath = this.getEventsPath(sessionId, sshConfig, accountDir);
        try {
            return sshConfig
                ? await this.readRemoteFile(eventsPath, sshConfig)
                : await promises_1.default.readFile(eventsPath, 'utf8');
        }
        catch (error) {
            const code = error?.code;
            if (code === 'ENOENT' || code === 'EACCES' || code === 'EPERM') {
                return null;
            }
            (0, sentry_1.captureException)(error, { operation: 'copilotStorage:readEventsFile', sessionId });
            return null;
        }
    }
    /** Read a file from a remote host via SSH. Returns null on not-found; reports unexpected failures to Sentry. */
    async readRemoteFile(filePath, sshConfig) {
        const result = await (0, remote_fs_1.readFileRemote)(filePath, sshConfig);
        if (result.success && result.data != null)
            return result.data;
        if (!(0, remote_error_utils_1.isExpectedRemoteError)(result.error)) {
            logger_1.logger.warn(`Unexpected SSH failure reading ${filePath}: ${result.error}`, LOG_CONTEXT);
            (0, sentry_1.captureException)(new Error(result.error || 'readFileRemote failed'), {
                operation: 'copilotStorage:readRemoteFile',
                filePath,
            });
        }
        return null;
    }
    /** Calculate the total size of a session directory on a remote host. Returns 0 on not-found; reports unexpected failures. */
    async getRemoteDirectorySize(sessionDir, sshConfig) {
        const result = await (0, remote_fs_1.directorySizeRemote)(sessionDir, sshConfig);
        if (result.success && result.data != null)
            return result.data;
        if (!(0, remote_error_utils_1.isExpectedRemoteError)(result.error)) {
            logger_1.logger.warn(`Unexpected SSH failure sizing ${sessionDir}: ${result.error}`, LOG_CONTEXT);
            (0, sentry_1.captureException)(new Error(result.error || 'directorySizeRemote failed'), {
                operation: 'copilotStorage:getRemoteDirectorySize',
                sessionDir,
            });
        }
        return 0;
    }
}
exports.CopilotSessionStorage = CopilotSessionStorage;
