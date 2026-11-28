"use strict";
/**
 * Wire shape for the `auto_run_steering_command` message - the CLI half of the
 * Thought Stream's Steer Auto Run bar (`maestro-cli steer-auto-run`).
 *
 * Steering is three gestures in the panel: send a note for the next task, take
 * back one no task has read yet, and read what was said and what came back.
 * This module is what makes the same three reachable from the CLI, and it lives
 * in `shared/` because all three processes need it: the CLI builds the request,
 * the main process validates it on the way through, and the renderer - which
 * owns the notes - answers it.
 *
 * One message with an `action` rather than three, for the reason
 * `snoozeCommands.ts` gives: the verbs differ only in which fields they carry,
 * and three parallel callbacks, IPC channels and renderer handlers would be
 * three chances for one of them to drift from the click path it mirrors.
 *
 * The note itself, its length cap, and the block an agent reads are defined in
 * `autorunSteering.ts`. Nothing about them is restated here.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.STEERING_COMMAND_ACTIONS = void 0;
exports.isSteeringCommandAction = isSteeringCommandAction;
exports.normalizeSteeringCommandResult = normalizeSteeringCommandResult;
exports.parseSteeringCommandRequest = parseSteeringCommandRequest;
const autorunSteering_1 = require("./autorunSteering");
/** The verbs a steering command can carry. */
exports.STEERING_COMMAND_ACTIONS = ['send', 'list', 'cancel'];
/** Narrow an unknown value to a steering action. */
function isSteeringCommandAction(value) {
    return (typeof value === 'string' && exports.STEERING_COMMAND_ACTIONS.includes(value));
}
/**
 * Narrow whatever the renderer sent back to a result.
 *
 * The reply crosses an IPC boundary from a process that can be a different
 * build (a browser client left open across an update), so a malformed answer
 * has to become a failed command rather than a `success: undefined` the CLI
 * reports as done.
 */
function normalizeSteeringCommandResult(raw) {
    if (!raw || typeof raw !== 'object') {
        return { success: false, error: 'Invalid steering response' };
    }
    const candidate = raw;
    if (candidate.success !== true) {
        return {
            success: false,
            error: typeof candidate.error === 'string' ? candidate.error : 'Steering command failed',
        };
    }
    return {
        success: true,
        ...(candidate.note ? { note: candidate.note } : {}),
        ...(typeof candidate.steerable === 'boolean' ? { steerable: candidate.steerable } : {}),
        ...(Array.isArray(candidate.pending) ? { pending: candidate.pending } : {}),
        ...(Array.isArray(candidate.deliveries) ? { deliveries: candidate.deliveries } : {}),
    };
}
/**
 * Validate a raw `auto_run_steering_command` message.
 *
 * Runs in the main process, between a CLI that can be any version and a
 * renderer that must never be handed a half-formed request.
 *
 * An over-long note is REFUSED here rather than trimmed to fit. The panel can
 * cap as the operator types because they watch the box stop accepting text; a
 * caller on the far side of a socket sees nothing, and a note silently cut off
 * mid-sentence is an instruction the agent follows that nobody wrote.
 *
 * @returns The validated request, or a message naming what is missing.
 */
function parseSteeringCommandRequest(message) {
    const action = message.action;
    if (!isSteeringCommandAction(action)) {
        return {
            ok: false,
            error: `Invalid or missing steering action. Must be one of: ${exports.STEERING_COMMAND_ACTIONS.join(', ')}`,
        };
    }
    const sessionId = typeof message.sessionId === 'string' ? message.sessionId.trim() : '';
    if (!sessionId)
        return { ok: false, error: `steering ${action} requires a sessionId` };
    if (action === 'send') {
        const text = typeof message.text === 'string' ? message.text.trim() : '';
        if (!text)
            return { ok: false, error: 'A steering note needs some text' };
        if (text.length > autorunSteering_1.MAX_STEERING_NOTE_LENGTH) {
            return {
                ok: false,
                error: `Steering note is ${text.length} characters; the limit is ${autorunSteering_1.MAX_STEERING_NOTE_LENGTH}`,
            };
        }
        return {
            ok: true,
            request: {
                action,
                sessionId,
                text,
                // Opt-in only: a literal `true`. See `readBackgroundField`.
                ...(message.background === true ? { background: true } : {}),
            },
        };
    }
    if (action === 'cancel') {
        const noteId = typeof message.noteId === 'string' ? message.noteId.trim() : '';
        if (!noteId)
            return { ok: false, error: 'steering cancel requires a note id' };
        return { ok: true, request: { action, sessionId, noteId } };
    }
    return { ok: true, request: { action, sessionId } };
}
