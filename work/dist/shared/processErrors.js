"use strict";
/**
 * Error shapes the process layer throws that callers need to recognise by
 * message rather than by type. Kept in `shared/` so the thrower and the
 * matcher cannot drift: an IPC rejection arrives in the renderer as a plain
 * `Error` whose message has been re-wrapped by Electron, so the text really is
 * the only thing left to match on.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.AGENT_ALREADY_RUNNING_PREFIX = void 0;
exports.agentAlreadyRunningMessage = agentAlreadyRunningMessage;
exports.isAgentAlreadyRunningError = isAgentAlreadyRunningError;
/**
 * Prefix of the refusal `ProcessManager.spawn` throws when a session already
 * owns a live agent process. Build the message with
 * `agentAlreadyRunningMessage()` and test for it with
 * `isAgentAlreadyRunningError()` - never re-type the literal.
 */
exports.AGENT_ALREADY_RUNNING_PREFIX = 'Agent process already running for session';
/** The exact message `ProcessManager.spawn` throws for an owned session. */
function agentAlreadyRunningMessage(sessionId) {
    return `${exports.AGENT_ALREADY_RUNNING_PREFIX} ${sessionId}`;
}
/**
 * True when a failure is that refusal, including when it arrives wrapped by
 * Electron's IPC bridge as
 * `Error invoking remote method 'process:spawn': Error: Agent process ...`.
 */
function isAgentAlreadyRunningError(error) {
    const message = error instanceof Error ? error.message : String(error ?? '');
    return message.includes(exports.AGENT_ALREADY_RUNNING_PREFIX);
}
