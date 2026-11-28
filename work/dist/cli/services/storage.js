"use strict";
// Storage service for CLI
// Reads Electron Store JSON files directly from disk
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
exports.getConfigDir = getConfigDir;
exports.getSyncDir = getSyncDir;
exports.getStoreFilePath = getStoreFilePath;
exports.readSessions = readSessions;
exports.readActiveAgentId = readActiveAgentId;
exports.readGroups = readGroups;
exports.readHistory = readHistory;
exports.readHistoryPaginated = readHistoryPaginated;
exports.readSettings = readSettings;
exports.readSettingValue = readSettingValue;
exports.writeSettingValue = writeSettingValue;
exports.deleteSettingValue = deleteSettingValue;
exports.readAgentConfigs = readAgentConfigs;
exports.getAgentCustomPath = getAgentCustomPath;
exports.readAgentConfig = readAgentConfig;
exports.readAgentConfigValue = readAgentConfigValue;
exports.writeAgentConfigValue = writeAgentConfigValue;
exports.deleteAgentConfigValue = deleteAgentConfigValue;
exports.resolveAgentId = resolveAgentId;
exports.resolveGroupId = resolveGroupId;
exports.getSessionHistoryMtimeMs = getSessionHistoryMtimeMs;
exports.getSessionById = getSessionById;
exports.readStoredAiTabs = readStoredAiTabs;
exports.resolveStoredAiTabId = resolveStoredAiTabId;
exports.getSessionsByGroup = getSessionsByGroup;
exports.getConfigDirectory = getConfigDirectory;
exports.addHistoryEntry = addHistoryEntry;
exports.readSshRemotes = readSshRemotes;
exports.writeSshRemotes = writeSshRemotes;
exports.resolveSshRemoteId = resolveSshRemoteId;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const history_1 = require("../../shared/history");
const syncPath_1 = require("../../shared/syncPath");
const userDataDir_1 = require("../../shared/userDataDir");
// Get the Maestro config directory path
function getConfigDir() {
    // MAESTRO_USER_DATA (e.g. dev mode's maestro-dev) and the on-disk spelling
    // check both live in the shared resolver, so the CLI lands where the app does.
    return (0, userDataDir_1.resolveUserDataDir)();
}
/**
 * The directory the desktop keeps its SYNCED stores in: the custom Storage
 * Location when one is set (Settings -> General), else the config directory.
 * Agents, groups, settings and pasted images live here; history, playbooks,
 * agent configs and the CLI server discovery file stay in the config directory
 * on every machine.
 */
function getSyncDir() {
    return (0, syncPath_1.resolveSyncDir)(getConfigDir());
}
/**
 * Store files the desktop opens under the sync directory. Must match the
 * stores `initializeStores()` (src/main/stores/instances.ts) gives
 * `cwd: _syncPath`, for every one of them the CLI reads; anything not listed
 * is read from the config directory. `maestro-agent-session-origins` is synced
 * too, but nothing in the CLI reads it yet: list it here when something does.
 */
const SYNCED_STORE_FILES = new Set([
    'maestro-sessions.json',
    'maestro-groups.json',
    'maestro-settings.json',
    'maestro-claude-session-origins.json',
]);
function getStoreFileDir(filename) {
    return SYNCED_STORE_FILES.has(filename) ? getSyncDir() : getConfigDir();
}
/**
 * Absolute path of a desktop store file, in the directory the desktop keeps
 * it in (see `SYNCED_STORE_FILES`). For readers outside this module that need
 * their own error handling around the read.
 */
function getStoreFilePath(filename) {
    return path.join(getStoreFileDir(filename), filename);
}
/**
 * Read and parse an Electron Store JSON file
 * Returns undefined if file doesn't exist
 */
function readStoreFile(filename) {
    const filePath = getStoreFilePath(filename);
    try {
        const content = fs.readFileSync(filePath, 'utf-8');
        return JSON.parse(content);
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            return undefined;
        }
        throw error;
    }
}
/**
 * Write a JSON value back to an Electron Store JSON file.
 * Creates the file (and parent directory) if it doesn't exist.
 */
