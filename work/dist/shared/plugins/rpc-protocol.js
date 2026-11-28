"use strict";
/**
 * Host <-> sandbox RPC protocol (pure, bundle-safe).
 *
 * A tier-1 plugin runs in an isolated Electron utilityProcess and can reach the
 * host ONLY by sending these typed request messages over a MessagePort. Every
 * host method maps to exactly one capability, and the broker checks that
 * capability (with the call's target) before the host executes anything. There
 * is no generic passthrough - the method set IS the attack surface, kept small
 * and explicit on purpose.
 *
 * This module is the single source of truth for the message shapes and the
 * method->capability mapping, shared by the broker, the sandbox host, and the
 * plugin SDK so all three agree byte-for-byte.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.HANDLER_REAUTHORIZED_METHODS = exports.HOST_METHOD_CAPABILITY = exports.HOST_METHODS = exports.HOST_API = void 0;
exports.isHostMethod = isHostMethod;
exports.extractTarget = extractTarget;
/**
 * The host API surface as ONE data-driven table: method -> { capability }. The
 * method-name union, the runtime method list, and the method->capability map are
 * all DERIVED from this single source, so adding a verb is one row and the three
 * can never drift. `satisfies` makes a typo'd capability a compile error. There
 * is no generic eval/exec/invoke(channel): a method absent from this table can
 * never be called - the broker denies it and no handler is registered for it.
 */
exports.HOST_API = {
    'fs.read': { capability: 'fs:read' },
    'fs.write': { capability: 'fs:write' },
    'net.fetch': { capability: 'net:fetch' },
    'net.connect': { capability: 'net:connect' },
    'net.send': { capability: 'net:connect' },
    'net.close': { capability: 'net:connect' },
    'agents.list': { capability: 'agents:read' },
    'agents.get': { capability: 'agents:read' },
    'agents.dispatch': { capability: 'agents:dispatch' },
    'notifications.toast': { capability: 'notifications:toast' },
    'settings.get': { capability: 'settings:read' },
    'settings.set': { capability: 'settings:write' },
    'sessions.list': { capability: 'sessions:read' },
    'sessions.get': { capability: 'sessions:read' },
    'sessions.create': { capability: 'sessions:create' },
    'sessions.update': { capability: 'sessions:write' },
    'sessions.delete': { capability: 'sessions:write' },
    'sessions.focus': { capability: 'sessions:focus' },
    'history.list': { capability: 'history:read' },
    'history.get': { capability: 'history:read' },
    'transcripts.read': { capability: 'transcripts:read' },
    'transcripts.append': { capability: 'transcripts:write' },
    'storage.get': { capability: 'storage:read' },
    'storage.keys': { capability: 'storage:read' },
    'storage.set': { capability: 'storage:write' },
    'storage.delete': { capability: 'storage:write' },
    'storage.sql': { capability: 'storage:sql' },
    'fs.watch': { capability: 'fs:watch' },
    'ui.runCommand': { capability: 'ui:command' },
    'ui.hostViewUpdate': { capability: 'ui:hostView' },
    'ui.hostViewRemove': { capability: 'ui:hostView' },
    'ui.panelPost': { capability: 'ui:panel' },
    'ui.openPanel': { capability: 'ui:panel' },
    'ui.closePanel': { capability: 'ui:panel' },
    'ui.togglePanel': { capability: 'ui:panel' },
    'tabs.list': { capability: 'tabs:manage' },
    'tabs.create': { capability: 'tabs:manage' },
    'tabs.focus': { capability: 'tabs:manage' },
    'tabs.close': { capability: 'tabs:manage' },
    'events.subscribe': { capability: 'events:subscribe' },
    'events.unsubscribe': { capability: 'events:subscribe' },
    'shell.openExternal': { capability: 'shell:openExternal' },
    'process.spawn': { capability: 'process:spawn' },
    'decisions.record': { capability: 'decisions:write' },
    'power.preventSleep': { capability: 'power:preventSleep' },
    'power.releaseSleep': { capability: 'power:preventSleep' },
    'background.register': { capability: 'background:service' },
    'background.unregister': { capability: 'background:service' },
    'background.list': { capability: 'background:service' },
    'ui.groupingPublish': { capability: 'ui:grouping' },
    'ui.groupingClear': { capability: 'ui:grouping' },
};
exports.HOST_METHODS = Object.keys(exports.HOST_API);
/** Which capability each host method requires (derived from HOST_API). */
exports.HOST_METHOD_CAPABILITY = Object.fromEntries(Object.keys(exports.HOST_API).map((m) => [m, exports.HOST_API[m].capability]));
function isHostMethod(value) {
    return typeof value === 'string' && exports.HOST_METHODS.includes(value);
}
/**
 * Methods that reference an already-open host resource by an opaque id (a
 * socketId), not by a URL/path the broker can inspect. `extractTarget` returns
 * undefined for them, so the broker CANNOT do its usual scope match - a scoped
 * grant would be wrongly denied. For these the broker confirms only that the
 * capability is held at all; the host handler then re-authorizes the resource's
 * REAL origin (the stored socket URL) against the live grant on every call, so
 * the scope is still enforced (and a mid-stream revoke still denies). Keeping
 * this list here, next to the method table, keeps the broker free of per-method
 * special-casing.
 */
