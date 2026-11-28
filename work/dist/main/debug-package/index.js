"use strict";
/**
 * Debug Package Generator
 *
 * Creates a comprehensive debug/support package containing sanitized system state,
 * configurations, logs, and session metadata for bug analysis.
 *
 * Privacy guarantees:
 * - NO API keys, tokens, or passwords
 * - NO conversation content (user messages, AI responses)
 * - NO personal file contents
 * - All file paths sanitized (usernames replaced with ~)
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateDebugPackage = generateDebugPackage;
exports.previewDebugPackage = previewDebugPackage;
const system_1 = require("./collectors/system");
const settings_1 = require("./collectors/settings");
const agents_1 = require("./collectors/agents");
const external_tools_1 = require("./collectors/external-tools");
const groups_1 = require("./collectors/groups");
const sessions_1 = require("./collectors/sessions");
const processes_1 = require("./collectors/processes");
const logs_1 = require("./collectors/logs");
const errors_1 = require("./collectors/errors");
const web_server_1 = require("./collectors/web-server");
const storage_1 = require("./collectors/storage");
const group_chats_1 = require("./collectors/group-chats");
const batch_state_1 = require("./collectors/batch-state");
const windows_diagnostics_1 = require("./collectors/windows-diagnostics");
const packager_1 = require("./packager");
const logger_1 = require("../utils/logger");
/**
 * Generate a debug package containing sanitized diagnostic information.
 * The package is saved as a zip file to the specified output directory.
 */