function writeStoreFile(filename, data) {
    const dirPath = getStoreFileDir(filename);
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
    }
    const filePath = path.join(dirPath, filename);
    fs.writeFileSync(filePath, JSON.stringify(data, null, '\t'), 'utf-8');
}
/**
 * Read all sessions from storage
 */
function readSessions() {
    const data = readStoreFile('maestro-sessions.json');
    return data?.sessions || [];
}
/**
 * The agent the desktop UI currently has selected, or null when the app has
 * never recorded one. Lives in the sessions store file next to the agents
 * themselves, so this is the same read `readSessions` already does.
 */
function readActiveAgentId() {
    const data = readStoreFile('maestro-sessions.json');
    const id = data?.activeSessionId;
    return typeof id === 'string' && id.length > 0 ? id : null;
}
/**
 * Read all groups from storage
 */
function readGroups() {
    const data = readStoreFile('maestro-groups.json');
    return data?.groups || [];
}
// ============================================================================
// Per-Session History Helpers
// ============================================================================
/**
 * Check if migration to per-session history format has been completed
 */
function hasMigrated() {
    const markerPath = path.join(getConfigDir(), 'history-migrated.json');
    return fs.existsSync(markerPath);
}
/**
 * Get the history directory path
 */
function getHistoryDir() {
    return path.join(getConfigDir(), 'history');
}
/**
 * Get file path for a session's history file
 */
function getSessionHistoryPath(sessionId) {
    const safeId = (0, history_1.sanitizeSessionId)(sessionId);
    return path.join(getHistoryDir(), `${safeId}${history_1.HISTORY_JSONL_EXT}`);
}
/**
 * Get file path for a session's legacy single-object history file. Present
 * only until the desktop app migrates that session to JSONL.
 */
function getLegacySessionHistoryPath(sessionId) {
    const safeId = (0, history_1.sanitizeSessionId)(sessionId);
    return path.join(getHistoryDir(), `${safeId}${history_1.HISTORY_LEGACY_JSON_EXT}`);
}
/**
 * Read history entries for a specific session, newest first.
 *
 * Reads JSONL when present and falls back to the legacy object otherwise. The
 * CLI deliberately does NOT migrate: the desktop app owns that conversion, and
 * having two processes race to rewrite the same file is what this format change
 * exists to eliminate. Reading both means the CLI stays correct either way.
 */
function readSessionHistory(sessionId) {
    const jsonlPath = getSessionHistoryPath(sessionId);
    if (fs.existsSync(jsonlPath)) {
        try {
            // File order is oldest-first; callers expect newest-first.
            return (0, history_1.normalizeHistoryEntries)((0, history_1.parseHistoryJsonl)(fs.readFileSync(jsonlPath, 'utf-8')).entries.reverse());
        }
        catch {
            return [];
        }
    }
    const legacyPath = getLegacySessionHistoryPath(sessionId);
    if (!fs.existsSync(legacyPath)) {
        return [];
    }
    try {
        const data = JSON.parse(fs.readFileSync(legacyPath, 'utf-8'));
        // Re-map legacy cross-agent consults (written as AUTO before the AGENT type
        // existed), matching HistoryManager.getEntries in the app.
        return (0, history_1.normalizeHistoryEntries)(data.entries || []);
    }
    catch {
        return [];
    }
}
/**
 * List all sessions that have history files, in either format.
 */
