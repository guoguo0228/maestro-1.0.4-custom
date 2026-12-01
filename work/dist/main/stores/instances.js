"use strict";
/**
 * Store Instances
 *
 * Manages store instance lifecycle:
 * - Store instance variables (private)
 * - Initialization function
 * - Path caching
 *
 * The actual getter functions are in getters.ts to keep this file focused
 * on initialization logic only.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initializeStores = initializeStores;
exports.isInitialized = isInitialized;
exports.getStoreInstances = getStoreInstances;
exports.getCachedPaths = getCachedPaths;
exports.flushPendingSessionWritesSync = flushPendingSessionWritesSync;
exports.flushPendingSessionWrites = flushPendingSessionWrites;
const path_1 = __importDefault(require("path"));
const electron_1 = require("electron");
const electron_store_1 = __importDefault(require("electron-store"));
const corrupt_store_recovery_1 = require("./corrupt-store-recovery");
const defaults_1 = require("./defaults");
const syncPath_1 = require("../../shared/syncPath");
const multi_window_state_1 = require("./migrations/multi-window-state");
const window_state_persistence_1 = require("../window-state-persistence");
const write_tracker_1 = require("./write-tracker");
const deferred_writes_1 = require("./deferred-writes");
/**
 * `deserialize` hook for the store named `name` under `cwd`.
 *
 * The path has to be rebuilt here rather than read off the Store, because conf
 * calls `deserialize` from inside its own constructor - there is no instance to
 * ask yet. It mirrors conf's own `path.resolve(cwd, `${name}.json`)`.
 *
 * See `stores/corrupt-store-recovery.ts` for why this is not a bare JSON.parse.
 */
function deserializeStoreJson(name, cwd) {
    return (0, corrupt_store_recovery_1.createStoreDeserializer)(path_1.default.resolve(cwd, `${name}.json`));
}
// ============================================================================
// Store Instance Variables
// ============================================================================
let _bootstrapStore = null;
let _settingsStore = null;
let _sessionsStore = null;
let _sessionsWriter = null;
let _groupsStore = null;
let _agentConfigsStore = null;
let _agentCapabilitiesStore = null;
let _windowStateStore = null;
let _claudeSessionOriginsStore = null;
let _agentSessionOriginsStore = null;
// Cached paths after initialization
let _syncPath = null;
let _productionDataPath = null;
/**
 * Initialize all stores. Must be called once during app startup,
 * after app.setPath('userData', ...) has been configured.
 *
 * @returns Object containing syncPath and bootstrapStore for further initialization
 */
