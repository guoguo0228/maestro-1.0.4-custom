"use strict";
/**
 * Sessions Collector
 *
 * Collects session metadata without conversation content.
 * - Paths are replaced with opaque descriptors (no folder or project names)
 * - No AI logs or shell logs included
 * - No message content included
 * - No agent names
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.collectSessions = collectSessions;
const sanitize_1 = require("./sanitize");
/**
 * Collect session metadata without conversation content.
 */
async function collectSessions(sessionsStore) {
    const sessions = [];
    // Get all sessions from the store
    const storedSessions = sessionsStore.get('sessions', []);
    for (const session of storedSessions) {
        const sessionInfo = {
            id: session.id || 'unknown',
            groupId: session.groupId,
            toolType: session.toolType || 'unknown',
            state: session.state || 'unknown',
            inputMode: session.inputMode || 'ai',
            cwd: (0, sanitize_1.redactPath)(session.cwd || ''),
            projectRoot: (0, sanitize_1.redactPath)(session.projectRoot || ''),
            isGitRepo: !!session.isGitRepo,
            isLive: !!session.isLive,
            tabCount: Array.isArray(session.aiTabs) ? session.aiTabs.length : 0,
            activeTabId: session.activeTabId || '',
            executionQueueLength: Array.isArray(session.executionQueue)
                ? session.executionQueue.length
                : 0,
            contextUsage: session.contextUsage || 0,
            hasUsageStats: !!session.usageStats,
            hasError: !!session.agentError,
            errorType: session.agentError?.type,
            createdAt: session.createdAt,
            bookmarked: !!session.bookmarked,
            hasAutoRunFolder: !!session.autoRunFolderPath,
            autoRunMode: session.autoRunMode,
            changedFilesCount: Array.isArray(session.changedFiles) ? session.changedFiles.length : 0,
        };
        sessions.push(sessionInfo);
    }
    return sessions;
}
