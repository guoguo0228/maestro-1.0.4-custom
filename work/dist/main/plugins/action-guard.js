"use strict";
/**
 * ActionGuard - a thin enforcement seam that sits BETWEEN broker-allow and
 * handler-execute. It does NOT decide permission (the PermissionBroker does);
 * it bounds the BLAST RADIUS of an already-permitted verb:
 *  - per-(plugin, capability) sliding-window rate limit,
 *  - per-(plugin, capability) max concurrency,
 *  - audit-BEFORE-action for high-risk verbs (a tripwire, never a substitute for
 *    the gate).
 *
 * Pure given an injected clock + audit sink, so it is unit-testable without
 * Electron. Limits default by capability risk; high-risk verbs are tightly
 * bounded so a compromised-but-permitted plugin cannot fire them in a storm.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ActionGuard = exports.DEFAULT_LIMITS = void 0;
const permissions_1 = require("../../shared/plugins/permissions");
/** Default limits by capability risk. High-risk is deliberately tight. */
exports.DEFAULT_LIMITS = {
    low: { windowMs: 1000, maxPerWindow: 100, maxConcurrent: 16 },
    medium: { windowMs: 1000, maxPerWindow: 30, maxConcurrent: 8 },
    high: { windowMs: 10000, maxPerWindow: 10, maxConcurrent: 2 },
};
class ActionGuard {
    constructor(deps = {}) {
        this.hits = new Map();
        this.inflight = new Map();
        this.now = deps.now ?? Date.now;
        this.audit = deps.audit ?? (() => { });
        this.limits = {
            low: deps.limits?.low ?? exports.DEFAULT_LIMITS.low,
            medium: deps.limits?.medium ?? exports.DEFAULT_LIMITS.medium,
            high: deps.limits?.high ?? exports.DEFAULT_LIMITS.high,
        };
    }
    /**
     * Gate one action. On `ok`, the caller MUST call `release()` exactly once when
     * the action finishes (success or failure) to free the concurrency slot.
     * Audits BEFORE returning ok for high-risk verbs.
     */
    begin(pluginId, capability, target) {
        const risk = (0, permissions_1.capabilityRisk)(capability);
        const lim = this.limits[risk];
        const key = `${pluginId}\u0000${capability}`;
        const t = this.now();
        const recent = (this.hits.get(key) ?? []).filter((ts) => t - ts < lim.windowMs);
        if (recent.length >= lim.maxPerWindow) {
            return {
                ok: false,
                reason: `rate limit: ${capability} exceeded ${lim.maxPerWindow} per ${lim.windowMs}ms`,
            };
        }
        const cur = this.inflight.get(key) ?? 0;
        if (cur >= lim.maxConcurrent) {
            return {
                ok: false,
                reason: `concurrency limit: ${capability} has ${cur} in flight (max ${lim.maxConcurrent})`,
            };
        }
        recent.push(t);
        this.hits.set(key, recent);
        this.inflight.set(key, cur + 1);
        // Audit before the action runs - high-risk only (low/medium are too chatty
        // to log per-call and are not individually security-relevant).
        if (risk === 'high') {
            this.audit({ pluginId, capability, at: t, ...(target ? { target } : {}) });
        }
        let released = false;
        return {
            ok: true,
            release: () => {
                if (released)
                    return;
                released = true;
                this.inflight.set(key, Math.max(0, (this.inflight.get(key) ?? 1) - 1));
            },
        };
    }
}
exports.ActionGuard = ActionGuard;