function listSessionsWithHistory() {
    const historyDir = getHistoryDir();
    if (!fs.existsSync(historyDir)) {
        return [];
    }
    const sessionIds = new Set();
    for (const file of fs.readdirSync(historyDir)) {
        if (file.endsWith(history_1.HISTORY_JSONL_EXT)) {
            sessionIds.add(file.slice(0, -history_1.HISTORY_JSONL_EXT.length));
        }
        else if (file.endsWith(history_1.HISTORY_LEGACY_JSON_EXT)) {
            sessionIds.add(file.slice(0, -history_1.HISTORY_LEGACY_JSON_EXT.length));
        }
    }
    return Array.from(sessionIds);
}
/**
 * Read history entries from storage
 * Supports both legacy single-file and new per-session format.
 * Optionally filter by project path or session ID.
 */
function readHistory(projectPath, sessionId) {
    // If migrated and sessionId provided, use new per-session format
    if (hasMigrated()) {
        if (sessionId) {
            // Direct lookup for specific session
            return readSessionHistory(sessionId);
        }
        if (projectPath) {
            // Get all entries for sessions in this project
            const sessions = listSessionsWithHistory();
            const entries = [];
            for (const sid of sessions) {
                const sessionEntries = readSessionHistory(sid);
                // Check if this session belongs to the project (first entry has projectPath)
                if (sessionEntries.length > 0 && sessionEntries[0].projectPath === projectPath) {
                    entries.push(...sessionEntries);
                }
            }
            return (0, history_1.sortEntriesByTimestamp)(entries);
        }
        // Return all entries (global view)
        const sessions = listSessionsWithHistory();
        const allEntries = [];
        for (const sid of sessions) {
            allEntries.push(...readSessionHistory(sid));
        }
        return (0, history_1.sortEntriesByTimestamp)(allEntries);
    }
    // Fall back to legacy format
    const data = readStoreFile('maestro-history.json');
    let entries = data?.entries || [];
    if (projectPath) {
        entries = entries.filter((e) => e.projectPath === projectPath);
    }
    if (sessionId) {
        entries = entries.filter((e) => e.sessionId === sessionId);
    }
    return entries;
}
/**
 * Read history entries from storage with pagination support
 * Supports both legacy single-file and new per-session format.
 * Optionally filter by project path or session ID.
 */
function readHistoryPaginated(options) {
    const { projectPath, sessionId, pagination } = options || {};
    const entries = readHistory(projectPath, sessionId);
    return (0, history_1.paginateEntries)(entries, pagination);
}
/**
 * Read settings from storage
 */
function readSettings() {
    const data = readStoreFile('maestro-settings.json');
    return data || {};
}
/**
 * Read a single setting value, supporting dot-notation for nested keys.
 * E.g., readSettingValue('encoreFeatures.directorNotes') traverses into the object.
 * Returns undefined if the key doesn't exist.
 */
function readSettingValue(key) {
    const settings = readSettings();
    return getNestedValue(settings, key);
}
/**
 * Write a single setting value, supporting dot-notation for nested keys.
 * Returns true on success.
 */
function writeSettingValue(key, value) {
    const settings = readSettings();
    setNestedValue(settings, key, value);
    writeStoreFile('maestro-settings.json', settings);
    return true;
}
/**
 * Delete a setting key (reset to default by removing from store).
 * Supports dot-notation for nested keys.
 * Returns true if the key existed and was removed.
 */
function deleteSettingValue(key) {
    const settings = readSettings();
    const removed = deleteNestedValue(settings, key);
    if (removed) {
        writeStoreFile('maestro-settings.json', settings);
    }
    return removed;
}
// --- Nested key helpers ---
function getNestedValue(obj, path) {
    const parts = path.split('.');
    let current = obj;
    for (const part of parts) {
        if (current === null || current === undefined || typeof current !== 'object') {
            return undefined;
        }
        current = current[part];
    }
    return current;
}
function setNestedValue(obj, path, value) {
    const parts = path.split('.');
    let current = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        const part = parts[i];
        if (current[part] === undefined ||
            current[part] === null ||
            typeof current[part] !== 'object') {
            current[part] = {};
        }
        current = current[part];
    }
    current[parts[parts.length - 1]] = value;
}
function deleteNestedValue(obj, path) {
    const parts = path.split('.');
    let current = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        const part = parts[i];
        if (current[part] === undefined || typeof current[part] !== 'object') {
            return false;
        }
        current = current[part];
    }
    const lastKey = parts[parts.length - 1];
    if (lastKey in current) {
        delete current[lastKey];
        return true;
    }
    return false;
}
/**
 * Read agent configurations from storage
 * This includes custom paths set by the user in the desktop app
 */
