"use strict";
/**
 * Store-file watcher for CLI-origin writes (F3 / ISC-3.1).
 *
 * Capture and the IPC handlers broadcast their own writes, but a CLI process
 * (`pianola orchestrate`, `send`, batch) writes the store files directly. When
 * the app is running, this watches the runs JSON and events JSONL and, on a
 * debounced change, re-reads and broadcasts so the dashboard reflects
 * CLI-origin writes too. Debounced so a burst of CLI writes is one refresh.
 *
 * Best-effort: a watch error is logged and swallowed; it never affects the app.
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.startAgentRunStoreWatcher = startAgentRunStoreWatcher;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const storage_1 = require("../../cli/services/storage");
const agent_run_store_1 = require("../../cli/services/agent-run-store");
const broadcast_1 = require("./broadcast");
const logger_1 = require("../utils/logger");
const RUNS_FILE = 'maestro-agent-runs.json';
const EVENTS_FILE = 'maestro-agent-run-events.jsonl';
const DEBOUNCE_MS = 150;
const LOG_CONTEXT = '[AgentRunStoreWatcher]';
function startAgentRunStoreWatcher() {
    const dir = (0, storage_1.getConfigDirectory)();
    let timer = null;
    let lastEventCount = safeEventCount();
    const flush = () => {
        timer = null;
        try {
            // Broadcast the most-recently-updated run so the renderer coalesces a
            // refresh; the hook debounces and re-lists, so one signal is enough.
            const runs = (0, agent_run_store_1.readAgentRuns)();
            if (runs.length > 0) {
                const newest = runs.reduce((a, b) => (a.updatedAt >= b.updatedAt ? a : b));
                (0, broadcast_1.broadcastRunUpdated)(newest);
            }
            const events = (0, agent_run_store_1.readAgentRunEvents)();
            if (events.length > lastEventCount) {
                for (const event of events.slice(lastEventCount))
                    (0, broadcast_1.broadcastEventAppended)(event);
            }
            lastEventCount = events.length;
        }
        catch (error) {
            logger_1.logger.warn('store watch flush failed', LOG_CONTEXT, { error: String(error) });
        }
    };
    const schedule = () => {
        if (timer)
            return;
        timer = setTimeout(flush, DEBOUNCE_MS);
    };
    const watchers = [];
    for (const file of [RUNS_FILE, EVENTS_FILE]) {
        try {
            const watcher = fs.watch(path.join(dir, file), schedule);
            watcher.on('error', (error) => logger_1.logger.warn('store watcher error', LOG_CONTEXT, { error: String(error) }));
            watchers.push(watcher);
        }
        catch (error) {
            // The file may not exist yet; the directory-level fallback below covers it.
            logger_1.logger.debug('store file watch skipped', LOG_CONTEXT, { file, error: String(error) });
        }
    }
    // Directory watch catches first-time file creation the per-file watch missed.
    try {
        const dirWatcher = fs.watch(dir, (_event, name) => {
            if (name === RUNS_FILE || name === EVENTS_FILE)
                schedule();
        });
        dirWatcher.on('error', () => undefined);
        watchers.push(dirWatcher);
    }
    catch (error) {
        logger_1.logger.debug('store dir watch skipped', LOG_CONTEXT, { error: String(error) });
    }
    logger_1.logger.info('AgentRun store watcher started', LOG_CONTEXT);
    return {
        stop: () => {
            clearTimeout(timer ?? undefined);
            for (const watcher of watchers) {
                try {
                    watcher.close();
                }
                catch {
                    // Already closed.
                }
            }
        },
    };
}
function safeEventCount() {
    try {
        return (0, agent_run_store_1.readAgentRunEvents)().length;
    }
    catch {
        return 0;
    }
}
