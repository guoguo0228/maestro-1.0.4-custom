"use strict";
/**
 * Persistence IPC Handlers
 *
 * This module handles IPC calls for:
 * - Settings: get/set/getAll
 * - Sessions: getAll/setAll
 * - Groups: getAll/setAll
 * - CLI activity: getActivity
 *
 * Extracted from main/index.ts to improve code organization.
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
exports.SESSION_LIFECYCLE_SYNC_CHANNEL = void 0;
exports.registerPersistenceHandlers = registerPersistenceHandlers;
const electron_1 = require("electron");
const path = __importStar(require("path"));
const fs = __importStar(require("fs/promises"));
const logger_1 = require("../../utils/logger");
const sentry_1 = require("../../utils/sentry");
const safe_send_1 = require("../../utils/safe-send");
const bridgeHandlers_1 = require("../../web-server/handlers/bridgeHandlers");
const turn_attribution_1 = require("../../web-server/auth/turn-attribution");
const themes_1 = require("../../themes");
const web_settings_snapshot_1 = require("../../web-server/web-settings-snapshot");
const plugin_session_events_1 = require("./plugin-session-events");
const session_image_store_1 = require("../../storage/session-image-store");
const groups_backup_1 = require("../../stores/groups-backup");
const sessions_backup_1 = require("../../stores/sessions-backup");
const atomic_json_store_1 = require("../../utils/atomic-json-store");
const cliDetection_1 = require("../../utils/cliDetection");
const usagePeaks_1 = require("../../../shared/usagePeaks");
const autoRunStatsMerge_1 = require("../../../shared/autoRunStatsMerge");
const tabStripMembership_1 = require("../../../shared/tabStripMembership");
const toolOutput_1 = require("../../../shared/toolOutput");
const deferred_session_content_1 = require("../../stores/deferred-session-content");
/**
 * Shallow-compare cliActivity for the diff broadcast.
 *
 * Replaces a previous `JSON.stringify(prev) !== JSON.stringify(curr)` per
 * session per persistence flush, which was 2× O(stringify) per call. The
 * cliActivity producer (`useCliActivityMonitoring`) only ever sets the field
 * to `undefined` or to `{ playbookId, playbookName, startedAt }`, so a 4-step
 * primitive comparison is equivalent at all real call sites and an order of
 * magnitude cheaper.
 */
function cliActivityChanged(prev, curr) {
    // Existence change (one is null/undefined, the other isn't) - broadcast.
    if (!prev !== !curr)
        return true;
    // Both are nullish - no change.
    if (!prev || !curr)
        return false;
    // Both present - compare known fields.
    return (prev.playbookId !== curr.playbookId ||
        prev.playbookName !== curr.playbookName ||
        prev.startedAt !== curr.startedAt);
}
/**
 * Tell every OTHER window that settings changed on disk.
 *
 * The settings file watcher deliberately ignores writes the app makes itself
 * (see stores/write-tracker.ts): echoing a renderer's own write back to it
 * triggers an async `loadAllSettings()` that overwrites whatever the user is
 * typing, which is how the Conductor Profile textarea kept losing characters
 * and snapping the caret to the end. Peer windows still have to hear about it,
 * so route that here - immediately, and only to windows that did not write.
 */
function notifyPeerWindows(senderWebContentsId) {
    for (const win of electron_1.BrowserWindow.getAllWindows()) {
        if (!(0, safe_send_1.isWebContentsAvailable)(win))
            continue;
        if (win.webContents.id === senderWebContentsId)
            continue;
        win.webContents.send('settings:externalChange');
    }
}
/** Channel name for {@link SessionLifecycleSyncPayload} pushes. */
exports.SESSION_LIFECYCLE_SYNC_CHANNEL = 'sessions:lifecycleSync';
/**
 * How many closed agent ids are remembered as tombstones.
 *
 * A peer's flush can already be in flight when a close lands, and that flush
 * carries the agent as a plain update - `setMany` appends an id it does not
 * recognise, so the agent the user just closed comes straight back. Refusing a
 * tombstoned id is what stops that.
 *
 * The bound is a COUNT rather than an age: "this agent was deliberately closed"
 * does not stop being true after a minute, and a client can be away far longer
 * than any window worth picking (a suspended mobile browser, a laptop lid). Ids
 * are never reused - every agent is created with a fresh one - so a tombstone
 * has nothing to block but a stale write, and the cap is only here to keep the
 * map from growing without end across a long-running process.
 */
