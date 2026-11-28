"use strict";
/**
 * Feeds process spawn/exit into the dispatch-callback registry.
 *
 * Kept as its own listener rather than folded into exit-listener.ts because the
 * correlation is exact-match on composite ids the registry itself minted
 * (`{agentId}-ai-{tabId}`). Group-chat, batch, synopsis and terminal session ids
 * can never match a registered key, so this path needs none of the group-chat
 * containment machinery that makes exit-listener.ts load-bearing.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.setupDispatchCallbackListener = setupDispatchCallbackListener;
const dispatch_callbacks_1 = require("../dispatch-callbacks");
function setupDispatchCallbackListener(processManager) {
    processManager.on('spawn', (config) => {
        const sessionId = config?.sessionId;
        if (!sessionId)
            return;
        (0, dispatch_callbacks_1.getDispatchCallbackRegistry)()?.noteSpawn(sessionId);
    });
    processManager.on('exit', (sessionId, code) => {
        (0, dispatch_callbacks_1.getDispatchCallbackRegistry)()?.noteExit(sessionId, code ?? null);
    });
}
