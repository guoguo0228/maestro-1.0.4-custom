"use strict";
/**
 * Shared History Manager for cross-host history synchronization.
 *
 * Writes per-hostname JSONL files to <project>/.maestro/history/ so that
 * multiple Maestro instances (local or SSH-remote) can share history visibility.
 *
 * Each Maestro instance writes to its own file (history-<hostname>.jsonl) and
 * reads from all other files when loading history. This avoids write conflicts
 * entirely - each hostname owns its file exclusively.
 *
 * File format: one JSON object per line (JSONL), append-only.
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.__resetSharedHistoryCacheForTest = __resetSharedHistoryCacheForTest;
exports.writeEntryLocal = writeEntryLocal;
exports.hasLocalSharedHistory = hasLocalSharedHistory;
exports.readRemoteEntriesLocal = readRemoteEntriesLocal;
exports.writeEntryRemote = writeEntryRemote;
exports.readRemoteEntriesSsh = readRemoteEntriesSsh;
exports.getLocalHostname = getLocalHostname;
const os = __importStar(require("os"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const logger_1 = require("./utils/logger");
const sentry_1 = require("./utils/sentry");
const maestro_paths_1 = require("../shared/maestro-paths");
const history_1 = require("../shared/history");
const remote_fs_1 = require("./utils/remote-fs");
const LOG_CONTEXT = '[SharedHistory]';
/** Cached hostname - resolved once per process */
const LOCAL_HOSTNAME = os.hostname();
/**
 * Node fs error codes we expect from a best-effort write into a user-chosen
 * project directory. The location may be permission-restricted (read-only
 * Dropbox / CloudStorage team folders), read-only, or simply not exist. These
 * are environmental, never a Maestro bug, so we keep the local warn but skip
 * Sentry to avoid telemetry noise (MAESTRO-FM).
 */
const EXPECTED_FS_ERROR_CODES = new Set([
    'EACCES',
    'EPERM',
    'EROFS',
    'ENOENT',
    'ENOTDIR',
    'ENOSPC',
]);
function isExpectedFsError(error) {
    const code = error?.code;
    return typeof code === 'string' && EXPECTED_FS_ERROR_CODES.has(code);
}
const sharedFileCache = new Map();
function sharedCacheKey(scope, dir, filename) {
    return `${scope}|${dir}|${filename}`;
}
function sshScopeKey(sshRemote) {
    const user = sshRemote.username?.trim() || '';
    return `ssh:${user}@${sshRemote.host}:${sshRemote.port}`;
}
/** Test-only: clear the shared-history file cache between cases. */
function __resetSharedHistoryCacheForTest() {
    sharedFileCache.clear();
}
/**
 * Build the JSONL filename for a given hostname.
 */
function historyFilename(hostname) {
    // Sanitize hostname for filesystem safety
    const safe = hostname.replace(/[^a-zA-Z0-9._-]/g, '_');
    return `history-${safe}.jsonl`;
}
/**
 * Parse a JSONL string into HistoryEntry objects.
 * Skips malformed lines with a warning instead of failing entirely.
 */
function parseJsonl(content, sourceHostname) {
    const entries = [];
    const lines = content.split('\n');
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed)
            continue;
        try {
            const entry = JSON.parse(trimmed);
            // Ensure hostname is set (backfill from filename if missing)
            if (!entry.hostname) {
                entry.hostname = sourceHostname;
            }
            entries.push(entry);
        }
        catch {
            logger_1.logger.warn(`Skipping malformed JSONL line from ${sourceHostname}`, LOG_CONTEXT);
        }
    }
    return entries;
}
// ─── Local filesystem operations ────────────────────────────────────────────
/**
 * Append a history entry to the local shared history file.
 *
 * @param projectPath - Absolute path to the project root
 * @param entry - The history entry to write
 * @param maxEntries - Max entries to retain per file (for rotation)
 */
