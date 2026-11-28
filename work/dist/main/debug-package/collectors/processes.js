"use strict";
/**
 * Processes Collector
 *
 * Collects information about active processes.
 * - Working directories are replaced with opaque descriptors
 * - No command output included
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.collectProcesses = collectProcesses;
const sanitize_1 = require("./sanitize");
/**
 * Collect information about active processes.
 */
async function collectProcesses(processManager) {
    const processes = [];
    if (!processManager) {
        return processes;
    }
    // Get active processes from the process manager
    const activeProcesses = processManager.getAll();
    for (const proc of activeProcesses) {
        const processInfo = {
            sessionId: proc.sessionId || 'unknown',
            toolType: proc.toolType || 'unknown',
            pid: proc.pid || 0,
            cwd: (0, sanitize_1.redactPath)(proc.cwd || ''),
            isTerminal: !!proc.isTerminal,
            isBatchMode: !!proc.isBatchMode,
            uptimeMs: proc.startTime ? Date.now() - proc.startTime : 0,
            hasParser: !!proc.outputParser,
        };
        processes.push(processInfo);
    }
    return processes;
}