async function generateDebugPackage(outputDir, deps, options) {
    const opts = {
        includeLogs: true,
        includeErrors: true,
        includeSessions: true,
        includeGroupChats: true,
        includeBatchState: true,
        ...options,
    };
    const filesIncluded = [];
    const contents = {};
    const errors = [];
    logger_1.logger.info('Starting debug package generation', 'DebugPackage');
    // Collect system info (always included)
    try {
        const systemInfo = (0, system_1.collectSystemInfo)();
        contents['system-info.json'] = systemInfo;
        filesIncluded.push('system-info.json');
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        errors.push(`system-info: ${errMsg}`);
        logger_1.logger.error('Failed to collect system info', 'DebugPackage', error);
    }
    // Collect settings (always included)
    try {
        const settings = await (0, settings_1.collectSettings)(deps.settingsStore, deps.bootstrapStore);
        contents['settings.json'] = settings;
        filesIncluded.push('settings.json');
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        errors.push(`settings: ${errMsg}`);
        logger_1.logger.error('Failed to collect settings', 'DebugPackage', error);
    }
    // Collect agent configurations (always included)
    try {
        const agentDetector = deps.getAgentDetector();
        const agents = await (0, agents_1.collectAgents)(agentDetector);
        contents['agents.json'] = agents;
        filesIncluded.push('agents.json');
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        errors.push(`agents: ${errMsg}`);
        logger_1.logger.error('Failed to collect agent info', 'DebugPackage', error);
    }
    // Collect external tools (always included)
    try {
        const externalTools = await (0, external_tools_1.collectExternalTools)();
        contents['external-tools.json'] = externalTools;
        filesIncluded.push('external-tools.json');
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        errors.push(`external-tools: ${errMsg}`);
        logger_1.logger.error('Failed to collect external tools info', 'DebugPackage', error);
    }
    // Collect Windows-specific diagnostics (always included, minimal on non-Windows)
    try {
        const windowsDiagnostics = await (0, windows_diagnostics_1.collectWindowsDiagnostics)();
        contents['windows-diagnostics.json'] = windowsDiagnostics;
        filesIncluded.push('windows-diagnostics.json');
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        errors.push(`windows-diagnostics: ${errMsg}`);
        logger_1.logger.error('Failed to collect Windows diagnostics', 'DebugPackage', error);
    }
    // Collect groups (always included)
    try {
        const groupsData = (0, groups_1.collectGroups)(deps.groupsStore);
        contents['groups.json'] = groupsData;
        filesIncluded.push('groups.json');
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        errors.push(`groups: ${errMsg}`);
        logger_1.logger.error('Failed to collect groups', 'DebugPackage', error);
    }
    // Collect sessions (optional)
    if (opts.includeSessions) {
        try {
            const sessions = await (0, sessions_1.collectSessions)(deps.sessionsStore);
            contents['sessions.json'] = sessions;
            filesIncluded.push('sessions.json');
        }
        catch (error) {
            const errMsg = error instanceof Error ? error.message : String(error);
            errors.push(`sessions: ${errMsg}`);
            logger_1.logger.error('Failed to collect sessions', 'DebugPackage', error);
        }
    }
    // Collect processes (always included)
    try {
        const processManager = deps.getProcessManager();
        const processes = await (0, processes_1.collectProcesses)(processManager);
        contents['processes.json'] = processes;
        filesIncluded.push('processes.json');
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        errors.push(`processes: ${errMsg}`);
        logger_1.logger.error('Failed to collect processes', 'DebugPackage', error);
    }
    // Collect logs (optional)
    if (opts.includeLogs) {
        try {
            const logs = (0, logs_1.collectLogs)(500);
            contents['logs.json'] = logs;
            filesIncluded.push('logs.json');
        }
        catch (error) {
            const errMsg = error instanceof Error ? error.message : String(error);
            errors.push(`logs: ${errMsg}`);
            logger_1.logger.error('Failed to collect logs', 'DebugPackage', error);
        }
    }
    // Collect errors (optional)
    if (opts.includeErrors) {
        try {
            const errorsInfo = (0, errors_1.collectErrors)(deps.sessionsStore);
            contents['errors.json'] = errorsInfo;
            filesIncluded.push('errors.json');
        }
        catch (error) {
            const errMsg = error instanceof Error ? error.message : String(error);
            errors.push(`errors: ${errMsg}`);
            logger_1.logger.error('Failed to collect errors', 'DebugPackage', error);
        }
    }
    // Collect web server info (always included)
    try {
        const webServer = deps.getWebServer();
        const webServerInfo = await (0, web_server_1.collectWebServer)(webServer);
        contents['web-server.json'] = webServerInfo;
        filesIncluded.push('web-server.json');
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        errors.push(`web-server: ${errMsg}`);
        logger_1.logger.error('Failed to collect web server info', 'DebugPackage', error);
    }
    // Collect storage info (always included)
    try {
        const storageInfo = await (0, storage_1.collectStorage)(deps.bootstrapStore);
        contents['storage-info.json'] = storageInfo;
        filesIncluded.push('storage-info.json');
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        errors.push(`storage-info: ${errMsg}`);
        logger_1.logger.error('Failed to collect storage info', 'DebugPackage', error);
    }
    // Collect group chats (optional)
    if (opts.includeGroupChats) {
        try {
            const groupChats = await (0, group_chats_1.collectGroupChats)();
            contents['group-chats.json'] = groupChats;
            filesIncluded.push('group-chats.json');
        }
        catch (error) {
            const errMsg = error instanceof Error ? error.message : String(error);
            errors.push(`group-chats: ${errMsg}`);
            logger_1.logger.error('Failed to collect group chats', 'DebugPackage', error);
        }
    }
    // Collect batch state (optional)
    if (opts.includeBatchState) {
        try {
            const batchState = (0, batch_state_1.collectBatchState)(opts.autoRunSnapshots);
            contents['batch-state.json'] = batchState;
            filesIncluded.push('batch-state.json');
        }
        catch (error) {
            const errMsg = error instanceof Error ? error.message : String(error);
            errors.push(`batch-state: ${errMsg}`);
            logger_1.logger.error('Failed to collect batch state', 'DebugPackage', error);
        }
    }
    // Add collection errors to the package if any occurred
    if (errors.length > 0) {
        contents['collection-errors.json'] = {
            timestamp: Date.now(),
            errors,
        };
        filesIncluded.push('collection-errors.json');
    }
    // Create the zip package
    try {
        const result = await (0, packager_1.createZipPackage)(outputDir, contents);
        logger_1.logger.info(`Debug package created: ${result.path} (${result.sizeBytes} bytes)`, 'DebugPackage');
        return {
            success: true,
            path: result.path,
            filesIncluded,
            totalSizeBytes: result.sizeBytes,
        };
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        logger_1.logger.error('Failed to create debug package', 'DebugPackage', error);
        return {
            success: false,
            error: errMsg,
            filesIncluded: [],
            totalSizeBytes: 0,
        };
    }
}
/**
 * Preview what will be included in the debug package.
 * Returns categories and approximate sizes.
 */
function previewDebugPackage() {
    return {
        categories: [
            { id: 'system', name: 'System Information', included: true, sizeEstimate: '< 1 KB' },
            { id: 'settings', name: 'Settings', included: true, sizeEstimate: '< 5 KB' },
            { id: 'agents', name: 'Agent Configurations', included: true, sizeEstimate: '< 2 KB' },
            { id: 'externalTools', name: 'External Tools', included: true, sizeEstimate: '< 2 KB' },
            {
                id: 'windowsDiagnostics',
                name: 'Windows Diagnostics',
                included: true,
                sizeEstimate: '< 10 KB',
            },
            { id: 'sessions', name: 'Session Metadata', included: true, sizeEstimate: '~10-50 KB' },
            { id: 'logs', name: 'System Logs', included: true, sizeEstimate: '~50-200 KB' },
            { id: 'errors', name: 'Error States', included: true, sizeEstimate: '< 10 KB' },
            { id: 'webServer', name: 'Web Server State', included: true, sizeEstimate: '< 2 KB' },
            { id: 'storage', name: 'Storage Info', included: true, sizeEstimate: '< 2 KB' },
            { id: 'groupChats', name: 'Group Chat Metadata', included: true, sizeEstimate: '< 5 KB' },
            { id: 'batchState', name: 'Auto Run State', included: true, sizeEstimate: '< 5 KB' },
        ],
    };
}