function writeEntryLocal(projectPath, entry, maxEntries = history_1.MAX_ENTRIES_PER_SESSION) {
    try {
        const dir = path.join(projectPath, maestro_paths_1.SHARED_HISTORY_DIR);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        const filePath = path.join(dir, historyFilename(LOCAL_HOSTNAME));
        const line = JSON.stringify({ ...entry, hostname: LOCAL_HOSTNAME }) + '\n';
        fs.appendFileSync(filePath, line, 'utf-8');
        // Rotate if over limit
        rotateLocalFile(filePath, maxEntries);
        logger_1.logger.debug(`Wrote shared history entry to ${filePath}`, LOG_CONTEXT);
    }
    catch (error) {
        logger_1.logger.warn(`Failed to write local shared history: ${error}`, LOG_CONTEXT);
        // Best-effort cross-host sync write - the primary history store is
        // unaffected when this fails. Don't report expected filesystem errors
        // (permission-denied / missing-path on a user-chosen project dir) to
        // Sentry; only surface genuinely unexpected failures (MAESTRO-FM).
        if (!isExpectedFsError(error)) {
            (0, sentry_1.captureException)(error, { operation: 'sharedHistory:writeLocal', projectPath });
        }
    }
}
/**
 * Cheap probe: does this project's local `.maestro/history/` directory
 * contain any JSONL files from hosts OTHER than the running machine?
 * Used by the history IPC handler to decide whether to bypass the
 * bucket-aggregate cache (the cache only fingerprints the per-session
 * file, so merged shared entries would otherwise be invisible to it).
 */
function hasLocalSharedHistory(projectPath) {
    try {
        const dir = path.join(projectPath, maestro_paths_1.SHARED_HISTORY_DIR);
        if (!fs.existsSync(dir))
            return false;
        const ownFilename = historyFilename(LOCAL_HOSTNAME);
        const files = fs
            .readdirSync(dir)
            .filter((f) => f.startsWith('history-') && f.endsWith('.jsonl') && f !== ownFilename);
        return files.length > 0;
    }
    catch {
        return false;
    }
}
/**
 * Read entries from all other hosts' JSONL files in the local project directory.
 * Excludes the local hostname's file (those entries come from the local store).
 *
 * @param projectPath - Absolute path to the project root
 * @param maxEntries - Max entries to read per file
 */
function readRemoteEntriesLocal(projectPath, maxEntries = history_1.MAX_ENTRIES_PER_SESSION) {
    const dir = path.join(projectPath, maestro_paths_1.SHARED_HISTORY_DIR);
    if (!fs.existsSync(dir)) {
        return [];
    }
    const allEntries = [];
    const ownFilename = historyFilename(LOCAL_HOSTNAME);
    try {
        const files = fs
            .readdirSync(dir)
            .filter((f) => f.startsWith('history-') && f.endsWith('.jsonl') && f !== ownFilename);
        for (const file of files) {
            try {
                const content = fs.readFileSync(path.join(dir, file), 'utf-8');
                // Extract hostname from filename: history-<hostname>.jsonl
                const hostname = file.replace(/^history-/, '').replace(/\.jsonl$/, '');
                const entries = parseJsonl(content, hostname);
                // Take only the last N entries (most recent = end of file in JSONL)
                const trimmed = entries.length > maxEntries ? entries.slice(entries.length - maxEntries) : entries;
                allEntries.push(...trimmed);
            }
            catch (error) {
                void (0, sentry_1.captureException)(error);
                logger_1.logger.warn(`Failed to read shared history file ${file}: ${error}`, LOG_CONTEXT);
            }
        }
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.warn(`Failed to list shared history directory: ${error}`, LOG_CONTEXT);
    }
    return allEntries;
}
// ─── SSH remote operations ──────────────────────────────────────────────────
/**
 * Append a history entry to the remote shared history file via SSH.
 * Fire-and-forget: failures are logged but never block the caller.
 *
 * @param remoteCwd - Working directory on the remote host
 * @param entry - The history entry to write
 * @param sshRemote - SSH remote configuration
 */
