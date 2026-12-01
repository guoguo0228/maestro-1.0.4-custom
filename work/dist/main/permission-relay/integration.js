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
exports.verifyAndAttachRelayProtection = verifyAndAttachRelayProtection;
const fs = __importStar(require("fs"));
const util = require("util");
const logger_1 = require("../utils/logger");
const PermissionRelayServer_1 = require("./PermissionRelayServer");
const registry_1 = require("./registry");
const spawn_args_1 = require("./spawn-args");
const { buildProtectionAuditFields } = require("../security/policy");
const LOG_CONTEXT = '[PermissionRelay]';
/** IPC channel: main -> renderer, "please decide on this request". */
exports.PERMISSION_REQUEST_CHANNEL = 'process:permission-request';
/** Per-spawn token cleanups, keyed by the (compound) spawn session id. */
const sessionCleanups = new Map();
/** Per-token immutable protectionContext bindings, keyed by the per-spawn relay token. */
const tokenProtectionBindings = new Map();
let initialized = false;

function clonePlain(value) {
    if (value === null || typeof value !== 'object') return value;
    return JSON.parse(JSON.stringify(value));
}

function deepFreeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.freeze(value);
        for (const prop of Object.values(value)) {
            deepFreeze(prop);
        }
    }
    return value;
}

function canonicalizeProtectionContext(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new TypeError('permission relay protectionContext must be a plain object');
    }
    if (raw.protectionLevel === 'none_blocked') {
        throw new TypeError('none_blocked protectionContext cannot bind a permission relay token');
    }
    if (raw.protectionLevel === 'provider_sandbox' && raw.filesystemBoundary === true) {
        throw new TypeError('provider_sandbox cannot claim filesystemBoundary: true');
    }
    const canonical = buildProtectionAuditFields(clonePlain(raw));
    if (canonical.protectionLevel === 'provider_sandbox' && canonical.filesystemBoundary !== false) {
        throw new TypeError('provider_sandbox must enforce filesystemBoundary: false');
    }
    return deepFreeze(canonical);
}

/**
 * Verify the incoming relay request's token binding and bind the token's canonical
 * `protectionContext` onto the forwarded request. Fails closed (`ok: false`) if the
 * token binding is missing when expected, tampered in the registry, mismatched with
 * request metadata/session/tab, or attempts to relax `filesystemBoundary` to `true`.
 * Legacy tokens prepared without `protectionContext` remain unbound (never fabricated).
 */
