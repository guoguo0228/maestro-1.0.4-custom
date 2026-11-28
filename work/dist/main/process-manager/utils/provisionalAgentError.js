"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.settleProvisionalAgentError = settleProvisionalAgentError;
const agentErrorEmit_1 = require("./agentErrorEmit");
/**
 * Emit the in-turn error notice StdoutHandler is holding for this process, if
 * one is still held (see `AgentOutputParser.isProvisionalErrorNotice`).
 *
 * Called at the two points where a turn ends on the notice: a result message
 * with no model output after the notice, and process exit. Both callers go
 * through here so the hold is always released the same way: at most one
 * `agent-error` per process, never a second one after an error that was
 * already emitted, and never ahead of output the turn produced before it.
 */
function settleProvisionalAgentError(emitter, bufferManager, sessionId, managedProcess, options) {
    const held = managedProcess.provisionalError;
    if (!held)
        return;
    managedProcess.provisionalError = undefined;
    if (managedProcess.errorEmitted)
        return;
    (0, agentErrorEmit_1.emitAgentErrorAfterOutput)(emitter, bufferManager, sessionId, managedProcess, held, options);
}
