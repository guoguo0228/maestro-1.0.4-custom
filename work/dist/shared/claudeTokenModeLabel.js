"use strict";
/**
 * Shared label/title helper for the Claude "token source" pill.
 *
 * A single source of truth for how a Claude turn's interface is described so the
 * live chat pill (`TerminalOutput`), the History panel pill (`HistoryEntryItem`),
 * and any future consumer can never drift. Intentionally dependency-free (no
 * React, no theme) so it can be imported from renderer, main, or CLI code.
 *
 * Token source meaning:
 * - `interactive` => the turn was captured via maestro-p driving the Claude TUI.
 * - `api` => the turn was captured via `claude --print`.
 *
 * The source names the interface, not the bill. Signed in with a Claude plan,
 * both draw from the same plan limits (`claude -p` reports `apiKeySource: none`
 * and the plan's own `rate_limit_event` windows); an API key, gateway, or cloud
 * provider in the environment bills that credential under either source.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getTokenSourcePill = getTokenSourcePill;
/**
 * Build the label, tooltip, and `isTui` flag for a Claude token-source pill.
 * Pure function - same input always yields the same output.
 */
function getTokenSourcePill(input) {
    const isTui = input.mode === 'interactive';
    const adaptive = input.adaptive === true;
    const label = `${adaptive ? 'Dynamic ' : ''}${isTui ? 'TUI Wrapper' : 'claude -p'}`;
    let title;
    if (input.reason === 'limit') {
        // Forced fallback wording mirrors the AgentConfigPanel pill.
        title = "Forced fallback: the plan's 5-hour or weekly limit was hit.";
    }
    else if (isTui) {
        title = `Captured via maestro-p driving the Claude TUI${adaptive ? ' (Dynamic Mode enabled)' : ''}`;
    }
    else {
        title = `Captured via claude --print${adaptive ? ' (Dynamic Mode enabled - switched from the TUI)' : ''}`;
    }
    return { label, title, isTui };
}
