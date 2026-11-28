"use strict";
/**
 * OpenCode Session Storage Implementation
 *
 * This module implements the AgentSessionStorage interface for OpenCode.
 *
 * OpenCode v1.2+ stores sessions in SQLite at ~/.local/share/opencode/opencode.db
 * Older versions used JSON files at ~/.local/share/opencode/storage/
 *
 * This implementation reads from SQLite first, falls back to JSON for pre-v1.2
 * installs, and deduplicates sessions when both sources exist (migration period).
 *
 * Session IDs: Format is `ses_{base62}` (e.g., ses_4d585107dffeO9bO3HvMdvLYyC)
 * Project IDs: SHA1 hash of the project path
 *
 * CLI commands available:
 * - `opencode session list` - Lists all sessions
 * - `opencode export <sessionID>` - Exports full session as JSON
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenCodeSessionStorage = void 0;
const path_1 = __importDefault(require("path"));
const os_1 = __importDefault(require("os"));
const promises_1 = __importDefault(require("fs/promises"));
const fs_1 = __importDefault(require("fs"));
const crypto_1 = require("crypto");
const better_sqlite3_1 = __importDefault(require("better-sqlite3"));
const logger_1 = require("../utils/logger");
const sentry_1 = require("../utils/sentry");
const remote_fs_1 = require("../utils/remote-fs");
const base_session_storage_1 = require("./base-session-storage");
const platformDetection_1 = require("../../shared/platformDetection");
const modelUsage_1 = require("../../shared/modelUsage");
const LOG_CONTEXT = '[OpenCodeSessionStorage]';
/** Regex matching one or more trailing path separators (platform-aware) */
const TRAILING_SEP_RE = new RegExp(`${path_1.default.sep.replace('\\', '\\\\')}+$`);
/**
 * Candidate OpenCode data base directories, in preference order.
 *
 * OpenCode (Go binary) uses XDG-style paths on all platforms - including
 * Windows, where `opencode db path` resolves to `%USERPROFILE%\.local\share\opencode`
 * rather than `%APPDATA%`. We keep `%APPDATA%\opencode` as a Windows-only
 * fallback for any legacy/alternate installs.
 */
function getOpenCodeDataDirCandidates() {
    const candidates = [];
    const home = os_1.default.homedir();
    if (process.env.XDG_DATA_HOME) {
        candidates.push(path_1.default.join(process.env.XDG_DATA_HOME, 'opencode'));
    }
    candidates.push(path_1.default.join(home, '.local', 'share', 'opencode'));
    if ((0, platformDetection_1.isWindows)()) {
        const appData = process.env.APPDATA || path_1.default.join(home, 'AppData', 'Roaming');
        candidates.push(path_1.default.join(appData, 'opencode'));
    }
    return candidates;
}
/**
 * Pick the first candidate that exists on disk. If none exist, return the
 * preferred candidate so callers still get a sensible default path to log.
 */
function getOpenCodeDataDir() {
    const candidates = getOpenCodeDataDirCandidates();
    for (const candidate of candidates) {
        if (fs_1.default.existsSync(candidate)) {
            return candidate;
        }
    }
    return candidates[0];
}
/**
 * Get OpenCode JSON storage directory (pre-v1.2)
 */
function getOpenCodeStorageDir() {
    return path_1.default.join(getOpenCodeDataDir(), 'storage');
}
/**
 * Get OpenCode SQLite database path (v1.2+).
 *
 * Checks each candidate data dir for an existing `opencode.db` and returns
 * the first hit. Falls back to the preferred candidate's path when none exist,
 * so callers still get a deterministic value (existence is re-checked at use).
 */
function getOpenCodeDbPath() {
    for (const candidate of getOpenCodeDataDirCandidates()) {
        const dbPath = path_1.default.join(candidate, 'opencode.db');
        if (fs_1.default.existsSync(dbPath)) {
            return dbPath;
        }
    }
    return path_1.default.join(getOpenCodeDataDirCandidates()[0], 'opencode.db');
}
const OPENCODE_STORAGE_DIR = getOpenCodeStorageDir();
const OPENCODE_DB_PATH = getOpenCodeDbPath();
// ─── SQLite helpers ──────────────────────────────────────────────────────────
/**
 * Open the OpenCode SQLite database in read-only mode.
 * Returns null if the database file doesn't exist.
 */
function openOpenCodeDb(dbPath = OPENCODE_DB_PATH) {
    if (!fs_1.default.existsSync(dbPath)) {
        return null;
    }
    try {
        const db = new better_sqlite3_1.default(dbPath, { readonly: true, fileMustExist: true });
        return db;
    }
    catch (error) {
        logger_1.logger.warn(`${LOG_CONTEXT} Failed to open OpenCode SQLite database at ${dbPath}: ${error}`);
        (0, sentry_1.captureException)(error instanceof Error ? error : new Error(String(error)), {
            extra: { dbPath },
        });
        throw error;
    }
}
/**
 * Open the DB, run a callback, close the DB.
 * Returns null if the database file doesn't exist.
 */
function withOpenCodeDb(fn) {
    const db = openOpenCodeDb();
    if (!db)
        return null;
    try {
        return fn(db);
    }
    finally {
        db.close();
    }
}
/**
 * Check if a session exists in the SQLite database (lightweight check).
 */
function sessionExistsInSqlite(sessionId) {
    return (withOpenCodeDb((db) => {
        if (!tableExists(db, 'session'))
            return false;
        return !!db.prepare('SELECT 1 FROM session WHERE id = ? LIMIT 1').get(sessionId);
    }) ?? false);
}
/**
 * Safely parse a JSON string, returning null on failure
 */
function safeJsonParse(json) {
    try {
        return JSON.parse(json);
    }
    catch {
        return null;
    }
}
/**
 * Check if a table exists in a SQLite database
 */
function tableExists(db, tableName) {
    const row = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
        .get(tableName);
    return !!row;
}
/**
 * Check if an error is an expected SQLite schema/migration issue (e.g., missing tables)
 * that should be swallowed, as opposed to unexpected errors that should reach Sentry.
 */
function isExpectedSqliteError(error) {
    const message = error instanceof Error ? error.message : String(error);
    return /no such table|no such column|SQLITE_ERROR|database is locked/.test(message);
}
// ─── Shared helpers ──────────────────────────────────────────────────────────
/**
 * Generate the project ID hash from a path (SHA1)
 */
