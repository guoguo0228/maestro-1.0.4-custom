"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.emitAgentErrorAfterOutput = emitAgentErrorAfterOutput;
const stderrSummary_1 = require("./stderrSummary");
/**
 * Emit `agent-error` after every byte of output that preceded it.
 *
 * Output is batched for 50ms (`DataBufferManager`) while an error is emitted at
 * once, so without this the error overtakes the text that came before it. The
 * renderer reads any `data` that arrives after an error as the agent having
 * recovered: it deletes the error card and clears the error state. A failed
 * turn then reads as a finished one, with its partial answer rendered as the
 * reply and no sign anything went wrong. That is how a maestro-p idle timeout
 * (exit 3) showed only "Checking the Wayback Machine..." and stopped.
 */
function emitAgentErrorAfterOutput(emitter, bufferManager, sessionId, managedProcess, agentError, options = {}) {
    if (options.flushStreamedText && !managedProcess.resultEmitted && managedProcess.streamedText) {
        managedProcess.resultEmitted = true;
        bufferManager.emitDataBuffered(sessionId, managedProcess.streamedText, managedProcess);
    }
    bufferManager.flushDataBuffer(sessionId, managedProcess);
    managedProcess.errorEmitted = true;
    emitter.emit('agent-error', sessionId, (0, stderrSummary_1.sanitizeAgentErrorPayload)(agentError));
}
