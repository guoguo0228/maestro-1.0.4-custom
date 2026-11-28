"use strict";
/**
 * Claude Code Session Storage Implementation
 *
 * This module implements the AgentSessionStorage interface for Claude Code.
 * Claude Code stores sessions as JSONL files in ~/.claude/projects/<encoded-path>/
 *
 * File structure:
 * - Each session is a .jsonl file named <session-id>.jsonl
 * - Each line is a JSON object with type, timestamp, message, etc.
 * - User and assistant messages contain the actual conversation
 * - Result messages contain token usage and cost information
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ClaudeSessionStorage = void 0;
const path_1 = __importDefault(require("path"));
const os_1 = __importDefault(require("os"));
const promises_1 = __importDefault(require("fs/promises"));
const electron_store_1 = __importDefault(require("electron-store"));
const logger_1 = require("../utils/logger");
const sentry_1 = require("../utils/sentry");
const session_read_errors_1 = require("../utils/session-read-errors");
const statsCache_1 = require("../utils/statsCache");
const remote_fs_1 = require("../utils/remote-fs");
const concurrency_1 = require("../utils/concurrency");
const session_info_cache_1 = require("./session-info-cache");
const transcript_parse_pool_1 = require("../transcript-parse/transcript-parse-pool");
const transcript_parse_tasks_1 = require("../transcript-parse/transcript-parse-tasks");
const base_session_storage_1 = require("./base-session-storage");
const jsonl_stream_1 = require("../utils/jsonl-stream");
const claude_session_origins_1 = require("./claude-session-origins");
const provider_account_dirs_1 = require("../agents/provider-account-dirs");
const LOG_CONTEXT = '[ClaudeSessionStorage]';
const MAX_SESSION_FILE_SIZE = 100 * 1024 * 1024; // 100 MB
/**
 * Matches the synthetic placeholder text the harness writes alongside an image
 * content block, e.g. "[Image: original 2808x1566, displayed at 2000x1115.
 * Multiply coordinates by 1.40 to map to original image.]". When we recover the
 * real image we drop this text so the restored bubble isn't a duplicate.
 */
const IMAGE_PLACEHOLDER_PATTERN = /^\s*\[Image:[^\]]*to map to original image\.?\]\s*$/;
function isImagePlaceholderText(text) {
    return typeof text === 'string' && IMAGE_PLACEHOLDER_PATTERN.test(text);
}
/**
 * Remove any synthetic `[Image: ...]` placeholder lines from a text blob,
 * returning the trimmed remainder. A message that is nothing but placeholder
 * lines collapses to an empty string so callers can drop it entirely.
 */
function stripImagePlaceholderLines(text) {
    return text
        .split('\n')
        .filter((line) => !isImagePlaceholderText(line))
        .join('\n')
        .trim();
}
/**
 * One transcript line as a displayable message, or null when the line is not a
 * user/assistant turn, has nothing to show, or is malformed.
 */
function parseClaudeTranscriptMessage(line) {
    try {
        return claudeTranscriptEntryToMessage(JSON.parse(line));
    }
    catch {
        // Skip malformed lines: invalid JSON, or valid JSON whose shape breaks
        // the conversion (a null content block). One damaged record must not
        // fail the whole read and lock the user out of the conversation.
        return null;
    }
}
function claudeTranscriptEntryToMessage(entry) {
    if (entry?.type !== 'user' && entry?.type !== 'assistant')
        return null;
    let msgContent = '';
    let toolUse = undefined;
    let images;
    if (entry.message?.content) {
        if (typeof entry.message.content === 'string') {
            msgContent = entry.message.content;
        }
        else if (Array.isArray(entry.message.content)) {
            const textBlocks = entry.message.content.filter((b) => b.type === 'text');
            const toolBlocks = entry.message.content.filter((b) => b.type === 'tool_use');
            const imageBlocks = entry.message.content.filter((b) => b.type === 'image');
            // Reconstruct base64 data URLs from image content blocks so a
            // resumed tab re-renders the original images instead of falling
            // back to the harness's synthetic `[Image: ...]` placeholder text.
            if (imageBlocks.length > 0) {
                const urls = imageBlocks
                    .map((b) => {
                    const src = b.source;
                    if (src?.type === 'base64' && src.media_type && src.data) {
                        return `data:${src.media_type};base64,${src.data}`;
                    }
                    return null;
                })
                    .filter((url) => url !== null);
                if (urls.length > 0) {
                    images = urls;
                }
            }
            // Always drop the synthetic `[Image: ... Multiply coordinates by
            // ...]` placeholder lines. They are redundant either way: when the
            // image is in this same message we render the recovered image, and
            // when the placeholder arrives as its own follow-up message it is a
            // text echo of an image already shown in a prior message. Filtering
            // line-by-line lets a placeholder-only message collapse to empty so
            // it is dropped entirely below.
            msgContent = stripImagePlaceholderLines(textBlocks.map((b) => b.text || '').join('\n'));
            if (toolBlocks.length > 0) {
                toolUse = toolBlocks;
            }
        }
    }
    if (!(msgContent && msgContent.trim()) && !toolUse && !images)
        return null;
    return {
        type: entry.type,
        role: entry.message?.role,
        content: msgContent,
        timestamp: entry.timestamp,
        uuid: entry.uuid,
        toolUse,
        ...(images && { images }),
    };
}
/**
 * Parse session content and extract metadata. Used for content already in hand
 * (an SSH read); a LOCAL file goes through the worker pool in `parseSessionFile`.
 */
