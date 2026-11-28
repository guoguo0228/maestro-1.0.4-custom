"use strict";
/**
 * Report a delivered CLI dispatch to the calling agent's transcript.
 *
 * Shared by the three dispatch paths (`send_command`, `new_ai_tab_with_prompt`,
 * `enqueue_command`) so they cannot disagree about when a hand-off is worth a
 * pill. Called only once the renderer has ACCEPTED the prompt: a rejected or
 * failed dispatch delegated nothing, and a pill for it would claim otherwise.
 *
 * `maestro-cli ask` is not routed here. The renderer owns that consult end to
 * end and records its own pill, because only it learns the answer's outcome.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.noteDispatchDelegation = noteDispatchDelegation;
const sentry_1 = require("../../../utils/sentry");
const agentDelegation_1 = require("../../../../shared/agentDelegation");
function noteDispatchDelegation(ctx, message, dispatch) {
    // No caller means a human or an external script sent it: nothing to attribute.
    const caller = (0, agentDelegation_1.readCallerMessageFields)(message);
    if (!caller || !ctx.callbacks.noteAgentDelegation)
        return;
    if ((0, agentDelegation_1.isSelfDispatch)(caller, dispatch.targetSessionId, dispatch.targetTabId))
        return;
    try {
        ctx.callbacks.noteAgentDelegation({ kind: 'dispatch', ...caller, ...dispatch });
    }
    catch (error) {
        // The prompt is already delivered and its result already sent. A pill that
        // failed to draw must not turn that into a reported failure, but it is
        // still a bug worth seeing.
        void (0, sentry_1.captureException)(error, { area: 'web-server', handler: 'note_agent_delegation' });
    }
}