function hashProjectPath(projectPath) {
    return (0, crypto_1.createHash)('sha1').update(projectPath).digest('hex');
}
/**
 * Read a JSON file from the storage directory
 */
async function readJsonFile(filePath) {
    try {
        const content = await promises_1.default.readFile(filePath, 'utf-8');
        return JSON.parse(content);
    }
    catch {
        return null;
    }
}
/**
 * List all JSON files in a directory
 */
async function listJsonFiles(dirPath) {
    try {
        const files = await promises_1.default.readdir(dirPath);
        return files.filter((f) => f.endsWith('.json'));
    }
    catch {
        return [];
    }
}
/**
 * Read a JSON file from a remote host via SSH
 */
async function readJsonFileRemote(filePath, sshConfig) {
    try {
        const result = await (0, remote_fs_1.readFileRemote)(filePath, sshConfig);
        if (!result.success || !result.data) {
            return null;
        }
        return JSON.parse(result.data);
    }
    catch {
        return null;
    }
}
/**
 * List all JSON files in a remote directory via SSH
 */
async function listJsonFilesRemote(dirPath, sshConfig) {
    try {
        const result = await (0, remote_fs_1.readDirRemote)(dirPath, sshConfig);
        if (!result.success || !result.data) {
            return [];
        }
        return result.data
            .filter((entry) => !entry.isDirectory && entry.name.endsWith('.json'))
            .map((entry) => entry.name);
    }
    catch {
        return [];
    }
}
/**
 * OpenCode Session Storage Implementation
 *
 * Reads from SQLite (v1.2+) with JSON file fallback (pre-v1.2).
 * During migration periods, both sources are merged with dedup by session ID.
 */