function parseSessionContent(content, sessionId, projectPath, stats, subagentContents = []) {
    try {
        return (0, transcript_parse_tasks_1.parseClaudeSessionInfo)(content, sessionId, projectPath, stats, subagentContents);
    }
    catch (error) {
        logger_1.logger.error(`Error parsing session content for session: ${sessionId}`, LOG_CONTEXT, error);
        (0, sentry_1.captureException)(error, { operation: 'claudeStorage:parseSession', sessionId });
        return null;
    }
}
/**
 * Parse a session file and extract metadata (local filesystem)
 */
async function parseSessionFile(filePath, sessionId, projectPath, stats) {
    try {
        if (stats.size > MAX_SESSION_FILE_SIZE) {
            logger_1.logger.warn(`Skipping oversized session file: ${filePath}`, LOG_CONTEXT, {
                size: stats.size,
            });
            return null;
        }
        // Read and parsed on the worker pool: a transcript can run to hundreds of
        // MB, and parsing it here would block the main thread.
        return await (0, transcript_parse_pool_1.runTranscriptParse)({
            kind: 'claude-session-info',
            filePath,
            sessionId,
            projectPath,
            sizeBytes: stats.size,
            mtimeMs: stats.mtimeMs,
        });
    }
    catch (error) {
        if (error instanceof RangeError) {
            logger_1.logger.warn('Session file too large to parse', LOG_CONTEXT, { filePath });
            return null;
        }
        if ((0, session_read_errors_1.isExpectedSessionReadError)(error)) {
            // The transcript belongs to the Claude CLI, not to us - an unreadable
            // or vanished file is environmental, not a Maestro fault (MAESTRO-YH).
            logger_1.logger.warn('Session file not readable', LOG_CONTEXT, { filePath, error });
            return null;
        }
        logger_1.logger.error(`Error reading session file: ${filePath}`, LOG_CONTEXT, error);
        (0, sentry_1.captureException)(error, { operation: 'claudeStorage:readSessionFile', filePath });
        return null;
    }
}
/**
 * Parse a session file and extract metadata (remote via SSH)
 */
async function parseSessionFileRemote(filePath, sessionId, projectPath, stats, sshConfig) {
    try {
        if (stats.size > MAX_SESSION_FILE_SIZE) {
            logger_1.logger.warn(`Skipping oversized remote session file: ${filePath}`, LOG_CONTEXT, {
                size: stats.size,
            });
            return null;
        }
        const result = await (0, remote_fs_1.readFileRemote)(filePath, sshConfig);
        if (!result.success || !result.data) {
            logger_1.logger.error(`Failed to read remote session file: ${filePath} - ${result.error}`, LOG_CONTEXT);
            return null;
        }
        return parseSessionContent(result.data, sessionId, projectPath, stats);
    }
    catch (error) {
        logger_1.logger.error(`Error reading remote session file: ${filePath}`, LOG_CONTEXT, error);
        (0, sentry_1.captureException)(error, { operation: 'claudeStorage:readRemoteSessionFile', filePath });
        return null;
    }
}
/**
 * Claude Code Session Storage Implementation
 *
 * Provides access to Claude Code's local session storage at ~/.claude/projects/
 * Supports both local filesystem access and remote access via SSH.
 */