const REMOVED_SESSION_TOMBSTONE_LIMIT = 1000;
/**
 * Send an agent lifecycle delta to every client except the one that wrote it.
 *
 * Electron windows are addressed individually so the sender can be skipped by
 * webContents id. Web-desktop clients go out through the bridge, which has no
 * per-client identity - a web sender therefore hears its own delta back, which
 * is harmless: applying it is a no-op (the added agent is already in its tree,
 * the removed one already gone).
 */
function broadcastSessionLifecycle(senderWebContentsId, payload) {
    if (payload.added.length === 0 && payload.removedIds.length === 0)
        return;
    for (const win of electron_1.BrowserWindow.getAllWindows()) {
        if (!(0, safe_send_1.isWebContentsAvailable)(win))
            continue;
        if (win.webContents.id === senderWebContentsId)
            continue;
        win.webContents.send(exports.SESSION_LIFECYCLE_SYNC_CHANNEL, payload);
    }
    (0, bridgeHandlers_1.broadcastBridgeEvent)(exports.SESSION_LIFECYCLE_SYNC_CHANNEL, [
        { ...payload, added: payload.added.map(deferred_session_content_1.projectWebSession) },
    ]);
}
/**
 * The webContents id behind an IPC call, or undefined when there isn't one.
 *
 * A web-desktop call arrives through the bridge's synthetic event, which
 * carries no `sender` at all, so this must never dereference it blindly.
 */
function senderWebContentsIdOf(event) {
    const sender = event
        ?.sender;
    if (!sender || typeof sender.id !== 'number')
        return undefined;
    try {
        if (sender.isDestroyed?.())
            return undefined;
    }
    catch {
        return undefined;
    }
    return sender.id;
}
/**
 * Register all persistence-related IPC handlers.
 */