function readAgentConfigs() {
    const data = readStoreFile('maestro-agent-configs.json');
    return data?.configs || {};
}
/**
 * Get the custom path for a specific agent (e.g., 'claude-code')
 * Returns undefined if no custom path is configured
 */
function getAgentCustomPath(agentId) {
    const configs = readAgentConfigs();
    const agentConfig = configs[agentId];
    if (agentConfig && typeof agentConfig.customPath === 'string' && agentConfig.customPath) {
        return agentConfig.customPath;
    }
    return undefined;
}
/**
 * Read the full config for a specific agent.
 * Returns an empty object if no config exists for this agent.
 */
function readAgentConfig(agentId) {
    const configs = readAgentConfigs();
    return configs[agentId] || {};
}
/**
 * Read a single agent config value.
 */
function readAgentConfigValue(agentId, key) {
    const config = readAgentConfig(agentId);
    return config[key];
}
/**
 * Write a single agent config value.
 */
function writeAgentConfigValue(agentId, key, value) {
    const data = readStoreFile('maestro-agent-configs.json') || { configs: {} };
    if (!data.configs[agentId]) {
        data.configs[agentId] = {};
    }
    data.configs[agentId][key] = value;
    writeStoreFile('maestro-agent-configs.json', data);
    return true;
}
/**
 * Delete a single agent config key.
 * Returns true if the key existed and was removed.
 */
function deleteAgentConfigValue(agentId, key) {
    const data = readStoreFile('maestro-agent-configs.json');
    if (!data?.configs?.[agentId] || !(key in data.configs[agentId])) {
        return false;
    }
    delete data.configs[agentId][key];
    // Clean up empty agent config objects
    if (Object.keys(data.configs[agentId]).length === 0) {
        delete data.configs[agentId];
    }
    writeStoreFile('maestro-agent-configs.json', data);
    return true;
}
function resolveId(partialId, allIds) {
    // First try exact match
    if (allIds.includes(partialId)) {
        return { id: partialId, ambiguous: false, matches: [partialId] };
    }
    // Try prefix match
    const matches = allIds.filter((id) => id.startsWith(partialId));
    if (matches.length === 1) {
        return { id: matches[0], ambiguous: false, matches };
    }
    else if (matches.length > 1) {
        return { id: undefined, ambiguous: true, matches };
    }
    return { id: undefined, ambiguous: false, matches: [] };
}
/**
 * Resolve an agent ID (partial or full)
 * Throws if ambiguous or not found
 */
