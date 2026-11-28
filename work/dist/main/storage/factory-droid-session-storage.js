"use strict";
/**
 * Factory Droid Session Storage Implementation
 *
 * This module implements the AgentSessionStorage interface for Factory Droid.
 * Factory Droid stores sessions as JSONL files in ~/.factory/sessions/
 *
 * Directory structure:
 * - ~/.factory/sessions/<encoded-project-path>/<uuid>.jsonl - Message history
 * - ~/.factory/sessions/<encoded-project-path>/<uuid>.settings.json - Session metadata
 *
 * Path encoding: Project paths have `/` replaced with `-`
 * Example: /Users/octavia/myproject -> -Users-octavia-myproject
 *
 * JSONL format:
 * - {"type":"message","id":"...","timestamp":"...","message":{"role":"user"|"assistant","content":[...]}}
 *
 * Settings.json contains:
 * - assistantActiveTimeMs: Session duration
 * - model: Model ID used
 * - reasoningEffort: Reasoning level
 * - autonomyMode: Autonomy mode
 * - tokenUsage: { inputTokens, outputTokens, cacheCreationTokens, cacheReadTokens, thinkingTokens }
 *
 * Verified against Factory Droid session files (2026-01-16)
 * @see https://docs.factory.ai/cli
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.FactoryDroidSessionStorage = void 0;
const path_1 = __importDefault(require("path"));
const os_1 = __importDefault(require("os"));
const promises_1 = __importDefault(require("fs/promises"));
const logger_1 = require("../utils/logger");
const sentry_1 = require("../utils/sentry");
const remote_fs_1 = require("../utils/remote-fs");
const base_session_storage_1 = require("./base-session-storage");
const modelUsage_1 = require("../../shared/modelUsage");
const LOG_CONTEXT = '[FactoryDroidSessionStorage]';
/**
 * Get Factory Droid storage base directory
 * - All platforms: ~/.factory/sessions
 */
function getFactorySessionsDir() {
    return path_1.default.join(os_1.default.homedir(), '.factory', 'sessions');
}
/**
 * Encode a project path for Factory Droid's directory structure
 * Factory replaces / with - in the path
 */
function encodeProjectPath(projectPath) {
    // Normalize and encode: /Users/octavia/proj -> -Users-octavia-proj
    // Handle both forward slashes (Unix) and backslashes (Windows)
    const normalized = path_1.default.resolve(projectPath);
    return normalized.replace(/[\\/]/g, '-');
}
/**
 * Encode a project path for remote Factory Droid storage
 * Uses the original path without Windows resolution
 */
