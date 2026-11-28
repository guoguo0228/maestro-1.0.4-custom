"use strict";
/**
 * Consent minter - anti-forgery core (main process).
 *
 * Authorization can only be minted through a consent prompt the MAIN process
 * itself opened. This registry issues a one-time, short-lived nonce when the
 * minter opens a prompt for a specific {pluginId, offered capabilities}; the
 * confirm must echo that exact nonce and may only approve a SUBSET of the
 * offered capabilities. A forged, replayed, expired, wrong-plugin, or
 * never-offered request is rejected.
 *
 * This is the part that's pure and exhaustively testable. The IPC layer adds the
 * other two checks the contract requires - the sender is the trusted, host-owned
 * consent surface (`event.senderFrame`), and the confirm carries a real user
 * activation - neither of which any plugin-controlled surface can satisfy.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ConsentMinter = exports.ConsentNonceRegistry = void 0;
exports.sameConsentSender = sameConsentSender;
const crypto_1 = require("crypto");
const permissions_1 = require("../../shared/plugins/permissions");
const capability_policy_1 = require("../../shared/plugins/capability-policy");
class ConsentNonceRegistry {
    constructor(deps = {}) {
        this.tickets = new Map();
        this.now = deps.now ?? (() => Date.now());
        this.newNonce = deps.newNonce ?? (() => (0, crypto_1.randomBytes)(32).toString('base64url'));
        this.ttlMs = deps.ttlMs ?? 5 * 60 * 1000;
    }
    /** Issue a one-time nonce for a consent prompt the main process is opening. */
    issue(pluginId, capabilities) {
        const t = this.now();
        for (const [nonce, ticket] of this.tickets) {
            if (t > ticket.expiresAt)
                this.tickets.delete(nonce);
        }
        const nonce = this.newNonce();
        this.tickets.set(nonce, {
            pluginId,
            capabilities: [...capabilities],
            expiresAt: t + this.ttlMs,
        });
        return nonce;
    }
    /**
     * Validate + consume a nonce for a confirm. True ONLY when the nonce is
     * outstanding, unexpired, for this exact plugin, and `approved` ⊆ the
     * capabilities the prompt offered. One-time: the nonce is removed whether or
     * not it validated, so a presented nonce can never be retried or replayed.
     */
    consume(nonce, pluginId, approved) {
        const ticket = this.tickets.get(nonce);
        this.tickets.delete(nonce); // one-time, regardless of outcome
        if (!ticket)
            return false;
        if (this.now() > ticket.expiresAt)
            return false;
        if (ticket.pluginId !== pluginId)
            return false;
        const offered = new Set(ticket.capabilities);
        return approved.every((c) => offered.has(c));
    }
    /** Number of outstanding (issued, unconsumed) nonces - for tests / diagnostics. */
    outstanding() {
        return this.tickets.size;
    }
}
exports.ConsentNonceRegistry = ConsentNonceRegistry;
/** True only when two sender tokens denote the exact same frame in the same state. */
function sameConsentSender(a, b) {
    return a.webContentsId === b.webContentsId && a.frameId === b.frameId && a.url === b.url;
}
/**
 * The isolated authorization minter. Orchestrates the only path that can create
 * trust, enforcing the three checks the contract requires:
 *
 *  1. The nonce is issued ONLY inside the main-owned open path (`requestConsent`),
 *     never via a renderer-callable endpoint - so possessing a nonce proves the
 *     main process opened the prompt.
 *  2. The confirm is accepted ONLY from the consent window's recorded frame
 *     (`sender`) - no plugin-controlled surface can be that frame.
 *  3. No renderer-supplied "user activation" flag is trusted; trust derives from
 *     the sender-frame identity + one-time nonce alone.
 *
 * Pure given its injected deps (no Electron), so the whole decision is unit-
 * testable; the IPC layer wires `openPrompt` to a real BrowserWindow/WebContentsView
 * and builds the `ConsentSender` from `event.senderFrame` on confirm.
 */
