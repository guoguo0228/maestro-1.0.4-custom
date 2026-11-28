"use strict";
/**
 * Wire shape for the `snooze_command` message - the CLI half of the snooze UI.
 *
 * Snoozing parks a tab out of the tab bar until a chosen moment, and every one
 * of its verbs (park, list, wake, dismiss, reschedule, history) is reachable by
 * clicking. This module is what makes the same six reachable from
 * `maestro-cli snooze`, and it lives in `shared/` because all three processes
 * need it: the CLI builds the request, the main process validates it on the way
 * through, and the renderer - which owns the authoritative snooze state -
 * answers it.
 *
 * One message with an `action` rather than six messages: the six differ only in
 * which id they name and which fields they carry, and six parallel callbacks,
 * IPC channels and renderer handlers would be six chances for one of them to
 * drift from the click path it mirrors.
 *
 * Deliberately NOT here: parsing the `<when>` expression. That is
 * {@link parseSnoozeInput} in `shared/snooze.ts`, resolved by the CLI against
 * its own clock so a bad phrase fails before a round trip and so the resolved
 * instant on the wire is unambiguous.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SNOOZE_COMMAND_ACTIONS = void 0;
exports.isSnoozeCommandAction = isSnoozeCommandAction;
exports.normalizeSnoozeCommandResult = normalizeSnoozeCommandResult;
exports.parseSnoozeCommandRequest = parseSnoozeCommandRequest;
/** The verbs a snooze command can carry. */
exports.SNOOZE_COMMAND_ACTIONS = [
    'list',
    'snooze',
    'wake',
    'dismiss',
    'reschedule',
    'history',
];
/** Narrow an unknown value to a snooze action. */
function isSnoozeCommandAction(value) {
    return typeof value === 'string' && exports.SNOOZE_COMMAND_ACTIONS.includes(value);
}
/**
 * Narrow whatever the renderer sent back to a result.
 *
 * The reply crosses an IPC boundary from a process that can be a different
 * build (a browser client left open across an update), so a malformed answer
 * has to become a failed command rather than a `success: undefined` the CLI
 * reads as truthy-ish and reports as done.
 */
function normalizeSnoozeCommandResult(raw) {
    if (!raw || typeof raw !== 'object') {
        return { success: false, error: 'Invalid snooze response' };
    }
    const candidate = raw;
    if (candidate.success !== true) {
        return {
            success: false,
            error: typeof candidate.error === 'string' ? candidate.error : 'Snooze command failed',
        };
    }
    return {
        success: true,
        ...(candidate.snooze ? { snooze: candidate.snooze } : {}),
        ...(Array.isArray(candidate.snoozes) ? { snoozes: candidate.snoozes } : {}),
        ...(Array.isArray(candidate.history) ? { history: candidate.history } : {}),
        ...(typeof candidate.tabId === 'string' ? { tabId: candidate.tabId } : {}),
        ...(candidate.wasDuplicate === true ? { wasDuplicate: true } : {}),
    };
}
/**
 * Validate a raw `snooze_command` message.
 *
 * Runs in the main process, between a CLI that can be any version and a
 * renderer that must never be handed a half-formed request: a `snooze` with no
 * `wakeAt` would park a tab with a wake instant of `NaN`, which never comes
 * due and never appears overdue, so the tab would simply be gone.
 *
 * @returns The validated request, or a message naming what is missing.
 */
function parseSnoozeCommandRequest(message) {
    const action = message.action;
    if (!isSnoozeCommandAction(action)) {
        return {
            ok: false,
            error: `Invalid or missing snooze action. Must be one of: ${exports.SNOOZE_COMMAND_ACTIONS.join(', ')}`,
        };
    }
    const sessionId = typeof message.sessionId === 'string' ? message.sessionId.trim() : '';
    const targetId = typeof message.targetId === 'string' ? message.targetId.trim() : '';
    if (action !== 'list' && action !== 'history') {
        if (!sessionId)
            return { ok: false, error: `snooze ${action} requires a sessionId` };
        if (!targetId) {
            return {
                ok: false,
                error: action === 'snooze'
                    ? 'snooze requires the id of the tab or group to park'
                    : `snooze ${action} requires a snooze id`,
            };
        }
    }
    let wakeAt;
    if (action === 'snooze' || action === 'reschedule') {
        const raw = message.wakeAt;
        if (typeof raw !== 'number' || !Number.isFinite(raw)) {
            return { ok: false, error: `snooze ${action} requires a numeric wakeAt (ms epoch)` };
        }
        wakeAt = Math.floor(raw);
    }
    let limit;
    if (typeof message.limit === 'number' && Number.isFinite(message.limit) && message.limit >= 0) {
        limit = Math.floor(message.limit);
    }
    return {
        ok: true,
        request: {
            action,
            ...(sessionId ? { sessionId } : {}),
            ...(targetId ? { targetId } : {}),
            ...(wakeAt !== undefined ? { wakeAt } : {}),
            // Empty string is meaningful on reschedule (it clears the field), so
            // only a genuinely absent field is dropped.
            ...(typeof message.note === 'string' ? { note: message.note } : {}),
            ...(typeof message.wakePrompt === 'string' ? { wakePrompt: message.wakePrompt } : {}),
            ...(limit !== undefined ? { limit } : {}),
            // Opt-in only: a literal `true`. See `readBackgroundField`.
            ...(message.background === true ? { background: true } : {}),
        },
    };
}
