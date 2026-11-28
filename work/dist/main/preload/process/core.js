"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createProcessCoreApi = createProcessCoreApi;
const electron_1 = require("electron");
/**
 * Local desktop process lifecycle: spawn, write, resize, kill, and the
 * associated event listeners. Not web-interface related - see the sibling
 * `*Remote.ts` files for the `remote:*` channels forwarded from the web
 * client bridge.
 */
function createProcessCoreApi() {
    return {
        /**
         * Spawn a new process (agent or terminal)
         */
        spawn: (config) => electron_1.ipcRenderer.invoke('process:spawn', config),
        /**
         * Spawn a terminal tab PTY (convenience wrapper for xterm.js terminal tabs)
         */
        spawnTerminalTab: (config) => electron_1.ipcRenderer.invoke('process:spawnTerminalTab', config),
        /**
         * Write data to a process stdin
         */
        write: (sessionId, data) => electron_1.ipcRenderer.invoke('process:write', sessionId, data),
        broadcastUserInput: (payload) => electron_1.ipcRenderer.invoke('process:broadcast-user-input', payload),
        /**
         * Send interrupt signal (Ctrl+C) to a process
         */
        interrupt: (sessionId) => electron_1.ipcRenderer.invoke('process:interrupt', sessionId),
        /**
         * Kill a process
         */
        kill: (sessionId) => electron_1.ipcRenderer.invoke('process:kill', sessionId),
        /**
         * Resize process terminal
         */
        resize: (sessionId, cols, rows) => electron_1.ipcRenderer.invoke('process:resize', sessionId, cols, rows),
        /**
         * Run a single command and capture only stdout/stderr (no PTY echo/prompts)
         * Supports SSH remote execution when sessionSshRemoteConfig is provided
         */
        runCommand: (config) => electron_1.ipcRenderer.invoke('process:runCommand', config),
        /**
         * Terminate an in-flight runCommand. Returns false when nothing is running
         * under that sessionId (already exited, or never started).
         */
        cancelCommand: (sessionId) => electron_1.ipcRenderer.invoke('process:cancelCommand', { sessionId }),
        /**
         * Get all active processes from ProcessManager
         */
        getActiveProcesses: (options) => options === undefined
            ? electron_1.ipcRenderer.invoke('process:getActiveProcesses')
            : electron_1.ipcRenderer.invoke('process:getActiveProcesses', options),
        /**
         * Check whether a terminal tab's PTY has a non-shell foreground process
         * (i.e. is actively running a command). Returns false if no PTY is found.
         */
        isTerminalBusy: (sessionId) => electron_1.ipcRenderer.invoke('process:isTerminalBusy', sessionId),
        // Event listeners
        /**
         * Subscribe to process data output
         */
        onData: (callback) => {
            const handler = (_, sessionId, data) => callback(sessionId, data);
            electron_1.ipcRenderer.on('process:data', handler);
            return () => electron_1.ipcRenderer.removeListener('process:data', handler);
        },
        onUserInput: (callback) => {
            const handler = (_, payload) => callback(payload);
            electron_1.ipcRenderer.on('process:user-input', handler);
            return () => electron_1.ipcRenderer.removeListener('process:user-input', handler);
        },
        /**
         * Subscribe to process exit events.
         * `signal` is present only when the process was killed by a signal.
         */
        onExit: (callback) => {
            const handler = (_, sessionId, code, signal) => callback(sessionId, code, signal);
            electron_1.ipcRenderer.on('process:exit', handler);
            return () => electron_1.ipcRenderer.removeListener('process:exit', handler);
        },
        /**
         * Subscribe to Claude Code permission-relay requests (standard mode).
         * The renderer shows a prompt and replies via respondPermission().
         */
        onPermissionRequest: (callback) => {
            const handler = (_, request) => callback(request);
            electron_1.ipcRenderer.on('process:permission-request', handler);
            return () => electron_1.ipcRenderer.removeListener('process:permission-request', handler);
        },
        /**
         * Send the user's allow/deny decision for a relayed permission request.
         */
        respondPermission: (requestId, decision) => electron_1.ipcRenderer.invoke('permission:respond', requestId, decision),
        /**
         * Subscribe to agent session ID events
         */
        onSessionId: (callback) => {
            const handler = (_, sessionId, agentSessionId) => callback(sessionId, agentSessionId);
            electron_1.ipcRenderer.on('process:session-id', handler);
            return () => electron_1.ipcRenderer.removeListener('process:session-id', handler);
        },
        /**
         * Subscribe to slash commands discovered from agent
         */
        onSlashCommands: (callback) => {
            const handler = (_, sessionId, slashCommands) => callback(sessionId, slashCommands);
            electron_1.ipcRenderer.on('process:slash-commands', handler);
            return () => electron_1.ipcRenderer.removeListener('process:slash-commands', handler);
        },
        /**
         * Subscribe to thinking/streaming content chunks from AI agents
         * Emitted when agents produce partial text events (isPartial: true)
         * Renderer decides whether to display based on tab's showThinking setting
         */
        onThinkingChunk: (callback) => {
            const handler = (_, sessionId, content) => callback(sessionId, content);
            electron_1.ipcRenderer.on('process:thinking-chunk', handler);
            return () => electron_1.ipcRenderer.removeListener('process:thinking-chunk', handler);
        },
        /**
         * Subscribe to tool execution events
         */
        onToolExecution: (callback) => {
            const handler = (_, sessionId, toolEvent) => callback(sessionId, toolEvent);
            electron_1.ipcRenderer.on('process:tool-execution', handler);
            return () => electron_1.ipcRenderer.removeListener('process:tool-execution', handler);
        },
        /**
         * Subscribe to SSH remote execution status
         * Emitted when a process starts executing via SSH on a remote host
         */
        onSshRemote: (callback) => {
            const handler = (_, sessionId, sshRemote) => callback(sessionId, sshRemote);
            electron_1.ipcRenderer.on('process:ssh-remote', handler);
            return () => electron_1.ipcRenderer.removeListener('process:ssh-remote', handler);
        },
        /**
         * Subscribe to Claude headless-mode resolution.
         * Emitted after a Claude Code spawn succeeds, carrying the mode the spawner
         * actually picked (`api` vs `interactive`/maestro-p), the reason tag for
         * persistence, and the canonical CLAUDE_CONFIG_DIR key the snapshot was
         * consulted under. Non-Claude agents and SSH Claude spawns don't fire this.
         */
        onClaudeModeResolved: (callback) => {
            const handler = (_, sessionId, resolution) => callback(sessionId, resolution);
            electron_1.ipcRenderer.on('process:claude-mode-resolved', handler);
            return () => electron_1.ipcRenderer.removeListener('process:claude-mode-resolved', handler);
        },
        /**
         * Subscribe to stderr from runCommand (separate stream)
         */
        onStderr: (callback) => {
            const handler = (_, sessionId, data) => callback(sessionId, data);
            electron_1.ipcRenderer.on('process:stderr', handler);
            return () => electron_1.ipcRenderer.removeListener('process:stderr', handler);
        },
        /**
         * Subscribe to command exit from runCommand (separate from PTY exit)
         */
        onCommandExit: (callback) => {
            const handler = (_, sessionId, code) => callback(sessionId, code);
            electron_1.ipcRenderer.on('process:command-exit', handler);
            return () => electron_1.ipcRenderer.removeListener('process:command-exit', handler);
        },
        /**
         * Subscribe to usage statistics from AI responses
         */
        onUsage: (callback) => {
            const handler = (_, sessionId, usageStats) => callback(sessionId, usageStats);
            electron_1.ipcRenderer.on('process:usage', handler);
            return () => electron_1.ipcRenderer.removeListener('process:usage', handler);
        },
        /**
         * Subscribe to agent error events (auth expired, token exhaustion, rate limits, etc.)
         */
        onAgentError: (callback) => {
            const handler = (_, sessionId, error) => callback(sessionId, error);
            electron_1.ipcRenderer.on('agent:error', handler);
            return () => electron_1.ipcRenderer.removeListener('agent:error', handler);
        },
        /**
         * Subscribe to expired-credentials notices raised outside the agent
         * streaming path - today, Cue pipeline runs, which spawn their agents
         * directly and therefore never emit `agent:error`.
         */
        onAuthExpired: (callback) => {
            const handler = (_, payload) => callback(payload);
            electron_1.ipcRenderer.on('agent:authExpired', handler);
            return () => electron_1.ipcRenderer.removeListener('agent:authExpired', handler);
        },
    };
}
