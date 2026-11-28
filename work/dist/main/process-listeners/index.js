"use strict";
/**
 * Process event listeners module.
 * Handles all events emitted by ProcessManager and routes them appropriately.
 *
 * This module extracts the setupProcessListeners() logic from main/index.ts
 * into smaller, focused modules for better maintainability.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.setupProcessListeners = setupProcessListeners;
// Import individual listener setup functions
const forwarding_listeners_1 = require("./forwarding-listeners");
const data_listener_1 = require("./data-listener");
const group_chat_liveness_listener_1 = require("./group-chat-liveness-listener");
const usage_listener_1 = require("./usage-listener");
const session_id_listener_1 = require("./session-id-listener");
const error_listener_1 = require("./error-listener");
const exit_listener_1 = require("./exit-listener");
const plugin_event_listener_1 = require("./plugin-event-listener");
const dispatch_callback_listener_1 = require("./dispatch-callback-listener");
/**
 * Sets up all process event listeners.
 * This is the main entry point that orchestrates all listener modules.
 *
 * @param processManager - The ProcessManager instance to attach listeners to
 * @param deps - Dependencies for the listeners
 */
function setupProcessListeners(processManager, deps) {
    // Simple forwarding listeners (slash-commands, thinking-chunk, tool-execution, stderr, command-exit)
    (0, forwarding_listeners_1.setupForwardingListeners)(processManager, deps);
    // Data output listener (with group chat buffering and web broadcast)
    const { flushPendingData } = (0, data_listener_1.setupDataListener)(processManager, deps);
    // Re-arms the Group Chat router's per-turn silence budgets on any proof of life.
    (0, group_chat_liveness_listener_1.setupGroupChatLivenessListener)(processManager);
    // Usage statistics listener (with group chat participant/moderator updates)
    (0, usage_listener_1.setupUsageListener)(processManager, deps);
    // Session ID listener (with group chat participant/moderator storage)
    (0, session_id_listener_1.setupSessionIdListener)(processManager, deps);
    // Agent error listener. Releases the data listener's coalesced output ahead
    // of each error it forwards, so an error never reaches the renderer before
    // the text it ends.
    (0, error_listener_1.setupErrorListener)(processManager, deps, flushPendingData);
    // Exit listener (with group chat routing, recovery, and synthesis)
    (0, exit_listener_1.setupExitListener)(processManager, deps);
    // Plugin event-bus bridge: forwards metadata-only lifecycle events to plugins
    // that hold events:subscribe (no-op when the plugin bus is not wired).
    (0, plugin_event_listener_1.setupPluginEventListener)(processManager, deps);
    // dispatch --notify-on-complete: arm on the dispatched process's spawn, fire
    // on its exit (no-op when no callbacks are armed).
    (0, dispatch_callback_listener_1.setupDispatchCallbackListener)(processManager);
}