function encodeProjectPathForRemote(projectPath) {
    // For remote paths, don't resolve - use the path as-is but normalize slashes
    const normalized = projectPath.replace(/\\/g, '/');
    return normalized.replace(/\//g, '-');
}
/**
 * Read a JSON file safely
 */
async function readJsonFile(filePath) {
    try {
        const content = await promises_1.default.readFile(filePath, 'utf-8');
        return JSON.parse(content);
    }
    catch (error) {
        logger_1.logger.debug(`Failed to read JSON file: ${filePath}`, LOG_CONTEXT, { error });
        return null;
    }
}
/**
 * Extract text content from Factory Droid message content array
 */
function extractTextFromContent(content) {
    if (typeof content === 'string') {
        return content;
    }
    if (Array.isArray(content)) {
        return content
            .filter((c) => c.type === 'text' && c.text)
            .map((c) => c.text || '')
            .join(' ')
            .trim();
    }
    return '';
}
/**
 * Factory Droid Session Storage Implementation
 *
 * Provides access to Factory Droid's local session storage at ~/.factory/sessions/
 */
class FactoryDroidSessionStorage extends base_session_storage_1.BaseSessionStorage {
    constructor() {
        super(...arguments);
        this.agentId = 'factory-droid';
    }
    /**
     * Get the session directory for a project
     */
    getProjectSessionDir(projectPath) {
        return path_1.default.join(getFactorySessionsDir(), encodeProjectPath(projectPath));
    }
    /**
     * Get the remote session directory for a project (SSH)
     * Uses POSIX-style paths with ~ expansion for remote Linux hosts
     */
    getRemoteProjectSessionDir(projectPath) {
        // For remote paths, use the original path without Windows resolution
        // Normalize to forward slashes for POSIX compatibility
        const normalizedPath = projectPath.replace(/\\/g, '/');
        const encodedPath = encodeProjectPathForRemote(normalizedPath);
        return `~/.factory/sessions/${encodedPath}`;
    }
    /**
     * Load and parse messages from a session JSONL file
     */
    async loadSessionMessages(sessionPath) {
        try {
            const content = await promises_1.default.readFile(sessionPath, 'utf-8');
            const lines = content
                .trim()
                .split('\n')
                .filter((l) => l.trim());
            const messages = [];
            for (const line of lines) {
                try {
                    const parsed = JSON.parse(line);
                    if (parsed.type === 'message' && parsed.message) {
                        messages.push(parsed);
                    }
                }
                catch (error) {
                    logger_1.logger.debug('Skipping unparseable JSONL line', LOG_CONTEXT, { error });
                }
            }
            return messages;
        }
        catch (error) {
            logger_1.logger.debug(`Failed to load session messages: ${sessionPath}`, LOG_CONTEXT, { error });
            return [];
        }
    }
    /**
     * Load and parse messages from a remote session JSONL file via SSH
     */
    async loadSessionMessagesRemote(sessionPath, sshConfig) {
        try {
            const result = await (0, remote_fs_1.readFileRemote)(sessionPath, sshConfig);
            if (!result.success || !result.data) {
                logger_1.logger.debug(`Failed to load remote session messages: ${sessionPath} - ${result.error}`, LOG_CONTEXT);
                return [];
            }
            const lines = result.data
                .trim()
                .split('\n')
                .filter((l) => l.trim());
            const messages = [];
            for (const line of lines) {
                try {
                    const parsed = JSON.parse(line);
                    if (parsed.type === 'message' && parsed.message) {
                        messages.push(parsed);
                    }
                }
                catch (error) {
                    logger_1.logger.debug('Skipping unparseable JSONL line (remote)', LOG_CONTEXT, { error });
                }
            }
            return messages;
        }
        catch (error) {
            logger_1.logger.debug(`Failed to load remote session messages: ${sessionPath}`, LOG_CONTEXT, {
                error,
            });
            return [];
        }
    }
    /**
     * Read JSON file from remote host via SSH
     */
    async readJsonFileRemote(filePath, sshConfig) {
        try {
            const result = await (0, remote_fs_1.readFileRemote)(filePath, sshConfig);
            if (!result.success || !result.data) {
                logger_1.logger.debug(`Failed to read remote JSON file: ${filePath}`, LOG_CONTEXT);
                return null;
            }
            return JSON.parse(result.data);
        }
        catch (error) {
            logger_1.logger.debug(`Failed to parse remote JSON file: ${filePath}`, LOG_CONTEXT, { error });
            return null;
        }
    }
    /**
     * List sessions from remote host via SSH
     */
    async listSessionsRemote(projectPath, sshConfig) {
        const projectDir = this.getRemoteProjectSessionDir(projectPath);
        // List directory via SSH
        const dirResult = await (0, remote_fs_1.readDirRemote)(projectDir, sshConfig);
        if (!dirResult.success || !dirResult.data) {
            logger_1.logger.info(`No Factory Droid sessions directory found on remote for project: ${projectPath}`, LOG_CONTEXT);
            return [];
        }
        // Filter for .jsonl files
        const sessionFiles = dirResult.data.filter((entry) => !entry.isDirectory && entry.name.endsWith('.jsonl'));
        const sessions = [];
        for (const entry of sessionFiles) {
            const sessionId = entry.name.replace('.jsonl', '');
            const jsonlPath = `${projectDir}/${entry.name}`;
            const settingsPath = `${projectDir}/${sessionId}.settings.json`;
            try {
                // Get file stats via SSH
                const statResult = await (0, remote_fs_1.statRemote)(jsonlPath, sshConfig);
                if (!statResult.success || !statResult.data) {
                    logger_1.logger.error(`Failed to stat remote file: ${jsonlPath}`, LOG_CONTEXT);
                    continue;
                }
                // Load settings via SSH
                const settings = await this.readJsonFileRemote(settingsPath, sshConfig);
                // Load messages to get first message and count
                const messages = await this.loadSessionMessagesRemote(jsonlPath, sshConfig);
                // Get first user message for preview
                let firstMessage = '';
                for (const msg of messages) {
                    if (msg.message.role === 'user') {
                        const textContent = extractTextFromContent(msg.message.content);
                        if (textContent.trim()) {
                            firstMessage = textContent.slice(0, 200);
                            break;
                        }
                    }
                }
                // Count user and assistant messages
                const messageCount = messages.filter((m) => m.message.role === 'user' || m.message.role === 'assistant').length;
                // Calculate duration from settings or timestamps
                let durationSeconds = 0;
                if (settings?.assistantActiveTimeMs) {
                    durationSeconds = Math.round(settings.assistantActiveTimeMs / 1000);
                }
                else if (messages.length >= 2) {
                    const firstTime = new Date(messages[0].timestamp).getTime();
                    const lastTime = new Date(messages[messages.length - 1].timestamp).getTime();
                    durationSeconds = Math.max(0, Math.floor((lastTime - firstTime) / 1000));
                }
                // Get timestamps from messages or file stat
                const createdAt = messages[0]?.timestamp || new Date(statResult.data.mtime).toISOString();
                const modifiedAt = messages[messages.length - 1]?.timestamp || new Date(statResult.data.mtime).toISOString();
                sessions.push({
                    sessionId,
                    projectPath,
                    timestamp: createdAt,
                    modifiedAt,
                    firstMessage: firstMessage || 'Factory Droid session',
                    messageCount,
                    sizeBytes: statResult.data.size,
                    inputTokens: settings?.tokenUsage?.inputTokens || 0,
                    outputTokens: settings?.tokenUsage?.outputTokens || 0,
                    cacheReadTokens: settings?.tokenUsage?.cacheReadTokens || 0,
                    cacheCreationTokens: settings?.tokenUsage?.cacheCreationTokens || 0,
                    durationSeconds,
                });
            }
            catch (e) {
                void (0, sentry_1.captureException)(e);
                logger_1.logger.warn(`Error reading remote Factory Droid session ${sessionId}`, LOG_CONTEXT, {
                    error: e,
                });
            }
        }
        // Sort by modified date (newest first)
        sessions.sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
        logger_1.logger.info(`Found ${sessions.length} Factory Droid sessions for project: ${projectPath} (remote via SSH)`, LOG_CONTEXT);
        return sessions;
    }
    async listSessions(projectPath, sshConfig) {
        // Use SSH remote access if config provided
        if (sshConfig) {
            return this.listSessionsRemote(projectPath, sshConfig);
        }
        const projectDir = this.getProjectSessionDir(projectPath);
        try {
            await promises_1.default.access(projectDir);
        }
        catch {
            logger_1.logger.info(`No Factory Droid sessions directory for project: ${projectPath}`, LOG_CONTEXT);
            return [];
        }
        const files = await promises_1.default.readdir(projectDir);
        const sessions = [];
        for (const file of files) {
            if (!file.endsWith('.jsonl'))
                continue;
            const sessionId = path_1.default.basename(file, '.jsonl');
            const jsonlPath = path_1.default.join(projectDir, file);
            const settingsPath = path_1.default.join(projectDir, `${sessionId}.settings.json`);
            try {
                const [jsonlStat, settings] = await Promise.all([
                    promises_1.default.stat(jsonlPath),
                    readJsonFile(settingsPath),
                ]);
                // Load messages to get first message and count
                const messages = await this.loadSessionMessages(jsonlPath);
                // Get first user message for preview
                let firstMessage = '';
                for (const msg of messages) {
                    if (msg.message.role === 'user') {
                        const textContent = extractTextFromContent(msg.message.content);
                        if (textContent.trim()) {
                            firstMessage = textContent.slice(0, 200);
                            break;
                        }
                    }
                }
                // Count user and assistant messages
                const messageCount = messages.filter((m) => m.message.role === 'user' || m.message.role === 'assistant').length;
                // Calculate duration from settings or timestamps
                let durationSeconds = 0;
                if (settings?.assistantActiveTimeMs) {
                    durationSeconds = Math.round(settings.assistantActiveTimeMs / 1000);
                }
                else if (messages.length >= 2) {
                    const firstTime = new Date(messages[0].timestamp).getTime();
                    const lastTime = new Date(messages[messages.length - 1].timestamp).getTime();
                    durationSeconds = Math.max(0, Math.floor((lastTime - firstTime) / 1000));
                }
                // Get timestamps
                const createdAt = messages[0]?.timestamp || jsonlStat.birthtime.toISOString();
                const modifiedAt = messages[messages.length - 1]?.timestamp || jsonlStat.mtime.toISOString();
                // Factory Droid is single-model per session with a flat, pre-aggregated
                // tokenUsage; attribute the whole bucket to settings.model.
                const modelAcc = new modelUsage_1.ModelUsageAccumulator();
                if (settings?.tokenUsage?.inputTokens ||
                    settings?.tokenUsage?.outputTokens ||
                    settings?.tokenUsage?.cacheReadTokens ||
                    settings?.tokenUsage?.cacheCreationTokens) {
                    modelAcc.add(settings.model, {
                        inputTokens: settings.tokenUsage?.inputTokens || 0,
                        outputTokens: settings.tokenUsage?.outputTokens || 0,
                        cacheReadTokens: settings.tokenUsage?.cacheReadTokens || 0,
                        cacheCreationTokens: settings.tokenUsage?.cacheCreationTokens || 0,
                    });
                }
                sessions.push({
                    sessionId,
                    projectPath,
                    timestamp: createdAt,
                    modifiedAt,
                    firstMessage: firstMessage || 'Factory Droid session',
                    messageCount,
                    sizeBytes: jsonlStat.size,
                    inputTokens: settings?.tokenUsage?.inputTokens || 0,
                    outputTokens: settings?.tokenUsage?.outputTokens || 0,
                    cacheReadTokens: settings?.tokenUsage?.cacheReadTokens || 0,
                    cacheCreationTokens: settings?.tokenUsage?.cacheCreationTokens || 0,
                    durationSeconds,
                    byModel: modelAcc.isEmpty ? undefined : modelAcc.finalize(),
                    // Factory Droid doesn't provide cost in settings.json
                });
            }
            catch (e) {
                void (0, sentry_1.captureException)(e);
                logger_1.logger.warn(`Error reading Factory Droid session ${sessionId}`, LOG_CONTEXT, { error: e });
            }
        }
        // Sort by modified date (newest first)
        sessions.sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
        logger_1.logger.info(`Found ${sessions.length} Factory Droid sessions for project: ${projectPath}`, LOG_CONTEXT);
        return sessions;
    }
    async readSessionMessages(projectPath, sessionId, options, sshConfig) {
        // Load messages either locally or via SSH
        let factoryMessages;
        if (sshConfig) {
            const projectDir = this.getRemoteProjectSessionDir(projectPath);
            const sessionPath = `${projectDir}/${sessionId}.jsonl`;
            factoryMessages = await this.loadSessionMessagesRemote(sessionPath, sshConfig);
        }
        else {
            const sessionPath = path_1.default.join(this.getProjectSessionDir(projectPath), `${sessionId}.jsonl`);
            factoryMessages = await this.loadSessionMessages(sessionPath);
        }
        const sessionMessages = [];
        for (const msg of factoryMessages) {
            const role = msg.message.role;
            if (role !== 'user' && role !== 'assistant')
                continue;
            const textContent = extractTextFromContent(msg.message.content);
            // Extract tool use if present
            let toolUse = undefined;
            if (Array.isArray(msg.message.content)) {
                const toolItems = msg.message.content.filter((c) => c.type === 'tool_use' || c.type === 'tool_result');
                if (toolItems.length > 0) {
                    toolUse = toolItems;
                }
            }
            if (textContent || toolUse) {
                sessionMessages.push({
                    type: role,
                    role,
                    content: textContent,
                    timestamp: msg.timestamp,
                    uuid: msg.id,
                    toolUse,
                });
            }
        }
        return base_session_storage_1.BaseSessionStorage.applyMessagePagination(sessionMessages, options);
    }
    async getSearchableMessages(sessionId, projectPath, sshConfig) {
        let factoryMessages;
        if (sshConfig) {
            const projectDir = this.getRemoteProjectSessionDir(projectPath);
            const sessionPath = `${projectDir}/${sessionId}.jsonl`;
            factoryMessages = await this.loadSessionMessagesRemote(sessionPath, sshConfig);
        }
        else {
            const sessionPath = path_1.default.join(this.getProjectSessionDir(projectPath), `${sessionId}.jsonl`);
            factoryMessages = await this.loadSessionMessages(sessionPath);
        }
        return factoryMessages
            .filter((msg) => msg.message.role === 'user' || msg.message.role === 'assistant')
            .map((msg) => ({
            role: msg.message.role,
            textContent: extractTextFromContent(msg.message.content),
        }))
            .filter((msg) => msg.textContent.length > 0);
    }
    getSessionPath(projectPath, sessionId, sshConfig) {
        if (sshConfig) {
            const projectDir = this.getRemoteProjectSessionDir(projectPath);
            return `${projectDir}/${sessionId}.jsonl`;
        }
        return path_1.default.join(this.getProjectSessionDir(projectPath), `${sessionId}.jsonl`);
    }
    async deleteMessagePair(projectPath, sessionId, userMessageUuid, fallbackContent, sshConfig) {
        // Note: Delete operations on remote sessions are not supported yet
        // This would require implementing writeFileRemote
        if (sshConfig) {
            logger_1.logger.warn('Delete message pair not supported for SSH remote sessions', LOG_CONTEXT);
            return { success: false, error: 'Delete not supported for remote sessions' };
        }
        try {
            const sessionPath = path_1.default.join(this.getProjectSessionDir(projectPath), `${sessionId}.jsonl`);
            const content = await promises_1.default.readFile(sessionPath, 'utf-8');
            const lines = content.trim().split('\n');
            const newLines = [];
            let linesRemoved = 0;
            let foundUserMessage = false;
            let skipUntilNextUser = false;
            for (const line of lines) {
                if (!line.trim()) {
                    newLines.push(line);
                    continue;
                }
                try {
                    const parsed = JSON.parse(line);
                    // Check if this is the target user message
                    if (!foundUserMessage && parsed.type === 'message') {
                        const isTargetByUuid = parsed.id === userMessageUuid;
                        const isTargetByContent = fallbackContent &&
                            parsed.message?.role === 'user' &&
                            extractTextFromContent(parsed.message.content).trim().toLowerCase() ===
                                fallbackContent.trim().toLowerCase();
                        if (isTargetByUuid || isTargetByContent) {
                            foundUserMessage = true;
                            skipUntilNextUser = true;
                            linesRemoved++;
                            continue;
                        }
                    }
                    // Skip assistant messages after the target user message
                    if (skipUntilNextUser) {
                        if (parsed.type === 'message' && parsed.message?.role === 'user') {
                            skipUntilNextUser = false;
                            newLines.push(line);
                        }
                        else {
                            linesRemoved++;
                            continue;
                        }
                    }
                    else {
                        newLines.push(line);
                    }
                }
                catch (error) {
                    logger_1.logger.debug('Skipping unparseable line during deletion', LOG_CONTEXT, { error });
                    newLines.push(line);
                }
            }
            if (!foundUserMessage) {
                return { success: false, error: 'User message not found' };
            }
            // Write the modified content back
            await promises_1.default.writeFile(sessionPath, newLines.join('\n') + '\n', 'utf-8');
            logger_1.logger.info('Deleted message pair from Factory Droid session', LOG_CONTEXT, {
                sessionId,
                userMessageUuid,
                linesRemoved,
            });
            return { success: true, linesRemoved };
        }
        catch (error) {
            logger_1.logger.error('Error deleting message pair from Factory Droid session', LOG_CONTEXT, {
                sessionId,
                error,
            });
            (0, sentry_1.captureException)(error, { operation: 'factoryDroidStorage:deleteMessagePair', sessionId });
            return { success: false, error: String(error) };
        }
    }
}
exports.FactoryDroidSessionStorage = FactoryDroidSessionStorage;
