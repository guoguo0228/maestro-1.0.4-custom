"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerTerminalCallbacks = registerTerminalCallbacks;
const logger_1 = require("../../utils/logger");
const defaults_1 = require("../../stores/defaults");
const agentDelegation_1 = require("../../../shared/agentDelegation");
function registerTerminalCallbacks(server, deps) {
    const { getProcessManager, sessionsStore, settingsStore } = deps;
    // Set up callback for web server to write commands to sessions
    // Note: Process IDs have -ai or -terminal suffix based on session's inputMode
    server.setWriteToSessionCallback((sessionId, data) => {
        const processManager = getProcessManager();
        if (!processManager) {
            logger_1.logger.warn('processManager is null for writeToSession', 'WebServer');
            return false;
        }
        // Get the session's current inputMode to determine which process to write to
        const sessions = sessionsStore.get('sessions', []);
        const session = sessions.find((s) => s.id === sessionId);
        if (!session) {
            logger_1.logger.warn(`Session ${sessionId} not found for writeToSession`, 'WebServer');
            return false;
        }
        // Append -ai or -terminal suffix based on inputMode
        const targetSessionId = session.inputMode === 'ai' ? `${sessionId}-ai` : `${sessionId}-terminal`;
        logger_1.logger.debug(`Writing to ${targetSessionId} (inputMode=${session.inputMode})`, 'WebServer');
        const result = processManager.write(targetSessionId, data);
        logger_1.logger.debug(`Write result: ${result}`, 'WebServer');
        return result;
    });
    // Set up callbacks for raw terminal PTY write and resize (for xterm.js in web client)
    server.setWriteToTerminalCallback((sessionId, data) => {
        const processManager = getProcessManager();
        if (!processManager) {
            logger_1.logger.warn('processManager is null for writeToTerminal', 'WebServer');
            return false;
        }
        return processManager.write(`${sessionId}-terminal`, data);
    });
    server.setResizeTerminalCallback((sessionId, cols, rows) => {
        const processManager = getProcessManager();
        if (!processManager) {
            logger_1.logger.warn('processManager is null for resizeTerminal', 'WebServer');
            return false;
        }
        return processManager.resize(`${sessionId}-terminal`, cols, rows);
    });
    // Spawn a dedicated terminal PTY for the web client
    // Uses session ID format {sessionId}-terminal so data-listener broadcasts terminal_data
    server.setSpawnTerminalForWebCallback(async (sessionId, config) => {
        const processManager = getProcessManager();
        if (!processManager) {
            logger_1.logger.warn('processManager is null for spawnTerminalForWeb', 'WebServer');
            return { success: false, pid: 0 };
        }
        const terminalSessionId = `${sessionId}-terminal`;
        // Check if a process already exists for this terminal session
        if (processManager.get(terminalSessionId)) {
            logger_1.logger.info(`Terminal PTY already exists for web client: ${terminalSessionId}`, 'WebServer');
            return { success: true, pid: 0 };
        }
        // Resolve shell: custom path > default from settings > system default
        const customShellPath = settingsStore.get('customShellPath', '');
        const defaultShell = settingsStore.get('defaultShell', (0, defaults_1.getDefaultShell)());
        const shell = (customShellPath && customShellPath.trim()) || defaultShell;
        const shellArgs = settingsStore.get('shellArgs', '');
        const shellEnvVars = settingsStore.get('shellEnvVars', {});
        logger_1.logger.info(`Spawning terminal PTY for web client: ${terminalSessionId}`, 'WebServer', {
            shell,
            cwd: config.cwd,
        });
        return processManager.spawnTerminalTab({
            sessionId: terminalSessionId,
            cwd: config.cwd,
            shell,
            shellArgs,
            shellEnvVars: { ...shellEnvVars, ...(0, agentDelegation_1.buildTerminalOwnerEnv)(sessionId) },
            cols: config.cols,
            rows: config.rows,
        });
    });
    // Kill the web client's dedicated terminal PTY
    server.setKillTerminalForWebCallback((sessionId) => {
        const processManager = getProcessManager();
        if (!processManager) {
            logger_1.logger.warn('processManager is null for killTerminalForWeb', 'WebServer');
            return false;
        }
        const terminalSessionId = `${sessionId}-terminal`;
        if (!processManager.get(terminalSessionId)) {
            return true; // Already gone
        }
        logger_1.logger.info(`Killing terminal PTY for web client: ${terminalSessionId}`, 'WebServer');
        return processManager.kill(terminalSessionId);
    });
}
