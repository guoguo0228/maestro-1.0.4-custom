"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.forwardPluginHostViewToRenderer = forwardPluginHostViewToRenderer;
/**
 * Delivers an authorized host-view mutation to Concerto's renderer channels.
 * A Cadenza close reaches both the HUD and in-app renderer: the latter may
 * retain a fallback card that was opened before a HUD existed.
 */
function forwardPluginHostViewToRenderer(mutation, deps) {
    let body;
    if (mutation.kind === 'upsert') {
        try {
            body = JSON.stringify(mutation.blocks);
        }
        catch {
            return false;
        }
    }
    if (mutation.view.surface === 'movement') {
        const payload = mutation.kind === 'upsert'
            ? {
                op: 'add',
                id: mutation.view.id,
                title: mutation.view.title,
                body,
                sourcePlugin: deps.sourcePlugin,
            }
            : { op: 'remove', id: mutation.view.id };
        deps.sendToMain('remote:movement', payload);
        return true;
    }
    const payload = mutation.kind === 'upsert'
        ? {
            op: 'open',
            id: mutation.view.id,
            viewType: 'view',
            title: mutation.view.title,
            body,
            sourcePlugin: deps.sourcePlugin,
        }
        : { op: 'close', id: mutation.view.id };
    if (mutation.kind === 'remove') {
        deps.deliverCadenzaToExistingHud(payload);
        deps.sendToMain('remote:cadenza', payload);
        return true;
    }
    if (deps.isCadenzaEnabled && deps.deliverCadenza(payload))
        return true;
    deps.sendToMain('remote:cadenza', payload);
    return true;
}