class ClaudeSessionStorage extends base_session_storage_1.BaseSessionStorage {
    constructor(originsStore) {
        super();
        this.agentId = 'claude-code';
        // Use provided store or create a new one
        this.originsStore =
            originsStore ||
                new electron_store_1.default({
                    name: 'claude-session-origins',
                    defaults: { origins: {} },
                });
    }
    /**
     * Get the Claude projects directory path (local).
     *
     * `configDir` selects which Anthropic account's transcripts to read: users
     * commonly run several accounts by pointing `CLAUDE_CONFIG_DIR` at separate
     * homes (`~/.claude`, `~/.claude-gmail`, ...), and each writes its own
     * `projects/` tree. Omit it for the default `~/.claude` account.
     */
    getProjectsDir(configDir) {
        return path_1.default.join(configDir ?? path_1.default.join(os_1.default.homedir(), '.claude'), 'projects');
    }
    /**
     * The local transcript of `sessionId`, in whichever account it was written.
     *
     * Session ids are UUIDs, so one names one file across every account dir.
     * The default account is tried first (the common case, and the only one when
     * accounts share a pool through a symlinked `projects/`); the other account
     * dirs are only scanned when it is not there. Without this, a tab whose agent
     * runs under a different `CLAUDE_CONFIG_DIR` could not be opened, resumed into
     * view, or edited from Maestro. Falls back to the default path so a missing
     * file still fails with the usual read error.
     */
    async locateLocalSessionFile(projectPath, sessionId) {
        const defaultFile = path_1.default.join(this.getEncodedProjectDir(projectPath), `${sessionId}.jsonl`);
        const exists = async (file) => {
            try {
                await promises_1.default.access(file);
                return true;
            }
            catch {
                return false;
            }
        };
        if (await exists(defaultFile))
            return defaultFile;
        for (const accountDir of await (0, provider_account_dirs_1.getProviderAccountDirs)('claude-code')) {
            const candidate = path_1.default.join(this.getEncodedProjectDir(projectPath, accountDir), `${sessionId}.jsonl`);
            if (candidate !== defaultFile && (await exists(candidate)))
                return candidate;
        }
        return defaultFile;
    }
    /**
     * Get the Claude projects directory path (remote via SSH)
     * On remote Linux hosts, ~ expands to the user's home directory
     */
    getRemoteProjectsDir(configDir) {
        return path_1.default.posix.join(configDir ?? '~/.claude', 'projects');
    }
    /**
     * Get the encoded project directory path (local). `configDir` scopes the read
     * to one Anthropic account's transcript tree (see {@link getProjectsDir}).
     */
    getEncodedProjectDir(projectPath, configDir) {
        const encodedPath = (0, statsCache_1.encodeClaudeProjectPath)(projectPath);
        return path_1.default.join(this.getProjectsDir(configDir), encodedPath);
    }
    /**
     * Get the encoded project directory path (remote)
     * Uses POSIX-style paths for remote Linux hosts
     */
    getRemoteEncodedProjectDir(projectPath, configDir) {
        const encodedPath = (0, statsCache_1.encodeClaudeProjectPath)(projectPath);
        return `${this.getRemoteProjectsDir(configDir)}/${encodedPath}`;
    }
    /**
     * Get origin info for sessions in a project
     */
    getProjectOrigins(projectPath) {
        const origins = this.originsStore.get('origins', {});
        return origins[projectPath] || {};
    }
    /**
     * Attach origin info to session metadata
     */
    attachOriginInfo(session, projectOrigins) {
        const originData = projectOrigins[session.sessionId];
        const origin = typeof originData === 'string' ? originData : originData?.origin;
        const sessionName = typeof originData === 'object' ? originData?.sessionName : undefined;
        const starred = typeof originData === 'object' ? originData?.starred : undefined;
        return {
            ...session,
            origin: origin,
            sessionName,
            starred,
        };
    }
    /**
     * Enumerate a project's transcript files with the cheap stats the parse cache
     * fingerprints on. Newest-first, 0-byte files (created but abandoned before
     * any content was written) dropped. Returns empty for a project that has no
     * transcript folder yet.
     */
    async statProjectSessionFiles(projectDir) {
        let filenames;
        try {
            filenames = await promises_1.default.readdir(projectDir);
        }
        catch (error) {
            // A project that has never been opened in Claude simply has no folder.
            if (error?.code === 'ENOENT') {
                return [];
            }
            // Everything else still throws: reporting an unreadable tree as "zero
            // sessions" would silently hide the user's transcripts. But the
            // environmental half of that set (a `~/.claude` owned by another user,
            // a restrictive umask) is the very condition this guard exists for, and
            // it recurs on every listing - so it stays a local warn. Only a genuinely
            // unexpected failure pages (MAESTRO-YH).
            if ((0, session_read_errors_1.isExpectedSessionReadError)(error)) {
                logger_1.logger.warn(`Session directory not readable: ${projectDir}`, LOG_CONTEXT, { error });
                throw error;
            }
            logger_1.logger.error(`Error listing session directory: ${projectDir}`, LOG_CONTEXT, error);
            (0, sentry_1.captureException)(error, {
                operation: 'claudeStorage:statProjectSessionFiles',
                projectDir,
            });
            throw error;
        }
        const stats = await Promise.all(filenames
            .filter((f) => f.endsWith('.jsonl'))
            .map(async (filename) => {
            const filePath = path_1.default.join(projectDir, filename);
            try {
                const stat = await promises_1.default.stat(filePath);
                return {
                    sessionId: filename.replace('.jsonl', ''),
                    filePath,
                    sizeBytes: stat.size,
                    mtimeMs: stat.mtimeMs,
                };
            }
            catch (error) {
                // The `fs.stat` races the directory listing above, so the entry can
                // already be gone or unreadable by the time we get here (MAESTRO-YH).
                if ((0, session_read_errors_1.isExpectedSessionReadError)(error)) {
                    logger_1.logger.warn(`Session file not stattable: ${filename}`, LOG_CONTEXT, { error });
                    return null;
                }
                logger_1.logger.error(`Error stating session file: ${filename}`, LOG_CONTEXT, error);
                (0, sentry_1.captureException)(error, { operation: 'claudeStorage:statSessionFile', filename });
                return null;
            }
        }));
        return stats
            .filter((s) => s !== null)
            .filter((s) => s.sizeBytes > 0)
            .sort((a, b) => b.mtimeMs - a.mtimeMs);
    }
    /**
     * Parse the given transcript files, serving unchanged ones from the shared
     * {@link getSessionInfoCache} rather than re-reading them. Origin/starred/name
     * are attached afterwards on purpose: they live in `originsStore` and change
     * without the transcript changing, so they must never be cached.
     *
     * @param prune - Only when `files` covers the whole project folder; a
     *   paginated caller passing one page must leave it off.
     */
    async parseSessionFilesCached(projectPath, projectDir, files, prune) {
        const byPath = new Map(files.map((file) => [file.filePath, file]));
        const refs = files.map((file) => ({
            key: file.filePath,
            fingerprint: (0, session_info_cache_1.fileFingerprint)(file.sizeBytes, file.mtimeMs),
            sizeBytes: file.sizeBytes,
        }));
        const sessions = await (0, session_info_cache_1.getSessionInfoCache)(this.agentId).resolve(projectDir, refs, async (ref) => {
            const file = byPath.get(ref.key);
            if (!file)
                return null;
            try {
                return await parseSessionFile(file.filePath, file.sessionId, projectPath, {
                    size: file.sizeBytes,
                    mtimeMs: file.mtimeMs,
                });
            }
            catch (error) {
                // Outer half of the same boundary `parseSessionFile` guards: the file
                // can vanish or become unreadable between the stat and the read.
                if ((0, session_read_errors_1.isExpectedSessionReadError)(error)) {
                    logger_1.logger.warn(`Session file not readable: ${file.filePath}`, LOG_CONTEXT, { error });
                    return null;
                }
                logger_1.logger.error(`Error processing session file: ${file.filePath}`, LOG_CONTEXT, error);
                (0, sentry_1.captureException)(error, {
                    operation: 'claudeStorage:processSessionFile',
                    filename: file.filePath,
                });
                return null;
            }
        }, { prune });
        const projectOrigins = this.getProjectOrigins(projectPath);
        return sessions.map((session) => this.attachOriginInfo(session, projectOrigins));
    }
    /**
     * @param configDir - Optional `CLAUDE_CONFIG_DIR` selecting which Anthropic
     *   account's transcripts to list. Omitted (the default) reads `~/.claude`,
     *   preserving existing behavior for every caller that doesn't multi-account.
     *   The Cost & Tokens accessor passes each discovered account dir so tokens
     *   from every account are counted, not just the default one.
     */
    async listSessions(projectPath, sshConfig, configDir) {
        // Use SSH remote access if config provided
        if (sshConfig) {
            return this.listSessionsRemote(projectPath, sshConfig, configDir);
        }
        const projectDir = this.getEncodedProjectDir(projectPath, configDir);
        const files = await this.statProjectSessionFiles(projectDir);
        if (files.length === 0) {
            // Still a full listing, so still prune: a project whose transcripts were
            // all deleted must drop its cache entries too, or a recreated file at the
            // same path with a matching fingerprint would serve stale metadata.
            await this.parseSessionFilesCached(projectPath, projectDir, [], true);
            logger_1.logger.info(`No Claude sessions found for project: ${projectPath}`, LOG_CONTEXT);
            return [];
        }
        const sessionsWithOrigins = await this.parseSessionFilesCached(projectPath, projectDir, files, true);
        logger_1.logger.info(`Found ${sessionsWithOrigins.length} Claude sessions for project: ${projectPath}`, LOG_CONTEXT);
        return sessionsWithOrigins;
    }
    /**
     * List sessions from remote host via SSH.
     *
     * Uses one SSH round-trip to enumerate and stat every `.jsonl` in the
     * project's session directory, then reads per-session content with bounded
     * concurrency to stay under sshd's MaxStartups limit.
     */
    async listSessionsRemote(projectPath, sshConfig, configDir) {
        const projectDir = this.getRemoteEncodedProjectDir(projectPath, configDir);
        const dirResult = await (0, remote_fs_1.listDirWithStatsRemote)(projectDir, sshConfig, { nameSuffix: '.jsonl' });
        if (!dirResult.success) {
            logger_1.logger.info(`No Claude sessions directory found on remote for project: ${projectPath} (${dirResult.error})`, LOG_CONTEXT);
            return [];
        }
        const sessionFiles = (dirResult.data || []).filter((entry) => entry.size > 0);
        const sessions = await (0, concurrency_1.mapWithConcurrency)(sessionFiles, concurrency_1.REMOTE_SESSION_READ_CONCURRENCY, async (entry) => {
            const sessionId = entry.name.replace('.jsonl', '');
            const filePath = `${projectDir}/${entry.name}`;
            try {
                return await parseSessionFileRemote(filePath, sessionId, projectPath, { size: entry.size, mtimeMs: entry.mtime }, sshConfig);
            }
            catch (error) {
                logger_1.logger.error(`Error processing remote session file: ${entry.name}`, LOG_CONTEXT, error);
                (0, sentry_1.captureException)(error, {
                    operation: 'claudeStorage:processRemoteSessionFile',
                    filename: entry.name,
                });
                return null;
            }
        });
        const validSessions = sessions
            .filter((s) => s !== null)
            .sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
        const projectOrigins = this.getProjectOrigins(projectPath);
        const sessionsWithOrigins = validSessions.map((session) => this.attachOriginInfo(session, projectOrigins));
        logger_1.logger.info(`Found ${validSessions.length} Claude sessions for project: ${projectPath} (remote via SSH)`, LOG_CONTEXT);
        return sessionsWithOrigins;
    }
    async listSessionsPaginated(projectPath, options, sshConfig) {
        // Use SSH remote access if config provided
        if (sshConfig) {
            return this.listSessionsPaginatedRemote(projectPath, options, sshConfig);
        }
        const { cursor, limit = 100, configDir } = options || {};
        const projectDir = this.getEncodedProjectDir(projectPath, configDir);
        const sortedFiles = await this.statProjectSessionFiles(projectDir);
        const totalCount = sortedFiles.length;
        if (totalCount === 0) {
            return { sessions: [], hasMore: false, totalCount: 0, nextCursor: null };
        }
        // Find cursor position
        let startIndex = 0;
        if (cursor) {
            const cursorIndex = sortedFiles.findIndex((f) => f.sessionId === cursor);
            startIndex = cursorIndex >= 0 ? cursorIndex + 1 : 0;
        }
        const pageFiles = sortedFiles.slice(startIndex, startIndex + limit);
        const hasMore = startIndex + limit < totalCount;
        const nextCursor = hasMore ? pageFiles[pageFiles.length - 1]?.sessionId : null;
        // Read (or serve from cache) the sessions in this page only. Pruning is off:
        // the page is a slice, not the whole folder.
        const validSessions = await this.parseSessionFilesCached(projectPath, projectDir, pageFiles, false);
        logger_1.logger.info(`Paginated Claude sessions - returned ${validSessions.length} of ${totalCount} total (cursor: ${cursor || 'null'}, startIndex: ${startIndex}, hasMore: ${hasMore}, nextCursor: ${nextCursor || 'null'})`, LOG_CONTEXT);
        return {
            sessions: validSessions,
            hasMore,
            totalCount,
            nextCursor,
        };
    }
    /**
     * List sessions with pagination from remote host via SSH.
     *
     * Uses one SSH round-trip to enumerate and stat every `.jsonl` in the
     * project's session directory, then reads the current page's contents with
     * bounded concurrency to stay under sshd's MaxStartups limit.
     */
    async listSessionsPaginatedRemote(projectPath, options, sshConfig) {
        const { cursor, limit = 100, configDir } = options || {};
        const projectDir = this.getRemoteEncodedProjectDir(projectPath, configDir);
        const dirResult = await (0, remote_fs_1.listDirWithStatsRemote)(projectDir, sshConfig, { nameSuffix: '.jsonl' });
        if (!dirResult.success) {
            return { sessions: [], hasMore: false, totalCount: 0, nextCursor: null };
        }
        const sortedFiles = (dirResult.data || [])
            .filter((entry) => entry.size > 0)
            .map((entry) => ({
            sessionId: entry.name.replace('.jsonl', ''),
            filename: entry.name,
            filePath: `${projectDir}/${entry.name}`,
            modifiedAt: entry.mtime,
            sizeBytes: entry.size,
        }))
            .sort((a, b) => b.modifiedAt - a.modifiedAt);
        const totalCount = sortedFiles.length;
        let startIndex = 0;
        if (cursor) {
            const cursorIndex = sortedFiles.findIndex((f) => f.sessionId === cursor);
            startIndex = cursorIndex >= 0 ? cursorIndex + 1 : 0;
        }
        const pageFiles = sortedFiles.slice(startIndex, startIndex + limit);
        const hasMore = startIndex + limit < totalCount;
        const nextCursor = hasMore ? pageFiles[pageFiles.length - 1]?.sessionId : null;
        const projectOrigins = this.getProjectOrigins(projectPath);
        const sessions = await (0, concurrency_1.mapWithConcurrency)(pageFiles, concurrency_1.REMOTE_SESSION_READ_CONCURRENCY, async (fileInfo) => {
            const session = await parseSessionFileRemote(fileInfo.filePath, fileInfo.sessionId, projectPath, { size: fileInfo.sizeBytes, mtimeMs: fileInfo.modifiedAt }, sshConfig);
            if (session) {
                return this.attachOriginInfo(session, projectOrigins);
            }
            return null;
        });
        const validSessions = sessions.filter((s) => s !== null);
        logger_1.logger.info(`Paginated Claude sessions (remote) - returned ${validSessions.length} of ${totalCount} total (cursor: ${cursor || 'null'}, startIndex: ${startIndex}, hasMore: ${hasMore}, nextCursor: ${nextCursor || 'null'})`, LOG_CONTEXT);
        return {
            sessions: validSessions,
            hasMore,
            totalCount,
            nextCursor,
        };
    }
    async readSessionMessages(projectPath, sessionId, options, sshConfig) {
        // Only the requested page is held; see MessagePageCollector.
        const page = new base_session_storage_1.MessagePageCollector(options);
        const collect = (line) => {
            const message = parseClaudeTranscriptMessage(line);
            if (message)
                page.push(message);
        };
        if (sshConfig) {
            const projectDir = this.getRemoteEncodedProjectDir(projectPath);
            const sessionFile = `${projectDir}/${sessionId}.jsonl`;
            const result = await (0, remote_fs_1.readFileRemote)(sessionFile, sshConfig);
            if (!result.success || !result.data) {
                logger_1.logger.error(`Failed to read remote session messages: ${sessionFile} - ${result.error}`, LOG_CONTEXT);
                return { messages: [], total: 0, hasMore: false };
            }
            for (const line of result.data.split('\n')) {
                if (line.trim())
                    collect(line);
            }
        }
        else {
            // Streamed, never read whole: a transcript can be hundreds of MB (#1862).
            const sessionFile = await this.locateLocalSessionFile(projectPath, sessionId);
            await (0, jsonl_stream_1.forEachJsonlLine)(sessionFile, collect);
        }
        return page.result();
    }
    async getSearchableMessages(sessionId, projectPath, sshConfig) {
        let content;
        try {
            if (sshConfig) {
                const projectDir = this.getRemoteEncodedProjectDir(projectPath);
                const sessionFile = `${projectDir}/${sessionId}.jsonl`;
                const result = await (0, remote_fs_1.readFileRemote)(sessionFile, sshConfig);
                if (!result.success || !result.data)
                    return [];
                content = result.data;
            }
            else {
                const sessionFile = await this.locateLocalSessionFile(projectPath, sessionId);
                content = await promises_1.default.readFile(sessionFile, 'utf-8');
            }
        }
        catch {
            return [];
        }
        const lines = content.split('\n').filter((l) => l.trim());
        const searchableMessages = [];
        for (const line of lines) {
            try {
                const entry = JSON.parse(line);
                if (entry.type === 'user' || entry.type === 'assistant') {
                    const textContent = (0, transcript_parse_tasks_1.extractClaudeTextFromContent)(entry.message?.content);
                    if (textContent.trim()) {
                        searchableMessages.push({
                            role: entry.type,
                            textContent,
                        });
                    }
                }
            }
            catch {
                // Skip malformed lines
            }
        }
        return searchableMessages;
    }
    getSessionPath(projectPath, sessionId, sshConfig) {
        if (sshConfig) {
            const projectDir = this.getRemoteEncodedProjectDir(projectPath);
            return `${projectDir}/${sessionId}.jsonl`;
        }
        const projectDir = this.getEncodedProjectDir(projectPath);
        return path_1.default.join(projectDir, `${sessionId}.jsonl`);
    }
    async deleteMessagePair(projectPath, sessionId, userMessageUuid, fallbackContent, sshConfig) {
        // Note: Delete operations on remote sessions are not supported yet
        // This would require implementing writeFileRemote
        if (sshConfig) {
            logger_1.logger.warn('Delete message pair not supported for SSH remote sessions', LOG_CONTEXT);
            return { success: false, error: 'Delete not supported for remote sessions' };
        }
        const sessionFile = await this.locateLocalSessionFile(projectPath, sessionId);
        try {
            const content = await promises_1.default.readFile(sessionFile, 'utf-8');
            const lines = content.split('\n').filter((l) => l.trim());
            const parsedLines = [];
            let userMessageIndex = -1;
            for (let i = 0; i < lines.length; i++) {
                try {
                    const entry = JSON.parse(lines[i]);
                    parsedLines.push({ line: lines[i], entry });
                    if (entry.uuid === userMessageUuid && entry.type === 'user') {
                        userMessageIndex = parsedLines.length - 1;
                    }
                }
                catch {
                    parsedLines.push({ line: lines[i], entry: null });
                }
            }
            // If UUID match failed, try content match
            if (userMessageIndex === -1 && fallbackContent) {
                const normalizedFallback = fallbackContent.trim();
                for (let i = parsedLines.length - 1; i >= 0; i--) {
                    const entry = parsedLines[i].entry;
                    if (entry?.type === 'user') {
                        let messageText = '';
                        if (entry.message?.content) {
                            if (typeof entry.message.content === 'string') {
                                messageText = entry.message.content;
                            }
                            else if (Array.isArray(entry.message.content)) {
                                const textBlocks = entry.message.content.filter((b) => b.type === 'text');
                                messageText = textBlocks.map((b) => b.text).join('\n');
                            }
                        }
                        if (messageText.trim() === normalizedFallback) {
                            userMessageIndex = i;
                            logger_1.logger.info('Found message by content match', LOG_CONTEXT, { sessionId, index: i });
                            break;
                        }
                    }
                }
            }
            if (userMessageIndex === -1) {
                logger_1.logger.warn('User message not found for deletion', LOG_CONTEXT, {
                    sessionId,
                    userMessageUuid,
                    hasFallback: !!fallbackContent,
                });
                return { success: false, error: 'User message not found' };
            }
            // Find the end of the response and collect tool_use IDs being deleted
            let endIndex = parsedLines.length;
            const deletedToolUseIds = new Set();
            for (let i = userMessageIndex + 1; i < parsedLines.length; i++) {
                const entry = parsedLines[i].entry;
                if (entry?.type === 'user') {
                    endIndex = i;
                    break;
                }
                // Collect tool_use IDs from assistant messages being deleted
                if (entry?.type === 'assistant' && entry.message?.content) {
                    const content = entry.message.content;
                    if (Array.isArray(content)) {
                        for (const block of content) {
                            if (block.type === 'tool_use' && block.id) {
                                deletedToolUseIds.add(block.id);
                            }
                        }
                    }
                }
            }
            // Remove the message pair
            let linesToKeep = [...parsedLines.slice(0, userMessageIndex), ...parsedLines.slice(endIndex)];
            // If we deleted any tool_use blocks, clean up orphaned tool_result blocks
            if (deletedToolUseIds.size > 0) {
                linesToKeep = linesToKeep
                    .map((item) => {
                    const entry = item.entry;
                    // Only process user messages (tool_result blocks are in user messages)
                    if (entry?.type !== 'user' || !entry.message?.content) {
                        return item;
                    }
                    const content = entry.message.content;
                    if (!Array.isArray(content)) {
                        return item;
                    }
                    // Filter out tool_result blocks that reference deleted tool_use IDs
                    const filteredContent = content.filter((block) => {
                        if (block.type === 'tool_result' && block.tool_use_id) {
                            return !deletedToolUseIds.has(block.tool_use_id);
                        }
                        return true;
                    });
                    // If we removed all content blocks, mark this line for removal
                    if (filteredContent.length === 0) {
                        return { line: '', entry: null, remove: true };
                    }
                    // If content changed, update the line
                    if (filteredContent.length !== content.length) {
                        const updatedEntry = {
                            ...entry,
                            message: {
                                ...entry.message,
                                content: filteredContent,
                            },
                        };
                        return { line: JSON.stringify(updatedEntry), entry: updatedEntry };
                    }
                    return item;
                })
                    .filter((item) => !item.remove);
                logger_1.logger.info(`Cleaned up orphaned tool_result blocks`, LOG_CONTEXT, {
                    sessionId,
                    deletedToolUseIds: Array.from(deletedToolUseIds),
                });
            }
            const newContent = linesToKeep.map((p) => p.line).join('\n') + '\n';
            await promises_1.default.writeFile(sessionFile, newContent, 'utf-8');
            logger_1.logger.info(`Deleted message pair from Claude session`, LOG_CONTEXT, {
                sessionId,
                userMessageUuid,
                linesRemoved: endIndex - userMessageIndex,
            });
            return { success: true, linesRemoved: endIndex - userMessageIndex };
        }
        catch (error) {
            logger_1.logger.error(`Error deleting message pair: ${sessionId}`, LOG_CONTEXT, error);
            (0, sentry_1.captureException)(error, { operation: 'claudeStorage:deleteMessagePair', sessionId });
            return { success: false, error: String(error) };
        }
    }
    // ============ Origin Management Methods ============
    // These are additional methods specific to Claude session management
    /**
     * Register the origin of a session (user or auto)
     */
    registerSessionOrigin(projectPath, agentSessionId, origin, sessionName) {
        (0, claude_session_origins_1.setClaudeSessionOrigin)(this.originsStore, projectPath, agentSessionId, sessionName ? { origin, sessionName } : { origin });
        logger_1.logger.debug(`Registered Claude session origin: ${agentSessionId} = ${origin}${sessionName ? ` (name: ${sessionName})` : ''}`, LOG_CONTEXT);
    }
    /**
     * Update the name of a session
     */
    updateSessionName(projectPath, agentSessionId, sessionName) {
        (0, claude_session_origins_1.setClaudeSessionOrigin)(this.originsStore, projectPath, agentSessionId, { sessionName });
        logger_1.logger.debug(`Updated Claude session name: ${agentSessionId} = ${sessionName}`, LOG_CONTEXT);
    }
    /**
     * Update the starred status of a session
     */
    updateSessionStarred(projectPath, agentSessionId, starred) {
        (0, claude_session_origins_1.setClaudeSessionOrigin)(this.originsStore, projectPath, agentSessionId, { starred });
        logger_1.logger.debug(`Updated Claude session starred: ${agentSessionId} = ${starred}`, LOG_CONTEXT);
    }
    /**
     * Update the context usage percentage of a session
     * This persists the last known context window usage so it can be restored on resume
     */
    updateSessionContextUsage(projectPath, agentSessionId, contextUsage) {
        (0, claude_session_origins_1.setClaudeSessionOrigin)(this.originsStore, projectPath, agentSessionId, { contextUsage });
        // Don't log this - it updates frequently and would spam logs
    }
    /**
     * Get all origin info for a project
     */
    getSessionOrigins(projectPath) {
        const origins = this.originsStore.get('origins', {});
        const projectOrigins = origins[projectPath] || {};
        // Normalize to SessionOriginInfo format
        const result = {};
        for (const [sessionId, data] of Object.entries(projectOrigins)) {
            if (typeof data === 'string') {
                result[sessionId] = { origin: data };
            }
            else {
                result[sessionId] = {
                    origin: data.origin,
                    sessionName: data.sessionName,
                    starred: data.starred,
                    contextUsage: data.contextUsage,
                };
            }
        }
        return result;
    }
    /**
     * Get all named sessions across all projects
     */
    async getAllNamedSessions() {
        const allOrigins = this.originsStore.get('origins', {});
        const namedSessions = [];
        for (const [projectPath, sessions] of Object.entries(allOrigins)) {
            for (const [agentSessionId, info] of Object.entries(sessions)) {
                if (typeof info === 'object' && info.sessionName) {
                    let lastActivityAt;
                    try {
                        const sessionFile = this.getSessionPath(projectPath, agentSessionId);
                        if (sessionFile) {
                            const stats = await promises_1.default.stat(sessionFile);
                            lastActivityAt = stats.mtime.getTime();
                        }
                        else {
                            logger_1.logger.debug(`Skipping named session ${agentSessionId}: no session file path for project ${projectPath}`, LOG_CONTEXT);
                            continue;
                        }
                    }
                    catch {
                        logger_1.logger.debug(`Skipping named session ${agentSessionId}: file not found at expected path for project ${projectPath}`, LOG_CONTEXT);
                        continue;
                    }
                    namedSessions.push({
                        agentSessionId,
                        projectPath,
                        sessionName: info.sessionName,
                        starred: info.starred,
                        lastActivityAt,
                    });
                }
            }
        }
        return namedSessions;
    }
}
exports.ClaudeSessionStorage = ClaudeSessionStorage;