class OpenCodeSessionStorage extends base_session_storage_1.BaseSessionStorage {
    constructor() {
        super(...arguments);
        this.agentId = 'opencode';
    }
    /**
     * Get the session directory for a project (local)
     */
    getSessionDir(projectId) {
        return path_1.default.join(OPENCODE_STORAGE_DIR, 'session', projectId);
    }
    /**
     * Get the message directory for a session (local)
     */
    getMessageDir(sessionId) {
        return path_1.default.join(OPENCODE_STORAGE_DIR, 'message', sessionId);
    }
    /**
     * Get the part directory for a message (local)
     */
    getPartDir(messageId) {
        return path_1.default.join(OPENCODE_STORAGE_DIR, 'part', messageId);
    }
    /**
     * Get the OpenCode storage base directory (remote)
     * On remote Linux hosts, ~ expands to the user's home directory
     */
    getRemoteStorageDir() {
        return '~/.local/share/opencode/storage';
    }
    /**
     * Get the session directory for a project (remote)
     */
    getRemoteSessionDir(projectId) {
        return `${this.getRemoteStorageDir()}/session/${projectId}`;
    }
    /**
     * Get the message directory for a session (remote)
     */
    getRemoteMessageDir(sessionId) {
        return `${this.getRemoteStorageDir()}/message/${sessionId}`;
    }
    /**
     * Get the part directory for a message (remote)
     */
    getRemotePartDir(messageId) {
        return `${this.getRemoteStorageDir()}/part/${messageId}`;
    }
    /**
     * Find the project ID for a given path by checking existing projects
     */
    async findProjectId(projectPath) {
        const projectDir = path_1.default.join(OPENCODE_STORAGE_DIR, 'project');
        try {
            await promises_1.default.access(projectDir);
        }
        catch {
            logger_1.logger.info(`OpenCode project directory not found: ${projectDir}`, LOG_CONTEXT);
            return null;
        }
        const projectFiles = await listJsonFiles(projectDir);
        // Normalize project path for comparison (resolve and remove trailing separators)
        const normalizedPath = path_1.default.resolve(projectPath).replace(TRAILING_SEP_RE, '');
        logger_1.logger.info(`Looking for OpenCode project for path: ${normalizedPath}`, LOG_CONTEXT);
        for (const file of projectFiles) {
            // Skip global.json - we'll use it as fallback
            if (file === 'global.json')
                continue;
            const projectData = await readJsonFile(path_1.default.join(projectDir, file));
            if (!projectData?.worktree)
                continue;
            // Normalize stored path the same way
            const storedPath = path_1.default.resolve(projectData.worktree).replace(TRAILING_SEP_RE, '');
            // Exact match
            if (storedPath === normalizedPath) {
                logger_1.logger.info(`Found OpenCode project: ${projectData.id} for path: ${normalizedPath}`, LOG_CONTEXT);
                return projectData.id;
            }
            // Check if one is a subdirectory of the other (handles worktree subdirs)
            if (normalizedPath.startsWith(storedPath + path_1.default.sep) ||
                storedPath.startsWith(normalizedPath + path_1.default.sep)) {
                logger_1.logger.info(`Found OpenCode project (subdirectory match): ${projectData.id} for path: ${normalizedPath}`, LOG_CONTEXT);
                return projectData.id;
            }
        }
        // Also check using hash-based ID (OpenCode may use SHA1 of path)
        const hashedId = hashProjectPath(projectPath);
        const hashedFile = path_1.default.join(projectDir, `${hashedId}.json`);
        try {
            await promises_1.default.access(hashedFile);
            logger_1.logger.info(`Found OpenCode project by hash: ${hashedId}`, LOG_CONTEXT);
            return hashedId;
        }
        catch {
            // Not found by hash
        }
        // Fall back to 'global' project - OpenCode stores sessions for non-project directories here
        // Sessions in global have a 'directory' field that indicates the actual working directory
        logger_1.logger.info(`No dedicated OpenCode project found for path: ${normalizedPath}, will check global project`, LOG_CONTEXT);
        return 'global';
    }
    /**
     * Find the project ID for a given path by checking existing projects (remote via SSH)
     */
    async findProjectIdRemote(projectPath, sshConfig) {
        const projectDir = `${this.getRemoteStorageDir()}/project`;
        const projectFiles = await listJsonFilesRemote(projectDir, sshConfig);
        if (projectFiles.length === 0) {
            logger_1.logger.info(`OpenCode project directory not found on remote: ${projectDir}`, LOG_CONTEXT);
            return null;
        }
        // Normalize project path for comparison (remove trailing slashes)
        // Note: On remote, we don't resolve paths since the remote may have different filesystem
        const normalizedPath = projectPath.replace(/\/+$/, '');
        logger_1.logger.info(`Looking for OpenCode project for path on remote: ${normalizedPath}`, LOG_CONTEXT);
        for (const file of projectFiles) {
            // Skip global.json - we'll use it as fallback
            if (file === 'global.json')
                continue;
            const projectData = await readJsonFileRemote(`${projectDir}/${file}`, sshConfig);
            if (!projectData?.worktree)
                continue;
            // Normalize stored path (remove trailing slashes)
            const storedPath = projectData.worktree.replace(/\/+$/, '');
            // Exact match
            if (storedPath === normalizedPath) {
                logger_1.logger.info(`Found OpenCode project on remote: ${projectData.id} for path: ${normalizedPath}`, LOG_CONTEXT);
                return projectData.id;
            }
            // Check if one is a subdirectory of the other (handles worktree subdirs)
            if (normalizedPath.startsWith(storedPath + '/') ||
                storedPath.startsWith(normalizedPath + '/')) {
                logger_1.logger.info(`Found OpenCode project (subdirectory match) on remote: ${projectData.id} for path: ${normalizedPath}`, LOG_CONTEXT);
                return projectData.id;
            }
        }
        // Also check using hash-based ID (OpenCode may use SHA1 of path)
        const hashedId = hashProjectPath(projectPath);
        const hashedFile = `${projectDir}/${hashedId}.json`;
        const hashedResult = await (0, remote_fs_1.statRemote)(hashedFile, sshConfig);
        if (hashedResult.success) {
            logger_1.logger.info(`Found OpenCode project by hash on remote: ${hashedId}`, LOG_CONTEXT);
            return hashedId;
        }
        // Fall back to 'global' project
        logger_1.logger.info(`No dedicated OpenCode project found for path on remote: ${normalizedPath}, will check global project`, LOG_CONTEXT);
        return 'global';
    }
    /**
     * Check if a session's directory matches the requested project path
     * Used for filtering global project sessions by their working directory
     */
    sessionMatchesPath(sessionDirectory, projectPath) {
        if (!sessionDirectory)
            return false;
        const normalizedSessionDir = path_1.default.resolve(sessionDirectory).replace(TRAILING_SEP_RE, '');
        const normalizedProjectPath = path_1.default.resolve(projectPath).replace(TRAILING_SEP_RE, '');
        // Exact match
        if (normalizedSessionDir === normalizedProjectPath)
            return true;
        // Session is in a subdirectory of the project
        if (normalizedSessionDir.startsWith(normalizedProjectPath + path_1.default.sep))
            return true;
        return false;
    }
    /**
     * Check if a session's directory matches the requested project path (remote version)
     * Used for filtering global project sessions by their working directory
     * Note: On remote, we don't use path.resolve since we're operating on remote paths
     */
    sessionMatchesPathRemote(sessionDirectory, projectPath) {
        if (!sessionDirectory)
            return false;
        const normalizedSessionDir = sessionDirectory.replace(/\/+$/, '');
        const normalizedProjectPath = projectPath.replace(/\/+$/, '');
        // Exact match
        if (normalizedSessionDir === normalizedProjectPath)
            return true;
        // Session is in a subdirectory of the project
        if (normalizedSessionDir.startsWith(normalizedProjectPath + '/'))
            return true;
        return false;
    }
    /**
     * Load all messages for a session
     */
    async loadSessionMessages(sessionId) {
        const messageDir = this.getMessageDir(sessionId);
        const messages = [];
        const parts = new Map();
        let totalInputTokens = 0;
        let totalOutputTokens = 0;
        let totalCacheReadTokens = 0;
        let totalCacheWriteTokens = 0;
        let totalCost = 0;
        const modelAcc = new modelUsage_1.ModelUsageAccumulator();
        try {
            const messageFiles = await listJsonFiles(messageDir);
            for (const file of messageFiles) {
                const msg = await readJsonFile(path_1.default.join(messageDir, file));
                if (msg) {
                    messages.push(msg);
                    // Aggregate token stats
                    if (msg.tokens) {
                        totalInputTokens += msg.tokens.input || 0;
                        totalOutputTokens += msg.tokens.output || 0;
                        totalCacheReadTokens += msg.tokens.cache?.read || 0;
                        totalCacheWriteTokens += msg.tokens.cache?.write || 0;
                    }
                    if (msg.cost) {
                        totalCost += msg.cost;
                    }
                    if (msg.tokens || msg.cost) {
                        modelAcc.add(msg.model?.modelID, {
                            inputTokens: msg.tokens?.input || 0,
                            outputTokens: msg.tokens?.output || 0,
                            cacheReadTokens: msg.tokens?.cache?.read || 0,
                            cacheCreationTokens: msg.tokens?.cache?.write || 0,
                        }, msg.cost);
                    }
                    // Load parts for this message
                    const partDir = this.getPartDir(msg.id);
                    const partFiles = await listJsonFiles(partDir);
                    const messageParts = [];
                    for (const partFile of partFiles) {
                        const part = await readJsonFile(path_1.default.join(partDir, partFile));
                        if (part) {
                            messageParts.push(part);
                        }
                    }
                    parts.set(msg.id, messageParts);
                }
            }
        }
        catch {
            // Directory may not exist
        }
        // Sort messages by creation time (OpenCode uses time.created as Unix timestamp in ms)
        messages.sort((a, b) => {
            const aTime = a.time?.created || 0;
            const bTime = b.time?.created || 0;
            return aTime - bTime;
        });
        return {
            messages,
            parts,
            totalInputTokens,
            totalOutputTokens,
            totalCacheReadTokens,
            totalCacheWriteTokens,
            totalCost,
            byModel: modelAcc.isEmpty ? undefined : modelAcc.finalize(),
        };
    }
    /**
     * Load all messages for a session (remote via SSH)
     */
    async loadSessionMessagesRemote(sessionId, sshConfig) {
        const messageDir = this.getRemoteMessageDir(sessionId);
        const messages = [];
        const parts = new Map();
        let totalInputTokens = 0;
        let totalOutputTokens = 0;
        let totalCacheReadTokens = 0;
        let totalCacheWriteTokens = 0;
        let totalCost = 0;
        try {
            const messageFiles = await listJsonFilesRemote(messageDir, sshConfig);
            for (const file of messageFiles) {
                const msg = await readJsonFileRemote(`${messageDir}/${file}`, sshConfig);
                if (msg) {
                    messages.push(msg);
                    // Aggregate token stats
                    if (msg.tokens) {
                        totalInputTokens += msg.tokens.input || 0;
                        totalOutputTokens += msg.tokens.output || 0;
                        totalCacheReadTokens += msg.tokens.cache?.read || 0;
                        totalCacheWriteTokens += msg.tokens.cache?.write || 0;
                    }
                    if (msg.cost) {
                        totalCost += msg.cost;
                    }
                    // Load parts for this message
                    const partDir = this.getRemotePartDir(msg.id);
                    const partFiles = await listJsonFilesRemote(partDir, sshConfig);
                    const messageParts = [];
                    for (const partFile of partFiles) {
                        const part = await readJsonFileRemote(`${partDir}/${partFile}`, sshConfig);
                        if (part) {
                            messageParts.push(part);
                        }
                    }
                    parts.set(msg.id, messageParts);
                }
            }
        }
        catch {
            // Directory may not exist
        }
        // Sort messages by creation time (OpenCode uses time.created as Unix timestamp in ms)
        messages.sort((a, b) => {
            const aTime = a.time?.created || 0;
            const bTime = b.time?.created || 0;
            return aTime - bTime;
        });
        return {
            messages,
            parts,
            totalInputTokens,
            totalOutputTokens,
            totalCacheReadTokens,
            totalCacheWriteTokens,
            totalCost,
        };
    }
    /**
     * Extract text content from message parts
     */
    extractTextFromParts(parts) {
        const textParts = parts.filter((p) => p.type === 'text' && p.text).map((p) => p.text || '');
        return textParts.join(' ').trim();
    }
    // ─── SQLite-based methods (OpenCode v1.2+) ──────────────────────────────
    /**
     * List sessions from SQLite database for a given project path.
     * Returns null if the database doesn't exist or lacks the expected schema.
     */
    listSessionsSqlite(projectPath) {
        const db = openOpenCodeDb();
        if (!db)
            return null;
        try {
            if (!tableExists(db, 'session') || !tableExists(db, 'project')) {
                return null;
            }
            const normalizedPath = path_1.default.resolve(projectPath).replace(TRAILING_SEP_RE, '');
            // Find matching project(s) - exact match or subdirectory match
            const projects = db.prepare('SELECT id, worktree FROM project').all();
            const matchingProjectIds = [];
            let hasGlobalProject = false;
            for (const proj of projects) {
                // Skip the 'global' project (worktree '/') from project-level matching -
                // it matches everything. Its sessions are filtered by directory below.
                if (proj.id === 'global') {
                    hasGlobalProject = true;
                    continue;
                }
                const storedPath = path_1.default.resolve(proj.worktree).replace(TRAILING_SEP_RE, '');
                if (storedPath === normalizedPath ||
                    normalizedPath.startsWith(storedPath + path_1.default.sep) ||
                    storedPath.startsWith(normalizedPath + path_1.default.sep)) {
                    matchingProjectIds.push(proj.id);
                }
            }
            // Collect sessions from matching dedicated projects
            let sessions = [];
            if (matchingProjectIds.length > 0) {
                const placeholders = matchingProjectIds.map(() => '?').join(',');
                sessions = db
                    .prepare(`SELECT id, project_id, directory, title, version, time_created, time_updated, summary_additions, summary_deletions, summary_files FROM session WHERE project_id IN (${placeholders}) ORDER BY time_updated DESC`)
                    .all(...matchingProjectIds);
            }
            // Also include global project sessions that match by directory field
            if (hasGlobalProject) {
                // Escape the separator too: on Windows it IS the LIKE escape
                // character, so a raw `\` before the `%` would turn the wildcard
                // into a literal percent and match no subdirectory at all.
                const escapedPrefix = (normalizedPath + path_1.default.sep).replace(/[%_\\]/g, '\\$&');
                const globalSessions = db
                    .prepare("SELECT id, project_id, directory, title, version, time_created, time_updated, summary_additions, summary_deletions, summary_files FROM session WHERE project_id = 'global' AND (directory = ? OR directory LIKE ? ESCAPE '\\') ORDER BY time_updated DESC")
                    .all(normalizedPath, escapedPrefix + '%');
                if (globalSessions.length > 0) {
                    const existingIds = new Set(sessions.map((s) => s.id));
                    for (const gs of globalSessions) {
                        if (!existingIds.has(gs.id)) {
                            sessions.push(gs);
                        }
                    }
                }
            }
            // Re-sort after merging global sessions so newest come first
            sessions.sort((a, b) => b.time_updated - a.time_updated);
            if (sessions.length === 0) {
                logger_1.logger.info(`No OpenCode sessions found in SQLite for: ${normalizedPath}`, LOG_CONTEXT);
                return [];
            }
            logger_1.logger.info(`Found ${sessions.length} OpenCode sessions in SQLite for: ${normalizedPath}`, LOG_CONTEXT);
            return this.convertSqliteSessionRows(sessions, projectPath, db);
        }
        catch (error) {
            if (isExpectedSqliteError(error)) {
                logger_1.logger.warn(`Error reading OpenCode SQLite database: ${error}`, LOG_CONTEXT);
                return null;
            }
            logger_1.logger.error(`Unexpected error reading OpenCode SQLite database: ${error}`, LOG_CONTEXT);
            (0, sentry_1.captureException)(error instanceof Error ? error : new Error(String(error)));
            throw error;
        }
        finally {
            db.close();
        }
    }
    /**
     * Convert SQLite session rows to AgentSessionInfo array, loading message stats.
     * Uses batch queries (2 total) instead of per-session/per-message queries.
     */
    convertSqliteSessionRows(rows, projectPath, db) {
        const hasMessageTable = tableExists(db, 'message');
        const hasPartTable = tableExists(db, 'part');
        if (!hasMessageTable) {
            return rows.map((row) => this.sqliteRowToSessionInfo(row, projectPath));
        }
        const sessionIds = rows.map((r) => r.id);
        const placeholders = sessionIds.map(() => '?').join(',');
        // Batch query 1: all messages for all sessions
        const allMessages = db
            .prepare(`SELECT id, session_id, data, time_created FROM message WHERE session_id IN (${placeholders}) ORDER BY time_created ASC`)
            .all(...sessionIds);
        // Group messages by session
        const messagesBySession = new Map();
        const allMessageIds = [];
        for (const msg of allMessages) {
            let list = messagesBySession.get(msg.session_id);
            if (!list) {
                list = [];
                messagesBySession.set(msg.session_id, list);
            }
            list.push(msg);
            allMessageIds.push(msg.id);
        }
        // Batch query 2: all parts for all messages (for preview text extraction)
        const partsByMessageId = new Map();
        if (hasPartTable && allMessageIds.length > 0) {
            // SQLite has a variable limit; batch in chunks of 500
            const CHUNK_SIZE = 500;
            for (let i = 0; i < allMessageIds.length; i += CHUNK_SIZE) {
                const chunk = allMessageIds.slice(i, i + CHUNK_SIZE);
                const partPlaceholders = chunk.map(() => '?').join(',');
                const partRows = db
                    .prepare(`SELECT message_id, data FROM part WHERE message_id IN (${partPlaceholders}) ORDER BY time_created ASC`)
                    .all(...chunk);
                for (const part of partRows) {
                    let list = partsByMessageId.get(part.message_id);
                    if (!list) {
                        list = [];
                        partsByMessageId.set(part.message_id, list);
                    }
                    list.push({ data: part.data });
                }
            }
        }
        const sessions = [];
        for (const row of rows) {
            const messages = messagesBySession.get(row.id) || [];
            let totalInputTokens = 0;
            let totalOutputTokens = 0;
            let totalCacheReadTokens = 0;
            let totalCacheWriteTokens = 0;
            let totalCost = 0;
            let firstMessage = row.title || '';
            let durationSeconds = 0;
            const modelAcc = new modelUsage_1.ModelUsageAccumulator();
            if (messages.length >= 2) {
                const first = messages[0].time_created;
                const last = messages[messages.length - 1].time_created;
                if (first && last) {
                    durationSeconds = Math.max(0, Math.floor((last - first) / 1000));
                }
            }
            let foundPreview = false;
            let candidateUserPreview;
            for (const msg of messages) {
                const data = safeJsonParse(msg.data);
                if (!data)
                    continue;
                if (data.tokens) {
                    totalInputTokens += data.tokens.input || 0;
                    totalOutputTokens += data.tokens.output || 0;
                    totalCacheReadTokens += data.tokens.cache?.read || 0;
                    totalCacheWriteTokens += data.tokens.cache?.write || 0;
                }
                if (data.cost) {
                    totalCost += data.cost;
                }
                if (data.tokens || data.cost) {
                    modelAcc.add(data.modelID, {
                        inputTokens: data.tokens?.input || 0,
                        outputTokens: data.tokens?.output || 0,
                        cacheReadTokens: data.tokens?.cache?.read || 0,
                        cacheCreationTokens: data.tokens?.cache?.write || 0,
                    }, data.cost);
                }
                if (!foundPreview && data.role === 'assistant') {
                    const parts = partsByMessageId.get(msg.id) || [];
                    for (const part of parts) {
                        const partData = safeJsonParse(part.data);
                        if (partData?.type === 'text' && partData.text?.trim()) {
                            firstMessage = partData.text;
                            foundPreview = true;
                            break;
                        }
                    }
                }
                if (!candidateUserPreview && data.role === 'user') {
                    const parts = partsByMessageId.get(msg.id) || [];
                    for (const part of parts) {
                        const partData = safeJsonParse(part.data);
                        if (partData?.type === 'text' && partData.text?.trim()) {
                            candidateUserPreview = partData.text;
                            break;
                        }
                    }
                }
            }
            if (!foundPreview && candidateUserPreview) {
                firstMessage = candidateUserPreview;
            }
            const createdAt = row.time_created
                ? new Date(row.time_created).toISOString()
                : new Date().toISOString();
            const updatedAt = row.time_updated ? new Date(row.time_updated).toISOString() : createdAt;
            sessions.push({
                sessionId: row.id,
                projectPath,
                timestamp: createdAt,
                modifiedAt: updatedAt,
                firstMessage: firstMessage.slice(0, 200),
                messageCount: messages.length,
                sizeBytes: 0,
                costUsd: totalCost,
                inputTokens: totalInputTokens,
                outputTokens: totalOutputTokens,
                cacheReadTokens: totalCacheReadTokens,
                cacheCreationTokens: totalCacheWriteTokens,
                durationSeconds,
                byModel: modelAcc.isEmpty ? undefined : modelAcc.finalize(),
            });
        }
        return sessions;
    }
    /**
     * Convert a single SQLite session row to AgentSessionInfo (no message data)
     */
    sqliteRowToSessionInfo(row, projectPath) {
        const createdAt = row.time_created
            ? new Date(row.time_created).toISOString()
            : new Date().toISOString();
        const updatedAt = row.time_updated ? new Date(row.time_updated).toISOString() : createdAt;
        return {
            sessionId: row.id,
            projectPath,
            timestamp: createdAt,
            modifiedAt: updatedAt,
            firstMessage: (row.title || '').slice(0, 200),
            messageCount: 0,
            sizeBytes: 0,
            costUsd: 0,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheCreationTokens: 0,
            durationSeconds: 0,
        };
    }
    /**
     * Load messages for a session from SQLite.
     * Returns null if the database doesn't exist or lacks the expected schema.
     * Accepts an optional db handle to avoid re-opening the database.
     */
    loadSessionMessagesSqlite(sessionId, existingDb) {
        const ownsDb = !existingDb;
        const db = existingDb ?? openOpenCodeDb();
        if (!db)
            return null;
        try {
            if (!tableExists(db, 'message'))
                return null;
            const messageRows = db
                .prepare('SELECT id, session_id, time_created, time_updated, data FROM message WHERE session_id = ? ORDER BY time_created ASC')
                .all(sessionId);
            if (messageRows.length === 0) {
                // Verify session actually exists in SQLite before blocking JSON fallback
                if (tableExists(db, 'session')) {
                    const sessionExists = db
                        .prepare('SELECT 1 FROM session WHERE id = ? LIMIT 1')
                        .get(sessionId);
                    if (sessionExists) {
                        return {
                            messages: [],
                            parts: new Map(),
                            totalInputTokens: 0,
                            totalOutputTokens: 0,
                            totalCacheReadTokens: 0,
                            totalCacheWriteTokens: 0,
                            totalCost: 0,
                        };
                    }
                }
                return null;
            }
            const hasPartTable = tableExists(db, 'part');
            const messages = [];
            const parts = new Map();
            let totalInputTokens = 0;
            let totalOutputTokens = 0;
            let totalCacheReadTokens = 0;
            let totalCacheWriteTokens = 0;
            let totalCost = 0;
            for (const row of messageRows) {
                const data = safeJsonParse(row.data);
                if (!data)
                    continue;
                const msg = {
                    id: row.id,
                    sessionID: sessionId,
                    role: data.role || 'user',
                    time: { created: row.time_created },
                    tokens: data.tokens,
                    cost: data.cost,
                };
                messages.push(msg);
                if (data.tokens) {
                    totalInputTokens += data.tokens.input || 0;
                    totalOutputTokens += data.tokens.output || 0;
                    totalCacheReadTokens += data.tokens.cache?.read || 0;
                    totalCacheWriteTokens += data.tokens.cache?.write || 0;
                }
                if (data.cost) {
                    totalCost += data.cost;
                }
                // Load parts from SQLite
                if (hasPartTable) {
                    const partRows = db
                        .prepare('SELECT id, data FROM part WHERE message_id = ? ORDER BY time_created ASC')
                        .all(row.id);
                    const messageParts = [];
                    for (const partRow of partRows) {
                        const partData = safeJsonParse(partRow.data);
                        if (partData) {
                            messageParts.push({
                                id: partRow.id,
                                messageID: row.id,
                                type: partData.type || 'text',
                                text: partData.text,
                                tool: partData.tool,
                                state: partData.state,
                            });
                        }
                    }
                    parts.set(row.id, messageParts);
                }
            }
            return {
                messages,
                parts,
                totalInputTokens,
                totalOutputTokens,
                totalCacheReadTokens,
                totalCacheWriteTokens,
                totalCost,
            };
        }
        catch (error) {
            if (isExpectedSqliteError(error)) {
                logger_1.logger.warn(`Error loading messages from OpenCode SQLite: ${error}`, LOG_CONTEXT);
                return null;
            }
            logger_1.logger.error(`Unexpected error loading messages from OpenCode SQLite: ${error}`, LOG_CONTEXT);
            (0, sentry_1.captureException)(error instanceof Error ? error : new Error(String(error)));
            throw error;
        }
        finally {
            if (ownsDb)
                db.close();
        }
    }
    /**
     * Load messages for a local session, trying SQLite first then JSON fallback.
     */
    async loadMessagesLocal(sessionId) {
        const sqliteResult = this.loadSessionMessagesSqlite(sessionId);
        if (sqliteResult)
            return sqliteResult;
        return this.loadSessionMessages(sessionId);
    }
    // ─── Merged listing (SQLite + JSON) ─────────────────────────────────────
    async listSessions(projectPath, sshConfig) {
        // Use SSH remote access if config provided (JSON only for SSH - no remote SQLite)
        if (sshConfig) {
            return this.listSessionsRemote(projectPath, sshConfig);
        }
        // Try SQLite first (v1.2+), then fall back to JSON, merge and dedup
        const sqliteSessions = this.listSessionsSqlite(projectPath);
        const jsonSessions = await this.listSessionsJson(projectPath);
        if (sqliteSessions && sqliteSessions.length > 0) {
            if (jsonSessions.length > 0) {
                // Merge: SQLite is authoritative, add JSON-only sessions
                const sqliteIds = new Set(sqliteSessions.map((s) => s.sessionId));
                const merged = [...sqliteSessions];
                for (const jsonSession of jsonSessions) {
                    if (!sqliteIds.has(jsonSession.sessionId)) {
                        merged.push(jsonSession);
                    }
                }
                merged.sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
                logger_1.logger.info(`Merged ${sqliteSessions.length} SQLite + ${merged.length - sqliteSessions.length} JSON-only sessions for: ${projectPath}`, LOG_CONTEXT);
                return merged;
            }
            return sqliteSessions;
        }
        // SQLite unavailable or empty - use JSON results
        return jsonSessions;
    }
    /**
     * List sessions from JSON files (pre-v1.2 format)
     */
    async listSessionsJson(projectPath) {
        const projectId = await this.findProjectId(projectPath);
        if (!projectId) {
            return [];
        }
        // When using the 'global' project, we need to filter sessions by their directory field
        const isGlobalProject = projectId === 'global';
        const sessionDir = this.getSessionDir(projectId);
        try {
            await promises_1.default.access(sessionDir);
        }
        catch {
            return [];
        }
        const sessionFiles = await listJsonFiles(sessionDir);
        const sessions = [];
        for (const file of sessionFiles) {
            const sessionData = await readJsonFile(path_1.default.join(sessionDir, file));
            if (!sessionData)
                continue;
            // For global project, filter by the session's directory field
            if (isGlobalProject && !this.sessionMatchesPath(sessionData.directory, projectPath)) {
                continue;
            }
            // Load messages to get first message and stats
            const { messages, parts, totalInputTokens, totalOutputTokens, totalCacheReadTokens, totalCacheWriteTokens, totalCost, byModel, } = await this.loadSessionMessages(sessionData.id);
            // Get preview message - prefer first assistant response, fall back to user message or title
            let firstAssistantMessage = '';
            let firstUserMessage = '';
            for (const msg of messages) {
                const msgParts = parts.get(msg.id) || [];
                const textContent = this.extractTextFromParts(msgParts);
                if (!firstUserMessage && msg.role === 'user' && textContent.trim()) {
                    firstUserMessage = textContent;
                }
                if (!firstAssistantMessage && msg.role === 'assistant' && textContent.trim()) {
                    firstAssistantMessage = textContent;
                    break; // Found first assistant response, stop scanning
                }
            }
            // Priority: assistant response > user message > title
            const previewMessage = firstAssistantMessage || firstUserMessage || sessionData.title || '';
            // Calculate duration using time.created (Unix timestamp in ms)
            let durationSeconds = 0;
            if (messages.length >= 2) {
                const firstMsg = messages[0];
                const lastMsg = messages[messages.length - 1];
                const startTime = firstMsg.time?.created || 0;
                const endTime = lastMsg.time?.created || 0;
                if (startTime && endTime) {
                    durationSeconds = Math.max(0, Math.floor((endTime - startTime) / 1000));
                }
            }
            // Get file stats for size
            let sizeBytes = 0;
            try {
                const stats = await promises_1.default.stat(path_1.default.join(sessionDir, file));
                sizeBytes = stats.size;
            }
            catch {
                // Ignore stat errors
            }
            // Convert OpenCode timestamps (Unix ms) to ISO strings
            const createdAt = sessionData.time?.created
                ? new Date(sessionData.time.created).toISOString()
                : new Date().toISOString();
            const updatedAt = sessionData.time?.updated
                ? new Date(sessionData.time.updated).toISOString()
                : createdAt;
            sessions.push({
                sessionId: sessionData.id,
                projectPath,
                timestamp: createdAt,
                modifiedAt: updatedAt,
                firstMessage: previewMessage.slice(0, 200),
                messageCount: messages.filter((m) => m.role === 'user' || m.role === 'assistant').length,
                sizeBytes,
                costUsd: totalCost,
                inputTokens: totalInputTokens,
                outputTokens: totalOutputTokens,
                cacheReadTokens: totalCacheReadTokens,
                cacheCreationTokens: totalCacheWriteTokens,
                durationSeconds,
                byModel,
            });
        }
        // Sort by modified date (newest first)
        sessions.sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
        if (sessions.length > 0) {
            logger_1.logger.info(`Found ${sessions.length} OpenCode sessions (JSON) for: ${projectPath}`, LOG_CONTEXT);
        }
        return sessions;
    }
    /**
     * List sessions from remote host via SSH
     */
    async listSessionsRemote(projectPath, sshConfig) {
        const projectId = await this.findProjectIdRemote(projectPath, sshConfig);
        if (!projectId) {
            logger_1.logger.info(`No OpenCode project found for path on remote: ${projectPath}`, LOG_CONTEXT);
            return [];
        }
        // When using the 'global' project, we need to filter sessions by their directory field
        const isGlobalProject = projectId === 'global';
        const sessionDir = this.getRemoteSessionDir(projectId);
        const sessionFiles = await listJsonFilesRemote(sessionDir, sshConfig);
        if (sessionFiles.length === 0) {
            logger_1.logger.info(`No OpenCode sessions directory for project on remote: ${projectPath}`, LOG_CONTEXT);
            return [];
        }
        const sessions = [];
        for (const file of sessionFiles) {
            const sessionData = await readJsonFileRemote(`${sessionDir}/${file}`, sshConfig);
            if (!sessionData)
                continue;
            // For global project, filter by the session's directory field
            if (isGlobalProject && !this.sessionMatchesPathRemote(sessionData.directory, projectPath)) {
                continue;
            }
            // Load messages to get first message and stats
            const { messages, parts, totalInputTokens, totalOutputTokens, totalCacheReadTokens, totalCacheWriteTokens, totalCost, } = await this.loadSessionMessagesRemote(sessionData.id, sshConfig);
            // Get preview message - prefer first assistant response, fall back to user message or title
            let firstAssistantMessage = '';
            let firstUserMessage = '';
            for (const msg of messages) {
                const msgParts = parts.get(msg.id) || [];
                const textContent = this.extractTextFromParts(msgParts);
                if (!firstUserMessage && msg.role === 'user' && textContent.trim()) {
                    firstUserMessage = textContent;
                }
                if (!firstAssistantMessage && msg.role === 'assistant' && textContent.trim()) {
                    firstAssistantMessage = textContent;
                    break; // Found first assistant response, stop scanning
                }
            }
            // Priority: assistant response > user message > title
            const previewMessage = firstAssistantMessage || firstUserMessage || sessionData.title || '';
            // Calculate duration using time.created (Unix timestamp in ms)
            let durationSeconds = 0;
            if (messages.length >= 2) {
                const firstMsg = messages[0];
                const lastMsg = messages[messages.length - 1];
                const startTime = firstMsg.time?.created || 0;
                const endTime = lastMsg.time?.created || 0;
                if (startTime && endTime) {
                    durationSeconds = Math.max(0, Math.floor((endTime - startTime) / 1000));
                }
            }
            // Get file stats for size via SSH
            let sizeBytes = 0;
            const statResult = await (0, remote_fs_1.statRemote)(`${sessionDir}/${file}`, sshConfig);
            if (statResult.success && statResult.data) {
                sizeBytes = statResult.data.size;
            }
            // Convert OpenCode timestamps (Unix ms) to ISO strings
            const createdAt = sessionData.time?.created
                ? new Date(sessionData.time.created).toISOString()
                : new Date().toISOString();
            const updatedAt = sessionData.time?.updated
                ? new Date(sessionData.time.updated).toISOString()
                : createdAt;
            sessions.push({
                sessionId: sessionData.id,
                projectPath,
                timestamp: createdAt,
                modifiedAt: updatedAt,
                firstMessage: previewMessage.slice(0, 200),
                messageCount: messages.filter((m) => m.role === 'user' || m.role === 'assistant').length,
                sizeBytes,
                costUsd: totalCost,
                inputTokens: totalInputTokens,
                outputTokens: totalOutputTokens,
                cacheReadTokens: totalCacheReadTokens,
                cacheCreationTokens: totalCacheWriteTokens,
                durationSeconds,
            });
        }
        // Sort by modified date (newest first)
        sessions.sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
        logger_1.logger.info(`Found ${sessions.length} OpenCode sessions for project: ${projectPath} (remote via SSH)`, LOG_CONTEXT);
        return sessions;
    }
    async readSessionMessages(_projectPath, sessionId, options, sshConfig) {
        const { messages, parts } = sshConfig
            ? await this.loadSessionMessagesRemote(sessionId, sshConfig)
            : await this.loadMessagesLocal(sessionId);
        const sessionMessages = [];
        for (const msg of messages) {
            if (msg.role !== 'user' && msg.role !== 'assistant')
                continue;
            const msgParts = parts.get(msg.id) || [];
            const textContent = this.extractTextFromParts(msgParts);
            // Extract tool use if present
            const toolParts = msgParts.filter((p) => p.type === 'tool');
            const toolUse = toolParts.length > 0 ? toolParts : undefined;
            if (textContent || toolUse) {
                // Convert Unix timestamp (ms) to ISO string
                const timestamp = msg.time?.created ? new Date(msg.time.created).toISOString() : '';
                sessionMessages.push({
                    type: msg.role,
                    role: msg.role,
                    content: textContent,
                    timestamp,
                    uuid: msg.id,
                    toolUse,
                });
            }
        }
        return base_session_storage_1.BaseSessionStorage.applyMessagePagination(sessionMessages, options);
    }
    async getSearchableMessages(sessionId, _projectPath, sshConfig) {
        const { messages, parts } = sshConfig
            ? await this.loadSessionMessagesRemote(sessionId, sshConfig)
            : await this.loadMessagesLocal(sessionId);
        return messages
            .filter((msg) => msg.role === 'user' || msg.role === 'assistant')
            .map((msg) => ({
            role: msg.role,
            textContent: this.extractTextFromParts(parts.get(msg.id) || []),
        }))
            .filter((msg) => msg.textContent.length > 0);
    }
    getSessionPath(_projectPath, sessionId, sshConfig) {
        if (sshConfig) {
            return this.getRemoteMessageDir(sessionId);
        }
        if (sessionExistsInSqlite(sessionId)) {
            return OPENCODE_DB_PATH;
        }
        return this.getMessageDir(sessionId);
    }
    async deleteMessagePair(_projectPath, sessionId, userMessageUuid, fallbackContent, sshConfig) {
        // Delete operations on remote sessions are not supported
        if (sshConfig) {
            logger_1.logger.warn('Delete message pair not supported for SSH remote sessions', LOG_CONTEXT);
            return { success: false, error: 'Delete not supported for remote sessions' };
        }
        try {
            // Deletion not supported for SQLite sessions (DB opened read-only)
            if (sessionExistsInSqlite(sessionId)) {
                logger_1.logger.warn('Delete message pair not supported for SQLite-backed OpenCode sessions', LOG_CONTEXT);
                return {
                    success: false,
                    error: 'Delete not supported for OpenCode v1.2+ SQLite sessions',
                };
            }
            // Load all messages for the session (JSON files)
            const { messages, parts } = await this.loadSessionMessages(sessionId);
            if (messages.length === 0) {
                logger_1.logger.warn('No messages found in OpenCode session', LOG_CONTEXT, { sessionId });
                return { success: false, error: 'No messages found in session' };
            }
            // Find the target user message
            let userMessageIndex = -1;
            let targetMessage = null;
            // First try matching by UUID (message ID)
            for (let i = 0; i < messages.length; i++) {
                if (messages[i].id === userMessageUuid && messages[i].role === 'user') {
                    userMessageIndex = i;
                    targetMessage = messages[i];
                    break;
                }
            }
            // Fallback: try content match
            if (userMessageIndex === -1 && fallbackContent) {
                const normalizedFallback = fallbackContent.trim().toLowerCase();
                for (let i = messages.length - 1; i >= 0; i--) {
                    if (messages[i].role === 'user') {
                        const msgParts = parts.get(messages[i].id) || [];
                        const textContent = this.extractTextFromParts(msgParts);
                        if (textContent.trim().toLowerCase() === normalizedFallback) {
                            userMessageIndex = i;
                            targetMessage = messages[i];
                            logger_1.logger.info('Found OpenCode message by content match', LOG_CONTEXT, {
                                sessionId,
                                index: i,
                            });
                            break;
                        }
                    }
                }
            }
            if (userMessageIndex === -1 || !targetMessage) {
                logger_1.logger.warn('User message not found for deletion in OpenCode session', LOG_CONTEXT, {
                    sessionId,
                    userMessageUuid,
                    hasFallback: !!fallbackContent,
                });
                return { success: false, error: 'User message not found' };
            }
            // Find all messages to delete (user message + following assistant messages until next user)
            const messagesToDelete = [targetMessage];
            const toolPartsBeingDeleted = [];
            for (let i = userMessageIndex + 1; i < messages.length; i++) {
                if (messages[i].role === 'user') {
                    break;
                }
                messagesToDelete.push(messages[i]);
                // Collect tool parts from messages being deleted
                const msgParts = parts.get(messages[i].id) || [];
                for (const part of msgParts) {
                    if (part.type === 'tool') {
                        toolPartsBeingDeleted.push(part);
                    }
                }
            }
            // Delete message files and their associated parts
            let filesDeleted = 0;
            const messageDir = this.getMessageDir(sessionId);
            for (const msg of messagesToDelete) {
                // Delete message file
                const messageFile = path_1.default.join(messageDir, `${msg.id}.json`);
                try {
                    await promises_1.default.unlink(messageFile);
                    filesDeleted++;
                }
                catch {
                    // File may not exist
                }
                // Delete all part files for this message
                const partDir = this.getPartDir(msg.id);
                try {
                    const partFiles = await listJsonFiles(partDir);
                    for (const partFile of partFiles) {
                        await promises_1.default.unlink(path_1.default.join(partDir, partFile));
                        filesDeleted++;
                    }
                    // Try to remove the part directory if empty
                    try {
                        await promises_1.default.rmdir(partDir);
                    }
                    catch {
                        // Directory may not be empty or may not exist
                    }
                }
                catch {
                    // Part directory may not exist
                }
            }
            // If we deleted tool parts, we need to clean up any orphaned tool references
            // in remaining messages. OpenCode stores tool state in parts, so we need to
            // check if any remaining messages reference the deleted tools.
            if (toolPartsBeingDeleted.length > 0) {
                const deletedToolIds = new Set(toolPartsBeingDeleted.map((p) => p.id));
                // Scan remaining messages for tool parts that might reference deleted tools
                for (const msg of messages) {
                    if (messagesToDelete.includes(msg))
                        continue;
                    const msgParts = parts.get(msg.id) || [];
                    const partDir = this.getPartDir(msg.id);
                    for (const part of msgParts) {
                        // Check if this is a tool part that references a deleted tool
                        // OpenCode tool parts may have state.input or state.output referencing other tool IDs
                        if (part.type === 'tool' && part.state) {
                            const stateStr = JSON.stringify(part.state);
                            for (const deletedId of deletedToolIds) {
                                if (stateStr.includes(deletedId)) {
                                    // This part references a deleted tool, remove it
                                    try {
                                        await promises_1.default.unlink(path_1.default.join(partDir, `${part.id}.json`));
                                        filesDeleted++;
                                        logger_1.logger.info('Removed orphaned tool part reference', LOG_CONTEXT, {
                                            sessionId,
                                            partId: part.id,
                                            referencedDeletedTool: deletedId,
                                        });
                                    }
                                    catch {
                                        // Part file may not exist
                                    }
                                    break;
                                }
                            }
                        }
                    }
                }
                logger_1.logger.info('Cleaned up tool parts in OpenCode session', LOG_CONTEXT, {
                    sessionId,
                    deletedToolIds: Array.from(deletedToolIds),
                });
            }
            logger_1.logger.info('Deleted message pair from OpenCode session', LOG_CONTEXT, {
                sessionId,
                userMessageUuid,
                messagesDeleted: messagesToDelete.length,
                filesDeleted,
            });
            return { success: true, linesRemoved: filesDeleted };
        }
        catch (error) {
            logger_1.logger.error('Error deleting message pair from OpenCode session', LOG_CONTEXT, {
                sessionId,
                error,
            });
            (0, sentry_1.captureException)(error, { operation: 'opencodeStorage:deleteMessagePair', sessionId });
            return { success: false, error: String(error) };
        }
    }
}
exports.OpenCodeSessionStorage = OpenCodeSessionStorage;