function registerPersistenceHandlers(deps) {
    const { settingsStore, sessionsStore, groupsStore, getWebServer, emitPluginEvent, flushSessionWrites, } = deps;
    const sessionWriteQueue = (0, atomic_json_store_1.createKeyedWriteQueue)();
    const queueWrite = (handler) => (...args) => sessionWriteQueue.enqueue('sessions', () => handler(...args));
    // Ids closed by a client, newest last. Read by every write path to refuse a
    // stale peer flush that would resurrect a closed agent (see
    // REMOVED_SESSION_TOMBSTONE_LIMIT). A Set preserves insertion order, which is
    // what makes eviction oldest-first.
    const removedSessionTombstones = new Set();
    const rememberRemovedSessions = (ids) => {
        for (const id of ids) {
            // Re-adding moves the id to the end, so a repeatedly closed agent stays
            // young rather than ageing out on its first close.
            removedSessionTombstones.delete(id);
            removedSessionTombstones.add(id);
        }
        while (removedSessionTombstones.size > REMOVED_SESSION_TOMBSTONE_LIMIT) {
            const oldest = removedSessionTombstones.values().next().value;
            if (oldest === undefined)
                break;
            removedSessionTombstones.delete(oldest);
        }
    };
    /**
     * The sessions of a write, minus any it would resurrect.
     *
     * An id counts as a resurrection when it was closed and is NOT currently
     * stored - the write is re-adding it rather than updating a live agent.
     * A projected browser record without a stored counterpart is stale even
     * after its tombstone has aged out. New agents have no deferred marker.
     */
    const dropResurrections = (sessions, storedIds) => {
        return sessions.filter((session) => {
            if (storedIds.has(session.id))
                return true;
            if (!removedSessionTombstones.has(session.id) && !session.deferredContent)
                return true;
            logger_1.logger.debug('Ignored resurrection of a closed session', 'Sessions', {
                sessionId: session.id,
            });
            return false;
        });
    };
    /**
     * The sessions of a web-desktop write, with each stored agent's AI tabs kept
     * as stored.
     *
     * The desktop owns the AI tab inventory: a browser client creates and closes
     * tabs by asking the desktop (`web:requestNewTab` / `web:requestCloseTab`)
     * and mirrors the result from its `tabs_changed` snapshots. Its own copy of
     * `aiTabs` is therefore never newer than the store, and can be much older: a
     * phone that resumes after hours suspended flushes the tree it held before it
     * caught up, and merging that copy closed every tab the desktop opened while
     * it was away and reverted every rename (issue #1985). Agents the store does
     * not hold yet keep the client's tabs, since there is nothing to protect.
     */
    const keepStoredAiTabs = (sessions, storedById) => sessions.map((session) => {
        const stored = storedById.get(session.id);
        if (!stored || !Array.isArray(stored.aiTabs) || session.aiTabs === stored.aiTabs) {
            return session;
        }
        return { ...session, aiTabs: stored.aiTabs };
    });
    // PERF: coalesce activeSessionId disk writes.
    //
    // The renderer calls sessions:setActiveSessionId immediately on every session
    // AND tab switch. Because activeSessionId lives in the same store file as the
    // (potentially large) sessions array, each switch synchronously re-serializes
    // and writeFileSync's the ENTIRE sessions store just to record which one is
    // focused - a field trace flagged this store write path as hot. A trailing
    // debounce collapses a burst of rapid navigation into a single write.
    //
    // Correctness: `pendingActiveSessionId` is a read-through shadow so
    // sessions:getActiveSessionId always returns the latest value even before the
    // flush lands. Losing at most ~400ms of "which session was focused" on a hard
    // crash is harmless (it defaults to the first session on restart), and we
    // flush synchronously on quit so a normal exit never loses it.
    const ACTIVE_SESSION_ID_DEBOUNCE_MS = 400;
    let pendingActiveSessionId = null;
    let activeSessionIdTimer = null;
    const flushActiveSessionId = () => {
        if (activeSessionIdTimer) {
            clearTimeout(activeSessionIdTimer);
            activeSessionIdTimer = null;
        }
        if (pendingActiveSessionId === null)
            return;
        const id = pendingActiveSessionId;
        pendingActiveSessionId = null;
        try {
            sessionsStore.set('activeSessionId', id);
        }
        catch (err) {
            const code = err.code;
            logger_1.logger.warn(`Failed to persist activeSessionId: ${code || err.message}`, 'Sessions');
        }
    };
    // Guarantee the last focus is persisted on a normal quit. before-quit fires
    // before windows close; the write is synchronous so it completes in-line.
    electron_1.app.on('before-quit', flushActiveSessionId);
    // Metadata-only `session.activated` for subscribed plugins (events:subscribe).
    // Its own debounce, deliberately much shorter than the 400ms disk debounce
    // above: that one exists to avoid re-serializing the sessions store and is too
    // slow to feel live in a plugin surface, while emitting on every raw call would
    // spray events as the user arrow-keys down the Left Bar. Trailing-edge, so a
    // burst of navigation yields one event for the session actually landed on.
    const SESSION_ACTIVATED_DEBOUNCE_MS = 100;
    let pendingActivatedSessionId = null;
    let lastEmittedActivatedSessionId = null;
    let sessionActivatedTimer = null;
    const flushSessionActivated = () => {
        sessionActivatedTimer = null;
        const id = pendingActivatedSessionId;
        pendingActivatedSessionId = null;
        if (!id || !emitPluginEvent)
            return;
        // Re-focusing the session the plugins were last told about is a no-op.
        if (id === lastEmittedActivatedSessionId)
            return;
        lastEmittedActivatedSessionId = id;
        emitPluginEvent({
            topic: 'session.activated',
            at: new Date().toISOString(),
            // `tabId` is intentionally omitted: the renderer only reports which
            // SESSION is focused here, and the stored session record's tab state can
            // lag the live one. The field stays optional for a future caller that
            // does know the tab.
            payload: { sessionId: id },
        });
    };
    // Shared dedupe hook for the plugin focus path (see PersistenceHandlers).
    // The plugin verbs emit `session.activated` themselves, bypassing the flush
    // above, so they must record the id here or the two paths desync.
    const noteSessionActivated = (sessionId) => {
        if (!sessionId)
            return;
        lastEmittedActivatedSessionId = sessionId;
        // Supersede any pending debounced flush: a queued activation for a DIFFERENT
        // session (e.g. the user navigated to A and its 100ms timer is still armed)
        // would otherwise fire after this direct plugin emit for B and re-announce
        // A, leaving subscribers on the wrong session - the same desync class this
        // hook exists to prevent, just via the timer path. Drop the queued id and
        // cancel the timer so the direct emit is authoritative.
        pendingActivatedSessionId = null;
        if (sessionActivatedTimer) {
            clearTimeout(sessionActivatedTimer);
            sessionActivatedTimer = null;
        }
    };
    // Settings management
    electron_1.ipcMain.handle('settings:get', async (_, key) => {
        const value = settingsStore.get(key);
        logger_1.logger.debug(`Settings read: ${key}`, 'Settings', { key, value });
        return value;
    });
    electron_1.ipcMain.handle('settings:set', async (event, key, value) => {
        // `usageStats` holds lifetime high-water marks, so a write may only ever
        // raise them. Enforcing that here - against the value on disk rather than
        // against any caller's in-memory copy - is what makes the invariant hold
        // no matter who writes: a renderer that has not finished hydrating (its
        // copy is still zeroed), a second window with a staler copy, or the web
        // client. See src/shared/usagePeaks.ts for the incidents this prevents.
        // `autoRunStats` (Conductor time, runs, badges) is the same shape of
        // invariant and was lost the same way - see src/shared/autoRunStatsMerge.ts.
        const toPersist = key === 'usageStats'
            ? (0, usagePeaks_1.mergeUsagePeaks)(settingsStore.get('usageStats'), value)
            : key === 'autoRunStats'
                ? (0, autoRunStatsMerge_1.mergeAutoRunStats)(settingsStore.get('autoRunStats'), value)
                : value;
        try {
            settingsStore.set(key, toPersist);
        }
        catch (err) {
            // ENOSPC / ENFILE errors are transient disk issues - log and return false
            // so the renderer doesn't see an unhandled rejection.
            const code = err.code;
            logger_1.logger.warn(`Failed to persist setting '${key}': ${code || err.message}`, 'Settings');
            return false;
        }
        logger_1.logger.info(`Settings updated: ${key}`, 'Settings', { key, value: toPersist });
        // Settings are global: cascade this change to every OTHER window so all
        // windows stay in unison (e.g. a theme switch applies everywhere at once).
        // This is the deterministic in-app path; the settings file watcher handles
        // external (maestro-cli) edits. The sender is skipped deliberately - see
        // notifyPeerWindows.
        notifyPeerWindows(event?.sender?.id);
        // Pointing at a different gh binary invalidates every cached gh fact:
        // detection, resolved path, and auth status were all reached against the
        // old one. Without this the new path is ignored until the app restarts.
        if (key === 'ghPath') {
            (0, cliDetection_1.clearGhCache)();
            logger_1.logger.info('Cleared gh CLI detection cache after ghPath change', 'Settings');
        }
        const webServer = getWebServer();
        // Broadcast theme changes to connected web clients
        if (key === 'activeThemeId' && webServer && webServer.getWebClientCount() > 0) {
            const theme = (0, themes_1.getThemeById)(value);
            if (theme) {
                webServer.broadcastThemeChange(theme);
                logger_1.logger.info(`Broadcasted theme change to web clients: ${value}`, 'WebServer');
            }
        }
        // Broadcast Bionify reading-mode changes to connected web clients
        if (key === 'bionifyReadingMode' && webServer && webServer.getWebClientCount() > 0) {
            webServer.broadcastBionifyReadingModeChange(Boolean(value));
            logger_1.logger.info(`Broadcasted Bionify reading mode change to web clients: ${Boolean(value)}`, 'WebServer');
        }
        // Broadcast custom commands changes to connected web clients
        if (key === 'customAICommands' && webServer && webServer.getWebClientCount() > 0) {
            webServer.broadcastCustomCommands(value);
            logger_1.logger.info(`Broadcasted custom commands change to web clients: ${value.length} commands`, 'WebServer');
        }
        // Broadcast generic web-relevant settings to connected web clients so
        // desktop-originated edits land live (no reload required). The matching
        // web→desktop write path also calls broadcastSettingsChanged via the
        // same snapshot helper.
        if (web_settings_snapshot_1.WEB_SETTINGS_BROADCAST_KEYS.has(key) && webServer && webServer.getWebClientCount() > 0) {
            webServer.broadcastSettingsChanged((0, web_settings_snapshot_1.buildWebSettingsSnapshot)(settingsStore));
        }
        return true;
    });
    electron_1.ipcMain.handle('settings:getAll', async () => {
        const settings = settingsStore.store;
        logger_1.logger.debug('All settings retrieved', 'Settings', { count: Object.keys(settings).length });
        return settings;
    });
    // Sessions persistence
    // The orphan repair runs on the first load of this process only, before any
    // renderer holds state. A later load (a reload, a second window, a browser
    // bootstrap) races renderers that are mid-write, where dropping a record is
    // never safe.
    let orphanRepairDone = false;
    const loadStoredSessions = async () => {
        const sessions = sessionsStore.get('sessions', []);
        // Heal legacy sessions files: relocate any images still stored inline as
        // base64 data URLs into the content-addressed image store, returning
        // lightweight refs. Before this existed, pasted screenshots ballooned
        // maestro-sessions.json to hundreds of MB (264MB in one field trace),
        // freezing the main thread on every read/write. The scan is cheap and a
        // no-op once healed (already-relocated sessions carry only refs). We
        // rewrite the store once so the next launch reads the small file.
        try {
            const { sessions: relocated, relocated: imageCount } = await (0, session_image_store_1.relocateSessionImages)(sessions);
            let toolOutputCount = 0;
            // Tabs with no slot in the strip are closes that did not fully apply
            // (#2008). Restore would put each one back as a chip, so finish the
            // close here. Their transcripts stay in their provider sessions.
            let orphanedTabCount = 0;
            const repairOrphans = !orphanRepairDone;
            orphanRepairDone = true;
            const compacted = relocated.map((session) => {
                const { session: repaired, dropped } = repairOrphans
                    ? (0, tabStripMembership_1.dropOrphanedTabs)(session)
                    : { session, dropped: 0 };
                orphanedTabCount += dropped;
                const result = (0, toolOutput_1.compactSessionToolOutputs)(repaired);
                toolOutputCount += result.compacted;
                return result.session;
            });
            if (imageCount > 0 || toolOutputCount > 0 || orphanedTabCount > 0) {
                sessionsStore.set('sessions', compacted);
                if (imageCount > 0) {
                    logger_1.logger.info(`Relocated ${imageCount} inline session image(s) out of maestro-sessions.json`, 'Sessions');
                }
                if (toolOutputCount > 0) {
                    logger_1.logger.info(`Compacted ${toolOutputCount} oversized tool result(s) in maestro-sessions.json`, 'Sessions');
                }
                if (orphanedTabCount > 0) {
                    logger_1.logger.info(`Removed ${orphanedTabCount} closed tab(s) left without a tab-strip slot in maestro-sessions.json`, 'Sessions');
                }
                logger_1.logger.debug(`Loaded ${compacted.length} sessions from store`, 'Sessions');
                return compacted;
            }
        }
        catch (err) {
            // Never let migration block loading sessions. Fall through and return
            // the sessions as-is; the write boundary will retry on the next save.
            logger_1.logger.warn(`Session migration on load failed: ${err.message}`, 'Sessions', err);
        }
        logger_1.logger.debug(`Loaded ${sessions.length} sessions from store`, 'Sessions');
        return sessions;
    };
    electron_1.ipcMain.handle('sessions:getAll', loadStoredSessions);
    electron_1.ipcMain.handle('sessions:getBootstrap', async () => (await loadStoredSessions()).map(deferred_session_content_1.projectWebSession));
    electron_1.ipcMain.handle('sessions:getDeferredContent', async (_, sessionId, tabId, includeCommands) => (0, deferred_session_content_1.readDeferredContent)(sessionsStore.get('sessions', []).find((item) => item.id === sessionId), sessionId, tabId, includeCommands));
    // Resolve a `maestro-image://` reference (or passthrough data URL) back to a
    // data URL. Used by surfaces that cannot load the maestro-image protocol
    // directly (HTML export, clipboard copy, and any renderer code that needs the
    // raw bytes rather than an <img src>).
    electron_1.ipcMain.handle('images:resolve', async (_, ref) => {
        return (0, session_image_store_1.resolveToDataUrl)(ref);
    });
    electron_1.ipcMain.handle('sessions:getActiveSessionId', async () => {
        // Read-through the pending value so a debounced-but-not-yet-flushed write
        // is still visible to readers.
        if (pendingActiveSessionId !== null)
            return pendingActiveSessionId;
        return sessionsStore.get('activeSessionId', '');
    });
    electron_1.ipcMain.handle('sessions:setActiveSessionId', async (_, id) => {
        // Coalesce rapid navigation into one disk write (see flushActiveSessionId).
        pendingActiveSessionId = id;
        if (activeSessionIdTimer)
            clearTimeout(activeSessionIdTimer);
        activeSessionIdTimer = setTimeout(flushActiveSessionId, ACTIVE_SESSION_ID_DEBOUNCE_MS);
        // Separate, shorter debounce for the plugin event (see flushSessionActivated).
        if (emitPluginEvent && typeof id === 'string' && id) {
            pendingActivatedSessionId = id;
            if (sessionActivatedTimer)
                clearTimeout(sessionActivatedTimer);
            sessionActivatedTimer = setTimeout(flushSessionActivated, SESSION_ACTIVATED_DEBOUNCE_MS);
        }
    });
    /**
     * Incremental session persistence: merge a subset of dirty sessions into
     * the existing stored sessions, optionally removing some by id.
     *
     * This is the preferred path for the renderer's debounced persistence -
     * it avoids cloning + serializing the entire sessions tree on every
     * change. `sessions:setAll` remains as the bootstrap path and as a
     * fallback when no diff baseline is available.
     *
     * Semantics:
     *  - `updates`: sessions to merge. If id matches an existing session,
     *    replaces it. If id is new, appends it. Order of new sessions
     *    follows the order in `updates`.
     *  - `removeIds`: sessions to remove. Applied alongside updates; a
     *    session in both lists is removed (remove wins).
     *  - Sessions not mentioned in either list are preserved as-is.
     *  - Broadcasts to web clients fire only for the touched sessions
     *    (added / state-changed / explicitly removed).
     */
    electron_1.ipcMain.handle('sessions:setMany', queueWrite(async (event, input = [], removeIds = []) => {
        // Relocate any freshly-pasted inline images (data URLs) in the dirty
        // sessions to the image store before they hit disk, so the sessions
        // JSON only ever grows by lightweight refs.
        const { sessions: relocatedUpdates } = await (0, session_image_store_1.relocateSessionImages)(input);
        const previousSessions = sessionsStore.get('sessions', []);
        const previousMap = new Map(previousSessions.map((s) => [s.id, s]));
        // Drop any agent this write would resurrect: another client closed it
        // moments ago and this flush was already in flight with a stale copy.
        const liveUpdates = dropResurrections(relocatedUpdates, new Set(previousMap.keys()));
        const updates = (0, bridgeHandlers_1.isBridgeInvokeEvent)(event)
            ? keepStoredAiTabs(liveUpdates, previousMap)
            : liveUpdates;
        const removeSet = new Set(removeIds);
        const updateMap = new Map(updates.map((s) => [s.id, s]));
        // Build merged array preserving the existing order. Apply updates and
        // skip removals in a single pass, then append any new sessions whose
        // ids weren't seen in the existing array.
        const merged = [];
        for (const prev of previousSessions) {
            if (removeSet.has(prev.id))
                continue;
            const update = updateMap.get(prev.id);
            if (update) {
                merged.push((0, deferred_session_content_1.mergeDeferredSessionContent)(update, prev));
                updateMap.delete(prev.id);
            }
            else {
                merged.push(prev);
            }
        }
        for (const newSession of updateMap.values()) {
            if (removeSet.has(newSession.id))
                continue;
            merged.push((0, deferred_session_content_1.mergeDeferredSessionContent)(newSession, undefined));
        }
        const sessionsToPersist = merged.map((session) => (0, toolOutput_1.compactSessionToolOutputs)(session).session);
        // Lifecycle logging (parallel to setAll's debug logs)
        for (const session of updates) {
            if (!previousMap.has(session.id) && !removeSet.has(session.id)) {
                logger_1.logger.debug('Session created', 'Sessions', {
                    sessionId: session.id,
                    name: session.name,
                    toolType: session.toolType,
                    cwd: session.cwd,
                });
            }
        }
        for (const id of removeIds) {
            const prev = previousMap.get(id);
            if (prev) {
                logger_1.logger.debug('Session destroyed', 'Sessions', {
                    sessionId: prev.id,
                    name: prev.name,
                });
            }
        }
        const webServer = getWebServer();
        if (webServer && webServer.getWebClientCount() > 0) {
            for (const session of updates) {
                if (removeSet.has(session.id))
                    continue;
                const prev = previousMap.get(session.id);
                if (prev) {
                    if (prev.state !== session.state ||
                        prev.inputMode !== session.inputMode ||
                        prev.name !== session.name ||
                        prev.cwd !== session.cwd ||
                        cliActivityChanged(prev.cliActivity, session.cliActivity)) {
                        webServer.broadcastSessionStateChange(session.id, session.state, {
                            name: session.name,
                            toolType: session.toolType,
                            inputMode: session.inputMode,
                            cwd: session.cwd,
                            cliActivity: session.cliActivity,
                        });
                    }
                }
                else {
                    webServer.broadcastSessionAdded({
                        id: session.id,
                        name: session.name,
                        toolType: session.toolType,
                        state: session.state,
                        inputMode: session.inputMode,
                        cwd: session.cwd,
                        groupId: session.groupId || null,
                        groupName: session.groupName || null,
                        groupEmoji: session.groupEmoji || null,
                        parentSessionId: session.parentSessionId || null,
                        worktreeBranch: session.worktreeBranch || null,
                    });
                }
            }
            for (const id of removeIds) {
                if (previousMap.has(id)) {
                    webServer.broadcastSessionRemoved(id);
                }
            }
        }
        try {
            await (0, sessions_backup_1.backupSessionsBeforeWipe)(previousSessions, sessionsToPersist, sessionsStore.path);
            sessionsStore.set('sessions', sessionsToPersist);
            // Preserve the renderer acknowledgement contract: true means this
            // revision reached disk, not merely the in-memory cache.
            await flushSessionWrites();
        }
        catch (err) {
            const code = err.code;
            // Recoverable filesystem errors - the next debounced flush will
            // retry when conditions improve. Log warn and return false so
            // the renderer's flush path can mark the write as unconfirmed.
            if (code === 'ENOSPC' || code === 'ENFILE' || code === 'EMFILE') {
                logger_1.logger.warn(`Failed to persist sessions (setMany): ${code}`, 'Sessions');
                return false;
            }
            // Anything else is unexpected - log error and rethrow so
            // withIpcErrorLogging surfaces it to Sentry. Per CLAUDE.md
            // §"Error Handling & Sentry", silent swallows hide bugs from
            // production telemetry.
            logger_1.logger.error(`Unexpected error persisting sessions (setMany): ${err.message}`, 'Sessions', err);
            throw err;
        }
        // Crash-report context (agent count + provider types); no-op unless changed.
        (0, sentry_1.noteSentryAgentInventory)(sessionsToPersist);
        // Tell the other clients (desktop windows + web-desktop) what entered and
        // left, so an agent created or closed in one of them stops being
        // invisible to - and resurrectable by - the rest.
        const removedIds = removeIds.filter((id) => previousMap.has(id));
        rememberRemovedSessions(removedIds);
        // A closed agent can never produce another turn, so drop whatever the
        // spawn path noted about who was driving its tabs.
        for (const id of removedIds)
            (0, turn_attribution_1.forgetAgentActors)(id);
        broadcastSessionLifecycle(senderWebContentsIdOf(event), {
            added: sessionsToPersist.filter((s) => !previousMap.has(s.id) && !removeSet.has(s.id)),
            removedIds,
        });
        // Surface metadata-only lifecycle events to subscribed plugins
        // (events:subscribe). Re-authorized per delivery against live grants.
        if (emitPluginEvent) {
            const at = new Date().toISOString();
            for (const event of (0, plugin_session_events_1.buildSessionLifecycleEvents)(previousMap, sessionsToPersist, at)) {
                emitPluginEvent(event);
            }
        }
        return true;
    }));
    electron_1.ipcMain.handle('sessions:setAll', queueWrite(async (event, input) => {
        // Relocate inline images (data URLs) out of the sessions before they hit
        // disk. setAll is the bootstrap/first-flush path, so this also migrates a
        // legacy in-memory sessions tree the first time it is persisted.
        const { sessions: relocatedSessions } = await (0, session_image_store_1.relocateSessionImages)(input);
        // Get previous sessions to detect changes
        const previousSessions = sessionsStore.get('sessions', []);
        const previousSessionMap = new Map(previousSessions.map((s) => [s.id, s]));
        // Same resurrection guard as setMany: a client that loaded before another
        // closed an agent still carries it, and this path would write it back.
        const liveSessions = dropResurrections(relocatedSessions, new Set(previousSessionMap.keys()));
        const sessions = (0, bridgeHandlers_1.isBridgeInvokeEvent)(event)
            ? keepStoredAiTabs(liveSessions, previousSessionMap)
            : liveSessions;
        const incomingIds = new Set(sessions.map((s) => s.id));
        // setAll is a client's opening snapshot, so an omitted id means the client
        // never saw that agent. Only setMany's explicit removeIds may delete one.
        for (const previousSession of previousSessions) {
            if (!incomingIds.has(previousSession.id)) {
                sessions.push(previousSession);
            }
        }
        const sessionsToPersist = sessions.map((session) => (0, toolOutput_1.compactSessionToolOutputs)((0, deferred_session_content_1.mergeDeferredSessionContent)(session, previousSessionMap.get(session.id))).session);
        // Log session lifecycle events at DEBUG level
        for (const session of sessionsToPersist) {
            const prevSession = previousSessionMap.get(session.id);
            if (!prevSession) {
                // New session created
                logger_1.logger.debug('Session created', 'Sessions', {
                    sessionId: session.id,
                    name: session.name,
                    toolType: session.toolType,
                    cwd: session.cwd,
                });
            }
        }
        const webServer = getWebServer();
        // Detect and broadcast changes to web clients
        if (webServer && webServer.getWebClientCount() > 0) {
            // Check for state changes in existing sessions
            for (const session of sessionsToPersist) {
                const prevSession = previousSessionMap.get(session.id);
                if (prevSession) {
                    // Session exists - check if state or other tracked properties changed
                    if (prevSession.state !== session.state ||
                        prevSession.inputMode !== session.inputMode ||
                        prevSession.name !== session.name ||
                        prevSession.cwd !== session.cwd ||
                        cliActivityChanged(prevSession.cliActivity, session.cliActivity)) {
                        webServer.broadcastSessionStateChange(session.id, session.state, {
                            name: session.name,
                            toolType: session.toolType,
                            inputMode: session.inputMode,
                            cwd: session.cwd,
                            cliActivity: session.cliActivity,
                        });
                    }
                }
                else {
                    // New session added
                    webServer.broadcastSessionAdded({
                        id: session.id,
                        name: session.name,
                        toolType: session.toolType,
                        state: session.state,
                        inputMode: session.inputMode,
                        cwd: session.cwd,
                        groupId: session.groupId || null,
                        groupName: session.groupName || null,
                        groupEmoji: session.groupEmoji || null,
                        parentSessionId: session.parentSessionId || null,
                        worktreeBranch: session.worktreeBranch || null,
                        autoRunFolderPath: session.autoRunFolderPath || null,
                    });
                }
            }
        }
        try {
            sessionsStore.set('sessions', sessionsToPersist);
            await flushSessionWrites();
        }
        catch (err) {
            // ENOSPC, ENFILE, or JSON serialization failures are recoverable -
            // the next debounced write will succeed when conditions improve.
            // Log but don't throw so the renderer doesn't see an unhandled rejection.
            const code = err.code;
            logger_1.logger.warn(`Failed to persist sessions: ${code || err.message}`, 'Sessions');
            return false;
        }
        // Crash-report context (agent count + provider types); no-op unless changed.
        (0, sentry_1.noteSentryAgentInventory)(sessionsToPersist);
        // Tell the other clients about agents this bootstrap flush introduced.
        // Only ADDITIONS travel from here: setAll is a client's opening statement
        // of its own tree, made before it can have heard about anything a peer
        // created since it loaded, so treating an absent id as a close would let
        // one client's stale snapshot delete another's live agents. Real closes
        // arrive as explicit `removeIds` through setMany.
        broadcastSessionLifecycle(senderWebContentsIdOf(event), {
            added: sessionsToPersist.filter((s) => !previousSessionMap.has(s.id)),
            removedIds: [],
        });
        // Surface metadata-only lifecycle events to subscribed plugins
        // (events:subscribe). Re-authorized per delivery against live grants.
        if (emitPluginEvent) {
            const at = new Date().toISOString();
            for (const event of (0, plugin_session_events_1.buildSessionLifecycleEvents)(previousSessionMap, sessionsToPersist, at)) {
                emitPluginEvent(event);
            }
        }
        return true;
    }));
    // Groups persistence
    electron_1.ipcMain.handle('groups:getAll', async () => {
        return groupsStore.get('groups', []);
    });
    electron_1.ipcMain.handle('groups:setAll', async (_, groups) => {
        try {
            // Back the registry up before letting an empty one replace it.
            //
            // Emptying the group registry is unrecoverable: the group rows carry the
            // names, emoji and collapsed state, and nothing else on disk holds a
            // second copy. Agents keep their `groupId`, so the ids survive and point
            // at rows that no longer exist. A single bad write costs the user every
            // group they have.
            //
            // Deleting the last group is a legitimate thing to do, so this does not
            // refuse the write - it keeps a copy first, which turns a permanent loss
            // into a recoverable one. It sits here rather than in the renderer on
            // purpose: the CLI (`remove-group`) and the web bridge reach the store
            // through this same handler, so guarding at one caller would not cover
            // the others.
            await (0, groups_backup_1.backupGroupsBeforeWipe)(groupsStore, groups);
            groupsStore.set('groups', groups);
        }
        catch (err) {
            const code = err.code;
            logger_1.logger.warn(`Failed to persist groups: ${code || err.message}`, 'Groups');
            return false;
        }
        return true;
    });
    // CLI activity (for detecting when CLI is running playbooks)
    electron_1.ipcMain.handle('cli:getActivity', async () => {
        try {
            const cliActivityPath = path.join(electron_1.app.getPath('userData'), 'cli-activity.json');
            const content = await fs.readFile(cliActivityPath, 'utf-8');
            const data = JSON.parse(content);
            return data.activities || [];
        }
        catch {
            // File doesn't exist or is invalid - return empty array
            return [];
        }
    });
    return { noteSessionActivated };
}
