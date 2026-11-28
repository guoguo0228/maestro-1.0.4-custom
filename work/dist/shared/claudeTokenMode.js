"use strict";
/**
 * Claude Token-Source Mode
 *
 * A Claude Code turn runs through either the real claude TUI (driven by
 * `maestro-p`) or `claude --print`. A Maestro agent picks one of three behaviors:
 *
 *   - `api`         always `claude --print`
 *   - `interactive` always the maestro-p TUI
 *   - `dynamic`     start interactive, switch to `claude --print` when the latest
 *                   usage snapshot shows a window at/above the limit threshold
 *
 * The mode picks the INTERFACE, not the bill. Signed in with a Claude plan,
 * `claude --print` draws from the same 5-hour and weekly limits as the TUI
 * (verified 2026-10-10: `apiKeySource: none` plus the plan's own
 * `rate_limit_event` windows), so Dynamic's switch only buys time when the
 * agent also carries a separate credential such as `ANTHROPIC_API_KEY`.
 *
 * Storage keeps the legacy `enableMaestroP` boolean (the original Adaptive
 * toggle) plus a `maestroPMode` refinement so existing sessions migrate
 * losslessly: a pre-refinement session with the toggle on reads as `dynamic`
 * (its historical behavior), toggle off reads as `api`.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getClaudeTokenSourceFields = getClaudeTokenSourceFields;
exports.getClaudeTokenMode = getClaudeTokenMode;
exports.toClaudeTokenModeSource = toClaudeTokenModeSource;
exports.autoRunMaestroPMaxWaitSeconds = autoRunMaestroPMaxWaitSeconds;
const settingsMetadataAutomation_1 = require("./settingsMetadataAutomation");
/**
 * Extract the canonical Claude token-source triple from a session (or any
 * object carrying the persisted fields).
 *
 * This is the single source of truth for "which token-source fields travel with
 * a spawn." Every surface that CANNOT hydrate the token mode from the persisted
 * session by id - tab naming and background synopsis both run under synthetic
 * session ids the `process:spawn` handler can't look up - MUST forward exactly
 * this set, or it can silently resolve a different provider than the chat
 * (e.g. carrying `enableMaestroP: true` but dropping `maestroPMode` downgrades
 * Dynamic to TUI). Centralizing the field selection makes a partial forward
 * structurally impossible: add a field here once and every caller inherits it.
 */
function getClaudeTokenSourceFields(src) {
    return {
        enableMaestroP: src?.enableMaestroP,
        maestroPMode: src?.maestroPMode,
        maestroPPath: src?.maestroPPath,
    };
}
/**
 * Collapse the stored `(enableMaestroP, maestroPMode)` pair into the canonical
 * tri-state. The single source of truth every spawn surface reads through.
 *
 * Default (`enableMaestroP` unset): `api` locally, `interactive` over SSH (see
 * {@link GetClaudeTokenModeOptions.sshEnabled}). Note SSH never resolves to
 * `dynamic` at spawn time - the auto-switch reads a local usage snapshot that
 * can't see the remote account - so a stored `dynamic` on an SSH agent is
 * surfaced here unchanged but falls back to `api` in resolveClaudeSpawnMode.
 */
function getClaudeTokenMode(src, opts) {
    // Remote default: an unconfigured SSH agent starts on the TUI (Max plan),
    // unless a probe has shown the remote has no maestro-p to run it - then API.
    if (opts?.sshEnabled && src?.enableMaestroP === undefined) {
        return opts.sshMaestroPAvailable === false ? 'api' : 'interactive';
    }
    if (!src?.enableMaestroP) {
        return 'api';
    }
    return src.maestroPMode === 'interactive' ? 'interactive' : 'dynamic';
}
/**
 * Inverse of {@link getClaudeTokenMode}: encode a tri-state back into the
 * stored pair. Keeps the legacy `enableMaestroP` boolean in sync so any reader
 * that hasn't migrated to the tri-state still behaves correctly.
 */
function toClaudeTokenModeSource(mode) {
    switch (mode) {
        case 'api':
            return { enableMaestroP: false, maestroPMode: 'dynamic' };
        case 'interactive':
            return { enableMaestroP: true, maestroPMode: 'interactive' };
        case 'dynamic':
            return { enableMaestroP: true, maestroPMode: 'dynamic' };
    }
}
/** A day: the idle cap handed to maestro-p when Auto Run's own watchdog is off. */
const AUTO_RUN_UNWATCHED_MAX_WAIT_SECONDS = 24 * 60 * 60;
/**
 * maestro-p's `--max-wait` for an Auto Run task that runs through the TUI.
 *
 * maestro-p kills a turn after 300s with no transcript output, which is right
 * for a chat turn and wrong for Auto Run: a task that runs a ten-minute test
 * suite writes nothing while it waits. Auto Run already supervises its tasks
 * with an inactivity watchdog (default four hours), so maestro-p gets that
 * budget, then the wall-clock cap, then a day when both are switched off.
 */
function autoRunMaestroPMaxWaitSeconds(settings) {
    // An unset value means the documented default (the CLI reads the raw file,
    // where a setting never changed is simply absent); 0 means switched off.
    const minutes = (value, key) => {
        const raw = value === undefined ? settingsMetadataAutomation_1.AUTOMATION_SETTINGS_METADATA[key]?.default : value;
        return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0;
    };
    const inactivity = minutes(settings.autoRunInactivityTimeoutMin, 'autoRunInactivityTimeoutMin');
    if (inactivity > 0)
        return Math.ceil(inactivity * 60);
    const maxDuration = minutes(settings.autoRunMaxTaskDurationMin, 'autoRunMaxTaskDurationMin');
    if (maxDuration > 0)
        return Math.ceil(maxDuration * 60);
    return AUTO_RUN_UNWATCHED_MAX_WAIT_SECONDS;
}
