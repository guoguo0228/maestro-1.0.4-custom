"use strict";
/**
 * AgentRun live-push broadcaster (F3).
 *
 * A single main-process sink that fans every store write out to the renderer
 * (`agentRun:updated` / `agentRun:eventAppended`) and to web clients. The
 * capture service, the IPC handlers, and the CLI-origin store watcher all call
 * these after a write so the dashboard reflects changes without a manual
 * refresh (ISC-3.1, ISC-3.8).
 *
 * The concrete transport is injected once at startup via `setAgentRunSink` so
 * this module stays decoupled from the BrowserWindow / web-server lifetimes and
 * degrades to a no-op before the window exists or after it is gone.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.setAgentRunSink = setAgentRunSink;
exports.broadcastRunUpdated = broadcastRunUpdated;
exports.broadcastEventAppended = broadcastEventAppended;
let sink;
function setAgentRunSink(next) {
    sink = next;
}
function broadcastRunUpdated(run) {
    try {
        sink?.runUpdated(run);
    }
    catch {
        // The renderer/web transport may be tearing down; a push failure must
        // never propagate into a store write path.
    }
}
function broadcastEventAppended(event) {
    try {
        sink?.eventAppended(event);
    }
    catch {
        // See broadcastRunUpdated.
    }
}