async function writeEntryRemote(remoteCwd, entry, sshRemote) {
    try {
        const remoteDir = `${remoteCwd}/${maestro_paths_1.SHARED_HISTORY_DIR}`;
        // Ensure directory exists
        await (0, remote_fs_1.mkdirRemote)(remoteDir, sshRemote);
        const remotePath = `${remoteDir}/${historyFilename(LOCAL_HOSTNAME)}`;
        const line = JSON.stringify({ ...entry, hostname: LOCAL_HOSTNAME }) + '\n';
        // Read existing content, append, and write back
        // (writeFileRemote overwrites, so we need to read first for append semantics)
        const existing = await (0, remote_fs_1.readFileRemote)(remotePath, sshRemote);
        const content = existing.success && existing.data ? existing.data + line : line;
        const result = await (0, remote_fs_1.writeFileRemote)(remotePath, content, sshRemote);
        if (!result.success) {
            logger_1.logger.warn(`Failed to write remote shared history: ${result.error}`, LOG_CONTEXT);
        }
        else {
            logger_1.logger.debug(`Wrote shared history entry to remote: ${remotePath}`, LOG_CONTEXT);
        }
    }
    catch (error) {
        logger_1.logger.warn(`Failed to write remote shared history: ${error}`, LOG_CONTEXT);
        (0, sentry_1.captureException)(error, { operation: 'sharedHistory:writeRemote', remoteCwd });
    }
}
/**
 * Read entries from all other hosts' JSONL files on a remote host via SSH.
 * Excludes the local hostname's file.
 *
 * @param remoteCwd - Working directory on the remote host
 * @param sshRemote - SSH remote configuration
 * @param maxEntries - Max entries to read per file
 */
async function readRemoteEntriesSsh(remoteCwd, sshRemote, maxEntries = history_1.MAX_ENTRIES_PER_SESSION) {
    try {
        const remoteDir = `${remoteCwd}/${maestro_paths_1.SHARED_HISTORY_DIR}`;
        // One SSH round-trip: list every *.jsonl in the dir with size + mtime.
        // `listDirWithStatsRemote` returns regular files only (skipping subdirs
        // and symlinks), so we don't need a separate isDirectory filter.
        const statsResult = await (0, remote_fs_1.listDirWithStatsRemote)(remoteDir, sshRemote, {
            nameSuffix: '.jsonl',
        });
        if (!statsResult.success || !statsResult.data) {
            // Directory doesn't exist yet - no shared history
            return [];
        }
        const ownFilename = historyFilename(LOCAL_HOSTNAME);
        const historyFiles = statsResult.data.filter((entry) => entry.name.startsWith('history-') &&
            entry.name.endsWith('.jsonl') &&
            entry.name !== ownFilename);
        const scope = sshScopeKey(sshRemote);
        const allEntries = [];
        for (const file of historyFiles) {
            const cacheKey = sharedCacheKey(scope, remoteDir, file.name);
            const cached = sharedFileCache.get(cacheKey);
            let entries;
            if (cached && cached.size === file.size && cached.mtime === file.mtime) {
                entries = cached.entries;
            }
            else {
                try {
                    const fileResult = await (0, remote_fs_1.readFileRemote)(`${remoteDir}/${file.name}`, sshRemote);
                    if (!fileResult.success || fileResult.data === undefined) {
                        continue;
                    }
                    const hostname = file.name.replace(/^history-/, '').replace(/\.jsonl$/, '');
                    entries = parseJsonl(fileResult.data, hostname);
                    sharedFileCache.set(cacheKey, {
                        size: file.size,
                        mtime: file.mtime,
                        entries,
                    });
                }
                catch (error) {
                    void (0, sentry_1.captureException)(error);
                    logger_1.logger.warn(`Failed to read remote shared history file ${file.name}: ${error}`, LOG_CONTEXT);
                    continue;
                }
            }
            const trimmed = entries.length > maxEntries ? entries.slice(entries.length - maxEntries) : entries;
            allEntries.push(...trimmed);
        }
        return allEntries;
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.warn(`Failed to read remote shared history: ${error}`, LOG_CONTEXT);
        return [];
    }
}
// ─── File rotation ──────────────────────────────────────────────────────────
/**
 * Rotate a local JSONL file by keeping only the most recent N entries.
 * Only triggers when the file exceeds the limit.
 */
function rotateLocalFile(filePath, maxEntries) {
    try {
        const content = fs.readFileSync(filePath, 'utf-8');
        const lines = content.split('\n').filter((l) => l.trim());
        if (lines.length <= maxEntries)
            return;
        // Keep the most recent entries (end of file = most recent)
        const trimmed = lines.slice(lines.length - maxEntries);
        fs.writeFileSync(filePath, trimmed.join('\n') + '\n', 'utf-8');
        logger_1.logger.debug(`Rotated shared history file: ${lines.length} -> ${trimmed.length} entries`, LOG_CONTEXT);
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.warn(`Failed to rotate shared history file: ${error}`, LOG_CONTEXT);
    }
}
/**
 * Get the local hostname used for shared history file naming.
 */
function getLocalHostname() {
    return LOCAL_HOSTNAME;
}
