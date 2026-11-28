"use strict";
/**
 * Plugin sandbox host (main process).
 *
 * Forks one Electron utilityProcess per running tier-1 plugin (process + crash
 * isolation), ships the plugin's entry code into the confined child, and is the
 * ONLY path the child can affect the host: every HostRequest is authorized by
 * the permission broker (default deny) before an injected handler executes it.
 *
 * The host treats the child as hostile: it validates the method and request
 * shape, caps message size, and never evaluates anything the child sends. A
 * crashed or misbehaving child is isolated to itself; stop()/stopAll() tear
 * children down (graceful shutdown message, then hard kill after a grace).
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
exports.PluginSandboxHost = void 0;
const electron_1 = require("electron");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const logger_1 = require("../utils/logger");
const rpc_protocol_1 = require("../../shared/plugins/rpc-protocol");
/** Hard cap on a single RPC message to bound memory from a hostile child. */
const MAX_MESSAGE_BYTES = 1000000;
/** Grace period between a graceful shutdown message and a hard kill. */
const SHUTDOWN_GRACE_MS = 2000;
/** Max concurrent in-flight host calls per plugin (backpressure). */
const MAX_IN_FLIGHT = 32;
/** Sliding-window rate limit: max requests per window per plugin. */
const RATE_WINDOW_MS = 1000;
const RATE_MAX_PER_WINDOW = 200;
/** Bounded ring-buffer size for per-plugin recent log lines (observability). */
const ACTIVITY_LOG_LIMIT = 50;
/** How long the host waits for a child's `toolResult` before rejecting. */
const TOOL_INVOKE_TIMEOUT_MS = 30000;
/** Max concurrent in-flight tool invocations per plugin (bounds the pending map
 *  against a stuck/hostile child that never replies). */
