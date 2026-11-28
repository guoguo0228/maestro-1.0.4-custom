"use strict";
/**
 * Coworking registry - main-process mirror of every Maestro session's terminal-tab state,
 * keyed by sessionId.
 *
 * The renderer pushes registry updates (open/close/rename/cwd-change) for every session
 * via the `coworking:*` preload bridge. The MCP server pulls from here when an agent calls
 * `list_terminals`, scoped to the agent's *own* session id (resolved at bridge-handshake
 * time from the `MAESTRO_COWORKING_SESSION_ID` env var the agent CLI was spawned with).
 *
 * Crucially, there is no "active session" concept here - that singleton was the source
 * of the focus-bound privacy bug fixed in PR #948. Each MCP connection gets its own
 * session id and reads only that session's slice.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CoworkingRegistry = exports.coworkingRegistry = void 0;
const sentry_1 = require("../utils/sentry");
const coworking_types_1 = require("./coworking-types");
const coworkingBrowser_1 = require("../../shared/coworkingBrowser");
class CoworkingRegistry {
    constructor() {
        this.records = new Map();
        this.listeners = new Set();
        // Browser-tab mirror. Separate from terminal `records` (different id space and
        // shape). Keyed by the renderer BrowserTab.id (UUID, globally unique). The
        // registry assigns the stable public `browser:N` id per session so renderer
        // code never has to mint/persist one.
        this.browserRecords = new Map();
        this.browserIdByTabUuid = new Map();
        this.nextBrowserId = new Map();
        // Per-session browser-interaction permission, mirrored from the per-agent
        // `coworkingBrowserInteraction` setting. Gates the state-changing browser
        // tools in the bridge; read tools are always allowed.
        this.browserInteraction = new Map();
        // Per-session agent type (ToolType), mirrored from the renderer for audit logging.
        this.sessionAgentType = new Map();
        // Per-session per-call confirm policy, mirrored from the per-agent
        // `coworkingBrowserInteractionConfirm` setting. Main computes needsConfirm
        // from this so the renderer's approval gate cannot be skipped by a stale or
        // tampered renderer-local settings read.
        this.browserConfirmPolicy = new Map();
    }
    /** Replace the full set of terminals for a given session. Used on initial sync from renderer. */
    syncSessionTerminals(sessionId, records) {
        const incoming = new Map(records.map((r) => [r.tabUuid, { ...r, sessionId }]));
        // Drop any existing records for this session that aren't in the incoming set.
        for (const [key, rec] of this.records) {
            if (rec.sessionId === sessionId && !incoming.has(rec.tabUuid)) {
                this.records.delete(key);
            }
        }
        for (const rec of incoming.values()) {
            this.records.set(rec.tabUuid, rec);
        }
        this.notify();
    }
    /** Insert or update a single terminal record (e.g. on tab open / rename / cwd change). */
    upsertTerminal(record) {
        this.records.set(record.tabUuid, record);
        this.notify();
    }
    /** Remove a terminal record by its renderer-side UUID. */
    removeTerminal(tabUuid) {
        if (this.records.delete(tabUuid))
            this.notify();
    }
    /** Remove all records for a given session (e.g. when the agent is deleted). */
    removeSession(sessionId) {
        let mutated = false;
        for (const [key, rec] of this.records) {
            if (rec.sessionId === sessionId) {
                this.records.delete(key);
                mutated = true;
            }
        }
        for (const [key, rec] of this.browserRecords) {
            if (rec.sessionId === sessionId) {
                this.browserRecords.delete(key);
                mutated = true;
            }
        }
        this.browserIdByTabUuid.delete(sessionId);
        this.nextBrowserId.delete(sessionId);
        this.browserInteraction.delete(sessionId);
        this.browserConfirmPolicy.delete(sessionId);
        this.sessionAgentType.delete(sessionId);
        if (mutated)
            this.notify();
    }
    /** List the public-facing entries for a specific session id. */
    listForSession(sessionId) {
        const out = [];
        for (const rec of this.records.values()) {
            if (rec.sessionId !== sessionId)
                continue;
            out.push({ id: rec.id, cwd: rec.cwd, title: rec.title });
        }
        // Stable sort by numeric portion of `term:N` so output order matches user expectation.
        out.sort((a, b) => {
            const ai = Number(a.id.slice('term:'.length));
            const bi = Number(b.id.slice('term:'.length));
            return ai - bi;
        });
        return out;
    }
    /** Resolve a public id (e.g. "term:3") to the renderer-side UUID, scoped to one session. */
    resolveTabUuidForSession(sessionId, publicId) {
        for (const rec of this.records.values()) {
            if (rec.sessionId === sessionId && rec.id === publicId) {
                return rec.tabUuid;
            }
        }
        return null;
    }
    /** Replace the full set of browser tabs for a session, assigning stable
     *  `browser:N` ids to any tab not seen before. Ids are monotonic per session
     *  and never reused, so a closed tab's id is retired for the app's lifetime. */
    syncSessionBrowsers(sessionId, inputs, interactionEnabled, agentType, confirmPolicy) {
        this.browserInteraction.set(sessionId, interactionEnabled);
        if (agentType !== undefined)
            this.sessionAgentType.set(sessionId, agentType);
        if (confirmPolicy !== undefined)
            this.browserConfirmPolicy.set(sessionId, confirmPolicy);
        let idMap = this.browserIdByTabUuid.get(sessionId);
        if (!idMap) {
            idMap = new Map();
            this.browserIdByTabUuid.set(sessionId, idMap);
        }
        let nextId = this.nextBrowserId.get(sessionId) ?? 1;
        for (const input of inputs) {
            if (!idMap.has(input.tabUuid))
                idMap.set(input.tabUuid, nextId++);
        }
        this.nextBrowserId.set(sessionId, nextId);
        // Retire id mappings for tabs that have since closed (present in idMap but
        // not in the incoming live set) so browserIdByTabUuid can't grow unbounded
        // over a long session of open/close churn. nextBrowserId is deliberately
        // NOT rewound, so a retired id is never reused - an agent's `browser:N`
        // reference can never silently resolve to a different tab.
        const liveUuids = new Set(inputs.map((i) => i.tabUuid));
        for (const uuid of idMap.keys()) {
            if (!liveUuids.has(uuid))
                idMap.delete(uuid);
        }
        // Drop existing records for this session that aren't in the incoming set.
        for (const [key, rec] of this.browserRecords) {
            if (rec.sessionId === sessionId)
                this.browserRecords.delete(key);
        }
        for (const input of inputs) {
            const numericId = idMap.get(input.tabUuid);
            if (numericId === undefined)
                continue;
            this.browserRecords.set(input.tabUuid, {
                id: (0, coworking_types_1.formatBrowserId)(numericId),
                url: input.url,
                title: input.title,
                favicon: input.favicon,
                canGoBack: input.canGoBack,
                canGoForward: input.canGoForward,
                isLoading: input.isLoading,
                hiddenFromAgent: input.hiddenFromAgent,
                tabUuid: input.tabUuid,
                sessionId,
            });
        }
        this.notify();
    }
    /** Agent type (ToolType) for a session, mirrored from the renderer (audit). */
    getAgentType(sessionId) {
        return this.sessionAgentType.get(sessionId);
    }
    /** List the public-facing browser entries for a session, sorted by id. */
    listBrowsersForSession(sessionId) {
        const out = [];
        for (const rec of this.browserRecords.values()) {
            if (rec.sessionId !== sessionId || rec.hiddenFromAgent)
                continue;
            out.push({
                id: rec.id,
                url: rec.url,
                title: rec.title,
                favicon: rec.favicon,
                canGoBack: rec.canGoBack,
                canGoForward: rec.canGoForward,
                isLoading: rec.isLoading,
            });
        }
        out.sort((a, b) => ((0, coworking_types_1.parseBrowserId)(a.id) ?? 0) - ((0, coworking_types_1.parseBrowserId)(b.id) ?? 0));
        return out;
    }
    /** Resolve a public id (e.g. "browser:2") to the renderer BrowserTab UUID, scoped to one
     *  session. Hidden-from-agent tabs resolve to null (indistinguishable from "not found",
     *  so their existence never leaks to the agent). */
    resolveBrowserTabUuidForSession(sessionId, publicId) {
        for (const rec of this.browserRecords.values()) {
            if (rec.sessionId === sessionId && rec.id === publicId && !rec.hiddenFromAgent) {
                return rec.tabUuid;
            }
        }
        return null;
    }
    /** The public `browser:N` id of a renderer BrowserTab UUID in a session, or null
     *  when the registry has not seen the tab (Coworking off, or not synced yet) or
     *  the user hid it from agents. The reverse of resolveBrowserTabUuidForSession,
     *  with the same privacy rule: a hidden tab has no id to hand out. */
    getBrowserIdForTab(sessionId, tabUuid) {
        const rec = this.browserRecords.get(tabUuid);
        if (!rec || rec.sessionId !== sessionId || rec.hiddenFromAgent)
            return null;
        return rec.id;
    }
    /** Subscribe to any registry change. Returns an unsubscribe fn. */
    onChange(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
    /** Whether browser interaction tools are permitted for a session, mirrored
     *  from the per-agent setting via syncSessionBrowsers. Defaults to false. */
    isBrowserInteractionEnabled(sessionId) {
        return this.browserInteraction.get(sessionId) ?? false;
    }
    /** Per-call confirm policy for a session's agent, mirrored from the per-agent
     *  setting via syncSessionBrowsers. Defaults to the shared default policy. */
    getBrowserConfirmPolicy(sessionId) {
        return this.browserConfirmPolicy.get(sessionId) ?? coworkingBrowser_1.DEFAULT_BROWSER_CONFIRM_POLICY;
    }
    /** Test-only: clear all state. */
    reset() {
        this.records.clear();
        this.browserRecords.clear();
        this.browserIdByTabUuid.clear();
        this.nextBrowserId.clear();
        this.browserInteraction.clear();
        this.browserConfirmPolicy.clear();
        this.sessionAgentType.clear();
        this.listeners.clear();
    }
    notify() {
        for (const fn of this.listeners) {
            try {
                fn();
            }
            catch (err) {
                // One bad listener must not bring down the registry, but the failure
                // has to be observable in production. Capture and continue.
                void (0, sentry_1.captureException)(err instanceof Error ? err : new Error(String(err)), {
                    extra: { scope: 'CoworkingRegistry.notify' },
                });
            }
        }
    }
}
exports.CoworkingRegistry = CoworkingRegistry;
/** Singleton - the main process holds exactly one registry. */
exports.coworkingRegistry = new CoworkingRegistry();