function resolveAgentId(partialId) {
    const sessions = readSessions();
    const allIds = sessions.map((s) => s.id);
    const resolution = resolveId(partialId, allIds);
    if (resolution.ambiguous) {
        const matchList = resolution.matches
            .map((id) => {
            const session = sessions.find((s) => s.id === id);
            return `  ${id.slice(0, 8)}  ${session?.name || 'Unknown'}`;
        })
            .join('\n');
        throw new Error(`Ambiguous agent ID '${partialId}'. Matches:\n${matchList}`);
    }
    if (resolution.id) {
        return resolution.id;
    }
    // Fall back to an exact, case-insensitive display-name match so callers can
    // pass an agent's name and not just its ID. Group-chat participants know
    // their own name (via {{PARTICIPANT_NAME}}) but not their session ID, so
    // `--agent "<name>"` must work for them.
    const lower = partialId.toLowerCase();
    const byName = sessions.filter((s) => s.name.toLowerCase() === lower);
    if (byName.length === 1) {
        return byName[0].id;
    }
    if (byName.length > 1) {
        const matchList = byName.map((s) => `  ${s.id.slice(0, 8)}  ${s.name}`).join('\n');
        throw new Error(`Ambiguous agent name '${partialId}'. Matches:\n${matchList}`);
    }
    // Last resort: match on the READABLE name, ignoring leading/trailing
    // decoration. Users prefix agent names with an emoji far more often than not
    // ("📜 Substrate PedTome"), and both a human and an agent will type the name
    // they READ, which is the part after the glyph. Without this the exact match
    // above fails on a name that is on screen, and the caller concludes the agent
    // does not exist.
    const readable = readableAgentName(partialId);
    if (readable) {
        const byReadable = sessions.filter((s) => readableAgentName(s.name) === readable);
        if (byReadable.length === 1) {
            return byReadable[0].id;
        }
        if (byReadable.length > 1) {
            const matchList = byReadable.map((s) => `  ${s.id.slice(0, 8)}  ${s.name}`).join('\n');
            throw new Error(`Ambiguous agent name '${partialId}'. Matches:\n${matchList}`);
        }
    }
    throw new Error(`Agent not found: ${partialId}`);
}
/**
 * An agent name reduced to what a person would read aloud: lowercased, with
 * leading and trailing non-alphanumerics (emoji, symbols, whitespace) removed.
 * Returns '' for a name that is nothing but decoration, which never matches -
 * two emoji-only names are not the same agent.
 */
function readableAgentName(name) {
    return name
        .toLowerCase()
        .replace(/^[^\p{L}\p{N}]+/u, '')
        .replace(/[^\p{L}\p{N}]+$/u, '')
        .trim();
}
/**
 * Resolve a group ID (partial or full)
 * Throws if ambiguous or not found
 */
function resolveGroupId(partialId) {
    const groups = readGroups();
    const allIds = groups.map((g) => g.id);
    const resolution = resolveId(partialId, allIds);
    if (resolution.ambiguous) {
        const matchList = resolution.matches
            .map((id) => {
            const group = groups.find((g) => g.id === id);
            return `  ${id}  ${group?.name || 'Unknown'}`;
        })
            .join('\n');
        throw new Error(`Ambiguous group ID '${partialId}'. Matches:\n${matchList}`);
    }
    if (!resolution.id) {
        throw new Error(`Group not found: ${partialId}`);
    }
    return resolution.id;
}
/**
 * Returns the mtime (ms since epoch) of a session's history file as a cheap
 * recency proxy. Returns 0 when the file doesn't exist or can't be stat'd, so
 * sessions that have never been used sort below ones that have.
 */
function getSessionHistoryMtimeMs(sessionId) {
    try {
        return fs.statSync(getSessionHistoryPath(sessionId)).mtimeMs;
    }
    catch {
        return 0;
    }
}
/**
 * Get a session by ID (supports partial IDs)
 */
function getSessionById(sessionId) {
    const sessions = readSessions();
    // First try exact match
    const exact = sessions.find((s) => s.id === sessionId);
    if (exact)
        return exact;
    // Try prefix match
    const matches = sessions.filter((s) => s.id.startsWith(sessionId));
    if (matches.length === 1) {
        return matches[0];
    }
    return undefined;
}
/** The AI tabs persisted for one agent, in stored order. Empty when unknown. */
function readStoredAiTabs(agentId) {
    const agent = readSessions().find((s) => s.id === agentId);
    return (agent?.aiTabs ?? []);
}
/**
 * Resolve a tab id (exact, or a unique prefix) among an agent's persisted AI
 * tabs. `null` when nothing matches; throws when a prefix is ambiguous.
 */
function resolveStoredAiTabId(agentId, tabId) {
    const tabs = readStoredAiTabs(agentId);
    if (tabs.some((tab) => tab.id === tabId))
        return tabId;
    const matches = tabs.filter((tab) => tab.id.startsWith(tabId));
    if (matches.length === 1)
        return matches[0].id;
    if (matches.length > 1) {
        throw new Error(`Ambiguous tab identifier "${tabId}" - matches ${matches.map((tab) => tab.id.slice(0, 8)).join(', ')}`);
    }
    return null;
}
/**
 * Get sessions by group ID (supports partial IDs)
 */