class ConsentMinter {
    constructor(deps) {
        this.deps = deps;
        this.open = null;
        this.now = deps.now ?? (() => Date.now());
    }
    /** The plugin a prompt is currently open for, or null. */
    pending() {
        return this.open?.pluginId ?? null;
    }
    /**
     * Main-owned open path: issue a one-time nonce for the plugin's offered caps,
     * open the consent window, and record its frame as the only trusted confirmer.
     * A second request supersedes any prior open prompt (its nonce stays single-use
     * in the registry and simply expires).
     */
    async requestConsent(pluginId) {
        const offered = this.deps.requested(pluginId).map((r) => r.capability);
        const nonce = this.deps.registry.issue(pluginId, offered);
        const sender = await this.deps.openPrompt({ pluginId, offered, nonce });
        this.open = { pluginId, offered, sender, nonce };
    }
    /**
     * Confirm a consent prompt. Mints ONLY when the sender is the recorded consent
     * frame, the nonce validates (right plugin, approved ⊆ offered), the identity
     * resolves, and the grant does not violate the transcripts+egress rule for an
     * untrusted plugin. One-shot: the open prompt is cleared regardless of outcome.
     *
     * Phase 4 (plugin-phase4-high-risk-verbs.md §1+§8): the act verbs travel a
     * DISTINCT `approvedHighRisk` channel. An act verb arriving in the plain
     * `approved` array is REJECTED outright - the real consent page can never
     * produce that shape, so it is a forgery, not a UI mistake. The revocable
     * `unattended` flag is minted ONLY from the explicit `unattended` list (the
     * nested no-user-present checkbox), which must itself be a subset of the
     * separately-approved act verbs.
     */
    confirm(sender, req) {
        const open = this.open;
        this.open = null; // one-shot: a prompt can be confirmed at most once
        if (!open)
            return { ok: false, reason: 'no-prompt' };
        if (!sameConsentSender(sender, open.sender))
            return { ok: false, reason: 'untrusted-sender' };
        if (req.pluginId !== open.pluginId)
            return { ok: false, reason: 'plugin-mismatch' };
        // Bind the confirm to THIS prompt's nonce so a still-live nonce from a
        // superseded prompt for the same plugin cannot validate here.
        if (req.nonce !== open.nonce)
            return { ok: false, reason: 'bad-nonce' };
        const approved = req.approved.filter(permissions_1.isPluginCapability);
        // A high-risk act verb must NEVER ride the bundled approval click. The
        // whole confirm is rejected (not just the verb dropped): the trusted
        // consent surface cannot emit this shape, so it is evidence of forgery.
        if (approved.some(permissions_1.isHighRiskActCapability)) {
            return { ok: false, reason: 'bundled-act-verb' };
        }
        const approvedHighRisk = (req.approvedHighRisk ?? []).filter(permissions_1.isPluginCapability);
        // The high-risk channel carries ONLY act verbs - a plain capability here
        // would dodge the (future) per-channel wording/audit trail.
        if (!approvedHighRisk.every(permissions_1.isHighRiskActCapability)) {
            return { ok: false, reason: 'bad-high-risk' };
        }
        const highRiskSet = new Set(approvedHighRisk);
        const unattended = (req.unattended ?? []).filter(permissions_1.isPluginCapability);
        // Unattended consent exists only ON TOP of an interactive high-risk
        // approval: it can never name a capability the user did not separately
        // approve in the high-risk section (and never a non-act verb).
        if (!unattended.every((c) => highRiskSet.has(c))) {
            return { ok: false, reason: 'bad-unattended' };
        }
        const allApproved = [...approved, ...approvedHighRisk];
        if (!this.deps.registry.consume(req.nonce, req.pluginId, allApproved)) {
            return { ok: false, reason: 'bad-nonce' };
        }
        const identity = this.deps.identityOf(req.pluginId);
        if (!identity)
            return { ok: false, reason: 'no-identity' };
        const approvedSet = new Set(allApproved);
        const toGrant = this.deps.requested(req.pluginId).filter((r) => approvedSet.has(r.capability));
        const unattendedSet = new Set(unattended);
        // The separate, revocable unattended flag is minted ONLY from the
        // explicit unattended acceptance - never inferred from the grant itself.
        const grants = (0, permissions_1.grantsFromRequests)(toGrant, this.now()).map((g) => unattendedSet.has(g.capability) ? { ...g, unattended: true } : g);
        const conflict = (0, capability_policy_1.transcriptReadEgressConflict)(grants, {
            trusted: identity.signatureStatus === 'trusted',
        });
        if (conflict)
            return { ok: false, reason: 'conflict' };
        this.deps.store.mint(req.pluginId, grants, identity);
        return { ok: true, grants };
    }
}
exports.ConsentMinter = ConsentMinter;
