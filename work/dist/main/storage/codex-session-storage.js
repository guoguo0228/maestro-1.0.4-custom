"use strict";
/**
 * Codex CLI Session Storage Implementation
 *
 * This module implements the AgentSessionStorage interface for OpenAI Codex CLI.
 * Codex stores sessions as JSONL files in ~/.codex/sessions/YYYY/MM/DD/
 *
 * File structure:
 * - Each session is a .jsonl file named rollout-<timestamp>-<uuid>.jsonl
 * - First line contains session metadata (id, timestamp, git info)
 * - Subsequent lines contain message entries
 *
 * Session format (from Codex --json output):
 * ```json
 * // First line: session metadata
 * {"id":"uuid","timestamp":"ISO8601","git":{"commit_hash":"...","branch":"main","repository_url":"..."}}
 *
 * // Subsequent lines: conversation messages
 * {"type":"message","role":"user","content":[{"type":"input_text","text":"..."}]}
 * {"type":"message","role":"assistant","content":[...]}
 * ```
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CodexSessionStorage = void 0;
const electron_1 = require("electron");
const path_1 = __importDefault(require("path"));
const os_1 = __importDefault(require("os"));
const promises_1 = __importDefault(require("fs/promises"));
const logger_1 = require("../utils/logger");
const sentry_1 = require("../utils/sentry");
const remote_fs_1 = require("../utils/remote-fs");
const base_session_storage_1 = require("./base-session-storage");
const jsonl_stream_1 = require("../utils/jsonl-stream");
const modelUsage_1 = require("../../shared/modelUsage");
const codexTokenUsage_1 = require("../../shared/codexTokenUsage");
const tokenSpeed_1 = require("../../shared/tokenSpeed");
const LOG_CONTEXT = '[CodexSessionStorage]';
const MAX_SESSION_FILE_SIZE = 100 * 1024 * 1024; // 100 MB
/**
 * Get Codex sessions base directory (platform-specific)
 * - Linux/macOS: ~/.codex/sessions
 * - Windows: %USERPROFILE%\.codex\sessions (Codex uses dotfile convention on all platforms)
 *
 * `accountDir` is the `CODEX_HOME` an agent was pointed at, not the `sessions`
 * subdir. It is a parameter rather than a module const because Maestro sets
 * `CODEX_HOME` per agent in `customEnvVars`, never in its own environment: the
 * value this process would read is never the value an agent's process received.
 */
function getCodexSessionsDir(accountDir) {
    // Codex CLI uses ~/.codex on all platforms (including Windows)
    return path_1.default.join(accountDir || path_1.default.join(os_1.default.homedir(), '.codex'), 'sessions');
}
// Bumped to 4: Codex's `total_token_usage` is a running session total and was
// being summed per event, so cached entries hold inflated token counts. Entries
// are reused whenever `fileMtimeMs` still covers the file, which a parsing fix
// does not change, so the old numbers would be served until a session is touched.
//
// Bumped to 5: pruning is now scoped to the account dir that was walked, so
// entries left behind by an account dir that no longer exists are unreachable.
// One clean slate here retires the ones that predate the scoped prune.
//
// Bumped to 6: sessions carry per-call token speed buckets (`speed`), which
// cached entries lack and the fingerprint cannot ask for.
const CODEX_SESSION_CACHE_VERSION = 6;
const CODEX_SESSION_CACHE_FILENAME = 'codex-sessions-cache.json';
/**
 * Parse limits for session files
 */
const CODEX_SESSION_PARSE_LIMITS = {
    FIRST_MESSAGE_SCAN_LINES: 50,
    LAST_TIMESTAMP_SCAN_LINES: 20,
    FIRST_MESSAGE_PREVIEW_LENGTH: 200,
};
/**
 * Extract the session ID (UUID) from a Codex session filename
 * Format: rollout-TIMESTAMP-UUID.jsonl
 */
function extractSessionIdFromFilename(filename) {
    // Match pattern: rollout-YYYYMMDD_HHMMSS_MMM-UUID.jsonl or similar
    const match = filename.match(/rollout-[\d_]+-([a-f0-9-]+)\.jsonl$/i);
    if (match) {
        return match[1];
    }
    // Fallback: use filename without extension
    return filename.replace('.jsonl', '');
}
/**
 * Extract text from Codex message content array
 */
function extractTextFromContent(content) {
    if (!content || !Array.isArray(content)) {
        return '';
    }
    const textParts = content
        .filter((part) => part.type === 'input_text' || part.type === 'text' || part.type === 'output_text')
        .map((part) => part.text || '')
        .filter((text) => text.trim());
    return textParts.join(' ');
}
/**
 * Check if text is a system/environment context message that should be skipped for preview
 */
function isSystemContextMessage(text) {
    if (!text)
        return false;
    const trimmed = text.trim();
    // Skip messages that start with environment/system context XML tags
    if (trimmed.startsWith('<environment_context>') ||
        trimmed.startsWith('<cwd>') ||
        trimmed.startsWith('<system>') ||
        trimmed.startsWith('<approval_policy>')) {
        return true;
    }
    // Skip markdown-formatted system context (e.g., "# Context Your name is **Maestro Codex**...")
    if (trimmed.startsWith('# Context') ||
        trimmed.startsWith('# Maestro System Context') ||
        trimmed.startsWith('# System Context')) {
        return true;
    }
    return false;
}
function extractCwdFromText(text) {
    const match = text.match(/<cwd>([^<]+)<\/cwd>/i);
    return match ? match[1].trim() : null;
}
function normalizeProjectPath(projectPath) {
    return path_1.default.resolve(projectPath);
}
function isSessionForProject(sessionProjectPath, projectPath) {
    const normalizedSession = normalizeProjectPath(sessionProjectPath);
    const normalizedProject = normalizeProjectPath(projectPath);
    if (normalizedSession === normalizedProject) {
        return true;
    }
    const prefix = normalizedProject.endsWith(path_1.default.sep)
        ? normalizedProject
        : `${normalizedProject}${path_1.default.sep}`;
    return normalizedSession.startsWith(prefix);
}
function getCodexSessionCachePath() {
    return path_1.default.join(electron_1.app.getPath('userData'), 'stats-cache', CODEX_SESSION_CACHE_FILENAME);
}
async function loadCodexSessionCache() {
    try {
        const cachePath = getCodexSessionCachePath();
        const content = await promises_1.default.readFile(cachePath, 'utf-8');
        const cache = JSON.parse(content);
        if (cache.version !== CODEX_SESSION_CACHE_VERSION) {
            return null;
        }
        return cache;
    }
    catch {
        return null;
    }
}
async function saveCodexSessionCache(cache) {
    try {
        const cachePath = getCodexSessionCachePath();
        const cacheDir = path_1.default.dirname(cachePath);
        await promises_1.default.mkdir(cacheDir, { recursive: true });
        await promises_1.default.writeFile(cachePath, JSON.stringify(cache), 'utf-8');
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.warn('Failed to save Codex session cache', LOG_CONTEXT, { error });
    }
}
/**
 * Parse a Codex session file and extract metadata
 */
