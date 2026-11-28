"use strict";
/**
 * Main-process integration for the permission relay: connects the transport
 * (PermissionRelayServer + registry) to Electron - surfacing requests to the
 * renderer, cleaning up per-spawn bindings on process exit, and preparing the
 * CLI args injected at spawn time.
 *
 * Kept separate from PermissionRelayServer (which has no Electron dependency)
 * so the server stays unit-testable.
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
exports.PERMISSION_REQUEST_CHANNEL = void 0;
exports.initPermissionRelay = initPermissionRelay;
exports.resolvePermissionResponse = resolvePermissionResponse;
exports.cleanupSessionRelay = cleanupSessionRelay;
exports.preparePermissionRelayArgs = preparePermissionRelayArgs;
const fs = __importStar(require("fs"));
const logger_1 = require("../utils/logger");
const PermissionRelayServer_1 = require("./PermissionRelayServer");
const registry_1 = require("./registry");
const spawn_args_1 = require("./spawn-args");
const LOG_CONTEXT = '[PermissionRelay]';
/** IPC channel: main -> renderer, "please decide on this request". */
exports.PERMISSION_REQUEST_CHANNEL = 'process:permission-request';
/** Per-spawn token cleanups, keyed by the (compound) spawn session id. */
const sessionCleanups = new Map();
let initialized = false;
/**
 * Wire the relay into Electron. Idempotent. `getMainWindow` supplies the
 * window to forward requests to; `processManager` is the EventEmitter whose
 * `exit` event (sessionId, code) triggers per-spawn cleanup.
 */
function initPermissionRelay(getMainWindow, processManager) {
    if (initialized) {
        return;
    }
    initialized = true;
    PermissionRelayServer_1.permissionRelayServer.setOnRequest((request) => {
        const win = getMainWindow();
        if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
            // No window to prompt: deny so the agent gets a clear answer instead
            // of hanging until the timeout.
            (0, registry_1.resolvePending)(request.requestId, {
                behavior: 'deny',
                message: 'Maestro window unavailable to prompt for permission.',
            });
            return;
        }
        try {
            win.webContents.send(exports.PERMISSION_REQUEST_CHANNEL, request);
        }
        catch (e) {
            // The destroyed-window guard above covers the realistic case; this
            // catches a rare teardown race between the check and the send. Deny so
            // the awaiting bridge call unblocks instead of waiting on the timeout.
            logger_1.logger.warn('Failed to deliver permission request to renderer; denying', LOG_CONTEXT, {
                requestId: request.requestId,
                error: e instanceof Error ? e.message : String(e),
            });
            (0, registry_1.resolvePending)(request.requestId, {
                behavior: 'deny',
                message: 'Failed to deliver permission request to the Maestro window.',
            });
        }
    });
    // Best-effort per-spawn cleanup on process exit. Not fatal if the emitter
    // isn't ready yet: the registry auto-denies pending requests on timeout and
    // each new spawn clears its session's prior binding.
    if (processManager && typeof processManager.on === 'function') {
        processManager.on('exit', (sessionId) => {
            cleanupSessionRelay(sessionId);
        });
    }
}
/** Resolve a pending request with the user's decision (called from IPC). */
function resolvePermissionResponse(requestId, decision) {
    return (0, registry_1.resolvePending)(requestId, decision);
}
/** Clean up a spawn's relay binding (on process exit or re-spawn). */
function cleanupSessionRelay(sessionId) {
    const cleanup = sessionCleanups.get(sessionId);
    if (cleanup) {
        sessionCleanups.delete(sessionId);
        cleanup();
    }
}
/**
 * Prepare the relay CLI args for a claude-code standard-mode API spawn.
 * Ensures the socket is listening and registers a fresh per-spawn token
 * (cleaning up any prior token for the same session). Throws if the bridge
 * script can't be located - callers MUST fail loud rather than spawn without
 * the relay (which would abort on the first tool call).
 */
async function preparePermissionRelayArgs(params) {
    const bridgeScriptPath = (0, spawn_args_1.resolveBridgeScriptPath)();
    if (!bridgeScriptPath) {
        throw new Error('permission relay bridge script not found');
    }
    const socketPath = await PermissionRelayServer_1.permissionRelayServer.ensureStarted(params.userDataDir);
    // Replace any stale binding for this session before registering a new one.
    cleanupSessionRelay(params.sessionId);
    const { token, cleanup } = (0, registry_1.registerSpawn)({
        sessionId: params.sessionId,
        tabId: params.tabId,
    });
    const { args, configPath } = (0, spawn_args_1.buildRelayArgs)(params.execPath, bridgeScriptPath, socketPath, token, params.userDataDir);
    // Wrap the registry cleanup so process exit also deletes the temp MCP config.
    sessionCleanups.set(params.sessionId, () => {
        cleanup();
        try {
            fs.unlinkSync(configPath);
        }
        catch {
            // Already gone - fine.
        }
    });
    logger_1.logger.debug('Prepared permission relay for spawn', LOG_CONTEXT, {
        sessionId: params.sessionId,
        socketPath,
    });
    return args;
}
