"use strict";
/**
 * Movement domain WebSocket message handlers.
 *
 * Extracted from WebSocketMessageHandler.ts. Handles: movement, get_movement_state,
 * get_movement_designer_inspection, interact_movement_designer.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleMovement = handleMovement;
exports.handleGetMovementState = handleGetMovementState;
exports.handleGetMovementDesignerInspection = handleGetMovementDesignerInspection;
exports.handleInteractMovementDesigner = handleInteractMovementDesigner;
const movement_types_1 = require("../../../../shared/movement-types");
/**
 * Handle movement - begin/add/update/move/remove/clear an item on the agent-driven
 * movement. Validates op + id, then hands a typed payload to the renderer via
 * the movementView callback (the `remote:movement` channel).
 */
function handleMovement(ctx, client, message) {
    const op = typeof message.op === 'string' ? message.op : undefined;
    const rawId = typeof message.id === 'string' ? message.id : '';
    const id = rawId.trim();
    const sendResult = (success, error) => {
        ctx.send(client, { type: 'movement_result', success, error, requestId: message.requestId });
    };
    if (!op || !movement_types_1.MOVEMENT_OPS.includes(op)) {
        sendResult(false, `Invalid or missing op. Must be one of: ${movement_types_1.MOVEMENT_OPS.join(', ')}`);
        return;
    }
    if (op !== 'clear' && !id) {
        sendResult(false, `Missing movement item id for op '${op}'`);
        return;
    }
    if (op !== 'clear' && rawId !== id) {
        sendResult(false, 'Movement item id must not contain surrounding whitespace');
        return;
    }
    let viewType;
    const rawViewType = typeof message.viewType === 'string' ? message.viewType : undefined;
    if (rawViewType !== undefined) {
        if (!movement_types_1.MOVEMENT_VIEW_TYPES.includes(rawViewType)) {
            sendResult(false, `Invalid viewType: ${rawViewType}. Must be one of: ${movement_types_1.MOVEMENT_VIEW_TYPES.join(', ')}`);
            return;
        }
        viewType = rawViewType;
    }
    const body = typeof message.body === 'string' ? message.body : undefined;
    if ((op === 'add' || op === 'update') && viewType === 'html' && body === undefined) {
        sendResult(false, `Movement ${op} requires HTML content when viewType is 'html'`);
        return;
    }
    const title = typeof message.title === 'string' ? message.title.trim() : '';
    if (op === 'begin') {
        if (!title) {
            sendResult(false, 'Movement begin requires a non-empty title');
            return;
        }
        if (body !== undefined) {
            sendResult(false, 'Movement begin uses a host-rendered shell and does not accept content');
            return;
        }
        viewType = 'html';
    }
    let phase;
    let step;
    let steps;
    let notes;
    if (op === 'progress') {
        const rawPhase = typeof message.phase === 'string' ? message.phase : '';
        if (!movement_types_1.CONCERTO_CREATION_PHASES.includes(rawPhase)) {
            sendResult(false, `Invalid or missing phase. Must be one of: ${movement_types_1.CONCERTO_CREATION_PHASES.join(', ')}`);
            return;
        }
        if (!title) {
            sendResult(false, 'Movement progress requires a non-empty title');
            return;
        }
        phase = rawPhase;
        if (message.notes !== undefined) {
            if (!Array.isArray(message.notes) || message.notes.length === 0) {
                sendResult(false, 'Invalid notes: expected a non-empty array');
                return;
            }
            notes = [];
            for (const [index, rawNote] of message.notes.entries()) {
                if (!rawNote || typeof rawNote !== 'object') {
                    sendResult(false, `Invalid note ${index + 1}: expected an object`);
                    return;
                }
                const note = rawNote;
                if (!movement_types_1.CONCERTO_PROGRESS_NOTE_VALUES.includes(note.value)) {
                    sendResult(false, `Invalid note ${index + 1}: unsupported value`);
                    return;
                }
                const invalidModifier = ['dotted', 'triad', 'tie'].find((modifier) => note[modifier] !== undefined && typeof note[modifier] !== 'boolean');
                if (invalidModifier) {
                    sendResult(false, `Invalid note ${index + 1}: ${invalidModifier} must be boolean`);
                    return;
                }
                notes.push({
                    value: note.value,
                    ...(note.dotted === true && { dotted: true }),
                    ...(note.triad === true && { triad: true }),
                    ...(note.tie === true && { tie: true }),
                });
            }
            if (notes.at(-1)?.tie) {
                sendResult(false, 'Invalid notes: the final note cannot tie forward');
                return;
            }
        }
        steps = message.steps === undefined ? (notes?.length ?? 1) : Number(message.steps);
        step = message.step === undefined ? 1 : Number(message.step);
        if (!Number.isInteger(steps) || steps < 1 || steps > movement_types_1.CONCERTO_PROGRESS_MAX_STEPS) {
            sendResult(false, `Invalid steps: must be an integer from 1 through ${movement_types_1.CONCERTO_PROGRESS_MAX_STEPS}`);
            return;
        }
        if (!Number.isInteger(step) || step < 1 || step > steps) {
            sendResult(false, `Invalid step: must be an integer from 1 through steps (${steps})`);
            return;
        }
        if (notes && notes.length !== steps) {
            sendResult(false, `Invalid notes: expected exactly ${steps} entries`);
            return;
        }
    }
    // Finite-only: JSON can smuggle Infinity (1e400) or NaN through `typeof
    // v === 'number'`, which would become invalid CSS geometry downstream.
    const num = (v) => typeof v === 'number' && Number.isFinite(v) ? v : undefined;
    const badGeometry = ['x', 'y', 'width', 'height'].find((k) => message[k] !== undefined && num(message[k]) === undefined);
    if (badGeometry) {
        sendResult(false, `Invalid ${badGeometry}: must be a finite number`);
        return;
    }
    const payload = {
        op,
        id: id || undefined,
        viewType,
        x: num(message.x),
        y: num(message.y),
        width: num(message.width),
        height: num(message.height),
        title: title || undefined,
        body,
        phase,
        step,
        steps,
        notes,
    };
    if (!ctx.callbacks.movementView) {
        sendResult(false, 'Movement not configured');
        return;
    }
    ctx.callbacks
        .movementView(payload)
        .then((success) => sendResult(success, success ? undefined : 'Failed to update movement'))
        .catch((error) => sendResult(false, `Failed to update movement: ${error.message}`));
}
/**
 * Handle get_movement_state - return the current movement snapshot (items + size)
 * so an agent can compose around what's already placed.
 */