function getSessionsByGroup(groupId) {
    const sessions = readSessions();
    const groups = readGroups();
    // Resolve group ID
    const allGroupIds = groups.map((g) => g.id);
    // Exact match first
    if (allGroupIds.includes(groupId)) {
        return sessions.filter((s) => s.groupId === groupId);
    }
    // Prefix match
    const matches = allGroupIds.filter((id) => id.startsWith(groupId));
    if (matches.length === 1) {
        return sessions.filter((s) => s.groupId === matches[0]);
    }
    return [];
}
/**
 * Get the config directory path (exported for playbooks service)
 */
function getConfigDirectory() {
    return getConfigDir();
}
/**
 * Add a history entry
 * Supports both legacy single-file and new per-session format.
 */
function addHistoryEntry(entry) {
    try {
        if (hasMigrated()) {
            // Use new per-session format - skip entries without sessionId
            if (!entry.sessionId) {
                // Cannot store entries without a sessionId in per-session format
                return;
            }
            const sessionId = entry.sessionId;
            const historyDir = getHistoryDir();
            // Ensure history directory exists
            if (!fs.existsSync(historyDir)) {
                fs.mkdirSync(historyDir, { recursive: true });
            }
            // Append one line. `appendFileSync` opens with O_APPEND, so the
            // kernel seeks to EOF as part of the write and this cannot overwrite
            // bytes the desktop app is writing concurrently. Critically there is
            // no read-modify-write here any more: the old version read the whole
            // file, unshifted, and rewrote it, which could silently drop an entry
            // the app added in between (a cross-process lost update the in-process
            // write queue could not prevent).
            //
            // Trimming is deliberately NOT done here. Rotation is the one
            // remaining whole-file rewrite and the desktop app owns it; a second
            // process trimming the same file is exactly the destructive race this
            // format change removes.
            fs.appendFileSync(getSessionHistoryPath(sessionId), (0, history_1.serializeHistoryEntryLine)(entry), 'utf-8');
        }
        else {
            // Use legacy format
            const filePath = path.posix.join(getConfigDir(), 'maestro-history.json');
            const data = readStoreFile('maestro-history.json') || { entries: [] };
            data.entries.unshift(entry); // Add to beginning (most recent first)
            fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
        }
    }
    catch (error) {
        // Log error but don't throw - history writing shouldn't break playbook execution
        console.error(`[WARNING] Failed to write history entry: ${error instanceof Error ? error.message : String(error)}`);
    }
}
// ============================================================================
// SSH Remote Helpers
// ============================================================================
/**
 * Read all SSH remote configurations from settings
 */
function readSshRemotes() {
    const settings = readSettings();
    return settings.sshRemotes || [];
}
/**
 * Write SSH remotes array back to settings
 */
function writeSshRemotes(remotes) {
    writeSettingValue('sshRemotes', remotes);
}
/**
 * Resolve an SSH remote ID (partial or full)
 * Throws if ambiguous or not found
 */
function resolveSshRemoteId(partialId) {
    const remotes = readSshRemotes();
    const allIds = remotes.map((r) => r.id);
    const resolution = resolveId(partialId, allIds);
    if (resolution.ambiguous) {
        const matchList = resolution.matches
            .map((id) => {
            const remote = remotes.find((r) => r.id === id);
            return `  ${id.slice(0, 8)}  ${remote?.name || 'Unknown'}`;
        })
            .join('\n');
        throw new Error(`Ambiguous SSH remote ID '${partialId}'. Matches:\n${matchList}`);
    }
    if (!resolution.id) {
        throw new Error(`SSH remote not found: ${partialId}`);
    }
    return resolution.id;
}