const MAX_PENDING_TOOLS = 64;
/** Project a mutable accumulator into a serializable read-only snapshot. */
function toActivitySnapshot(a) {
    return {
        totalCalls: a.totalCalls,
        inFlight: a.inFlight,
        peakInFlight: a.peakInFlight,
        lastActivity: a.lastActivity,
        crashCount: a.crashCount,
        recentLogs: a.recentLogs.map((l) => ({ ...l })),
    };
}
class PluginSandboxHost {
    constructor(deps) {
        this.deps = deps;
        this.running = new Map();
        /** Per-plugin observability, keyed by plugin id. Separate from `running` so
         *  it survives a crashed child (crash counts must persist). */
        this.activity = new Map();
    }
    isRunning(pluginId) {
        return this.running.has(pluginId);
    }
    runningIds() {
        return [...this.running.keys()];
    }
    getActivity(pluginId) {
        if (typeof pluginId === 'string') {
            const a = this.activity.get(pluginId);
            return a ? toActivitySnapshot(a) : undefined;
        }
        const out = {};
        for (const [id, a] of this.activity)
            out[id] = toActivitySnapshot(a);
        return out;
    }
    /** Get-or-create the observability accumulator for a plugin. */
    activityFor(pluginId) {
        let a = this.activity.get(pluginId);
        if (!a) {
            a = {
                totalCalls: 0,
                inFlight: 0,
                peakInFlight: 0,
                lastActivity: Date.now(),
                crashCount: 0,
                recentLogs: [],
            };
            this.activity.set(pluginId, a);
        }
        return a;
    }
    /** Append a log line to a plugin's bounded ring buffer and bump activity. */
    recordLog(pluginId, level, message) {
        const a = this.activityFor(pluginId);
        const now = Date.now();
        a.recentLogs.push({ level, message, at: now });
        if (a.recentLogs.length > ACTIVITY_LOG_LIMIT)
            a.recentLogs.shift();
        a.lastActivity = now;
    }
    /**
     * Start a plugin: read its entry code from disk and fork the confined sandbox
     * child with that code. No-op if already running. Throws if the entry file
     * cannot be read (caller decides how to surface it).
     */
    start(pluginId, pluginDir, entryRelPath) {
        if (this.running.has(pluginId))
            return;
        // Resolve and confine the entry path inside the plugin dir (defense in
        // depth; the manifest validator already rejects traversal).
        const resolvedDir = path.resolve(pluginDir);
        const entryAbs = path.resolve(resolvedDir, entryRelPath);
        if (entryAbs !== resolvedDir && !entryAbs.startsWith(resolvedDir + path.sep)) {
            throw new Error(`entry path escapes plugin directory: ${entryRelPath}`);
        }
        const entryCode = fs.readFileSync(entryAbs, 'utf-8');
        const sandboxModule = path.join(__dirname, 'plugin-sandbox-entry.js');
        const proc = electron_1.utilityProcess.fork(sandboxModule, [], {
            serviceName: `maestro-plugin-${pluginId}`,
            // No extra env: the child should not inherit Maestro secrets.
            env: {},
        });
        const record = {
            proc,
            inFlight: 0,
            windowStart: Date.now(),
            windowCount: 0,
            pendingTools: new Map(),
            nextToolId: 1,
        };
        this.running.set(pluginId, record);
        // Ensure an observability record exists so a freshly started plugin shows
        // up in getActivity() even before it makes its first host call.
        this.activityFor(pluginId).lastActivity = Date.now();
        proc.on('message', (data) => {
            void this.handleChildMessage(pluginId, proc, data);
        });
        proc.on('exit', (code) => {
            const existing = this.running.get(pluginId);
            if (existing?.shutdownTimer)
                clearTimeout(existing.shutdownTimer);
            // Fail every outstanding tool round-trip: the child that owed a reply
            // is gone, so the awaiting caller must reject rather than hang.
            if (existing)
                this.rejectPendingTools(existing, 'plugin exited before returning a tool result');
            this.running.delete(pluginId);
            const act = this.activity.get(pluginId);
            if (act)
                act.inFlight = 0;
            if (code !== 0) {
                if (act)
                    act.crashCount += 1;
                logger_1.logger.warn(`[Plugins] sandbox "${pluginId}" exited with code ${code}`, '[Plugins]');
                this.deps.onCrash?.(pluginId, code);
            }
        });
        proc.postMessage({ kind: 'init', pluginId, entryCode });
    }
    /**
     * Dispatch a command into a running plugin's sandbox. The local command id
     * (the part after `<pluginId>/`) is sent; the plugin's registered handler
     * runs. No-op (returns false) if the plugin is not running.
     */
    invokeCommand(pluginId, commandId, args) {
        const record = this.running.get(pluginId);
        if (!record)
            return false;
        // Cap the host->child payload the same way HostRequest params are bounded:
        // a non-serializable or oversized args object is dropped, never posted.
        let serialized;
        try {
            serialized = JSON.stringify(args ?? null);
        }
        catch {
            return false;
        }
        if (serialized.length > MAX_MESSAGE_BYTES)
            return false;
        try {
            record.proc.postMessage({ kind: 'invokeCommand', commandId, args });
            return true;
        }
        catch {
            return false;
        }
    }
    /**
     * Invoke a tool in a running plugin's sandbox and await its result. Unlike
     * {@link invokeCommand} (fire-and-forget), this is a brokered request/response
     * round-trip: a correlation id is assigned, an `invokeTool` control message is
     * posted to the child, and the returned promise settles when the matching
     * `toolResult` arrives (resolve `result` / reject `error`). Rejects if the
     * plugin is not running, the args cannot be serialized or exceed the size cap,
     * too many tool calls are already in flight, the round-trip exceeds
     * {@link TOOL_INVOKE_TIMEOUT_MS}, or the child exits before replying.
     */
    invokeTool(pluginId, commandId, args) {
        const record = this.running.get(pluginId);
        if (!record)
            return Promise.reject(new Error(`plugin "${pluginId}" is not running`));
        // Bound the host->child payload exactly like invokeCommand / HostRequest.
        let serialized;
        try {
            serialized = JSON.stringify(args ?? null);
        }
        catch {
            return Promise.reject(new Error('tool args are not serializable'));
        }
        if (serialized.length > MAX_MESSAGE_BYTES) {
            return Promise.reject(new Error('tool args exceed size limit'));
        }
        if (record.pendingTools.size >= MAX_PENDING_TOOLS) {
            return Promise.reject(new Error('too many concurrent tool invocations'));
        }
        const id = record.nextToolId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                record.pendingTools.delete(id);
                reject(new Error(`tool "${commandId}" timed out after ${TOOL_INVOKE_TIMEOUT_MS}ms`));
            }, TOOL_INVOKE_TIMEOUT_MS);
            // Never let a pending tool timer keep the process alive on shutdown.
            if (typeof timer.unref === 'function')
                timer.unref();
            record.pendingTools.set(id, { resolve, reject, timer });
            try {
                record.proc.postMessage({ kind: 'invokeTool', id, commandId, args });
            }
            catch (err) {
                record.pendingTools.delete(id);
                clearTimeout(timer);
                reject(new Error(`failed to post tool invocation: ${err instanceof Error ? err.message : String(err)}`));
            }
        });
    }
    /** Reject and clear every outstanding tool round-trip for a plugin (called
     *  when the child exits so awaiting callers never hang). */
    rejectPendingTools(record, reason) {
        for (const pending of record.pendingTools.values()) {
            clearTimeout(pending.timer);
            pending.reject(new Error(reason));
        }
        record.pendingTools.clear();
    }
    /**
     * Push a host event into a running plugin's sandbox (the event-bus sink).
     * Sends the metadata-only `{ kind:'event', topic, at, payload }` control
     * message and applies the SAME hostile-child posture as every other path:
     * it never hands the child a handle, only a structured-clone message, and
     * swallows post failures (a dead/gone child just yields false so the bus can
     * prune the subscription). No-op (returns false) when the plugin is not
     * running. Re-authorization happens in the bus BEFORE this is ever called.
     */
    pushEvent(pluginId, event) {
        const record = this.running.get(pluginId);
        if (!record)
            return false;
        try {
            record.proc.postMessage({
                kind: 'event',
                topic: event.topic,
                at: event.at,
                payload: event.payload,
            });
            return true;
        }
        catch {
            return false;
        }
    }
    /** Stop a plugin: ask it to shut down, then hard-kill after a grace period. */
    stop(pluginId) {
        const record = this.running.get(pluginId);
        if (!record)
            return;
        this.deps.onStop?.(pluginId);
        try {
            record.proc.postMessage({ kind: 'shutdown' });
        }
        catch {
            // Child may already be gone; fall through to kill.
        }
        record.shutdownTimer = setTimeout(() => {
            try {
                record.proc.kill();
            }
            catch {
                // Already dead.
            }
        }, SHUTDOWN_GRACE_MS);
    }
    /** Stop every running plugin (app shutdown / feature disable). */
    stopAll() {
        for (const id of this.runningIds())
            this.stop(id);
    }
    /** Authorize and execute one host request from a child. */
    async handleChildMessage(pluginId, proc, data) {
        if (typeof data !== 'object' || data === null)
            return;
        const msg = data;
        // Child log line (not a host call).
        if (msg.kind === 'log') {
            const level = String(msg.level ?? 'info');
            const message = String(msg.message ?? '');
            this.recordLog(pluginId, level, message);
            this.deps.onLog?.(pluginId, level, message);
            return;
        }
        // Child reply to one of our outstanding invokeTool round-trips.
        if (msg.kind === 'toolResult') {
            this.handleToolResult(pluginId, msg);
            return;
        }
        // Must be a HostRequest.
        if (typeof msg.id !== 'number' || !(0, rpc_protocol_1.isHostMethod)(msg.method))
            return;
        const request = msg;
        const respond = (res) => {
            try {
                proc.postMessage({ id: request.id, ...res });
            }
            catch {
                // Child gone; nothing to do.
            }
        };
        // Backpressure + rate limiting against a flooding child.
        const record = this.running.get(pluginId);
        if (record) {
            const now = Date.now();
            if (now - record.windowStart > RATE_WINDOW_MS) {
                record.windowStart = now;
                record.windowCount = 0;
            }
            record.windowCount += 1;
            if (record.inFlight >= MAX_IN_FLIGHT) {
                respond({ ok: false, error: 'too many concurrent host calls' });
                return;
            }
            if (record.windowCount > RATE_MAX_PER_WINDOW) {
                respond({ ok: false, error: 'host call rate limit exceeded' });
                return;
            }
        }
        // Bound message size from a hostile child.
        let serializedSize = 0;
        try {
            serializedSize = JSON.stringify(request.params ?? null).length;
        }
        catch {
            respond({ ok: false, error: 'params are not serializable' });
            return;
        }
        if (serializedSize > MAX_MESSAGE_BYTES) {
            respond({ ok: false, error: 'request params exceed size limit' });
            return;
        }
        const method = request.method;
        const decision = this.deps.broker.authorize(pluginId, method, request.params);
        if (!decision.allowed) {
            respond({ ok: false, error: decision.reason ?? 'permission denied' });
            return;
        }
        const handler = this.deps.handlers[method];
        if (!handler) {
            respond({ ok: false, error: `host method ${method} is not implemented` });
            return;
        }
        if (record)
            record.inFlight += 1;
        const act = this.activityFor(pluginId);
        act.totalCalls += 1;
        act.inFlight += 1;
        act.lastActivity = Date.now();
        if (act.inFlight > act.peakInFlight)
            act.peakInFlight = act.inFlight;
        try {
            const result = await handler(pluginId, request.params);
            respond({ ok: true, result });
        }
        catch (err) {
            respond({ ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        finally {
            if (record)
                record.inFlight = Math.max(0, record.inFlight - 1);
            act.inFlight = Math.max(0, act.inFlight - 1);
        }
    }
    /** Correlate a child's `toolResult` to its pending round-trip and settle it.
     *  Ignored when the plugin/id is unknown (late reply after timeout/exit). */
    handleToolResult(pluginId, res) {
        const record = this.running.get(pluginId);
        if (!record)
            return;
        if (typeof res.id !== 'number')
            return;
        const pending = record.pendingTools.get(res.id);
        if (!pending)
            return;
        record.pendingTools.delete(res.id);
        clearTimeout(pending.timer);
        if (res.ok === true) {
            pending.resolve(res.result);
        }
        else {
            pending.reject(new Error(typeof res.error === 'string' ? res.error : 'tool invocation failed'));
        }
    }
}
exports.PluginSandboxHost = PluginSandboxHost;
