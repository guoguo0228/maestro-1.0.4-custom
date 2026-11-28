"use strict";
/**
 * Shared browser-coworking contract types.
 *
 * Used across the main process (registry / tools / bridge), the preload bridge,
 * and the renderer responder. Kept in `src/shared` (compiled by every tsconfig)
 * so the contract has a single source of truth instead of being duplicated
 * across the IPC boundary.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.BROWSER_APPROVAL_TIMEOUT_MS = exports.BROWSER_INTERACT_TIMEOUT_MS = exports.BROWSER_PICK_TIMEOUT_MS = exports.FORCE_CONFIRM_KINDS = exports.ALWAYS_CONFIRM_KINDS = exports.DEFAULT_BROWSER_CONFIRM_POLICY = void 0;
exports.browserOpNeedsConfirm = browserOpNeedsConfirm;
/** Policy used when an agent has no explicit confirm entry configured. */
exports.DEFAULT_BROWSER_CONFIRM_POLICY = 'dangerous';
/** Ops the 'dangerous' policy routes through per-call approval. `type` is
 *  included because a silent form-fill can populate login / cross-site fields;
 *  `newTab` is navigation-equivalent (loads an arbitrary URL) and `closeTab`
 *  is destructive, so both sit alongside navigate/eval. */
exports.ALWAYS_CONFIRM_KINDS = [
    'navigate',
    'eval',
    'type',
    'newTab',
    'closeTab',
];
/** Ops that ALWAYS require per-call approval regardless of policy (even 'off').
 *  `eval` runs arbitrary JavaScript in a privileged in-app webview, so a page
 *  the agent just loaded must never be able to drive it unattended. */
exports.FORCE_CONFIRM_KINDS = ['eval'];
/** Whether a browser op requires per-call user approval under the given policy.
 *  `read` never needs approval; `eval` always does. */
function browserOpNeedsConfirm(policy, kind) {
    // `pick` never changes the page and only reaches here from the host (CLI),
    // so it is never gated, like `read`.
    if (kind === 'read' || kind === 'pick')
        return false;
    // eval is force-confirmed even when the policy is 'off'.
    if (exports.FORCE_CONFIRM_KINDS.includes(kind))
        return true;
    if (policy === 'off')
        return false;
    if (policy === 'all')
        return true;
    // 'dangerous': only the sharp-edge ops.
    return exports.ALWAYS_CONFIRM_KINDS.includes(kind);
}
/** Main-process cap for a `pick` (mount a kept-alive tab, wait for the page to
 *  settle, crop). Below the CLI's own wait so the caller hears the real error
 *  rather than a bare CLI timeout; a pick never waits on an approval dialog, so
 *  it does not need the interaction cap below. */
exports.BROWSER_PICK_TIMEOUT_MS = 25000;
/** Main-process cap for a single interaction browser op (navigate/click/eval/...).
 *  Long because these ops can block on a human approval dialog. Shared so the
 *  main resolver and the renderer approval timeout can't drift apart. */
exports.BROWSER_INTERACT_TIMEOUT_MS = 300000;
/** Renderer-side cap on how long a per-call approval dialog may stay open before
 *  auto-declining. Kept below BROWSER_INTERACT_TIMEOUT_MS so a late decision
 *  resolves as a clean decline BEFORE the main resolver gives up - otherwise a
 *  belatedly-approved navigate/eval would execute against a tool call the agent
 *  already saw time out (the abandoned-action race). */
exports.BROWSER_APPROVAL_TIMEOUT_MS = exports.BROWSER_INTERACT_TIMEOUT_MS - 10000;