async function parseSessionFile(filePath, sessionId, stats) {
    try {
        if (stats.size > MAX_SESSION_FILE_SIZE) {
            logger_1.logger.warn('Skipping oversized Codex session file', LOG_CONTEXT, {
                filePath,
                size: stats.size,
            });
            return null;
        }
        const content = await promises_1.default.readFile(filePath, 'utf-8');
        const lines = content.split('\n').filter((l) => l.trim());
        if (lines.length === 0) {
            return null;
        }
        // Parse first line as metadata
        let metadata = null;
        let timestamp = new Date(stats.mtimeMs).toISOString();
        let sessionProjectPath = null;
        try {
            const firstLine = JSON.parse(lines[0]);
            // New format: { type: 'session_meta', payload: { id, cwd, timestamp, ... } }
            if (firstLine.type === 'session_meta' && firstLine.payload) {
                metadata = firstLine;
                timestamp = firstLine.payload.timestamp || firstLine.timestamp || timestamp;
                // Get project path directly from session_meta
                if (firstLine.payload.cwd) {
                    sessionProjectPath = firstLine.payload.cwd;
                }
            }
            // Legacy format: { id, timestamp, ... } at top level
            else if (firstLine.id && firstLine.timestamp) {
                metadata = firstLine;
                timestamp = firstLine.timestamp || timestamp;
            }
        }
        catch {
            // First line may not be metadata, continue parsing
        }
        // Count messages and find first assistant response (preferred) or user message (fallback)
        let firstAssistantMessage = '';
        let firstUserMessage = '';
        let userMessageCount = 0;
        let assistantMessageCount = 0;
        const tokenCounts = new codexTokenUsage_1.CodexTokenCounts();
        const speedTracker = new tokenSpeed_1.CodexTokenSpeedTracker();
        let firstTimestamp = timestamp;
        let lastTimestamp = timestamp;
        // Codex is single-model per session; the model id lives on turn_context /
        // session_meta entries rather than on the usage events. Capture the last
        // seen one so per-model token attribution has a real model to key on.
        let capturedModel = metadata?.payload && 'model' in metadata.payload
            ? metadata.payload.model
            : undefined;
        for (let i = 0; i < lines.length; i++) {
            try {
                const entry = JSON.parse(lines[i]);
                // Capture the model id from turn_context entries (current Codex format)
                if (entry.type === 'turn_context' && entry.payload?.model) {
                    capturedModel = entry.payload.model;
                }
                speedTracker.observe(entry, capturedModel);
                // Handle turn.completed for usage stats (already per-turn)
                if (entry.type === 'turn.completed' && entry.usage) {
                    tokenCounts.addTurn(entry.usage);
                }
                // Handle Codex "event_msg" usage stats
                if (entry.type === 'event_msg' && entry.payload?.type === 'token_count') {
                    tokenCounts.addTokenCountEvent(entry.payload.info);
                }
                // Handle message entries (legacy format)
                if (entry.type === 'message') {
                    if (entry.role === 'user') {
                        userMessageCount++;
                        // Extract text and check for system context
                        if (entry.content) {
                            const text = extractTextFromContent(entry.content);
                            // Capture first user message as fallback preview (skip system context)
                            if (!firstUserMessage && text.trim() && !isSystemContextMessage(text)) {
                                firstUserMessage = text;
                            }
                            // Fallback: extract cwd from message content if not in session_meta
                            if (!sessionProjectPath) {
                                const cwd = extractCwdFromText(text);
                                if (cwd) {
                                    sessionProjectPath = cwd;
                                }
                            }
                        }
                    }
                    else if (entry.role === 'assistant') {
                        assistantMessageCount++;
                        // Capture first assistant message as preferred preview
                        if (!firstAssistantMessage && entry.content) {
                            const text = extractTextFromContent(entry.content);
                            if (text.trim()) {
                                firstAssistantMessage = text;
                            }
                        }
                    }
                }
                // Handle response_item entries (current Codex format)
                if (entry.type === 'response_item' && entry.payload?.type === 'message') {
                    if (entry.payload.role === 'user') {
                        userMessageCount++;
                        // Extract text and check for system context
                        if (entry.payload.content) {
                            const text = extractTextFromContent(entry.payload.content);
                            // Capture first user message as fallback preview (skip system context)
                            if (!firstUserMessage && text.trim() && !isSystemContextMessage(text)) {
                                firstUserMessage = text;
                            }
                            // Fallback: extract cwd from message content if not in session_meta
                            if (!sessionProjectPath) {
                                const cwd = extractCwdFromText(text);
                                if (cwd) {
                                    sessionProjectPath = cwd;
                                }
                            }
                        }
                    }
                    else if (entry.payload.role === 'assistant') {
                        assistantMessageCount++;
                        // Capture first assistant message as preferred preview
                        if (!firstAssistantMessage && entry.payload.content) {
                            const text = extractTextFromContent(entry.payload.content);
                            if (text.trim()) {
                                firstAssistantMessage = text;
                            }
                        }
                    }
                }
                // Handle item.completed for agent messages
                if (entry.type === 'item.completed' && entry.item) {
                    if (entry.item.type === 'agent_message') {
                        assistantMessageCount++;
                        // Capture first agent message as preferred preview
                        if (!firstAssistantMessage && entry.item.text) {
                            firstAssistantMessage = entry.item.text;
                        }
                    }
                }
                // Track timestamps for duration
                if (entry.timestamp) {
                    const entryTime = new Date(entry.timestamp).getTime();
                    const firstTime = new Date(firstTimestamp).getTime();
                    const lastTime = new Date(lastTimestamp).getTime();
                    if (entryTime < firstTime) {
                        firstTimestamp = entry.timestamp;
                    }
                    if (entryTime > lastTime) {
                        lastTimestamp = entry.timestamp;
                    }
                }
            }
            catch {
                // Skip malformed lines
            }
        }
        // Use assistant response as preview if available, otherwise fall back to user message
        const previewMessage = firstAssistantMessage || firstUserMessage;
        const messageCount = userMessageCount + assistantMessageCount;
        const startTime = new Date(firstTimestamp).getTime();
        const endTime = new Date(lastTimestamp).getTime();
        const durationSeconds = Math.max(0, Math.floor((endTime - startTime) / 1000));
        // Extract session ID from metadata (new format uses payload.id, legacy uses id)
        const metadataSessionId = metadata?.payload?.id || metadata?.id || sessionId;
        const modelAcc = new modelUsage_1.ModelUsageAccumulator();
        if (!tokenCounts.isEmpty) {
            modelAcc.add(capturedModel, {
                inputTokens: tokenCounts.inputTokens,
                outputTokens: tokenCounts.outputTokens,
                cacheReadTokens: tokenCounts.cachedTokens,
                cacheCreationTokens: 0,
            });
        }
        return {
            sessionId: metadataSessionId,
            projectPath: sessionProjectPath ? normalizeProjectPath(sessionProjectPath) : '',
            timestamp: firstTimestamp,
            modifiedAt: new Date(stats.mtimeMs).toISOString(),
            firstMessage: previewMessage.slice(0, CODEX_SESSION_PARSE_LIMITS.FIRST_MESSAGE_PREVIEW_LENGTH),
            messageCount,
            sizeBytes: stats.size,
            // Note: costUsd omitted - Codex doesn't provide cost and pricing varies by model
            inputTokens: tokenCounts.inputTokens,
            outputTokens: tokenCounts.outputTokens,
            cacheReadTokens: tokenCounts.cachedTokens,
            cacheCreationTokens: 0, // Codex doesn't report cache creation separately
            durationSeconds,
            byModel: modelAcc.isEmpty ? undefined : modelAcc.finalize(),
            speed: speedTracker.result(),
        };
    }
    catch (error) {
        // RangeError: Invalid string length occurs when the file is too large for V8
        // string allocation (e.g., under MAX_SESSION_FILE_SIZE but system memory is low).
        // This is expected and not worth reporting to Sentry.
        if (error instanceof RangeError) {
            logger_1.logger.warn('Codex session file too large to parse', LOG_CONTEXT, { filePath });
            return null;
        }
        logger_1.logger.error(`Error reading Codex session file: ${filePath}`, LOG_CONTEXT, error);
        (0, sentry_1.captureException)(error, { operation: 'codexStorage:readSessionFile', filePath });
        return null;
    }
}
/**
 * Codex CLI Session Storage Implementation
 *
 * Provides access to Codex CLI's local session storage at ~/.codex/sessions/
 */