function initializeStores(options) {
    const { productionDataPath } = options;
    _productionDataPath = productionDataPath;
    const userDataPath = electron_1.app.getPath('userData');
    // 1. Initialize bootstrap store first (determines sync path)
    _bootstrapStore = new electron_store_1.default({
        name: 'maestro-bootstrap',
        cwd: userDataPath,
        defaults: {},
        deserialize: deserializeStoreJson('maestro-bootstrap', userDataPath),
    });
    // 2. Determine sync path
    _syncPath = (0, syncPath_1.resolveStoredSyncPath)(_bootstrapStore.get('customSyncPath'), undefined, true) || userDataPath;
    // Log paths for debugging
    console.log(`[STARTUP] userData path: ${userDataPath}`);
    console.log(`[STARTUP] syncPath (sessions/settings): ${_syncPath}`);
    console.log(`[STARTUP] productionDataPath (agent configs): ${_productionDataPath}`);
    // 3. Initialize all other stores
    // Instrumented so the settings file watcher can tell our own writes from an
    // external edit (maestro-cli, an editor) - see stores/write-tracker.ts.
    _settingsStore = (0, write_tracker_1.trackStoreWrites)(new electron_store_1.default({
        name: 'maestro-settings',
        cwd: _syncPath,
        defaults: defaults_1.SETTINGS_DEFAULTS,
        deserialize: deserializeStoreJson('maestro-settings', _syncPath),
    }), 'maestro-settings.json');
    // The sessions store is read and written far more than any other, and is the
    // only one that grows with agent count into the multi-megabyte range. Served
    // from an in-memory cache and flushed asynchronously so a streaming turn
    // can't block the UI thread that dispatches keyboard input (issue #1501).
    // Safe to cache: single-instance lock, no file watcher, and maestro-cli only
    // reads this file. See stores/deferred-writes.ts.
    const sessionsWriter = (0, deferred_writes_1.deferStoreWrites)(new electron_store_1.default({
        name: 'maestro-sessions',
        cwd: _syncPath,
        defaults: defaults_1.SESSIONS_DEFAULTS,
        deserialize: deserializeStoreJson('maestro-sessions', _syncPath),
    }), 'sessions');
    _sessionsWriter = sessionsWriter;
    _sessionsStore = sessionsWriter.store;
    _groupsStore = new electron_store_1.default({
        name: 'maestro-groups',
        cwd: _syncPath,
        defaults: defaults_1.GROUPS_DEFAULTS,
        deserialize: deserializeStoreJson('maestro-groups', _syncPath),
    });
    // Agent configs are ALWAYS stored in the production path, even in dev mode
    // This ensures agent paths, custom args, and env vars are shared between dev and prod
    _agentConfigsStore = (0, write_tracker_1.trackStoreWrites)(new electron_store_1.default({
        name: 'maestro-agent-configs',
        cwd: _productionDataPath,
        defaults: defaults_1.AGENT_CONFIGS_DEFAULTS,
        deserialize: deserializeStoreJson('maestro-agent-configs', productionDataPath),
    }), 'maestro-agent-configs.json');
    // Agent capability snapshots - keyed by `agentId` or `agentId:remoteUuid`.
    // Per-device because detection state (installed paths, auth status) is
    // inherently local to the machine, even when other agent settings sync.
    _agentCapabilitiesStore = new electron_store_1.default({
        name: 'maestro-agent-capabilities',
        cwd: _productionDataPath,
        defaults: defaults_1.AGENT_CAPABILITIES_DEFAULTS,
        deserialize: deserializeStoreJson('maestro-agent-capabilities', productionDataPath),
    });
    // Window state is intentionally NOT synced - it's per-device
    _windowStateStore = new electron_store_1.default({
        name: 'maestro-window-state',
        defaults: defaults_1.WINDOW_STATE_DEFAULTS,
        // No `cwd` - electron-store defaults it to userData.
        deserialize: deserializeStoreJson('maestro-window-state', userDataPath),
    });
    // Fold any legacy single-window bounds into the multi-window schema. Runs
    // once (keyed on the persisted data), never throws - a window-state hiccup
    // must not block startup. The legacy build showed every agent in its lone
    // window, so the migrated primary inherits the agents that currently exist
    // and stays their catch-all owner.
    (0, multi_window_state_1.migrateWindowStateToMultiWindow)(_windowStateStore, (0, window_state_persistence_1.readExistingAgentIds)(_sessionsStore));
    // Claude session origins - tracks which sessions were created by Maestro
    _claudeSessionOriginsStore = new electron_store_1.default({
        name: 'maestro-claude-session-origins',
        cwd: _syncPath,
        defaults: defaults_1.CLAUDE_SESSION_ORIGINS_DEFAULTS,
        deserialize: deserializeStoreJson('maestro-claude-session-origins', _syncPath),
    });
    // Generic agent session origins - supports all agents (Codex, OpenCode, etc.)
    _agentSessionOriginsStore = new electron_store_1.default({
        name: 'maestro-agent-session-origins',
        cwd: _syncPath,
        defaults: defaults_1.AGENT_SESSION_ORIGINS_DEFAULTS,
        deserialize: deserializeStoreJson('maestro-agent-session-origins', _syncPath),
    });
    return {
        syncPath: _syncPath,
        bootstrapStore: _bootstrapStore,
    };
}
// ============================================================================
// Internal Accessors (used by getters.ts)
// ============================================================================
/** Check if stores have been initialized */
function isInitialized() {
    return _settingsStore !== null;
}
/** Get raw store instances (for getters.ts) */
function getStoreInstances() {
    return {
        bootstrapStore: _bootstrapStore,
        settingsStore: _settingsStore,
        sessionsStore: _sessionsStore,
        groupsStore: _groupsStore,
        agentConfigsStore: _agentConfigsStore,
        agentCapabilitiesStore: _agentCapabilitiesStore,
        windowStateStore: _windowStateStore,
        claudeSessionOriginsStore: _claudeSessionOriginsStore,
        agentSessionOriginsStore: _agentSessionOriginsStore,
    };
}
/** Get cached paths (for getters.ts) */
function getCachedPaths() {
    return {
        syncPath: _syncPath,
        productionDataPath: _productionDataPath,
    };
}
/**
 * Write any pending sessions document to disk synchronously.
 *
 * Sessions are normally flushed asynchronously behind a short coalescing timer
 * (see stores/deferred-writes.ts). On the quit path there is no later tick to
 * rely on - the process is force-exited shortly after cleanup - so the last
 * write has to land before we return. No-op when nothing is pending.
 */
function flushPendingSessionWritesSync() {
    _sessionsWriter?.flushSync();
}
/**
 * Resolve after pending session changes pass through their bounded coalescing
 * window and become durable.
 *
 * Session persistence IPC handlers await this so their boolean acknowledgement
 * retains its original meaning: `true` means the update reached disk, while a
 * rejected write leaves the renderer's diff baseline dirty for a later retry.
 */
async function flushPendingSessionWrites() {
    await _sessionsWriter?.flushAsync();
}