function handleGetMovementState(ctx, client, message) {
    const sendResult = (snapshot, error) => {
        ctx.send(client, {
            type: 'movement_state_result',
            success: !error,
            snapshot,
            error,
            requestId: message.requestId,
        });
    };
    if (!ctx.callbacks.getMovementState) {
        sendResult(null, 'Movement not configured');
        return;
    }
    ctx.callbacks
        .getMovementState()
        // A null snapshot means the read did NOT happen (flag off, renderer gone,
        // or timeout) - report failure so callers can retry instead of composing
        // against a false empty 0x0 layout.
        .then((snapshot) => snapshot
        ? sendResult(snapshot)
        : sendResult(null, 'Movement state unavailable (Concerto off or renderer not responding)'))
        .catch((error) => sendResult(null, `Failed to read movement state: ${error.message}`));
}
/** Capture a live HTML Movement and return its diagnostics to the CLI. */
function handleGetMovementDesignerInspection(ctx, client, message) {
    const rawId = typeof message.id === 'string' ? message.id : '';
    const id = rawId.trim();
    const sendResult = (inspection, error) => {
        ctx.send(client, {
            type: 'movement_designer_inspection_result',
            success: !error,
            inspection,
            error,
            requestId: message.requestId,
        });
    };
    if (!id) {
        sendResult(null, 'Missing movement item id');
        return;
    }
    if (rawId !== id) {
        sendResult(null, 'Movement item id must not contain surrounding whitespace');
        return;
    }
    if (!ctx.callbacks.getMovementDesignerInspection) {
        sendResult(null, 'Movement designer inspection is not configured');
        return;
    }
    ctx.callbacks
        .getMovementDesignerInspection(id)
        .then((inspection) => inspection
        ? sendResult(inspection)
        : sendResult(null, `HTML Movement '${id}' is not visible or did not load`))
        .catch((error) => sendResult(null, `Failed to inspect Movement: ${error.message}`));
}
/** Perform a click or text entry inside the sandboxed HTML Movement. */
function handleInteractMovementDesigner(ctx, client, message) {
    const rawId = typeof message.id === 'string' ? message.id : '';
    const id = rawId.trim();
    const rawAction = message.action;
    const selector = typeof rawAction?.selector === 'string' ? rawAction.selector.trim() : '';
    const kind = rawAction?.kind;
    const sendResult = (result) => {
        ctx.send(client, {
            type: 'movement_designer_interaction_result',
            success: result.ok,
            result,
            error: result.ok ? undefined : result.message,
            requestId: message.requestId,
        });
    };
    if (!id || !selector || (kind !== 'click' && kind !== 'type')) {
        sendResult({
            ok: false,
            action: kind === 'type' ? 'type' : 'click',
            selector,
            message: 'Interaction requires an id, a CSS selector, and click or type action',
        });
        return;
    }
    if (rawId !== id) {
        sendResult({
            ok: false,
            action: kind,
            selector,
            message: 'Movement item id must not contain surrounding whitespace',
        });
        return;
    }
    if (selector.length > 2048) {
        sendResult({
            ok: false,
            action: kind,
            selector,
            message: 'CSS selector is too long',
        });
        return;
    }
    const value = typeof rawAction?.value === 'string' ? rawAction.value : '';
    if (kind === 'type' && value.length > 100000) {
        sendResult({ ok: false, action: kind, selector, message: 'Input value is too long' });
        return;
    }
    const action = kind === 'click' ? { kind, selector } : { kind, selector, value };
    if (!ctx.callbacks.interactMovementDesigner) {
        sendResult({
            ok: false,
            action: action.kind,
            selector,
            message: 'Movement designer interaction is not configured',
        });
        return;
    }
    ctx.callbacks
        .interactMovementDesigner(id, action)
        .then(sendResult)
        .catch((error) => sendResult({
        ok: false,
        action: action.kind,
        selector,
        message: `Failed to interact with Movement: ${error.message}`,
    }));
}