class CodexSessionStorage extends base_session_storage_1.BaseSessionStorage {
    constructor() {
        super(...arguments);
        this.agentId = 'codex';
    }
    /**
     * Get the Codex sessions directory path for an account (`CODEX_HOME`), or
     * the default account when `accountDir` is undefined.
     */
    getSessionsDir(accountDir) {
        return getCodexSessionsDir(accountDir);
    }
    /**
     * Get the Codex sessions directory path (remote via SSH)
     * On remote Linux hosts, ~ expands to the user's home directory
     */
    getRemoteSessionsDir(accountDir) {
        return path_1.default.posix.join(accountDir || '~/.codex', 'sessions');
    }
    /**
     * Find all session files, organized by date directories
     */
    async findAllSessionFiles(accountDir) {
        const sessionsDir = this.getSessionsDir(accountDir);
        const sessionFiles = [];
        try {
            await promises_1.default.access(sessionsDir);
        }
        catch {
            return [];
        }
        // Scan YYYY directories
        const years = await promises_1.default.readdir(sessionsDir);
        for (const year of years) {
            if (!/^\d{4}$/.test(year))
                continue;
            const yearDir = path_1.default.join(sessionsDir, year);
            try {
                const yearStat = await promises_1.default.stat(yearDir);
                if (!yearStat.isDirectory())
                    continue;
            }
            catch {
                continue;
            }
            // Scan MM directories
            const months = await promises_1.default.readdir(yearDir);
            for (const month of months) {
                if (!/^\d{2}$/.test(month))
                    continue;
                const monthDir = path_1.default.join(yearDir, month);
                try {
                    const monthStat = await promises_1.default.stat(monthDir);
                    if (!monthStat.isDirectory())
                        continue;
                }
                catch {
                    continue;
                }
                // Scan DD directories
                const days = await promises_1.default.readdir(monthDir);
                for (const day of days) {
                    if (!/^\d{2}$/.test(day))
                        continue;
                    const dayDir = path_1.default.join(monthDir, day);
                    try {
                        const dayStat = await promises_1.default.stat(dayDir);
                        if (!dayStat.isDirectory())
                            continue;
                        // Find session files
                        const files = await promises_1.default.readdir(dayDir);
                        for (const file of files) {
                            if (file.endsWith('.jsonl')) {
                                sessionFiles.push({
                                    filePath: path_1.default.join(dayDir, file),
                                    filename: file,
                                });
                            }
                        }
                    }
                    catch {
                        continue;
                    }
                }
            }
        }
        return sessionFiles;
    }
    /**
     * Find all session files on a remote host via SSH, organized by date directories
     * Recursively scans the YYYY/MM/DD directory structure
     */
    async findAllSessionFilesRemote(sshConfig, accountDir) {
        const sessionsDir = this.getRemoteSessionsDir(accountDir);
        const sessionFiles = [];
        // List YYYY directories
        const yearsResult = await (0, remote_fs_1.readDirRemote)(sessionsDir, sshConfig);
        if (!yearsResult.success || !yearsResult.data) {
            return [];
        }
        for (const yearEntry of yearsResult.data) {
            if (!yearEntry.isDirectory || !/^\d{4}$/.test(yearEntry.name))
                continue;
            const yearDir = `${sessionsDir}/${yearEntry.name}`;
            // List MM directories
            const monthsResult = await (0, remote_fs_1.readDirRemote)(yearDir, sshConfig);
            if (!monthsResult.success || !monthsResult.data)
                continue;
            for (const monthEntry of monthsResult.data) {
                if (!monthEntry.isDirectory || !/^\d{2}$/.test(monthEntry.name))
                    continue;
                const monthDir = `${yearDir}/${monthEntry.name}`;
                // List DD directories
                const daysResult = await (0, remote_fs_1.readDirRemote)(monthDir, sshConfig);
                if (!daysResult.success || !daysResult.data)
                    continue;
                for (const dayEntry of daysResult.data) {
                    if (!dayEntry.isDirectory || !/^\d{2}$/.test(dayEntry.name))
                        continue;
                    const dayDir = `${monthDir}/${dayEntry.name}`;
                    // List session files
                    const filesResult = await (0, remote_fs_1.readDirRemote)(dayDir, sshConfig);
                    if (!filesResult.success || !filesResult.data)
                        continue;
                    for (const fileEntry of filesResult.data) {
                        if (!fileEntry.isDirectory && fileEntry.name.endsWith('.jsonl')) {
                            sessionFiles.push({
                                filePath: `${dayDir}/${fileEntry.name}`,
                                filename: fileEntry.name,
                            });
                        }
                    }
                }
            }
        }
        return sessionFiles;
    }
    /**
     * Parse a session file and extract metadata from remote via SSH
     */
    async parseSessionFileRemote(filePath, sessionId, stats, sshConfig) {
        try {
            if (stats.size > MAX_SESSION_FILE_SIZE) {
                logger_1.logger.warn('Skipping oversized remote Codex session file', LOG_CONTEXT, {
                    filePath,
                    size: stats.size,
                });
                return null;
            }
            const result = await (0, remote_fs_1.readFileRemote)(filePath, sshConfig);
            if (!result.success || !result.data) {
                logger_1.logger.error(`Failed to read remote Codex session file: ${filePath} - ${result.error}`, LOG_CONTEXT);
                return null;
            }
            const content = result.data;
            const lines = content.split('\n').filter((l) => l.trim());
            if (lines.length === 0) {
                return null;
            }
            // Parse first line as metadata
            let metadata = null;
            let timestamp = new Date(stats.mtimeMs).toISOString();
            let sessionProjectPath = null;
            try {
                const firstLine = JSON.parse(lines[0]);
                // New format: { type: 'session_meta', payload: { id, cwd, timestamp, ... } }
                if (firstLine.type === 'session_meta' && firstLine.payload) {
                    metadata = firstLine;
                    timestamp = firstLine.payload.timestamp || firstLine.timestamp || timestamp;
                    if (firstLine.payload.cwd) {
                        sessionProjectPath = firstLine.payload.cwd;
                    }
                }
                // Legacy format: { id, timestamp, ... } at top level
                else if (firstLine.id && firstLine.timestamp) {
                    metadata = firstLine;
                    timestamp = firstLine.timestamp || timestamp;
                }
            }
            catch {
                // First line may not be metadata, continue parsing
            }
            // Count messages and find first assistant response (preferred) or user message (fallback)
            let firstAssistantMessage = '';
            let firstUserMessage = '';
            let userMessageCount = 0;
            let assistantMessageCount = 0;
            const tokenCounts = new codexTokenUsage_1.CodexTokenCounts();
            let firstTimestamp = timestamp;
            let lastTimestamp = timestamp;
            for (let i = 0; i < lines.length; i++) {
                try {
                    const entry = JSON.parse(lines[i]);
                    // Handle turn.completed for usage stats (already per-turn)
                    if (entry.type === 'turn.completed' && entry.usage) {
                        tokenCounts.addTurn(entry.usage);
                    }
                    // Handle Codex "event_msg" usage stats
                    if (entry.type === 'event_msg' && entry.payload?.type === 'token_count') {
                        tokenCounts.addTokenCountEvent(entry.payload.info);
                    }
                    // Handle message entries (legacy format)
                    if (entry.type === 'message') {
                        if (entry.role === 'user') {
                            userMessageCount++;
                            if (entry.content) {
                                const text = extractTextFromContent(entry.content);
                                if (!firstUserMessage && text.trim() && !isSystemContextMessage(text)) {
                                    firstUserMessage = text;
                                }
                                if (!sessionProjectPath) {
                                    const cwd = extractCwdFromText(text);
                                    if (cwd) {
                                        sessionProjectPath = cwd;
                                    }
                                }
                            }
                        }
                        else if (entry.role === 'assistant') {
                            assistantMessageCount++;
                            if (!firstAssistantMessage && entry.content) {
                                const text = extractTextFromContent(entry.content);
                                if (text.trim()) {
                                    firstAssistantMessage = text;
                                }
                            }
                        }
                    }
                    // Handle response_item entries (current Codex format)
                    if (entry.type === 'response_item' && entry.payload?.type === 'message') {
                        if (entry.payload.role === 'user') {
                            userMessageCount++;
                            if (entry.payload.content) {
                                const text = extractTextFromContent(entry.payload.content);
                                if (!firstUserMessage && text.trim() && !isSystemContextMessage(text)) {
                                    firstUserMessage = text;
                                }
                                if (!sessionProjectPath) {
                                    const cwd = extractCwdFromText(text);
                                    if (cwd) {
                                        sessionProjectPath = cwd;
                                    }
                                }
                            }
                        }
                        else if (entry.payload.role === 'assistant') {
                            assistantMessageCount++;
                            if (!firstAssistantMessage && entry.payload.content) {
                                const text = extractTextFromContent(entry.payload.content);
                                if (text.trim()) {
                                    firstAssistantMessage = text;
                                }
                            }
                        }
                    }
                    // Handle item.completed for agent messages
                    if (entry.type === 'item.completed' && entry.item) {
                        if (entry.item.type === 'agent_message') {
                            assistantMessageCount++;
                            if (!firstAssistantMessage && entry.item.text) {
                                firstAssistantMessage = entry.item.text;
                            }
                        }
                    }
                    // Track timestamps for duration
                    if (entry.timestamp) {
                        const entryTime = new Date(entry.timestamp).getTime();
                        const firstTime = new Date(firstTimestamp).getTime();
                        const lastTime = new Date(lastTimestamp).getTime();
                        if (entryTime < firstTime) {
                            firstTimestamp = entry.timestamp;
                        }
                        if (entryTime > lastTime) {
                            lastTimestamp = entry.timestamp;
                        }
                    }
                }
                catch {
                    // Skip malformed lines
                }
            }
            // Use assistant response as preview if available, otherwise fall back to user message
            const previewMessage = firstAssistantMessage || firstUserMessage;
            const messageCount = userMessageCount + assistantMessageCount;
            const startTime = new Date(firstTimestamp).getTime();
            const endTime = new Date(lastTimestamp).getTime();
            const durationSeconds = Math.max(0, Math.floor((endTime - startTime) / 1000));
            // Extract session ID from metadata (new format uses payload.id, legacy uses id)
            const metadataSessionId = metadata?.payload?.id || metadata?.id || sessionId;
            return {
                sessionId: metadataSessionId,
                projectPath: sessionProjectPath ? normalizeProjectPath(sessionProjectPath) : '',
                timestamp: firstTimestamp,
                modifiedAt: new Date(stats.mtimeMs).toISOString(),
                firstMessage: previewMessage.slice(0, CODEX_SESSION_PARSE_LIMITS.FIRST_MESSAGE_PREVIEW_LENGTH),
                messageCount,
                sizeBytes: stats.size,
                inputTokens: tokenCounts.inputTokens,
                outputTokens: tokenCounts.outputTokens,
                cacheReadTokens: tokenCounts.cachedTokens,
                cacheCreationTokens: 0,
                durationSeconds,
            };
        }
        catch (error) {
            logger_1.logger.error(`Error reading remote Codex session file: ${filePath}`, LOG_CONTEXT, error);
            (0, sentry_1.captureException)(error, { operation: 'codexStorage:readRemoteSessionFile', filePath });
            return null;
        }
    }
    /**
     * List sessions for a project.
     *
     * `accountDir` selects which `CODEX_HOME` account's rollouts to read;
     * undefined reads the default account. See {@link AgentSessionStorage}.
     */
    async listSessions(projectPath, sshConfig, accountDir) {
        // Use SSH remote access if config provided
        if (sshConfig) {
            return this.listSessionsRemote(projectPath, sshConfig, accountDir);
        }
        const sessionsDir = this.getSessionsDir(accountDir);
        const allSessionFiles = await this.findAllSessionFiles(accountDir);
        const cache = (await loadCodexSessionCache()) || {
            version: CODEX_SESSION_CACHE_VERSION,
            lastProcessedAt: 0,
            sessions: {},
        };
        const sessions = [];
        const currentFilePaths = new Set();
        let cacheUpdated = false;
        for (const { filePath, filename } of allSessionFiles) {
            currentFilePaths.add(filePath);
            let stats;
            try {
                const fileStat = await promises_1.default.stat(filePath);
                if (fileStat.size === 0)
                    continue;
                stats = { size: fileStat.size, mtimeMs: fileStat.mtimeMs };
            }
            catch (error) {
                logger_1.logger.error(`Error stating Codex session file: ${filename}`, LOG_CONTEXT, error);
                (0, sentry_1.captureException)(error, { operation: 'codexStorage:statSessionFile', filename });
                continue;
            }
            const cached = cache.sessions[filePath];
            if (cached && cached.fileMtimeMs >= stats.mtimeMs) {
                if (cached.session.projectPath &&
                    isSessionForProject(cached.session.projectPath, projectPath)) {
                    sessions.push(cached.session);
                }
                continue;
            }
            const sessionId = extractSessionIdFromFilename(filename) || filename;
            const session = await parseSessionFile(filePath, sessionId, {
                size: stats.size,
                mtimeMs: stats.mtimeMs,
            });
            if (session) {
                cache.sessions[filePath] = { session, fileMtimeMs: stats.mtimeMs };
                cacheUpdated = true;
                if (session.projectPath && isSessionForProject(session.projectPath, projectPath)) {
                    sessions.push(session);
                }
            }
        }
        // Prune only entries under the account we just walked. Cache keys are
        // absolute rollout paths, so two accounts never collide, but a blind
        // prune would delete the OTHER account's entries on every pass: with
        // multiple accounts the two calls would take turns evicting each other
        // and every dashboard refresh would reparse every transcript.
        // Entries under an account dir the user has since deleted are no longer
        // reachable by any prefix, so they survive until the cache version is
        // bumped. They are a handful of stale records, not stale numbers: every
        // session served to a caller comes from the account it just walked.
        const accountPrefix = sessionsDir.endsWith(path_1.default.sep)
            ? sessionsDir
            : `${sessionsDir}${path_1.default.sep}`;
        for (const cachedPath of Object.keys(cache.sessions)) {
            if (!cachedPath.startsWith(accountPrefix))
                continue;
            if (!currentFilePaths.has(cachedPath)) {
                delete cache.sessions[cachedPath];
                cacheUpdated = true;
            }
        }
        if (cacheUpdated) {
            cache.lastProcessedAt = Date.now();
            await saveCodexSessionCache(cache);
        }
        // Sort by modified date (newest first)
        sessions.sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
        if (allSessionFiles.length === 0) {
            logger_1.logger.info(`No Codex sessions found`, LOG_CONTEXT);
        }
        else {
            logger_1.logger.info(`Found ${sessions.length} Codex sessions for project: ${projectPath}`, LOG_CONTEXT);
        }
        return sessions;
    }
    /**
     * List sessions from remote host via SSH
     */
    async listSessionsRemote(projectPath, sshConfig, accountDir) {
        const allSessionFiles = await this.findAllSessionFilesRemote(sshConfig, accountDir);
        if (allSessionFiles.length === 0) {
            logger_1.logger.info(`No Codex sessions found on remote`, LOG_CONTEXT);
            return [];
        }
        const sessions = [];
        for (const { filePath, filename } of allSessionFiles) {
            // Get file stats via SSH
            const statResult = await (0, remote_fs_1.statRemote)(filePath, sshConfig);
            if (!statResult.success || !statResult.data) {
                logger_1.logger.error(`Error stating remote Codex session file: ${filename}`, LOG_CONTEXT);
                continue;
            }
            const stats = { size: statResult.data.size, mtimeMs: statResult.data.mtime };
            if (stats.size === 0)
                continue;
            const sessionId = extractSessionIdFromFilename(filename) || filename;
            const session = await this.parseSessionFileRemote(filePath, sessionId, stats, sshConfig);
            if (session) {
                if (session.projectPath && isSessionForProject(session.projectPath, projectPath)) {
                    sessions.push(session);
                }
            }
        }
        // Sort by modified date (newest first)
        sessions.sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
        logger_1.logger.info(`Found ${sessions.length} Codex sessions for project: ${projectPath} (remote via SSH)`, LOG_CONTEXT);
        return sessions;
    }
    async readSessionMessages(_projectPath, sessionId, options, sshConfig) {
        // Only the requested page is held; see MessagePageCollector.
        const page = new base_session_storage_1.MessagePageCollector(options);
        // A tool's output is merged into its call, the FIRST message carrying that
        // uuid and a toolUse. Positions are tracked so the merge still finds the
        // call when it is in the window, and still knows the call EXISTS (rather
        // than emitting a standalone output) when it is older than the page.
        const toolCallPositions = new Map();
        let messageIndex = 0;
        const push = (message) => {
            const position = page.push(message);
            if (message.toolUse && !toolCallPositions.has(message.uuid)) {
                toolCallPositions.set(message.uuid, position);
            }
            messageIndex++;
        };
        const collect = (line) => {
            try {
                const entry = JSON.parse(line);
                // Handle direct message entries
                if (entry.type === 'message' && (entry.role === 'user' || entry.role === 'assistant')) {
                    const textContent = extractTextFromContent(entry.content);
                    if (textContent) {
                        push({
                            type: entry.role,
                            role: entry.role,
                            content: textContent,
                            timestamp: entry.timestamp || '',
                            uuid: `codex-msg-${messageIndex}`,
                        });
                    }
                }
                // Handle response_item messages (current Codex format)
                if (entry.type === 'response_item' && entry.payload?.type === 'message') {
                    if (entry.payload.role === 'user' || entry.payload.role === 'assistant') {
                        const textContent = extractTextFromContent(entry.payload.content);
                        if (textContent) {
                            push({
                                type: entry.payload.role,
                                role: entry.payload.role,
                                content: textContent,
                                timestamp: entry.timestamp || '',
                                uuid: entry.payload.id || `codex-msg-${messageIndex}`,
                            });
                        }
                    }
                }
                // Handle response_item function_call / custom_tool_call (current Codex format)
                if (entry.type === 'response_item' &&
                    (entry.payload?.type === 'function_call' || entry.payload?.type === 'custom_tool_call')) {
                    let parsedInput;
                    try {
                        parsedInput = JSON.parse(entry.payload.arguments || '{}');
                    }
                    catch {
                        parsedInput = entry.payload.arguments || {};
                    }
                    const toolInfo = {
                        tool: entry.payload.name,
                        args: entry.payload.arguments,
                        state: {
                            status: 'running',
                            input: parsedInput,
                        },
                    };
                    push({
                        type: 'assistant',
                        role: 'assistant',
                        content: `Tool: ${entry.payload.name}`,
                        timestamp: entry.timestamp || '',
                        uuid: entry.payload.call_id || `codex-msg-${messageIndex}`,
                        toolUse: [toolInfo],
                    });
                }
                // Handle response_item function_call_output / custom_tool_call_output (current Codex format)
                // Merge output into the preceding tool call message instead of creating a new message
                if (entry.type === 'response_item' &&
                    (entry.payload?.type === 'function_call_output' ||
                        entry.payload?.type === 'custom_tool_call_output')) {
                    const callId = entry.payload.call_id;
                    const outputText = entry.payload.output || '';
                    // Find the matching tool call message by call_id and merge the output
                    const matchingPosition = callId ? toolCallPositions.get(callId) : undefined;
                    if (matchingPosition !== undefined) {
                        page.update(matchingPosition, (matchingMsg) => {
                            const toolEntries = matchingMsg.toolUse;
                            const firstEntry = toolEntries?.[0];
                            if (!firstEntry?.state)
                                return matchingMsg;
                            // Replace the message immutably with updated tool state
                            const updatedEntry = {
                                ...firstEntry,
                                state: {
                                    ...firstEntry.state,
                                    status: 'completed',
                                    output: outputText,
                                },
                            };
                            return {
                                ...matchingMsg,
                                toolUse: [updatedEntry, ...(toolEntries?.slice(1) || [])],
                            };
                        });
                    }
                    else {
                        // No matching tool call found - create a standalone message
                        push({
                            type: 'assistant',
                            role: 'assistant',
                            content: outputText || '[Tool result]',
                            timestamp: entry.timestamp || '',
                            uuid: callId || `codex-msg-${messageIndex}`,
                        });
                    }
                }
                // Handle item.completed agent_message events (legacy format)
                if (entry.type === 'item.completed' && entry.item?.type === 'agent_message') {
                    push({
                        type: 'assistant',
                        role: 'assistant',
                        content: entry.item.text || '',
                        timestamp: entry.timestamp || '',
                        uuid: entry.item.id || `codex-msg-${messageIndex}`,
                    });
                }
                // Handle item.completed tool_call events (legacy format)
                if (entry.type === 'item.completed' && entry.item?.type === 'tool_call') {
                    const toolInfo = {
                        tool: entry.item.tool,
                        args: entry.item.args,
                    };
                    push({
                        type: 'assistant',
                        role: 'assistant',
                        content: `Tool: ${entry.item.tool}`,
                        timestamp: entry.timestamp || '',
                        uuid: entry.item.id || `codex-msg-${messageIndex}`,
                        toolUse: [toolInfo],
                    });
                }
                // Handle item.completed tool_result events (legacy format)
                if (entry.type === 'item.completed' && entry.item?.type === 'tool_result') {
                    let resultContent = '';
                    if (entry.item.output) {
                        // Output may be a byte array that needs decoding
                        if (Array.isArray(entry.item.output)) {
                            resultContent = Buffer.from(entry.item.output).toString('utf-8');
                        }
                        else {
                            resultContent = String(entry.item.output);
                        }
                    }
                    push({
                        type: 'assistant',
                        role: 'assistant',
                        content: resultContent || '[Tool result]',
                        timestamp: entry.timestamp || '',
                        uuid: entry.item.id || `codex-msg-${messageIndex}`,
                    });
                }
            }
            catch {
                // Skip malformed lines
            }
        };
        if (sshConfig) {
            // For SSH, find the session file remotely
            const sessionFilePath = await this.findSessionFileRemote(sessionId, sshConfig);
            if (!sessionFilePath) {
                logger_1.logger.warn(`Codex session file not found on remote: ${sessionId}`, LOG_CONTEXT);
                return { messages: [], total: 0, hasMore: false };
            }
            const result = await (0, remote_fs_1.readFileRemote)(sessionFilePath, sshConfig);
            if (!result.success || !result.data) {
                logger_1.logger.error(`Failed to read remote Codex session: ${sessionId} - ${result.error}`, LOG_CONTEXT);
                return { messages: [], total: 0, hasMore: false };
            }
            for (const line of result.data.split('\n')) {
                if (line.trim())
                    collect(line);
            }
            return page.result();
        }
        // Find the session file by sessionId locally
        const sessionFilePath = await this.findSessionFile(sessionId);
        if (!sessionFilePath) {
            logger_1.logger.warn(`Codex session file not found: ${sessionId}`, LOG_CONTEXT);
            return { messages: [], total: 0, hasMore: false };
        }
        // Streamed, never read whole: a rollout can be hundreds of MB (#1862).
        await (0, jsonl_stream_1.forEachJsonlLine)(sessionFilePath, collect);
        return page.result();
    }
    async getSearchableMessages(sessionId, _projectPath, sshConfig) {
        let content;
        try {
            if (sshConfig) {
                const sessionFilePath = await this.findSessionFileRemote(sessionId, sshConfig);
                if (!sessionFilePath)
                    return [];
                const result = await (0, remote_fs_1.readFileRemote)(sessionFilePath, sshConfig);
                if (!result.success || !result.data)
                    return [];
                content = result.data;
            }
            else {
                const sessionFilePath = await this.findSessionFile(sessionId);
                if (!sessionFilePath)
                    return [];
                content = await promises_1.default.readFile(sessionFilePath, 'utf-8');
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
                let textContent = '';
                let role = null;
                // Handle message entries (legacy format)
                if (entry.type === 'message') {
                    role = entry.role;
                    textContent = extractTextFromContent(entry.content);
                }
                // Handle response_item messages (current Codex format)
                if (entry.type === 'response_item' && entry.payload?.type === 'message') {
                    role = entry.payload.role;
                    textContent = extractTextFromContent(entry.payload.content);
                }
                // Handle item.completed agent_message
                if (entry.type === 'item.completed' && entry.item?.type === 'agent_message') {
                    role = 'assistant';
                    textContent = entry.item.text || '';
                }
                if (role && (role === 'user' || role === 'assistant') && textContent.trim()) {
                    searchableMessages.push({ role, textContent });
                }
            }
            catch {
                // Skip malformed lines
            }
        }
        return searchableMessages;
    }
    getSessionPath(_projectPath, _sessionId, _sshConfig) {
        // Synchronous version - returns null since we need async file search
        // Use findSessionFile for async access
        // Note: For SSH, would need to use findSessionFileRemote which is async
        return null;
    }
    /**
     * Find the file path for a session by ID (async)
     */
    async findSessionFile(sessionId) {
        const allFiles = await this.findAllSessionFiles();
        for (const { filePath, filename } of allFiles) {
            const fileSessionId = extractSessionIdFromFilename(filename);
            if (fileSessionId === sessionId) {
                return filePath;
            }
            // Also check by reading first line for session ID. Only that line: this
            // runs for every rollout until the match, and a rollout can be hundreds
            // of MB (#1862).
            try {
                const firstLine = await (0, jsonl_stream_1.readFirstJsonlLine)(filePath);
                if (firstLine) {
                    const metadata = JSON.parse(firstLine);
                    const metadataId = metadata?.payload?.id || metadata.id;
                    if (metadataId === sessionId) {
                        return filePath;
                    }
                }
            }
            catch {
                // Skip files that can't be read
            }
        }
        return null;
    }
    /**
     * Find the file path for a session by ID on a remote host via SSH
     */
    async findSessionFileRemote(sessionId, sshConfig) {
        const allFiles = await this.findAllSessionFilesRemote(sshConfig);
        for (const { filePath, filename } of allFiles) {
            const fileSessionId = extractSessionIdFromFilename(filename);
            if (fileSessionId === sessionId) {
                return filePath;
            }
            // Also check by reading first line for session ID
            try {
                const result = await (0, remote_fs_1.readFileRemote)(filePath, sshConfig);
                if (result.success && result.data) {
                    const firstLine = result.data.split('\n')[0];
                    if (firstLine) {
                        const metadata = JSON.parse(firstLine);
                        const metadataId = metadata?.payload?.id || metadata.id;
                        if (metadataId === sessionId) {
                            return filePath;
                        }
                    }
                }
            }
            catch {
                // Skip files that can't be read
            }
        }
        return null;
    }
    async deleteMessagePair(_projectPath, sessionId, userMessageUuid, fallbackContent, sshConfig) {
        // Delete operations on remote sessions are not supported
        if (sshConfig) {
            logger_1.logger.warn('Delete message pair not supported for SSH remote sessions', LOG_CONTEXT);
            return { success: false, error: 'Delete not supported for remote sessions' };
        }
        const sessionFilePath = await this.findSessionFile(sessionId);
        if (!sessionFilePath) {
            logger_1.logger.warn('Codex session file not found for deletion', LOG_CONTEXT, { sessionId });
            return { success: false, error: 'Session file not found' };
        }
        try {
            const content = await promises_1.default.readFile(sessionFilePath, 'utf-8');
            const lines = content.split('\n').filter((l) => l.trim());
            /**
             * Check if an entry is a user message in either format:
             * - Legacy: { type: 'message', role: 'user' }
             * - v0.111.0: { type: 'response_item', payload: { type: 'message', role: 'user' } }
             */
            function isUserMessage(entry) {
                if (!entry)
                    return false;
                if (entry.type === 'message' && entry.role === 'user')
                    return true;
                if (entry.type === 'response_item' &&
                    entry.payload?.type === 'message' &&
                    entry.payload?.role === 'user') {
                    return true;
                }
                return false;
            }
            /**
             * Extract text content from a user message entry (either format)
             */
            function getUserMessageContent(entry) {
                if (!entry)
                    return '';
                if (entry.type === 'message' && entry.role === 'user' && entry.content) {
                    return extractTextFromContent(entry.content);
                }
                if (entry.type === 'response_item' &&
                    entry.payload?.type === 'message' &&
                    entry.payload?.role === 'user' &&
                    entry.payload?.content) {
                    return extractTextFromContent(entry.payload.content);
                }
                return '';
            }
            const parsedLines = [];
            let userMessageIndex = -1;
            // Build a message-index counter that mirrors readSessionMessages logic.
            // readSessionMessages increments messageIndex only for actual displayable messages,
            // so we must do the same here to match UUIDs like "codex-msg-N".
            let messageIndex = 0;
            // Parse all lines and find the target user message
            for (let i = 0; i < lines.length; i++) {
                try {
                    const entry = JSON.parse(lines[i]);
                    parsedLines.push({ line: lines[i], entry });
                    // Match user messages in both legacy and v0.111.0 formats
                    if (isUserMessage(entry)) {
                        // Check payload.id first (v0.111.0 format uses real IDs)
                        if (entry.type === 'response_item' &&
                            entry.payload?.id &&
                            userMessageUuid === entry.payload.id) {
                            userMessageIndex = parsedLines.length - 1;
                        }
                        const text = getUserMessageContent(entry);
                        if (text) {
                            // Fallback: match by sequential message UUID (codex-msg-N)
                            if (userMessageIndex !== parsedLines.length - 1 &&
                                userMessageUuid === `codex-msg-${messageIndex}`) {
                                userMessageIndex = parsedLines.length - 1;
                            }
                            messageIndex++;
                        }
                    }
                    // Match by payload.id for non-user v0.111.0 entries (e.g. tool calls referenced by id)
                    else if (entry.type === 'response_item' &&
                        entry.payload?.id &&
                        userMessageUuid === entry.payload.id) {
                        userMessageIndex = parsedLines.length - 1;
                    }
                    // Count assistant messages to keep messageIndex in sync with readSessionMessages
                    if (entry.type === 'message' && entry.role === 'assistant') {
                        const text = extractTextFromContent(entry.content);
                        if (text)
                            messageIndex++;
                    }
                    else if (entry.type === 'response_item' &&
                        entry.payload?.type === 'message' &&
                        entry.payload?.role === 'assistant') {
                        const text = extractTextFromContent(entry.payload?.content);
                        if (text)
                            messageIndex++;
                    }
                    else if (entry.type === 'item.completed' && entry.item?.type === 'agent_message') {
                        messageIndex++;
                    }
                    else if (entry.type === 'item.completed' && entry.item?.type === 'tool_call') {
                        messageIndex++;
                    }
                    else if (entry.type === 'item.completed' && entry.item?.type === 'tool_result') {
                        messageIndex++;
                    }
                    else if (entry.type === 'response_item' &&
                        (entry.payload?.type === 'function_call' || entry.payload?.type === 'custom_tool_call')) {
                        messageIndex++;
                    }
                    // function_call_output / custom_tool_call_output normally merges into a preceding tool call
                    // in readSessionMessages. But when no matching call_id is found, readSessionMessages creates
                    // a standalone assistant message and increments messageIndex. Mirror that here.
                    if (entry.type === 'response_item' &&
                        (entry.payload?.type === 'function_call_output' ||
                            entry.payload?.type === 'custom_tool_call_output')) {
                        const callId = entry.payload.call_id;
                        // Check if any prior parsed line has a matching call_id
                        const hasMatchingCall = callId
                            ? parsedLines.some((p) => p.entry &&
                                p.entry.type === 'response_item' &&
                                (p.entry.payload?.type === 'function_call' ||
                                    p.entry.payload?.type === 'custom_tool_call') &&
                                p.entry.payload?.call_id === callId)
                            : false;
                        if (!hasMatchingCall) {
                            messageIndex++;
                        }
                    }
                }
                catch {
                    parsedLines.push({ line: lines[i], entry: null });
                }
            }
            // Fallback: try content match if UUID didn't work
            if (userMessageIndex === -1 && fallbackContent) {
                const normalizedFallback = fallbackContent.trim().toLowerCase();
                for (let i = parsedLines.length - 1; i >= 0; i--) {
                    const entry = parsedLines[i].entry;
                    if (isUserMessage(entry)) {
                        const textContent = getUserMessageContent(entry);
                        if (textContent.trim().toLowerCase() === normalizedFallback) {
                            userMessageIndex = i;
                            logger_1.logger.info('Found Codex message by content match', LOG_CONTEXT, {
                                sessionId,
                                index: i,
                            });
                            break;
                        }
                    }
                }
            }
            if (userMessageIndex === -1) {
                logger_1.logger.warn('User message not found for deletion in Codex session', LOG_CONTEXT, {
                    sessionId,
                    userMessageUuid,
                    hasFallback: !!fallbackContent,
                });
                return { success: false, error: 'User message not found' };
            }
            // Find the end of the response (next user message) and collect tool_call IDs being deleted
            let endIndex = parsedLines.length;
            const deletedToolCallIds = new Set();
            const deletedCallIds = new Set();
            for (let i = userMessageIndex + 1; i < parsedLines.length; i++) {
                const entry = parsedLines[i].entry;
                // Stop at the next user message (either format)
                if (isUserMessage(entry)) {
                    endIndex = i;
                    break;
                }
                // Collect tool_call IDs from item.completed events being deleted (legacy)
                if (entry?.type === 'item.completed' &&
                    entry?.item?.type === 'tool_call' &&
                    entry?.item?.id) {
                    deletedToolCallIds.add(entry.item.id);
                }
                // Collect call_ids from response_item function_call events being deleted (v0.111.0)
                if (entry?.type === 'response_item' &&
                    (entry?.payload?.type === 'function_call' ||
                        entry?.payload?.type === 'custom_tool_call') &&
                    entry?.payload?.call_id) {
                    deletedCallIds.add(entry.payload.call_id);
                }
            }
            // Remove the message pair
            let linesToKeep = [...parsedLines.slice(0, userMessageIndex), ...parsedLines.slice(endIndex)];
            // If we deleted any tool_call blocks, clean up orphaned tool_result/output blocks
            if (deletedToolCallIds.size > 0 || deletedCallIds.size > 0) {
                linesToKeep = linesToKeep.filter((item) => {
                    const entry = item.entry;
                    // Remove tool_result events that reference deleted tool_call IDs (legacy)
                    if (entry?.type === 'item.completed' && entry?.item?.type === 'tool_result') {
                        // tool_result items reference tool_call via tool_call_id or the item.id pattern
                        const toolCallId = entry.item.tool_call_id || entry.item.id;
                        if (toolCallId && deletedToolCallIds.has(toolCallId)) {
                            return false;
                        }
                    }
                    // Remove function_call_output events that reference deleted call_ids (v0.111.0)
                    if (entry?.type === 'response_item' &&
                        (entry?.payload?.type === 'function_call_output' ||
                            entry?.payload?.type === 'custom_tool_call_output') &&
                        entry?.payload?.call_id &&
                        deletedCallIds.has(entry.payload.call_id)) {
                        return false;
                    }
                    return true;
                });
                const allDeletedIds = [...Array.from(deletedToolCallIds), ...Array.from(deletedCallIds)];
                logger_1.logger.info('Cleaned up orphaned tool output blocks in Codex session', LOG_CONTEXT, {
                    sessionId,
                    deletedToolCallIds: allDeletedIds,
                });
            }
            const newContent = linesToKeep.map((p) => p.line).join('\n') + '\n';
            await promises_1.default.writeFile(sessionFilePath, newContent, 'utf-8');
            const linesRemoved = parsedLines.length - linesToKeep.length;
            logger_1.logger.info('Deleted message pair from Codex session', LOG_CONTEXT, {
                sessionId,
                userMessageUuid,
                linesRemoved,
            });
            return { success: true, linesRemoved };
        }
        catch (error) {
            logger_1.logger.error('Error deleting message pair from Codex session', LOG_CONTEXT, {
                sessionId,
                error,
            });
            (0, sentry_1.captureException)(error, { operation: 'codexStorage:deleteMessagePair', sessionId });
            return { success: false, error: String(error) };
        }
    }
}
exports.CodexSessionStorage = CodexSessionStorage;
