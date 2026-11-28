"use strict";
/**
 * @file group-chat-config.ts
 * @description Shared configuration callbacks for Group Chat feature.
 *
 * These callbacks are set once during initialization and used by both
 * group-chat-router.ts and group-chat-agent.ts to avoid duplication.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.setGetCustomShellPathCallback = setGetCustomShellPathCallback;
exports.getWindowsSpawnConfig = getWindowsSpawnConfig;
const agents_1 = require("../agents");
const shellEscape_1 = require("../process-manager/utils/shellEscape");
const platformDetection_1 = require("../../shared/platformDetection");
// Module-level callback for getting custom shell path from settings
let getCustomShellPathCallback = null;
/**
 * Sets the callback for getting the custom shell path from settings.
 * This is used on Windows to prefer PowerShell over cmd.exe to avoid command line length limits.
 * Called from index.ts during initialization.
 */
function setGetCustomShellPathCallback(callback) {
    getCustomShellPathCallback = callback;
}
/**
 * Gets the custom shell path using the registered callback.
 * Returns undefined if no callback is registered or if the callback returns undefined.
 */
function getCustomShellPath() {
    return getCustomShellPathCallback?.();
}
/**
 * Gets Windows-specific spawn configuration for group chat agent execution.
 *
 * This centralizes the logic for:
 * 1. Shell selection (PowerShell vs cmd.exe)
 * 2. Stdin mode selection (JSON vs raw text based on agent capabilities)
 *
 * IMPORTANT: This should NOT be applied when SSH remote execution is enabled,
 * as the remote host may be Linux where these Windows-specific configs don't apply.
 *
 * @param agentId - The agent ID to check capabilities for
 * @param sshConfig - Optional SSH configuration; if enabled, returns no-op config
 * @returns Shell and stdin configuration for Windows, or no-op config for non-Windows/SSH
 */
function getWindowsSpawnConfig(agentId, sshConfig) {
    // Don't apply Windows shell config when using SSH (remote may be Linux)
    if (!(0, platformDetection_1.isWindows)() || sshConfig?.enabled) {
        return {
            shell: undefined,
            runInShell: false,
            sendPromptViaStdin: false,
            sendPromptViaStdinRaw: false,
        };
    }
    // Get shell configuration for Windows
    const shellConfig = (0, shellEscape_1.getWindowsShellForAgentExecution)({
        customShellPath: getCustomShellPath(),
    });
    // Determine stdin mode based on agent capabilities. A CLI that only accepts
    // the prompt as a positional argument (omp) keeps it in argv - handing it
    // stdin instead makes it run with no prompt at all.
    const capabilities = (0, agents_1.getAgentCapabilities)(agentId);
    const supportsStreamJson = capabilities.supportsStreamJsonInput;
    const supportsPromptViaStdin = capabilities.supportsPromptViaStdin;
    return {
        shell: shellConfig.shell,
        runInShell: shellConfig.useShell,
        sendPromptViaStdin: supportsPromptViaStdin && supportsStreamJson,
        sendPromptViaStdinRaw: supportsPromptViaStdin && !supportsStreamJson,
    };
}
