"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.evaluatePluginDispatch = evaluatePluginDispatch;
exports.evaluateScheduledDispatch = evaluateScheduledDispatch;
/**
 * Plugin cue-trigger dispatch gate (pure, bundle-safe).
 *
 * A plugin can declare a `cueTrigger` with `action: 'dispatch'` - it wants to
 * send a prompt to an agent on a schedule. Letting a plugin auto-fire prompts is
 * `agents:dispatch`-grade authority, so it runs through the same risk engine
 * Pianola uses: a HIGH-risk prompt is NEVER eligible for auto-dispatch (it is
 * surfaced to the user instead). Low/medium prompts are eligible, but actually
 * sending them still requires an explicit, separately-wired dispatch path
 * (auto-execution to an agent stays gated behind the Phase-3 sandbox decision,
 * exactly like the inert `agents:dispatch` host method). The scheduler uses this
 * verdict to decide between auto-dispatching (only when a real dispatch sink is
 * wired AND the prompt is eligible) and surfacing the intent to the user.
 *
 * Kept pure (no Electron, no fs) so the gate is unit-testable in isolation.
 */
const pianola_risk_1 = require("../pianola/pianola-risk");
/**
 * Rate a plugin dispatch payload and decide whether it is eligible for
 * auto-dispatch. HIGH-risk is never eligible; the caller surfaces it to the user.
 */
function evaluatePluginDispatch(payload) {
    const text = typeof payload === 'string' ? payload : '';
    const risk = (0, pianola_risk_1.rateRisk)(text);
    if (risk === 'high') {
        return {
            eligible: false,
            risk,
            reason: 'high-risk prompt: auto-dispatch blocked, surfaced for review',
        };
    }
    return { eligible: true, risk, reason: `risk ${risk}: eligible for dispatch` };
}
/**
 * Scheduler-side eligibility for a plugin cue-trigger dispatch. The risk gate is
 * necessary but NOT sufficient: auto-dispatching a prompt to an agent is
 * high-trust, so it additionally requires a live `agents:dispatch` grant that
 * NAMES the trigger's target agent (the allowlist scope), a trusted (signed)
 * plugin, AND - because a scheduler tick is no-user-present execution - the
 * separate, revocable UNATTENDED consent on that grant. A plugin the user lets
 * dispatch interactively must not thereby dispatch on a timer at 3am
 * (plugin-phase4-high-risk-verbs.md §8). Untrusted/unsigned plugins can never
 * become auto-dispatch-eligible, even holding the grant. Pure so the policy is
 * unit-testable; the scheduler supplies the grant/trust booleans.
 */
function evaluateScheduledDispatch(payload, ctx) {
    const verdict = evaluatePluginDispatch(payload);
    if (!verdict.eligible)
        return verdict;
    if (!ctx.hasDispatchGrant) {
        return {
            eligible: false,
            risk: verdict.risk,
            reason: 'plugin lacks an agents:dispatch grant naming this agent',
        };
    }
    if (!ctx.trusted) {
        return {
            eligible: false,
            risk: verdict.risk,
            reason: 'auto-dispatch requires a trusted (signed) plugin',
        };
    }
    if (!ctx.hasUnattendedConsent) {
        return {
            eligible: false,
            risk: verdict.risk,
            reason: 'unattended (scheduler-driven) dispatch requires the separate unattended consent - notifying instead',
        };
    }
    return verdict;
}
