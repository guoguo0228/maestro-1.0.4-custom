"use strict";
/**
 * Cadenza domain WebSocket message handlers.
 *
 * Extracted from WebSocketMessageHandler.ts. Handles: cadenza.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleCadenza = handleCadenza;
const cadenza_types_1 = require("../../../../shared/cadenza-types");
/**
 * Handle cadenza - open/update/close a small agent-driven cadenza view.
 * Validates the op/id/viewType/color, then hands a typed payload to the
 * renderer via the cadenzaView callback (the `remote:cadenza` channel).
 */
function handleCadenza(ctx, client, message) {
    const op = typeof message.op === 'string' ? message.op : undefined;
    const id = typeof message.id === 'string' ? message.id : '';
    const sendResult = (success, error) => {
        ctx.send(client, {
            type: 'cadenza_result',
            success,
            error,
            requestId: message.requestId,
        });
    };
    if (!op || !cadenza_types_1.CADENZA_OPS.includes(op)) {
        sendResult(false, `Invalid or missing op. Must be one of: ${cadenza_types_1.CADENZA_OPS.join(', ')}`);
        return;
    }
    if (!id) {
        sendResult(false, 'Missing cadenza id');
        return;
    }
    let viewType;
    const rawViewType = typeof message.viewType === 'string' ? message.viewType : undefined;
    if (rawViewType !== undefined) {
        if (!cadenza_types_1.CADENZA_VIEW_TYPES.includes(rawViewType)) {
            sendResult(false, `Invalid viewType: ${rawViewType}. Must be one of: ${cadenza_types_1.CADENZA_VIEW_TYPES.join(', ')}`);
            return;
        }
        viewType = rawViewType;
    }
    if (op === 'open' && !viewType) {
        sendResult(false, `op 'open' requires a viewType (${cadenza_types_1.CADENZA_VIEW_TYPES.join(' | ')})`);
        return;
    }
    let color;
    const rawColor = typeof message.color === 'string' ? message.color : undefined;
    if (rawColor !== undefined) {
        if (!cadenza_types_1.CADENZA_COLORS.includes(rawColor)) {
            sendResult(false, `Invalid color: ${rawColor}. Must be one of: ${cadenza_types_1.CADENZA_COLORS.join(', ')}`);
            return;
        }
        color = rawColor;
    }
    // Decision buttons: keep only well-formed { label, value } string pairs.
    const options = Array.isArray(message.options)
        ? message.options.filter((o) => !!o &&
            typeof o === 'object' &&
            typeof o.label === 'string' &&
            typeof o.value === 'string')
        : undefined;
    const payload = {
        op,
        id,
        viewType,
        title: typeof message.title === 'string' ? message.title : undefined,
        body: typeof message.body === 'string' ? message.body : undefined,
        path: typeof message.path === 'string' ? message.path : undefined,
        options: options && options.length > 0 ? options : undefined,
        color,
        sessionId: typeof message.sessionId === 'string' ? message.sessionId : undefined,
    };
    if (!ctx.callbacks.cadenzaView) {
        sendResult(false, 'Cadenza views not configured');
        return;
    }
    ctx.callbacks
        .cadenzaView(payload)
        .then((success) => sendResult(success, success ? undefined : 'Failed to update cadenza view'))
        .catch((error) => sendResult(false, `Failed to update cadenza view: ${error.message}`));
}