exports.HANDLER_REAUTHORIZED_METHODS = new Set([
    'net.send',
    'net.close',
]);
/**
 * Extract the scope-relevant target from a call's params, for the broker's
 * scope check. Returns undefined for capabilities that take no scope. Defensive:
 * never throws on malformed params (returns undefined, which a scoped grant
 * treats as "deny").
 */
function extractTarget(method, params) {
    const p = (typeof params === 'object' && params !== null ? params : {});
    switch (method) {
        case 'fs.read':
        case 'fs.write':
        case 'fs.watch':
            return typeof p.path === 'string' ? p.path : undefined;
        case 'net.fetch': {
            const url = typeof p.url === 'string' ? p.url : undefined;
            if (!url)
                return undefined;
            return hostnameOf(url);
        }
        case 'net.connect': {
            // Mirror net.fetch: the scope target is the connect URL's hostname.
            const url = typeof p.url === 'string' ? p.url : undefined;
            if (!url)
                return undefined;
            return hostnameOf(url);
        }
        case 'net.send':
        case 'net.close':
            // These params carry only a socketId (no URL); the host handler
            // re-authorizes the origin host of the referenced socket itself, so
            // there is no scope target to extract here.
            return undefined;
        case 'shell.openExternal': {
            const url = typeof p.url === 'string' ? p.url : undefined;
            if (!url)
                return undefined;
            return hostnameOf(url);
        }
        case 'transcripts.read':
        case 'transcripts.append':
            // Scope target is a PROJECT PATH the plugin claims (obtained from
            // sessions.list metadata). This is only the broker's first-pass hint;
            // the host handler re-authorizes against the session's RESOLVED real
            // projectPath before reading or writing any content.
            return typeof p.projectPath === 'string' ? p.projectPath : undefined;
        case 'agents.dispatch':
            // Allowlist scope target: the exact agent id the plugin wants to run.
            // A missing/malformed id yields undefined, which an allowlist grant
            // treats as deny (act verbs never match a target-less call).
            return typeof p.agentId === 'string' ? p.agentId : undefined;
        case 'process.spawn':
            // Allowlist scope target: the host-blessed binary NAME the plugin
            // selects (never a path or shell text - the handler's closed schema
            // and the host-owned registry enforce that).
            return typeof p.command === 'string' ? p.command : undefined;
        default:
            return undefined;
    }
}
/** Parse a URL's hostname without throwing; undefined when unparseable. */
function hostnameOf(url) {
    try {
        return new URL(url).hostname || undefined;
    }
    catch {
        return undefined;
    }
}
