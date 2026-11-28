"use strict";
// src/main/utils/copilot-events.ts
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveCopilotEventsPath = resolveCopilotEventsPath;
exports.copilotRemoteEventsPath = copilotRemoteEventsPath;
exports.readCopilotEventsContent = readCopilotEventsContent;
const promises_1 = __importDefault(require("fs/promises"));
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const remote_fs_1 = require("./remote-fs");
const logger_1 = require("./logger");
const LOG_CONTEXT = 'CopilotEvents';
/**
 * Resolve the on-disk path Copilot uses for a given agent session's
 * append-only event log. Honors `$COPILOT_CONFIG_DIR` (or a test override)
 * and falls back to `~/.copilot`.
 *
 * NOTE: this resolves a LOCAL path only. For SSH-remote sessions the file
 * lives on the remote host; use `readCopilotEventsContent` with the SSH
 * config instead of building a local path.
 */
function resolveCopilotEventsPath(agentSessionId, configDir) {
    const root = configDir || process.env.COPILOT_CONFIG_DIR || path_1.default.join(os_1.default.homedir(), '.copilot');
    return path_1.default.join(root, 'session-state', agentSessionId, 'events.jsonl');
}
/**
 * Build the remote-shell path to a Copilot session's event log. Uses `$HOME`
 * so it expands on the remote shell regardless of remote user; the remote side
 * always lives at the default `~/.copilot` location (a local
 * `$COPILOT_CONFIG_DIR` override does not apply to the remote host).
 */
function copilotRemoteEventsPath(agentSessionId) {
    return `$HOME/.copilot/session-state/${agentSessionId}/events.jsonl`;
}
/**
 * Read the raw contents of a Copilot session's `events.jsonl`, locally or
 * over SSH. Returns null when the file is unreadable (not yet written,
 * permission denied, connection failed, etc.) - callers treat null as
 * "no data available" and leave any prior value untouched.
 *
 * Copilot writes per-turn token counts and the authoritative live
 * `currentTokens` context-window state ONLY into this file in batch mode;
 * stdout never carries them. When the agent runs on a remote host the file
 * is on that host, so the read must go over SSH - otherwise the context
 * gauge stays stuck at 0% for every remote Copilot tab.
 */
async function readCopilotEventsContent(agentSessionId, sshRemote = null, configDir) {
    if (sshRemote) {
        const remotePath = copilotRemoteEventsPath(agentSessionId);
        const result = await (0, remote_fs_1.readFileRemote)(remotePath, sshRemote);
        if (!result.success || result.data === undefined) {
            logger_1.logger.debug('Remote events.jsonl unavailable', LOG_CONTEXT, {
                error: result.error,
                agentSessionId,
                remoteId: sshRemote.id,
            });
            return null;
        }
        return result.data;
    }
    const filePath = resolveCopilotEventsPath(agentSessionId, configDir);
    try {
        return await promises_1.default.readFile(filePath, 'utf8');
    }
    catch (err) {
        logger_1.logger.debug('Local events.jsonl unavailable', LOG_CONTEXT, {
            error: String(err),
            agentSessionId,
            filePath,
        });
        return null;
    }
}
