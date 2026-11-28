"use strict";
/**
 * Permission broker (main process).
 *
 * The single authorization gate between a sandboxed plugin's RPC calls and the
 * host. For every HostRequest it resolves the required capability and the call's
 * target, then checks the plugin's granted permissions with the pure
 * default-deny matcher. It does NOT execute the call - the sandbox host does
 * that only after `authorize` returns allowed. Keeping authorization separate
 * from execution means this gate can be unit-tested exhaustively without any
 * Electron or fs.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PermissionBroker = void 0;
const permissions_1 = require("../../shared/plugins/permissions");
const rpc_protocol_1 = require("../../shared/plugins/rpc-protocol");
/**
 * Normalize a path for protected-prefix comparison: forward slashes, no trailing
 * separator, and case-folded on Windows (its filesystem is case-insensitive).
 */
function normalizeForPrefix(p) {
    let out = p.replace(/\\/g, '/').replace(/\/+$/, '');
    if (out === '')
        out = '/';
    return process.platform === 'win32' ? out.toLowerCase() : out;
}
/** Is `target` equal to or inside any protected prefix? Separator-boundary
 * match so `/data/userdata-plugins` does not match prefix `/data/userdata`. */
function isUnderProtectedPath(target, prefixes) {
    const t = normalizeForPrefix(target);
    for (const prefix of prefixes) {
        const p = normalizeForPrefix(prefix);
        if (t === p || t.startsWith(p === '/' ? '/' : `${p}/`))
            return true;
    }
    return false;
}
class PermissionBroker {
    constructor(deps) {
        this.deps = deps;
    }
    /**
     * Authorize one host call. Default deny: returns allowed only when a matching
     * grant covers the capability and (for scoped capabilities) the target.
     */
    authorize(pluginId, method, params) {
        const capability = rpc_protocol_1.HOST_METHOD_CAPABILITY[method];
        const target = (0, rpc_protocol_1.extractTarget)(method, params);
        const grants = this.deps.getGrants(pluginId);
        let allowed;
        let reason;
        if (rpc_protocol_1.HANDLER_REAUTHORIZED_METHODS.has(method)) {
            // Scope lives in an already-open resource the params reference by opaque
            // id, not here. Confirm only that the capability is held; the host handler
            // re-authorizes the resource's real origin against the live grant. Without
            // this, a scoped grant (the recommended form) would be denied for a
            // missing target even though the operation is in-scope.
            allowed = grants.some((g) => g.capability === capability);
            reason = allowed ? undefined : `permission denied: ${capability}`;
        }
        else {
            allowed = (0, permissions_1.isPermitted)(grants, capability, target);
            reason = allowed
                ? undefined
                : `permission denied: ${capability}${target ? ` (${target})` : ''}`;
        }
        // Structural data-dir exclusion: fs:read AND fs:write can never touch the
        // userData/config tree, regardless of how broad the grant is. Applied to
        // whatever path the caller passed - including the symlink-resolved REAL
        // path the fs handlers re-authorize with - so it holds post-resolution.
        if (allowed && (capability === 'fs:read' || capability === 'fs:write') && target) {
            const protectedPaths = this.deps.protectedPaths?.() ?? [];
            if (isUnderProtectedPath(target, protectedPaths)) {
                allowed = false;
                reason = `permission denied: ${capability} into a protected location (${target})`;
            }
        }
        const decision = {
            allowed,
            capability,
            ...(target !== undefined ? { target } : {}),
            ...(reason !== undefined ? { reason } : {}),
        };
        this.deps.onDecision?.(pluginId, method, decision);
        return decision;
    }
}
exports.PermissionBroker = PermissionBroker;