function verifyAndAttachRelayProtection(request, options = {}) {
    if (!request || typeof request !== 'object' || typeof request.requestId !== 'string' || !request.requestId) {
        return { ok: false, reason: 'Invalid permission relay request payload.' };
    }
    const token = request.token;
    if (typeof token !== 'string' || token.length === 0) {
        return { ok: false, reason: 'Missing permission relay token.' };
    }
    const localBinding = tokenProtectionBindings.get(token);
    const registryBinding = (0, registry_1.lookupBinding)(token);
    if (!localBinding || !registryBinding) {
        return { ok: false, reason: 'Unrecognized or expired permission relay token binding.' };
    }
    if (
        localBinding.sessionId !== request.sessionId ||
        localBinding.tabId !== request.tabId ||
        registryBinding.sessionId !== localBinding.sessionId ||
        registryBinding.tabId !== localBinding.tabId
    ) {
        return { ok: false, reason: 'Permission relay token session/tab mismatch.' };
    }

    if (!localBinding.protectionBound) {
        if (options.requireProtectionContext === true) {
            return { ok: false, reason: 'Permission relay token is missing a bound protectionContext.' };
        }
        if (registryBinding.protectionContext !== undefined) {
            return { ok: false, reason: 'Unexpected protectionContext injected onto unbound relay token.' };
        }
        if (
            request.protectionContext !== undefined ||
            request.protectionLevel !== undefined ||
            request.filesystemBoundary !== undefined ||
            request.providerAgentId !== undefined ||
            request.coverageScope !== undefined
        ) {
            return { ok: false, reason: 'Unbound permission relay token cannot claim protectionContext fields.' };
        }
        return { ok: true, request: { ...request }, protectionBound: false };
    }

    let boundCtx;
    try {
        boundCtx = canonicalizeProtectionContext(localBinding.protectionContext);
    }
    catch {
        return { ok: false, reason: 'Corrupted token-bound protectionContext.' };
    }
    if (
        registryBinding.protectionContext === undefined ||
        !util.isDeepStrictEqual(registryBinding.protectionContext, boundCtx)
    ) {
        return { ok: false, reason: 'Permission relay token protectionContext binding was tampered or dropped.' };
    }
    if (boundCtx.protectionLevel === 'provider_sandbox' && request.filesystemBoundary === true) {
        return { ok: false, reason: 'provider_sandbox request cannot relax filesystemBoundary to true.' };
    }
    if (request.protectionLevel !== undefined && request.protectionLevel !== boundCtx.protectionLevel) {
        return { ok: false, reason: 'Request protectionLevel does not match token binding.' };
    }
    if (
        Object.prototype.hasOwnProperty.call(boundCtx, 'providerAgentId') &&
        request.providerAgentId !== undefined &&
        request.providerAgentId !== boundCtx.providerAgentId
    ) {
        return { ok: false, reason: 'Request providerAgentId does not match token binding.' };
    }
    if (request.protectionContext !== undefined) {
        let reqCtx;
        try {
            reqCtx = canonicalizeProtectionContext(request.protectionContext);
        }
        catch {
            return { ok: false, reason: 'Invalid protectionContext on incoming relay request.' };
        }
        if (!util.isDeepStrictEqual(reqCtx, boundCtx)) {
            return { ok: false, reason: 'Incoming request protectionContext conflicts with token binding.' };
        }
    }

    const attached = clonePlain(boundCtx);
    return {
        ok: true,
        protectionBound: true,
        request: {
            ...request,
            ...attached,
            protectionContext: clonePlain(boundCtx),
        },
    };
}
function getRelayBridge(getMainWindow, processManager) {
    try {
        const { getSecurityRuntime } = require('../security/runtime');
        return getSecurityRuntime({
            ...(typeof getMainWindow === 'function' ? { getMainWindow } : {}),
            ...(processManager ? { getProcessManager: () => processManager } : {}),
            resolvePending: registry_1.resolvePending,
        }).securityRelayBridge;
    }
    catch {
        return null;
    }
}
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
        const verified = verifyAndAttachRelayProtection(request);
        if (!verified.ok) {
            logger_1.logger.warn('Rejected permission relay request due to invalid/missing protection binding', LOG_CONTEXT, {
                requestId: request?.requestId,
                reason: verified.reason,
            });
            if (request?.requestId) {
                (0, registry_1.resolvePending)(request.requestId, {
                    behavior: 'deny',
                    message: verified.reason || 'Permission relay token protection binding failed.',
                });
            }
            return;
        }
        const verifiedRequest = verified.request;
        const bridge = getRelayBridge(getMainWindow, processManager);
        if (bridge && typeof bridge.handleRelayRequest === 'function') {
            void bridge.handleRelayRequest(verifiedRequest).catch((err) => {
                logger_1.logger.warn('Security relay bridge failed; denying request', LOG_CONTEXT, {
                    requestId: verifiedRequest?.requestId,
                    error: err instanceof Error ? err.message : String(err),
                });
                (0, registry_1.resolvePending)(verifiedRequest.requestId, {
                    behavior: 'deny',
                    message: 'Security policy evaluation failed.',
                });
            });
            return;
        }
        const win = getMainWindow();
        if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
            // No window to prompt: deny so the agent gets a clear answer instead
            // of hanging until the timeout.
            (0, registry_1.resolvePending)(verifiedRequest.requestId, {
                behavior: 'deny',
                message: 'Maestro window unavailable to prompt for permission.',
            });
            return;
        }
        try {
            win.webContents.send(exports.PERMISSION_REQUEST_CHANNEL, verifiedRequest);
        }
        catch (e) {
            // The destroyed-window guard above covers the realistic case; this
            // catches a rare teardown race between the check and the send. Deny so
            // the awaiting bridge call unblocks instead of waiting on the timeout.
            logger_1.logger.warn('Failed to deliver permission request to renderer; denying', LOG_CONTEXT, {
                requestId: verifiedRequest.requestId,
                error: e instanceof Error ? e.message : String(e),
            });
            (0, registry_1.resolvePending)(verifiedRequest.requestId, {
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
    const bridge = getRelayBridge();
    if (bridge && typeof bridge.handlePermissionRespond === 'function') {
        return bridge.handlePermissionRespond(requestId, decision);
    }
    return (0, registry_1.resolvePending)(requestId, decision);
}
/** Clean up a spawn's relay binding (on process exit or re-spawn). */
function cleanupSessionRelay(sessionId) {
    const cleanup = sessionCleanups.get(sessionId);
    if (cleanup) {
        sessionCleanups.delete(sessionId);
        cleanup();
    }
    const bridge = getRelayBridge();
    if (bridge && typeof bridge.cleanupSession === 'function') {
        bridge.cleanupSession(sessionId);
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
    const hasProtectionProp = Boolean(params && Object.prototype.hasOwnProperty.call(params, 'protectionContext') && params.protectionContext !== undefined);
    const boundProtectionContext = hasProtectionProp
        ? canonicalizeProtectionContext(params.protectionContext)
        : null;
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
        ...(boundProtectionContext ? { protectionContext: clonePlain(boundProtectionContext) } : {}),
    });
    tokenProtectionBindings.set(token, {
        sessionId: params.sessionId,
        tabId: params.tabId,
        protectionBound: Boolean(boundProtectionContext),
        protectionContext: boundProtectionContext,
    });
    const { args, configPath } = (0, spawn_args_1.buildRelayArgs)(params.execPath, bridgeScriptPath, socketPath, token, params.userDataDir);
    // Wrap the registry cleanup so process exit also deletes the temp MCP config.
    sessionCleanups.set(params.sessionId, () => {
        tokenProtectionBindings.delete(token);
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
        protectionBound: Boolean(boundProtectionContext),
        ...(boundProtectionContext ? { protectionLevel: boundProtectionContext.protectionLevel } : {}),
    });
    if (boundProtectionContext) {
        return {
            args,
            protectionContext: clonePlain(boundProtectionContext),
        };
    }
    return args;
}
