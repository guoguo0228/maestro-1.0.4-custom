"use strict";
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const platformDetection_1 = require("../shared/platformDetection");
const duration_1 = require("../shared/duration");
const app_menu_1 = require("./app-menu");
const path_1 = __importDefault(require("path"));
const os_1 = __importDefault(require("os"));
const crypto_1 = __importDefault(require("crypto"));
const https = __importStar(require("https"));
const ws_1 = __importDefault(require("ws"));
const promises_1 = require("fs/promises");
// Sentry is imported dynamically below to avoid module-load-time access to electron.app
// which causes "Cannot read properties of undefined (reading 'getAppPath')" errors
const process_manager_1 = require("./process-manager");
const agents_1 = require("./agents");
const agent_config_lookup_1 = require("./agents/agent-config-lookup");
const sentryFilters_1 = require("../shared/sentryFilters");
const sentryContext_1 = require("../shared/sentryContext");
const sentryGrouping_1 = require("../shared/sentryGrouping");
const build_provenance_1 = require("./utils/build-provenance");
const global_hotkey_manager_1 = require("./global-hotkey-manager");
const cue_engine_1 = require("./cue/cue-engine");
const cue_first_party_1 = require("./cue/cue-first-party");
const pianola_lifecycle_1 = require("./pianola/pianola-lifecycle");
const child_process_1 = require("child_process");
const plugin_manager_1 = require("./plugins/plugin-manager");
const publisher_keys_1 = require("../shared/plugins/publisher-keys");
const bundled_plugins_1 = require("./plugins/bundled-plugins");
const spawn_binary_registry_1 = require("./plugins/spawn-binary-registry");
const capability_policy_1 = require("../shared/plugins/capability-policy");
const plugin_dispatch_gate_1 = require("../shared/plugins/plugin-dispatch-gate");
const permission_broker_1 = require("./plugins/permission-broker");
const plugin_sandbox_host_1 = require("./plugins/plugin-sandbox-host");
const plugin_background_supervisor_1 = require("./plugins/plugin-background-supervisor");
const plugin_grouping_registry_1 = require("./plugins/plugin-grouping-registry");
const plugin_manager_singleton_1 = require("./plugins/plugin-manager-singleton");
const plugin_scheduler_host_1 = require("./plugins/plugin-scheduler-host");
const plugin_host_handlers_1 = require("./plugins/plugin-host-handlers");
const cadenza_bridge_1 = require("./cadenza-bridge");
const plugin_host_view_bridge_1 = require("./plugin-host-view-bridge");
const action_guard_1 = require("./plugins/action-guard");
const plugin_kv_store_1 = require("./plugins/plugin-kv-store");
const plugin_event_bus_1 = require("./plugins/plugin-event-bus");
const net_egress_guard_1 = require("./plugins/net-egress-guard");
// [UiCommandeer] WS-ui-command host bridge (see runUiCommand wiring below).
const run_ui_command_1 = require("./plugins/run-ui-command");
const permissions_1 = require("../shared/plugins/permissions");
const authorization_ledger_1 = require("./plugins/authorization-ledger");
const first_party_bridge_1 = require("./plugins/first-party-bridge");
const first_party_1 = require("../shared/plugins/first-party");
const plugin_identity_1 = require("./plugins/plugin-identity");
const plugin_manifest_1 = require("../shared/plugins/plugin-manifest");
const consent_minter_1 = require("./plugins/consent-minter");
const consent_window_1 = require("./plugins/consent-window");
const cue_telemetry_1 = require("./cue/cue-telemetry");
const cue_executor_1 = require("./cue/cue-executor");
const { unacceptedProviderDenial } = require("./security/local-managed-launch");
const cue_shell_executor_1 = require("./cue/cue-shell-executor");
const cue_cli_executor_1 = require("./cue/cue-cli-executor");
const cue_notify_executor_1 = require("./cue/cue-notify-executor");
const cue_auth_detector_1 = require("./cue/cue-auth-detector");
const cue_susfactor_1 = require("./cue/cue-susfactor");
const cue_notify_bridge_1 = require("./cue/cue-notify-bridge");
const agentMetadata_1 = require("../shared/agentMetadata");
const logger_1 = require("./utils/logger");
const tunnel_manager_1 = require("./tunnel-manager");
const power_manager_1 = require("./power-manager");
const history_manager_1 = require("./history-manager");
const dispatch_callbacks_1 = require("./dispatch-callbacks");
const history_1 = require("../shared/history");
const retention_1 = require("../shared/cue/retention");
const turn_settings_1 = require("../shared/cue/turn-settings");
const autorunTurnSettings_1 = require("../shared/autorunTurnSettings");
const encoreFeatureDefaults_1 = require("../shared/encoreFeatureDefaults");
const stores_1 = require("./stores");
const migrations_1 = require("./stores/migrations");
const claude_session_names_backfill_1 = require("./stores/migrations/claude-session-names-backfill");
const handlers_1 = require("./ipc/handlers");
const bootstrap_1 = require("./ipc/bootstrap");
const coworking_bridge_1 = require("./coworking/coworking-bridge");
const stats_1 = require("./stats");
const ssh_remote_resolver_1 = require("./utils/ssh-remote-resolver");
const group_chat_moderator_1 = require("./group-chat/group-chat-moderator");
const group_chat_router_1 = require("./group-chat/group-chat-router");
const prompt_manager_1 = require("./prompt-manager");
const sentry_1 = require("./utils/sentry");
const session_image_store_1 = require("./storage/session-image-store");
const session_image_thumbnails_1 = require("./storage/session-image-thumbnails");
const concerto_html_1 = require("../shared/concerto-html");
const concerto_html_2 = require("./concerto-html");
const mediaTypes_1 = require("../shared/mediaTypes");
const media_stream_1 = require("./media/media-stream");
const parquet_file_1 = require("./parquet/parquet-file");
const constants_1 = require("./constants");
// initAutoUpdater is now used by window-manager.ts (Phase 4 refactoring)
const wslDetector_1 = require("./utils/wslDetector");
const deep_links_1 = require("./deep-links");
// Extracted modules (Phase 1 refactoring)
const process_listeners_wiring_1 = require("./process-listeners-wiring");
// Phase 2 refactoring - dependency injection
const safe_send_1 = require("./utils/safe-send");
const capability_snapshot_1 = require("./agents/capability-snapshot");
const model_discovery_1 = require("./agents/model-discovery");
const web_server_factory_1 = require("./web-server/web-server-factory");
const live_mode_1 = require("./web-server/live-mode");
// Phase 4 refactoring - app lifecycle
const app_lifecycle_1 = require("./app-lifecycle");
// Multi-window registry (single source of truth for window<->session ownership)
const window_registry_1 = require("./window-registry");
// Multi-window startup restore: turn the persisted MultiWindowState back into
// window-creation specs (pruning agents that no longer exist).
const window_state_persistence_1 = require("./window-state-persistence");
const setup_capture_listener_1 = require("./agent-run/setup-capture-listener");
const broadcast_1 = require("./agent-run/broadcast");
const ssh_reachability_1 = require("./ssh-reachability");
const ssh_remote_manager_1 = require("./ssh-remote-manager");
const getters_1 = require("./stores/getters");
const store_watcher_1 = require("./agent-run/store-watcher");
const setup_recovery_1 = require("./agent-run/setup-recovery");
const timezone_watcher_1 = require("./utils/timezone-watcher");
const sleep_tracker_1 = require("./utils/sleep-tracker");
const cliDetection_1 = require("./utils/cliDetection");
const wakatime_manager_1 = require("./wakatime-manager");
const wakatime_instance_1 = require("./wakatime-instance");
const maestro_cli_manager_1 = require("./maestro-cli-manager");
const claude_interactive_replay_1 = require("./agents/claude-interactive-replay");
const claude_usage_sampler_1 = require("./agents/claude-usage-sampler");
const claudeUsageStore_1 = require("./stores/claudeUsageStore");
const quotaAccountsStore_1 = require("./stores/quotaAccountsStore");
const claude_usage_startup_1 = require("./agents/claude-usage-startup");
const usage_refresh_scheduler_1 = require("./agents/usage-refresh-scheduler");
// ============================================================================
// Data Directory Configuration (MUST happen before any Store initialization)
// ============================================================================
// Store type definitions are imported from ./stores/types.ts
const isDevelopment = process.env.NODE_ENV === 'development';
// Electron 41 / Chromium 138 forbid ES module imports from `file://` URLs (the
// production entry chunk loads but its `import { ... } from "./..."` statements
// fail with "Failed to fetch dynamically imported module" and the React app
// never mounts). Serve the production renderer through a custom `app://`
// scheme so static and dynamic ES module imports succeed under a normal
// http(s)-style origin.
const RENDERER_SCHEME = 'app';
// Serves pasted conversation images relocated out of maestro-sessions.json by
// the session image store (see src/main/storage/session-image-store.ts). Refs
// look like `maestro-image://store/<sha256>.<ext>` and are loaded directly by
// `<img src>` in the transcript, so the image bytes never re-enter the JSON
// blob or the IPC payload. Registered in dev AND prod so images render in both.
const IMAGE_SCHEME = 'maestro-image';
{
    const privilegedSchemes = [
        {
            scheme: IMAGE_SCHEME,
            privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
        },
        {
            scheme: concerto_html_1.CONCERTO_HTML_SCHEME,
            privileges: { standard: true, secure: true },
        },
        // Streams local audio/video into <audio>/<video> in the file preview.
        // `stream: true` keeps range responses flowing chunk-by-chunk instead of
        // buffering, which is what makes seeking a multi-GB video cheap.
        {
            scheme: mediaTypes_1.MEDIA_SCHEME,
            privileges: {
                standard: true,
                secure: true,
                supportFetchAPI: true,
                corsEnabled: true,
                stream: true,
            },
        },
    ];
    if (!isDevelopment) {
        privilegedSchemes.push({
            scheme: RENDERER_SCHEME,
            privileges: {
                standard: true,
                secure: true,
                supportFetchAPI: true,
                corsEnabled: true,
                stream: true,
            },
        });
    }
    electron_1.protocol.registerSchemesAsPrivileged(privilegedSchemes);
}
// Capture the production data path before any modification
// Used for stores that should be shared between dev and prod (e.g., agent configs).
// A demo profile shares nothing: see resolveSharedDataPath.
const productionDataPath = (0, constants_1.resolveSharedDataPath)(electron_1.app.getPath('userData'));
// Demo mode: use a separate data directory for fresh demos
if (constants_1.DEMO_MODE) {
    electron_1.app.setPath('userData', constants_1.DEMO_DATA_PATH);
    console.log(`[DEMO MODE] Using data directory: ${constants_1.DEMO_DATA_PATH}`);
}
// Development mode: use a separate data directory to allow running alongside production
// This prevents database lock conflicts (e.g., Service Worker storage)
// Set USE_PROD_DATA=1 to use the production data directory instead (requires closing production app)
if (isDevelopment && !constants_1.DEMO_MODE && !process.env.USE_PROD_DATA) {
    const devDataPath = path_1.default.join(electron_1.app.getPath('userData'), '..', 'maestro-dev');
    electron_1.app.setPath('userData', devDataPath);
    console.log(`[DEV MODE] Using data directory: ${devDataPath}`);
}
else if (isDevelopment && process.env.USE_PROD_DATA) {
    console.log(`[DEV MODE] Using production data directory: ${electron_1.app.getPath('userData')}`);
}
// Publish the resolved userData path so shared/cli-server-discovery.ts (used by
// both this main process and the maestro-cli) writes/reads the discovery file
// in the same data directory the app actually uses. Without this, dev and prod
// would clobber each other's cli-server.json at the hardcoded platform default.
process.env.MAESTRO_USER_DATA = electron_1.app.getPath('userData');
// ============================================================================
// Store Initialization (after userData path is configured)
// ============================================================================
// All stores are initialized via initializeStores() from ./stores module
const { syncPath, bootstrapStore } = (0, stores_1.initializeStores)({ productionDataPath });
// Point the session image store at the sync path so pasted conversation images
// live alongside the sessions file (in <syncPath>/session-images/) rather than
// inline as base64 inside maestro-sessions.json.
(0, session_image_store_1.configureImageStore)(syncPath);
// Get early settings before Sentry init (for crash reporting and GPU acceleration)
const { crashReportingEnabled, disableGpuAcceleration, useNativeTitleBar, autoHideMenuBar } = (0, stores_1.getEarlySettings)(syncPath);
// Disable GPU hardware acceleration if user has opted out or in WSL environment
// Must be called before app.ready event
// In WSL, GPU acceleration is auto-disabled due to EGL/GPU process crash issues
if (disableGpuAcceleration) {
    electron_1.app.disableHardwareAcceleration();
    console.log('[STARTUP] GPU hardware acceleration disabled');
}
// Generate installation ID on first run (one-time generation)
// This creates a unique identifier per Maestro installation for telemetry differentiation
const store = (0, stores_1.getSettingsStore)();
let installationId = store.get('installationId');
// An installationId already on disk means this settings store existed before
// this boot, i.e. the app has launched before. Record that once, permanently -
// it is how the renderer tells a returning user who deleted every agent from a
// genuinely new install (sessions.length alone reads both as "new").
if (installationId && !store.get('hasPriorInstallation')) {
    store.set('hasPriorInstallation', true);
}
if (!installationId) {
    installationId = crypto_1.default.randomUUID();
    store.set('installationId', installationId);
    logger_1.logger.info('Generated new installation ID', 'Startup', { installationId });
}
// Run one-shot settings-store migrations (idempotent - each migration owns
// its own marker). Mirrors the installation-ID generator above as the
// canonical "first thing we do after the settings store is up" hook.
(0, migrations_1.runSettingsMigrations)(store);
// Initialize WakaTime heartbeat manager
const wakatimeManager = new wakatime_manager_1.WakaTimeManager(store, electron_1.app.getVersion());
// Publish it so Cue (which spawns agents outside the ProcessManager) shares
// this instance's debounce and CLI-install state instead of making its own.
(0, wakatime_instance_1.setWakaTimeManager)(wakatimeManager);
const maestroCliManager = new maestro_cli_manager_1.MaestroCliManager();
// Repair an AppImage-installed shim when an update renamed the AppImage, or
// when an older build recorded a /tmp/.mount_* path that is gone. Fire and
// forget: the shim is marker-guarded, and a failed repair must not block startup.
void maestroCliManager.healAppImageShim();
// Auto-install WakaTime CLI on startup if enabled
if (store.get('wakatimeEnabled', false)) {
    wakatimeManager.ensureCliInstalled();
}
// Auto-install WakaTime CLI when user enables the feature
store.onDidChange('wakatimeEnabled', (newValue) => {
    if (newValue === true) {
        wakatimeManager.ensureCliInstalled();
    }
});
// Initialize Sentry for crash reporting (dynamic import to avoid module-load-time errors)
// Only enable in production - skip during development to avoid noise from hot-reload artifacts
// The dynamic import is necessary because @sentry/electron accesses electron.app at module load time
// which fails if the module is imported before app.whenReady() in some Node/Electron version combinations
//
// The DSN is NOT in source. It comes from dist/build-provenance.json, injected at
// package time from a CI secret, so a build from source has no DSN and this block is
// skipped entirely: the build reports nowhere. That is what keeps fork builds out of
// our Sentry project, and equally keeps fork users' telemetry out of it. Full
// rationale in src/shared/buildProvenance.ts.
const buildProvenance = (0, build_provenance_1.getBuildProvenance)();
if (crashReportingEnabled && !isDevelopment && !buildProvenance.sentryDsn) {
    logger_1.logger.info('Crash reporting is off: this build carries no Sentry DSN. Set MAESTRO_SENTRY_DSN to report to your own Sentry project.', 'Startup');
}
if (crashReportingEnabled && !isDevelopment && buildProvenance.sentryDsn) {
    const sentryDsn = buildProvenance.sentryDsn;
    Promise.resolve().then(() => __importStar(require('@sentry/electron/main'))).then(({ init, setTags, IPCMode }) => {
        const version = electron_1.app.getVersion();
        init({
            dsn: sentryDsn,
            // Identify the install (a random GUID, never anything about the person)
            // on the scope from the first event, rather than tagging it after init.
            // `user.id` is what Sentry's Users column, "users affected" alert
            // conditions, and crash-free-user rates count; without it every issue
            // read "Users 0". The tags ride `initialScope` for the same reason: an
            // event captured before the post-init `setTag` calls ran used to miss
            // them, and a minidump found on the next launch reads this persisted
            // scope.
            initialScope: {
                user: (0, sentryContext_1.sentryUserForInstallation)(installationId),
                tags: {
                    installationId,
                    // Release channel (rc vs stable): RC builds use a -RC suffix
                    // (e.g., 0.16.1-RC), stable builds use plain semver.
                    channel: version.includes('-RC') ? 'rc' : 'stable',
                    // Distinguish our own release builds from a fork that supplied its
                    // own DSN. Only official builds should ever reach the
                    // smash-labs/maestro project, so an `unofficial` event there means
                    // the provenance gate has a hole in it.
                    build: buildProvenance.official ? 'official' : 'unofficial',
                },
            },
            // Set release version for better debugging
            release: electron_1.app.getVersion(),
            // Use Classic IPC mode to avoid "sentry-ipc:// URL scheme not supported" errors
            // See: https://github.com/getsentry/sentry-electron/issues/661
            ipcMode: IPCMode.Classic,
            // Only send errors, not performance data
            tracesSampleRate: 0,
            // PERF: drop console breadcrumbs. Sentry's default Breadcrumbs
            // integration wraps every console.* to capture a breadcrumb, and a
            // field trace showed that wrapper (addConsoleBreadcrumb) as the single
            // largest JS CPU consumer. Our logger console.*s on every info+ entry,
            // so this taxed every log line. Console output is still retained via the
            // logger, file logs, and the LogViewer; crash reporting is unaffected.
            beforeBreadcrumb(breadcrumb) {
                return breadcrumb.category === 'console' ? null : breadcrumb;
            },
            // Filter out sensitive data + unfixable OS / Chromium / user-env noise.
            // See src/shared/sentryFilters.ts for the full classification.
            beforeSend(event) {
                if ((0, sentryFilters_1.shouldDropSentryEvent)(event)) {
                    return null;
                }
                if (event.user) {
                    delete event.user.ip_address;
                    delete event.user.email;
                }
                // One issue per process type for V8 OOMs, not one per failing
                // allocation site. See src/shared/sentryGrouping.ts. The tag lets one
                // search find every OOM across those per-process issues.
                const oomFingerprint = (0, sentryGrouping_1.v8OomFingerprint)(event);
                if (oomFingerprint) {
                    event.fingerprint = oomFingerprint;
                    event.tags = { ...event.tags, 'native.crash': 'v8-oom' };
                }
                return event;
            },
        });
        // Auto Run / agent context recorded before Sentry finished loading, and
        // every change after it (see setSentryScopeTags).
        (0, sentry_1.attachSentryScopeTags)({ setTags });
        // Start memory monitoring for crash diagnostics (MAESTRO-5A/4Y)
        // Records breadcrumbs with memory state every minute, warns above 1GB heap
        Promise.resolve().then(() => __importStar(require('./utils/sentry'))).then(({ startMemoryMonitoring }) => {
            startMemoryMonitoring(1024, 60000);
        })
            .catch((err) => {
            logger_1.logger.warn('Failed to start memory monitoring', 'Startup', { error: String(err) });
        });
        // Tag the scope with the main heap so a main-process OOM minidump says
        // how much it was carrying when it died (#1862). Agent and Auto Run
        // counts are written on change instead (see setSentryScopeTags).
        Promise.resolve().then(() => __importStar(require('./utils/heap-guard'))).then(({ startCrashContextSampling }) => {
            startCrashContextSampling();
        })
            .catch((err) => {
            logger_1.logger.warn('Failed to start crash context sampling', 'Startup', {
                error: String(err),
            });
        });
    })
        .catch((err) => {
        logger_1.logger.warn('Failed to initialize Sentry', 'Startup', { error: String(err) });
    });
}
// Create local references to stores for use throughout this module
// These are convenience variables - the actual stores are managed by ./stores module
const sessionsStore = (0, stores_1.getSessionsStore)();
// Crash-report context: which agent types are configured and what background
// work is in flight. Both are only counts and agent TYPE ids (never names,
// paths, or prompts) and are pushed to the Sentry scope only when they change,
// so an event costs nothing extra. The inventory is refreshed by the sessions
// persistence handlers; the work context follows the power manager's block
// reasons, which every Auto Run, agent turn, Cue run, and group chat round
// registers whether or not sleep prevention is enabled.
(0, sentry_1.noteSentryAgentInventory)(sessionsStore.get('sessions', []));
(0, sentry_1.noteSentryWorkReasons)(power_manager_1.powerManager.getStatus().reasons);
power_manager_1.powerManager.onReasonsChanged(sentry_1.noteSentryWorkReasons);
const groupsStore = (0, stores_1.getGroupsStore)();
const agentConfigsStore = (0, stores_1.getAgentConfigsStore)();
const agentCapabilitiesStore = (0, stores_1.getAgentCapabilitiesStore)();
const windowStateStore = (0, stores_1.getWindowStateStore)();
const claudeSessionOriginsStore = (0, stores_1.getClaudeSessionOriginsStore)();
const agentSessionOriginsStore = (0, stores_1.getAgentSessionOriginsStore)();
const { getAgentConfigForAgent, getCustomEnvVarsForAgent } = (0, agent_config_lookup_1.createAgentConfigLookup)(agentConfigsStore);
// Note: History storage is now handled by HistoryManager which uses per-session files
// in the history/ directory. The legacy maestro-history.json file is migrated automatically.
// See src/main/history-manager.ts for details.
let mainWindow = null;
let processManager = null;
let webServer = null;
let agentDetector = null;
let cueEngine = null;
let pianolaSupervisor = null;
let pianolaRelearnScheduler = null;
let pluginManager = null;
let pluginScheduler = null;
let pluginSandboxHost = null;
let pluginGroupingRegistry = null;
let pluginBackgroundSupervisor = null;
let pluginAuthStore = null;
let pluginEventBus = null;
// Set by registerPersistenceHandlers (in setupIpcHandlers). Lets the plugin
// focus verbs record into the persistence layer's `session.activated` dedupe so
// the two emit paths never desync. Null before IPC setup / when unavailable.
let noteSessionActivatedInPersistence = null;
let usageRefreshScheduler = null;
let interactiveReplayController = null;
// Create safeSend with dependency injection (Phase 2 refactoring).
// Broadcasts to EVERY open window, not just the primary one - see the
// MULTI-WINDOW INVARIANT in safe-send.ts. Renderers filter agent-scoped
// process:* events to the agents they own.
const safeSend = (0, safe_send_1.createSafeSend)(() => electron_1.BrowserWindow.getAllWindows());
// Hydrate capability snapshots from disk and wire IPC broadcaster so the
// renderer status pills update live as detection / spawn-error events fire.
capability_snapshot_1.capabilitySnapshots.init(agentCapabilitiesStore, (0, capability_snapshot_1.createSnapshotBroadcaster)(safeSend));
// A forced model discovery pushes the fresh list to every open model picker.
(0, model_discovery_1.setModelsRefreshedBroadcaster)(safeSend);
// One dialog per unreachable SSH remote, in every window and web client, fed by
// every path that runs ssh (agent turns, remote-fs, remote git, shell commands).
(0, ssh_reachability_1.configureSshReachability)({
    resolveRemote: getters_1.getSshRemoteById,
    probe: (remote) => ssh_remote_manager_1.sshRemoteManager.probeReachability(remote),
    emit: (event) => safeSend('ssh-remote:reachability', event),
});
// Create CLI activity watcher with dependency injection (Phase 4 refactoring)
const cliWatcher = (0, app_lifecycle_1.createCliWatcher)({
    getMainWindow: () => mainWindow,
    getUserDataPath: () => electron_1.app.getPath('userData'),
});
// Watch for the laptop crossing timezones. Chromium refreshes its renderers on
// an OS timezone change but leaves the main process's V8 date cache stale, so
// without this every local-time Cue schedule would keep firing on the old wall
// clock until the app restarted.
const timeZoneWatcher = (0, timezone_watcher_1.createTimeZoneWatcher)({
    onChange: ({ previousZone, zone }) => {
        if (!cueEngine?.isEnabled())
            return;
        try {
            cueEngine.handleTimeZoneChange(previousZone, zone);
        }
        catch (err) {
            logger_1.logger.error(`Cue handleTimeZoneChange failed: ${err}`, 'TimeZone');
            void (0, sentry_1.captureException)(err, { operation: 'cue.handleTimeZoneChange' });
        }
    },
    onLog: (level, message) => {
        if (level === 'warn')
            logger_1.logger.warn(message, 'TimeZone');
        else
            logger_1.logger.info(message, 'TimeZone');
    },
});
// Create settings file watcher for external changes (e.g., from maestro-cli)
const settingsWatcher = (0, app_lifecycle_1.createSettingsWatcher)({
    // Broadcast to EVERY open window so a settings change (from maestro-cli or
    // another Maestro window) reloads in all of them - not just the main window.
    getBroadcastWindows: () => electron_1.BrowserWindow.getAllWindows(),
    getSettingsPath: () => syncPath,
    getAgentConfigsPath: () => productionDataPath,
    onSettingsChangedExternally: () => {
        // Re-apply settings the MAIN process acts on. Without this, a CLI write
        // updates the file and the renderer while the main process keeps running
        // on the value it read at startup - for sleep prevention that means the
        // OS power assertion stays held after the user has turned the feature off.
        const enabled = store.get('preventSleepEnabled') === true;
        if (enabled !== power_manager_1.powerManager.isEnabled()) {
            power_manager_1.powerManager.setEnabled(enabled);
        }
        const keepDisplayAwake = store.get('preventDisplaySleepEnabled') === true;
        if (keepDisplayAwake !== power_manager_1.powerManager.isKeepingDisplayAwake()) {
            power_manager_1.powerManager.setKeepDisplayAwake(keepDisplayAwake);
        }
        // A CLI or hand write can repoint ghPath without going through
        // settings:set, which is where the cache is otherwise invalidated. The
        // clear is unconditional because the previous value is not available
        // here, and the only cost of an unnecessary one is a single `which`.
        (0, cliDetection_1.clearGhCache)();
    },
});
// Fallback must match DEFAULT_START_PORT in scripts/dev-port.mjs. Never 5173
// (Vite's default) - sharing it lets an agent-built dev server hijack the port
// and replace the whole app window. See scripts/dev-port.mjs for the rationale.
const devServerPort = process.env.VITE_PORT ? parseInt(process.env.VITE_PORT, 10) : 17173;
const devServerUrl = `http://localhost:${devServerPort}`;
// Forward declaration: quitHandler is constructed after the window, but the
// window manager needs a lazy reference so the auto-updater install path can
// bypass the busy-agent quit confirmation gate (otherwise on Windows the
// installer is orphaned by before-quit preventDefault).
let quitHandler = null;
// Registry that tracks every BrowserWindow and which agents (sessions) live in
// each - the single source of truth for window<->session ownership. The object
// is constructed here (it has no app-ready dependencies); it stays empty until
// the primary window registers itself as `isMain` when createWindow() runs on
// app-ready, and secondary windows register via createSecondaryWindow.
const windowRegistry = new window_registry_1.WindowRegistry();
// Shared by the main window and the cadenza HUD window (which reuses the same
// preload + renderer bundle, loaded with `?cadenzaHud`).
const preloadPath = path_1.default.join(__dirname, 'preload.js');
const rendererProductionUrl = `${RENDERER_SCHEME}://app/index.html`;
// Create window manager with dependency injection (Phase 4 refactoring)
const windowManager = (0, app_lifecycle_1.createWindowManager)({
    windowStateStore,
    isDevelopment,
    preloadPath,
    rendererProductionUrl,
    devServerUrl: devServerUrl,
    useNativeTitleBar,
    autoHideMenuBar,
    getConfirmQuit: () => quitHandler?.confirmQuit,
    // Multi-window wiring: the manager registers the primary as `isMain` and every
    // secondary window it builds. `getIsQuitting` lets a closing secondary skip
    // registry churn once a quit is already in flight (the registry dies with the
    // process anyway). `settingsStore` is threaded for the per-window panel/session
    // persistence later phases consume.
    windowRegistry,
    settingsStore: store,
    getIsQuitting: () => quitHandler?.isQuitConfirmed() ?? false,
});
// Deps shared by every cadenza HUD window operation (the HUD reuses the main
// preload + renderer bundle, loaded with `?cadenzaHud`).
const cadenzaHudDeps = {
    isDevelopment,
    preloadPath,
    rendererProductionUrl,
    devServerUrl,
    windowRegistry,
};
// See src/main/cadenza-bridge/ and src/main/plugin-host-view-bridge/ for what
// each of these does (Phase 5 refactoring).
const { deliverCadenza } = (0, cadenza_bridge_1.createCadenzaDelivery)({
    getMainWindow: () => mainWindow,
    sessionsStore,
    settingsStore: store,
    cadenzaHudDeps,
});
const { arePluginHostViewsEnabled, pluginHostViews } = (0, plugin_host_view_bridge_1.createPluginHostViewBridge)({
    getMainWindow: () => mainWindow,
    getPluginManager: () => pluginManager,
    settingsStore: store,
    deliverCadenza,
});
(0, cadenza_bridge_1.registerCadenzaIpcHandlers)({ getMainWindow: () => mainWindow, settingsStore: store });
// Disabling either side of the bridge purges any live views immediately. If both
// are enabled after a flag change, re-sync static data without asking a renderer
// read path to refresh plugin discovery.
store.onDidChange('encoreFeatures', (encoreFeatures) => {
    if (encoreFeatures?.concerto !== true)
        (0, app_lifecycle_1.closeCadenzaHudWindow)();
    if (encoreFeatures?.plugins !== true) {
        pluginSandboxHost?.stopAll();
        pluginGroupingRegistry?.clearAll();
    }
    if (!arePluginHostViewsEnabled()) {
        pluginHostViews.purgeAll();
        return;
    }
    pluginHostViews.sync();
});
// Collectors for a support (debug) package. One object shared by the debug and
// feedback IPC handlers and the CLI bridge, so every path builds the same zip.
// Getters resolve the live instances at package time, not whatever existed here.
const debugPackageDeps = {
    getAgentDetector: () => agentDetector,
    getProcessManager: () => processManager,
    getWebServer: () => webServer,
    settingsStore: store,
    sessionsStore,
    groupsStore,
    bootstrapStore,
};
// Create web server factory with dependency injection (Phase 2 refactoring)
const createWebServer = (0, web_server_factory_1.createWebServerFactory)({
    settingsStore: store,
    sessionsStore,
    groupsStore,
    getDebugPackageDeps: () => debugPackageDeps,
    getMainWindow: () => mainWindow,
    getWindowForSession: (sessionId) => {
        const ownerId = windowRegistry.getWindowForSession(sessionId);
        const owner = ownerId ? windowRegistry.get(ownerId) : windowRegistry.getPrimary();
        return owner?.browserWindow ?? mainWindow;
    },
    deliverCadenza,
    getProcessManager: () => processManager,
    triggerCueSubscription: (subscriptionName, prompt, sourceAgentId) => {
        if (!cueEngine)
            return false;
        return cueEngine.triggerSubscription(subscriptionName, prompt, sourceAgentId);
    },
    getCueGraphData: () => {
        if (!cueEngine)
            return [];
        return cueEngine.getGraphData();
    },
    setCueSubscriptionEnabled: async (subscriptionId, enabled) => {
        if (!cueEngine)
            return false;
        return cueEngine.setSubscriptionEnabled(subscriptionId, enabled);
    },
    getCueActivityLog: () => {
        if (!cueEngine)
            return [];
        return cueEngine.getActivityLog();
    },
    addGroupChatParticipant: async (chatId, agentId) => {
        if (!processManager)
            return { success: false, error: 'Process manager not initialized' };
        try {
            const { participant, alreadyMember } = await (0, group_chat_router_1.addParticipantByAgentId)(chatId, agentId, processManager, agentDetector ?? undefined);
            return { success: true, participantName: participant.name, alreadyMember };
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            // Expected refusals (unknown chat or agent, inactive moderator) go back
            // to the caller as text. Anything else is a bug: report it as well.
            const expected = [
                'Group chat not found',
                'No agent with ID',
                'is a terminal agent',
                'Moderator must be active',
                'Agent list is not available',
            ].some((fragment) => message.includes(fragment));
            if (!expected) {
                void (0, sentry_1.captureException)(error, { operation: 'groupChat:addParticipantByAgentId', chatId });
            }
            return { success: false, error: message };
        }
    },
});
// createWindow is now handled by windowManager (Phase 4 refactoring)
// The window manager creates and configures the BrowserWindow with:
// - Window state persistence (position, size, maximized/fullscreen)
// - DevTools installation in development
// - Auto-updater initialization in production
function createWindow(options) {
    mainWindow = windowManager.createWindow(options);
    // The plugin registry may have discovered static views before the renderer
    // existed. Re-forward host-owned data after every renderer load/reload.
    mainWindow.webContents.on('did-finish-load', () => pluginHostViews.replay());
    // Handle closed event to clear the reference
    mainWindow.on('closed', () => {
        mainWindow = null;
        // The cadenza HUD isn't an OS child of the main window (so card clicks
        // can't steal focus), so tear it down explicitly when Maestro closes.
        // It deliberately stays visible while Maestro is merely minimized - the
        // whole point of a HUD is to watch things while working in other apps.
        (0, app_lifecycle_1.closeCadenzaHudWindow)();
        // The primary window is the app's anchor: it owns the auto-updater, the
        // global hotkey, the deep-link target, and the quit-confirmation surface.
        // When it closes while secondary windows are still open (multi-window),
        // those windows are orphaned, so quit the whole app. app.quit() routes
        // through the existing quit handler, preserving the updater/confirmation
        // flow. When the primary is the LAST window, we defer to
        // 'window-all-closed' instead (macOS stays alive for dock relaunch), and
        // we skip if a quit is already in flight to avoid re-entrancy.
        const otherWindowsOpen = electron_1.BrowserWindow.getAllWindows().length > 0;
        if (otherWindowsOpen && !quitHandler?.isQuitConfirmed()) {
            logger_1.logger.info('Primary window closed with secondary windows open, quitting app', 'Window');
            electron_1.app.quit();
        }
    });
    // Kill all managed processes before the renderer reloads after a crash.
    // Without this, the new renderer restores sessions with pid:0 and spawns fresh
    // PTYs, but only the *active* tab's old PTY gets killed (via spawn-before-kill).
    // Non-active tabs' orphaned PTYs survive indefinitely, leaking PTY file descriptors.
    mainWindow.webContents.on('render-process-gone', () => {
        processManager?.killAll();
    });
}
/**
 * Restore the saved multi-window layout on startup.
 *
 * Reads the persisted `MultiWindowState`, drops any owned agents that no longer
 * exist, then recreates each saved window with its bounds and agent assignments
 * through the window manager - the primary via {@link createWindow} (which
 * anchors `mainWindow`) and the rest as secondary windows. Off-screen bounds are
 * already guarded inside the window manager's `createBrowserWindow`.
 *
 * When there is no saved layout (a fresh install seeds an empty
 * `MultiWindowState`, and a pre-migration store has none at all) it falls back
 * to a single primary window using the legacy single-window bounds - identical
 * to the previous startup behavior.
 */
function restoreWindows() {
    // The set of agents that still exist, so a window never tries to restore a
    // tab strip for an agent the user has since deleted.
    const existingAgentIds = new Set();
    for (const session of sessionsStore.get('sessions', [])) {
        if (typeof session?.id === 'string')
            existingAgentIds.add(session.id);
    }
    const specs = (0, window_state_persistence_1.planWindowRestore)(windowStateStore.get('multiWindow'), existingAgentIds);
    if (specs.length === 0) {
        // No saved multi-window layout - single primary window (backward compatible).
        createWindow();
        return;
    }
    logger_1.logger.info(`Restoring ${specs.length} window(s) from saved layout`, 'Startup');
    // The globally-active agent (Left Bar highlight) should be the window the user
    // lands on. Windows are created primary-first, so without this the last-created
    // secondary keeps OS focus and startup opens onto a window that isn't showing
    // the active agent. Focus the window that owns the active agent (default the
    // primary) once all windows exist, in creation order so `created[i]` maps to
    // `specs[i]`.
    const activeSessionId = sessionsStore.get('activeSessionId');
    const focusSpec = (0, window_state_persistence_1.pickFocusWindowSpec)(specs, activeSessionId);
    const created = [];
    for (const spec of specs) {
        if (spec.isPrimary) {
            createWindow({ sessionIds: spec.sessionIds, bounds: spec.bounds });
            // createWindow anchors the primary on the module-level mainWindow.
            if (mainWindow)
                created.push(mainWindow);
        }
        else {
            created.push(windowManager.createSecondaryWindow(spec.sessionIds, spec.bounds));
        }
    }
    const focusWindow = focusSpec ? created[specs.indexOf(focusSpec)] : undefined;
    if (focusWindow && !focusWindow.isDestroyed()) {
        focusWindow.focus();
    }
}
// Set up global error handlers for uncaught exceptions (Phase 4 refactoring)
(0, app_lifecycle_1.setupGlobalErrorHandlers)();
// Set up deep link protocol handling (must be before app.whenReady for requestSingleInstanceLock)
const gotSingleInstanceLock = (0, deep_links_1.setupDeepLinkHandling)(() => mainWindow);
if (!gotSingleInstanceLock) {
    electron_1.app.quit();
    process.exit(0);
}
electron_1.app
    .whenReady()
    .then(async () => {
    // Serve agent-authored Concerto mockups as real documents with their own
    // CSP. A srcdoc frame would inherit Maestro's renderer CSP and block the
    // inline scripts that make mockups interactive.
    electron_1.protocol.handle(concerto_html_1.CONCERTO_HTML_SCHEME, (request) => (0, concerto_html_2.createConcertoHtmlResponse)(request.url));
    // Serve pasted conversation images relocated out of the sessions JSON by
    // the session image store. `<img src="maestro-image://store/<sha>.<ext>">`
    // resolves here to a file on disk - the bytes never live in the JSON blob
    // or the IPC payload. Registered in dev AND prod. Traversal is guarded by
    // resolveToFilePath (only lowercase-hex sha256 + known image ext resolve).
    electron_1.protocol.handle(IMAGE_SCHEME, async (request) => {
        const sourcePath = (0, session_image_store_1.resolveToFilePath)(request.url);
        if (!sourcePath)
            return new Response('bad request', { status: 400 });
        // A `?tw=&th=` query asks for a downscaled rendition (the transcript's
        // 200x80 chip). Bare refs - lightbox, clipboard, export - always get the
        // original bytes. A null result means "no smaller version applies", so
        // we fall back to the source rather than failing the request.
        let filePath = sourcePath;
        const thumb = (0, session_image_store_1.parseThumbnailRequest)(request.url);
        if (thumb) {
            try {
                filePath =
                    (await (0, session_image_thumbnails_1.getOrCreateThumbnail)(sourcePath, thumb.maxWidth, thumb.maxHeight)) ?? sourcePath;
            }
            catch (err) {
                logger_1.logger.warn(`Session image thumbnail failed, serving original: ${err.message}`, 'SessionImages', err);
            }
        }
        try {
            const data = await (0, promises_1.readFile)(filePath);
            // Thumbnails are always re-encoded as PNG, so the content type comes
            // from whatever we actually read, not from the ref's extension.
            const ext = path_1.default.extname(filePath).toLowerCase();
            const contentType = ext === '.svg'
                ? 'image/svg+xml'
                : ext === '.jpg' || ext === '.jpeg'
                    ? 'image/jpeg'
                    : ext === '.png'
                        ? 'image/png'
                        : `image/${ext.slice(1)}`;
            return new Response(new Uint8Array(data), {
                status: 200,
                headers: { 'content-type': contentType, 'cache-control': 'max-age=31536000, immutable' },
            });
        }
        catch (err) {
            if (err?.code === 'ENOENT') {
                return new Response('not found', { status: 404 });
            }
            throw err;
        }
    });
    // Stream local audio/video files into the file preview's <audio>/<video>
    // element with HTTP range support, so scrubbing a large recording does not
    // pull it through IPC or into the renderer heap. Registered on the default
    // session only, so browser tab webviews (own partitions) cannot reach it.
    electron_1.protocol.handle(mediaTypes_1.MEDIA_SCHEME, media_stream_1.handleMediaStreamRequest);
    // Serve the production renderer over `app://` so static and dynamic ES
    // module imports succeed on Electron 41 (Chromium 138 blocks both under
    // file://). `net.fetch` cannot read file:// URLs in Electron 41 either, so
    // we read assets directly via fs and return a Response.
    if (!isDevelopment) {
        const rendererRoot = path_1.default.resolve(__dirname, '../renderer');
        const mimeByExt = {
            '.html': 'text/html; charset=utf-8',
            '.js': 'text/javascript; charset=utf-8',
            '.mjs': 'text/javascript; charset=utf-8',
            '.css': 'text/css; charset=utf-8',
            '.json': 'application/json; charset=utf-8',
            '.svg': 'image/svg+xml',
            '.png': 'image/png',
            '.jpg': 'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.gif': 'image/gif',
            '.ico': 'image/x-icon',
            '.webp': 'image/webp',
            '.woff': 'font/woff',
            '.woff2': 'font/woff2',
            '.ttf': 'font/ttf',
            '.otf': 'font/otf',
            '.map': 'application/json; charset=utf-8',
        };
        electron_1.protocol.handle(RENDERER_SCHEME, async (request) => {
            const url = new URL(request.url);
            const requestedPath = decodeURIComponent(url.pathname);
            const relative = requestedPath === '/' || requestedPath === '' ? '/index.html' : requestedPath;
            const resolved = path_1.default.normalize(path_1.default.join(rendererRoot, relative));
            // path.relative() guards against prefix-traversal that startsWith()
            // would miss (e.g. `/app/renderer-backup` passing a `/app/renderer`
            // prefix check). A relative path that starts with `..` or is
            // absolute means `resolved` escapes `rendererRoot`.
            const rel = path_1.default.relative(rendererRoot, resolved);
            if (rel.startsWith('..') || path_1.default.isAbsolute(rel)) {
                return new Response('forbidden', { status: 403 });
            }
            try {
                const data = await (0, promises_1.readFile)(resolved);
                const ext = path_1.default.extname(resolved).toLowerCase();
                const contentType = mimeByExt[ext] ?? 'application/octet-stream';
                return new Response(new Uint8Array(data), {
                    status: 200,
                    headers: { 'content-type': contentType },
                });
            }
            catch (err) {
                // Only swallow "file not found" - surface every other fs error
                // (EACCES, EISDIR, etc.) so Sentry / the renderer can react
                // instead of silently 404ing on a broken install.
                if (err?.code === 'ENOENT') {
                    logger_1.logger.warn(`Renderer asset not found: ${resolved}`, 'Window', {
                        err: String(err),
                    });
                    return new Response('not found', { status: 404 });
                }
                throw err;
            }
        });
    }
    // Load logger settings first
    const logLevel = store.get('logLevel', 'info');
    logger_1.logger.setLogLevel(logLevel);
    // Same fallback as the history cap. The renderer reads this value back
    // through `logger:getMaxLogBuffer` and shows it as the setting, so a
    // different fallback here made a fresh install display one limit
    // (1,000) while history was actually trimmed at another.
    const maxLogBuffer = store.get('maxLogBuffer', history_1.MAX_ENTRIES_PER_SESSION);
    logger_1.logger.setMaxLogBuffer(maxLogBuffer);
    logger_1.logger.info('Maestro application starting', 'Startup', {
        version: electron_1.app.getVersion(),
        platform: process.platform,
        logLevel,
    });
    // Check for WSL + Windows mount issues early
    (0, wslDetector_1.checkWslEnvironment)(process.cwd());
    // Initialize core services
    logger_1.logger.info('Initializing core services', 'Startup');
    // Gate the OpenCode SDK-serve path behind the default-off
    // `encoreFeatures.opencodeServer` plugin. Read live on every spawn so the
    // Extensions toggle takes effect without an app restart.
    processManager = new process_manager_1.ProcessManager(() => store.get('encoreFeatures', {}).opencodeServer === true);
    // Note: webServer is created on-demand when user enables web interface (see setupWebServerCallbacks)
    require("../shared/antigravityCatalogSnapshot").useAntigravityCatalogDirectory(electron_1.app.getPath("userData"));
    agentDetector = new agents_1.AgentDetector();
    // Warm the login-shell PATH cache early so the first agent spawn picks up
    // the user's custom PATH (e.g. node installs outside our hardcoded
    // version-manager paths). Fire-and-forget; the spawn flow tolerates a
    // missing cache.
    void (async () => {
        try {
            const { refreshShellPath } = await Promise.resolve().then(() => __importStar(require('./runtime/getShellPath')));
            await refreshShellPath();
            logger_1.logger.debug('Shell PATH cache warmed at startup', 'Startup');
        }
        catch (err) {
            // Probe failures are non-fatal; spawn falls back to hardcoded paths.
            logger_1.logger.debug('Shell PATH cache warm-up skipped', 'Startup', {
                reason: err instanceof Error ? err.message : String(err),
            });
        }
    })();
    // Reactive limit replay controller: armed when a Claude tab spawns in
    // interactive mode, fires the API-mode replay flow on exit code 2.
    // Decoupled from the process handler so its dependencies (sampleUsage,
    // snapshot store write, mode-resolved emit, processManager.spawn) live
    // in one place instead of being threaded through registerProcessHandlers.
    interactiveReplayController = (0, claude_interactive_replay_1.createInteractiveReplayController)({
        emitter: processManager,
        sampleUsage: async (configDirKey) => {
            // Re-run sampleUsage for the relevant config dir so the renderer's
            // dashboard reflects the post-fallback quota state.
            const binPath = (0, claude_usage_startup_1.getMaestroPBinPath)();
            if (!binPath)
                return;
            const snapshot = await (0, claude_usage_sampler_1.sampleUsage)({
                binPath,
                configDir: configDirKey,
            });
            if (snapshot) {
                (0, claudeUsageStore_1.setSnapshot)(snapshot);
                // An account that just hit its limit is the one the user moves
                // every agent off; remember it so the dashboard keeps its row.
                (0, quotaAccountsStore_1.rememberQuotaAccounts)('claude-code', [snapshot.configDirKey]);
            }
        },
        updateSessionInteractive: (sessionId, update) => {
            const sessions = sessionsStore.get('sessions', []);
            let mutated = false;
            const next = sessions.map((s) => {
                if (s?.id !== sessionId)
                    return s;
                mutated = true;
                return {
                    ...s,
                    claudeInteractive: {
                        mode: update.mode,
                        modeReason: update.modeReason,
                        lastUsageSnapshotKey: update.lastUsageSnapshotKey,
                    },
                };
            });
            if (mutated) {
                sessionsStore.set('sessions', next);
            }
        },
        emitModeResolved: (sessionId, resolution) => {
            safeSend('process:claude-mode-resolved', sessionId, resolution);
        },
        spawnReplay: (_sessionId, replayConfig) => {
            processManager?.spawn(replayConfig);
        },
        logger: {
            debug: (message, ...args) => logger_1.logger.debug(message, 'ClaudeInteractiveReplay', ...args),
            info: (message, ...args) => logger_1.logger.info(message, 'ClaudeInteractiveReplay', ...args),
            warn: (message, ...args) => logger_1.logger.warn(message, 'ClaudeInteractiveReplay', ...args),
        },
    });
    // Bring up the CLI server and publish the discovery file as early as
    // possible. Done here (before initializePrompts / Cue / history / etc.)
    // so an unhandled error later in startup can't silently leave maestro-cli
    // without a discovery file - the symptom that previously forced users to
    // toggle Live Mode on/off to coax the file into existence.
    const cliServerDeps = {
        getWebServer: () => webServer,
        setWebServer: (server) => {
            webServer = server;
        },
        createWebServer,
        settingsStore: store,
    };
    // `maestro-cli live` reaches the server slot through the WS handlers,
    // which run inside a WebServer and have no other route to it.
    (0, live_mode_1.configureLiveMode)(cliServerDeps);
    await (0, handlers_1.ensureCliServer)(cliServerDeps);
    // dispatch --notify-on-complete. Wired here because it needs the same
    // web-server handle the CLI round-trips through: the callback is
    // delivered as a real turn in the caller's live tab via the renderer's
    // execution queue, not as a fresh headless process.
    (0, dispatch_callbacks_1.initDispatchCallbacks)({
        enqueue: async (agentId, prompt, tabId) => {
            const server = webServer;
            if (!server)
                return { success: false, error: 'Desktop web server unavailable' };
            const result = await server.enqueueCommandFromMain(agentId, prompt, tabId);
            return {
                success: result.success === true,
                ...(result.error ? { error: result.error } : {}),
                // Carried through so a closed `--callback-tab` can be told apart
                // from every other failure and retried at agent level.
                ...(result.reason ? { reason: result.reason } : {}),
            };
        },
        getTargetOutput: async (agentId, since) => {
            // Best-effort: the newest history entry the target wrote after the
            // dispatch was armed. History is per agent (entries carry no tabId),
            // so the timestamp floor is the correlation we have - the tab handle
            // in the callback prompt is how the caller reads the real transcript.
            const entries = await (0, history_manager_1.getHistoryManager)().getEntries(agentId);
            const candidate = entries
                .filter((entry) => entry.timestamp >= since)
                .sort((a, b) => b.timestamp - a.timestamp)[0];
            return candidate?.fullResponse || candidate?.summary || undefined;
        },
        logger: {
            info: (msg, context) => logger_1.logger.info(msg, context ?? 'DispatchCallback'),
            warn: (msg, context) => logger_1.logger.warn(msg, context ?? 'DispatchCallback'),
        },
    });
    // Defense in depth: if the initial attempt silently dropped the
    // discovery file (or any later code deletes / clobbers it), the
    // watchdog republishes within seconds so maestro-cli works without
    // the user having to toggle Live Mode to coax it back.
    (0, handlers_1.startCliDiscoveryWatchdog)(cliServerDeps);
    // Initialize core prompts from disk (must happen before features that use them)
    try {
        await (0, prompt_manager_1.initializePrompts)();
    }
    catch (error) {
        logger_1.logger.error(`Critical: Failed to initialize prompts: ${error}`, 'Startup');
        await (0, sentry_1.captureException)(error instanceof Error ? error : new Error(String(error)), {
            operation: 'startup:initializePrompts',
        });
        const { dialog } = await Promise.resolve().then(() => __importStar(require('electron')));
        dialog.showErrorBox('Startup Error', 'Failed to load system prompts. Please reinstall the application.');
        electron_1.app.quit();
        return;
    }
    // One-time migration: bake standing instructions into moderator prompt customization
    const standingInstructions = store.get('moderatorStandingInstructions', '') || '';
    const migratedKey = 'moderatorStandingInstructionsMigrated';
    if (standingInstructions && !store.get(migratedKey, false)) {
        try {
            const currentPrompt = (0, prompt_manager_1.getPrompt)('group-chat-moderator-system');
            // Only migrate if the exact standing instructions content isn't already in the prompt
            if (!currentPrompt.includes(standingInstructions)) {
                const sectionHeader = '## Standing Instructions';
                const newSection = `${sectionHeader}\n\nThe following instructions apply to ALL group chat sessions. Follow them consistently:\n\n${standingInstructions}`;
                let migratedPrompt;
                if (currentPrompt.includes(sectionHeader)) {
                    migratedPrompt = currentPrompt.replace(/## Standing Instructions[\s\S]*?(?=\n## |\s*$)/, newSection);
                }
                else {
                    migratedPrompt = `${currentPrompt}\n\n${newSection}`;
                }
                await (0, prompt_manager_1.savePrompt)('group-chat-moderator-system', migratedPrompt);
                logger_1.logger.info('Migrated moderator standing instructions into prompt customization', 'Startup');
            }
            store.set(migratedKey, true);
        }
        catch (err) {
            await (0, sentry_1.captureException)(err instanceof Error ? err : new Error(String(err)), {
                migratedKey,
                standingInstructionsSlice: standingInstructions.slice(0, 200),
            });
            logger_1.logger.warn('Failed to persist migrated moderator standing instructions, will retry next launch', 'Startup');
        }
    }
    // Load custom agent paths from settings
    const allAgentConfigs = agentConfigsStore.get('configs', {});
    const customPaths = {};
    for (const [agentId, config] of Object.entries(allAgentConfigs)) {
        if (config && typeof config === 'object' && 'customPath' in config && config.customPath) {
            customPaths[agentId] = config.customPath;
        }
    }
    if (Object.keys(customPaths).length > 0) {
        agentDetector.setCustomPaths(customPaths);
        logger_1.logger.info(`Loaded custom agent paths: ${JSON.stringify(customPaths)}`, 'Startup');
    }
    // Fire-and-forget: sample `maestro-p --status` for every CLAUDE_CONFIG_DIR
    // account referenced by a recent Batch Mode-enabled Claude session so the
    // context-window popover has fresh quota data on first turn. Failures here
    // are non-fatal - the spawner's resolver tolerates a null snapshot by
    // defaulting to interactive, and the next sampler refresh will repopulate.
    const startupUsageSampling = (0, claude_usage_startup_1.runStartupUsageSampling)({
        sessionsStore,
        agentConfigsStore,
        settingsStore: store,
        agentDetector,
    }).catch((err) => {
        logger_1.logger.warn('Startup Claude usage sampling failed', 'Startup', {
            error: err instanceof Error ? err.message : String(err),
        });
    });
    // Background quota refresh: drives the Usage Dashboard's per-provider
    // "Auto refresh" cadence from the main process so it keeps sampling even
    // when the dashboard is closed (the old renderer setInterval died on
    // unmount). Reads the persisted `usageRefreshIntervals` map and re-arms on
    // change. Idempotent; arms nothing until the user picks an interval.
    usageRefreshScheduler = new usage_refresh_scheduler_1.UsageRefreshScheduler({
        sessionsStore,
        agentConfigsStore,
        settingsStore: store,
        agentDetector,
    });
    // L5 usage-stats lift: the sampling loop is the feature's supervised
    // `stats.sampler` background service - don't arm it when the user has
    // explicitly disabled the Usage & Stats tile. `!== false` (not `=== true`)
    // mirrors the renderer default (usageStats defaults ON and the merged
    // flag map may never have been persisted main-side).
    if (store.get('encoreFeatures', {}).usageStats !== false) {
        usageRefreshScheduler.start();
    }
    // Warm any provider the strict startup pass left cold (no auto-refresh
    // interval picked, no eligible recent maestro-p session, Codex not sampled
    // on boot at all). Runs after that pass settles so the two can't spawn
    // `maestro-p --status` for the same account at once, and no-ops when the
    // snapshots already hold renderable data. This is what makes the Usage
    // Dashboard's Anthropic / OpenAI tabs show up on the first open instead of
    // only after a close-and-reopen.
    void startupUsageSampling
        .then(() => usageRefreshScheduler?.warmUp())
        .catch((err) => {
        logger_1.logger.warn('Provider quota warm-up failed', 'Startup', {
            error: err instanceof Error ? err.message : String(err),
        });
    });
    // SusFactor blocks are raised deep in the GitHub poll path, which has no
    // BrowserWindow in scope. Register the emitter here (the one place that
    // holds `mainWindow`) so the block notice reuses the existing Cue toast
    // channel instead of inventing a second notification surface.
    (0, cue_susfactor_1.setSusFactorNotifier)((notice) => {
        (0, cue_notify_bridge_1.emitCueNotifyToast)(mainWindow, {
            agentId: notice.sessionId,
            title: 'Cue blocked a suspicious item',
            message: `${notice.itemRef} scored ${notice.score.toFixed(2)} on the 0DIN SusFactor check and was NOT sent to the agent. Subscription "${notice.subscriptionName}". Review it before overriding.`,
            // Sticky: this is a security decision the user has to acknowledge,
            // not a status ping they can miss while looking elsewhere.
            sticky: true,
            color: 'red',
            clickAction: notice.url
                ? { kind: 'open-url', url: notice.url }
                : { kind: 'jump-session', sessionId: notice.sessionId },
        });
    });
    // Initialize Cue Engine for event-driven automation
    const cueHealthToastAt = new Map();
    cueEngine = new cue_engine_1.CueEngine({
        getSessions: () => {
            const stored = sessionsStore.get('sessions', []);
            return stored.map((s) => ({
                id: s.id,
                name: s.name,
                toolType: s.toolType,
                cwd: s.cwd || s.projectRoot || s.fullPath || os_1.default.homedir(),
                projectRoot: s.projectRoot || s.cwd || s.fullPath || os_1.default.homedir(),
            }));
        },
        onCueRun: async ({ runId, sessionId, prompt, subscriptionName, event, timeoutMs, action, command, notify, turnSettings,
            reconfirmation, requireHostIsolation, protectionLevel, filesystemBoundary, protectionContext }) => {
            const storedSessions = sessionsStore.get('sessions', []);
            const storedSession = storedSessions.find((s) => s.id === sessionId);
            if (!storedSession) {
                throw new Error(`Cue target session not found: ${sessionId}`);
            }
            const projectRoot = storedSession.projectRoot || storedSession.cwd || storedSession.fullPath || os_1.default.homedir();
            const templateContext = {
                session: {
                    id: storedSession.id,
                    name: storedSession.name,
                    toolType: storedSession.toolType,
                    cwd: projectRoot,
                    projectRoot,
                    fullPath: storedSession.fullPath,
                    autoRunFolderPath: storedSession.autoRunFolderPath,
                },
                conductorProfile: store.get('conductorProfile', '') || undefined,
            };
            // `action: notify` surfaces a toast through the owning agent instead of
            // spawning anything - handled before command/prompt so the spawn config,
            // SSH wrap, and history-recording paths below stay agent-only. The
            // notify message is pre-resolved by the dispatch service via the
            // fallback chain (notify.message → label → prompt → name); falling
            // back here to `prompt` (which the dispatcher uses as the carrier)
            // covers the queue-restored corner where the in-memory `notify` was
            // lost but the message survived in the persisted `prompt` slot.
            if (action === 'notify') {
                const sessionInfo = {
                    id: storedSession.id,
                    name: storedSession.name,
                    toolType: storedSession.toolType,
                    cwd: projectRoot,
                    projectRoot,
                    autoRunFolderPath: storedSession.autoRunFolderPath,
                };
                const subscription = {
                    name: subscriptionName,
                    event: event.type,
                    enabled: true,
                    prompt,
                    action,
                    notify,
                    agent_id: storedSession.id,
                };
                const notifyLog = (level, message) => {
                    if (level === 'error')
                        logger_1.logger.error(message, 'Cue');
                    else if (level === 'warn')
                        logger_1.logger.warn(message, 'Cue');
                    else if (level === 'debug')
                        logger_1.logger.debug(message, 'Cue');
                    else
                        logger_1.logger.cue(message, 'Cue');
                };
                const message = notify?.message?.trim() || prompt;
                const notifyResult = await (0, cue_notify_executor_1.executeCueNotify)({
                    runId,
                    session: sessionInfo,
                    subscription,
                    event,
                    agentId: storedSession.id,
                    message,
                    sticky: notify?.sticky === true,
                    title: storedSession.name || (0, agentMetadata_1.getAgentDisplayName)(storedSession.toolType),
                    mainWindow,
                    onLog: notifyLog,
                });
                // No History write here: Cue runs are served to History from
                // `cue_events` (see `getCueHistoryEntries`), so the agent's JSONL
                // file keeps only USER/AUTO entries and CUE rows can no longer
                // evict them.
                return notifyResult;
            }
            // `action: command` runs a shell command or maestro-cli call instead of an
            // AI prompt - skip agent path resolution and SSH wrapping.
            if (action === 'command') {
                if (!command) {
                    // Should be unreachable post-validator, but guard anyway so a
                    // misconfigured subscription fails loudly instead of silently
                    // executing `prompt` (a shell/cli sentinel) as an AI prompt.
                    throw new Error(`Cue subscription "${subscriptionName}" has action='command' but no command payload`);
                }
                const sessionInfo = {
                    id: storedSession.id,
                    name: storedSession.name,
                    toolType: storedSession.toolType,
                    cwd: projectRoot,
                    projectRoot,
                    autoRunFolderPath: storedSession.autoRunFolderPath,
                };
                const subscription = {
                    name: subscriptionName,
                    event: event.type,
                    enabled: true,
                    prompt,
                    action,
                    command,
                };
                const cmdLog = (level, message) => {
                    if (level === 'error')
                        logger_1.logger.error(message, 'Cue');
                    else if (level === 'warn')
                        logger_1.logger.warn(message, 'Cue');
                    else if (level === 'debug')
                        logger_1.logger.debug(message, 'Cue');
                    else
                        logger_1.logger.cue(message, 'Cue');
                };
                const cmdResult = command.mode === 'shell'
                    ? await (0, cue_shell_executor_1.executeCueShell)({
                        runId,
                        session: sessionInfo,
                        subscription,
                        event,
                        shellCommand: command.shell,
                        projectRoot,
                        templateContext,
                        timeoutMs,
                        onLog: cmdLog,
                        // Forward SSH config so shell commands run on the remote
                        // host when the owning session is SSH-remote-enabled.
                        sshRemoteConfig: storedSession.sessionSshRemoteConfig,
                        sshStore: (0, ssh_remote_resolver_1.createSshRemoteStoreAdapter)(store),
                    })
                    : await (0, cue_cli_executor_1.executeCueCli)({
                        runId,
                        session: sessionInfo,
                        subscription,
                        event,
                        cli: command.cli,
                        templateContext,
                        timeoutMs,
                        onLog: cmdLog,
                        // The tab this message was scheduled into is gone, so it
                        // went to a new tab. Say where, so the move is not silent.
                        onTabFallback: ({ agentId, newTabId }) => {
                            (0, cue_notify_bridge_1.emitCueNotifyToast)(mainWindow, {
                                agentId,
                                title: subscriptionName,
                                color: newTabId ? 'yellow' : 'red',
                                message: newTabId
                                    ? 'The tab this task was scheduled into was closed, so it ran in a new tab.'
                                    : 'The tab this task was scheduled into was closed, and a new tab could not be opened.',
                                clickAction: {
                                    kind: 'jump-session',
                                    sessionId: agentId,
                                    ...(newTabId ? { tabId: newTabId } : {}),
                                },
                            });
                        },
                        // CLI mode intentionally stays local: `maestro-cli send`
                        // targets the local Maestro daemon (routing messages to
                        // sessions managed by this app), so SSH wrapping would
                        // point at the wrong daemon and `maestro-cli.js` may not
                        // exist on the remote host.
                    });
                // History reads Cue runs from `cue_events`, not the JSONL file -
                // see the note on the notify path above.
                return cmdResult;
            }
            const refusal = unacceptedProviderDenial(storedSession.toolType, storedSession.sessionSshRemoteConfig?.enabled);
            if (refusal) throw new Error(refusal);
            const agentConfigValues = getAgentConfigForAgent(storedSession.toolType);
            // Resolve the agent's binary the way a tab spawn does: the agent's
            // own custom path, then the provider's, then the detector's. Without
            // the last rung Cue falls back to the bare command name (e.g.
            // 'claude'), which fails with ENOENT when spawn() can't find it on PATH.
            const { resolveCueAgentBinary } = await Promise.resolve().then(() => __importStar(require('./cue/cue-agent-binary')));
            const resolvedAgentPath = await resolveCueAgentBinary({
                sessionCustomPath: storedSession.customPath,
                providerCustomPath: agentConfigValues.customPath,
                sshEnabled: !!storedSession.sessionSshRemoteConfig?.enabled,
                getDetectedPath: async () => {
                    const detectedAgent = await agentDetector?.getAgent(storedSession.toolType);
                    return detectedAgent?.available ? detectedAgent.path : undefined;
                },
                onWarn: (message) => logger_1.logger.warn(message, 'Cue', { sessionId: storedSession.id }),
            });
            // The subscription's tier / model / effort outranks the agent's own
            // config for this run only. A tier or effort the provider cannot
            // honor falls back to the agent's value and is logged as a warning,
            // so a run never silently lands on a different model than asked.
            const ssh = storedSession.sessionSshRemoteConfig;
            const scope = ssh?.enabled ? ssh.remoteId || false : null;
            const baseline = storedSession.toolType === 'antigravity'
                ? require('./security/guardian/antigravity-model-selection').resolveLaunchSelection({
                    agentConfigValues, sessionCustomModel: storedSession.customModel, sessionCustomEffort: storedSession.customEffort,
                    antigravityRemoteId: scope, isSshEnabled: !!ssh?.enabled
                })
                : {model: storedSession.customModel, effort: storedSession.customEffort};
            const turn = (0, turn_settings_1.resolveCueTurnSettings)(storedSession.toolType, turnSettings,
                baseline.model, baseline.effort, storedSession.customServiceTier, scope);
            const turnNote = (0, autorunTurnSettings_1.describeTurnSettings)(turn);
            if (turnNote) {
                const line = `[CUE] "${subscriptionName}" model: ${turnNote}`;
                if (turn.warnings.length > 0)
                    logger_1.logger.warn(line, 'Cue');
                else
                    logger_1.logger.cue(line, 'Cue');
            }
            const result = await (0, cue_executor_1.executeCuePrompt)({
                reconfirmation, requireHostIsolation, protectionLevel, filesystemBoundary, protectionContext,
                runId,
                session: {
                    id: storedSession.id,
                    name: storedSession.name,
                    toolType: storedSession.toolType,
                    cwd: projectRoot,
                    projectRoot,
                    autoRunFolderPath: storedSession.autoRunFolderPath,
                    newSessionMessage: storedSession.newSessionMessage,
                },
                subscription: {
                    name: subscriptionName,
                    event: event.type,
                    enabled: true,
                    prompt,
                },
                event,
                promptPath: prompt,
                toolType: storedSession.toolType,
                projectRoot,
                templateContext,
                timeoutMs,
                sshRemoteConfig: storedSession.sessionSshRemoteConfig,
                customPath: resolvedAgentPath,
                customArgs: storedSession.customArgs,
                customEnvVars: storedSession.customEnvVars,
                customModel: turn.model,
                customEffort: turn.effort,
                customServiceTier: turn.serviceTier,
                // Claude token-source selection (TUI / API / dynamic), read from
                // the same persisted session record the model fallback above
                // reads, so Cue runs honor the triggering agent's choice.
                enableMaestroP: storedSession.enableMaestroP,
                maestroPMode: storedSession.maestroPMode,
                maestroPPath: storedSession.maestroPPath,
                onLog: (level, message) => {
                    if (level === 'error') {
                        logger_1.logger.error(message, 'Cue');
                    }
                    else if (level === 'warn') {
                        logger_1.logger.warn(message, 'Cue');
                    }
                    else if (level === 'debug') {
                        logger_1.logger.debug(message, 'Cue');
                    }
                    else {
                        logger_1.logger.cue(message, 'Cue');
                    }
                },
                sshStore: (0, ssh_remote_resolver_1.createSshRemoteStoreAdapter)(store),
                agentConfigValues,
            });
            // Cue spawns agents outside the ProcessManager, so a failed run is the
            // only place an expired token can surface for a pipeline. Without this
            // the whole board goes quietly red until someone types a message.
            (0, cue_auth_detector_1.reportCueAuthFailure)(mainWindow, result, storedSession.toolType, storedSession.sessionSshRemoteConfig?.enabled
                ? (storedSession.sessionSshRemoteConfig.remoteId ?? undefined)
                : undefined);
            // History reads Cue runs from `cue_events`, not the JSONL file -
            // see the note on the notify path above.
            return result;
        },
        onStopCueRun: (runId) => (0, cue_executor_1.stopCueRun)(runId),
        onLog: (_level, message, data) => {
            logger_1.logger.cue(message, 'Cue', data);
            const payload = data;
            if (payload?.type === 'triggerHealthWarning') {
                const now = Date.now();
                for (const [id, at] of cueHealthToastAt) {
                    if (now - at >= 5 * duration_1.DURATION_MS.minute)
                        cueHealthToastAt.delete(id);
                }
                // Reach the always-mounted toast channel, even with Cue closed.
                // Log every warning, but coalesce sticky notices per agent for 5m.
                if (!cueHealthToastAt.has(payload.sessionId)) {
                    const delivered = (0, cue_notify_bridge_1.emitCueNotifyToast)(mainWindow, {
                        agentId: payload.sessionId,
                        title: 'Cue trigger health',
                        message: payload.message,
                        sticky: true,
                        color: 'orange',
                    });
                    if (delivered)
                        cueHealthToastAt.set(payload.sessionId, now);
                }
            }
            // Push activity updates to renderer (and web-desktop bridge clients)
            if (data) {
                safeSend('cue:activityUpdate', data);
            }
        },
        onPreventSleep: (reason) => power_manager_1.powerManager.addBlockReason(reason),
        onAllowSleep: (reason) => power_manager_1.powerManager.removeBlockReason(reason),
        // Phase 01 - gate cue_events stats lineage writes on the
        // `encoreFeatures.usageStats` flag. Read on every record so toggling
        // the Encore flag at runtime takes effect without an app restart.
        // Surface `cue.fired` to subscribed plugins (events:subscribe). Type
        // only - NEVER prompt text. Null-safe; no-op when plugins are disabled.
        onTriggerFired: (cueType) => pluginEventBus?.emit({
            topic: 'cue.fired',
            at: new Date().toISOString(),
            payload: { cueType },
        }),
        // Surface Cue run lifecycle (`cue.runStarted` / `cue.runFinished`) to
        // subscribed plugins (events:subscribe). Metadata-only; null-safe.
        emitPluginEvent: (event) => pluginEventBus?.emit(event),
        getUsageStatsEnabled: () => (0, encoreFeatureDefaults_1.resolveEncoreFeatures)(store.get('encoreFeatures')).usageStats,
        // How far back the engine-start prune keeps cue_events. Read on every
        // start (not captured once) so changing the setting takes effect the
        // next time Cue is enabled, without an app restart.
        getCueHistoryRetentionDays: () => store.get('cueHistoryRetentionDays', retention_1.DEFAULT_CUE_HISTORY_RETENTION_DAYS),
    });
    // Configure Cue telemetry submitter. Reads installationId / encore flags
    // on every event so toggling Cue or usageStats at runtime takes effect
    // without an app restart. Same predicate as cue-stats.ts:isCueStatsEnabled
    // - both flags required.
    (0, cue_telemetry_1.configureCueTelemetry)({
        getInstallationId: () => store.get('installationId'),
        getAppVersion: () => electron_1.app.getVersion(),
        getPlatform: () => process.platform,
        isEncoreEnabled: () => {
            const ef = (0, encoreFeatureDefaults_1.resolveEncoreFeatures)(store.get('encoreFeatures'));
            return ef.maestroCue && ef.usageStats;
        },
    });
    // Initialize the Pianola supervised daemon and its scheduled re-learn job.
    // See src/main/pianola/pianola-lifecycle.ts for what each one does.
    const pianolaLifecycle = (0, pianola_lifecycle_1.createPianolaLifecycle)({
        settingsStore: store,
        sessionsStore,
        logger: logger_1.logger,
    });
    pianolaSupervisor = pianolaLifecycle.supervisor;
    pianolaRelearnScheduler = pianolaLifecycle.relearnScheduler;
    // Plugin manager: discovers installed community plugins, tracks their
    // enable state, verifies signatures, and (tier 1) runs their sandboxed
    // code. Self-gates on encoreFeatures.plugins. The permission broker is the
    // single authorization gate for every sandbox host call; the sandbox host
    // forks one utilityProcess per running tier-1 plugin.
    // Sealed plugin authorization ledger - the LIVE grant source for the broker,
    // contribution gating, and the refresh verifier. The consent window's minter
    // is the only writer; safeStorage seals the contents and the fixed OS-keyring
    // anchor makes rollback freshness survive app restarts. If native keyring is
    // unavailable, the lazy factory degrades to session-only without crashing app
    // startup.
    // [E2eGaps] Demo instances must never share (or delete!) the developer's
    // real OS-keyring freshness slot, so DEMO_MODE derives a per-demo-dir
    // account name; the e2e harness derives the identical string to clean up.
    const anchorAccount = constants_1.DEMO_MODE
        ? `freshness:${crypto_1.default.createHash('sha256').update(constants_1.DEMO_DATA_PATH, 'utf8').digest('hex').slice(0, 16)}`
        : 'freshness';
    const authStore = (0, authorization_ledger_1.createAuthorizationStore)({
        safeStorage: electron_1.safeStorage,
        anchor: (0, authorization_ledger_1.createKeyringAnchor)('com.maestro.plugin-authorization', anchorAccount),
        ledgerPath: path_1.default.join(electron_1.app.getPath('userData'), 'plugin-authorization.bin'),
    });
    // Expose the same instance to the IPC registration phase below.
    pluginAuthStore = authStore;
    const trustedKeysFor = () => {
        const keys = store.get('pluginTrustedKeys', []);
        const userKeys = Array.isArray(keys)
            ? keys.filter((k) => typeof k === 'string')
            : [];
        // Merge the built-in publisher anchor so a signed, bundled first-party
        // plugin is trusted without the user adding a key (publisher-keys.ts).
        return (0, publisher_keys_1.resolveTrustedKeys)(userKeys);
    };
    // The live grant source every enforcement seam now reads (sealed, identity-
    // bound, anti-rollback) instead of the forgeable on-disk store.
    const grantsOf = (pluginId) => authStore.readGrants(pluginId);
    // First-party plugin bridges (encore-lifts L0): one host-owned lifecycle
    // bridge per Encore feature definition. Enable mints the definition's
    // declared grants through the SAME sealed ledger community consents use
    // (first-party = trusted by construction; the marketplace tile shows the
    // permission list as disclosure); disable/revoke stop supervised work and
    // clear the flag. Feature workers (L1..L5) look their bridge up via
    // getFirstPartyBridge(flag) - this is the single construction site.
    const mintFirstPartyGrants = (0, first_party_bridge_1.createFirstPartyGrantMinter)(authStore);
    const firstPartySupervisors = {
        pianola: {
            reconcile: () => pianolaSupervisor?.reconcile(),
            stopAll: () => pianolaSupervisor?.stopAll(),
        },
        // [L3MaestroCue] cue engine lifecycle: reconcile (re)starts when the
        // flag+grants hold; stopAll halts every watcher/poller/heartbeat.
        maestroCue: (0, cue_first_party_1.createCueSupervisorHooks)(() => cueEngine),
        // L5 usage-stats: `stats.sampler` - the background provider-quota
        // sampling loop (UsageRefreshScheduler). Marketplace disable/revoke
        // stops the timers; enable re-arms from the persisted intervals
        // (start() is idempotent; it arms nothing until the user picks an
        // auto-refresh interval in the dashboard).
        usageStats: {
            reconcile: () => usageRefreshScheduler?.start(),
            stopAll: () => usageRefreshScheduler?.stop(),
        },
    };
    const firstPartyBridges = {};
    for (const flag of Object.keys(first_party_1.FIRST_PARTY_PLUGINS)) {
        firstPartyBridges[flag] = new first_party_bridge_1.FirstPartyPluginBridge(first_party_1.FIRST_PARTY_PLUGINS[flag], {
            settingsStore: store,
            readGrants: grantsOf,
            mintFirstPartyGrants,
            revokeGrants: (pluginId) => authStore.revoke(pluginId),
            supervisor: firstPartySupervisors[flag],
        });
    }
    (0, first_party_bridge_1.setFirstPartyBridges)(firstPartyBridges);
    // Issue #1250 visibility: throttle the "dispatch blocked" toast per plugin
    // so a message loop hitting an out-of-date allowlist can't spam the user.
    // The audit log (in onDecision) still records every denial.
    const DISPATCH_DENY_TOAST_THROTTLE_MS = 60000;
    const dispatchDenyToastAt = new Map();
    const pluginBroker = new permission_broker_1.PermissionBroker({
        getGrants: (pluginId) => grantsOf(pluginId),
        // Structurally exclude the entire Maestro userData/config tree (grants,
        // enable-state, encoreFeatures + every setting, agent-configs,
        // cli-server.json token, the plugins dir, plugin KV, supervisor targets,
        // transcripts) from fs:read AND fs:write, enforced on the symlink-resolved
        // real path so no plugin fs scope can ever reach it.
        protectedPaths: () => [electron_1.app.getPath('userData')],
        onDecision: (pluginId, method, decision) => {
            if (decision.allowed)
                return;
            logger_1.logger.warn(`[Plugins] denied ${method} for "${pluginId}": ${decision.reason ?? ''}`, '[Plugins]');
            // A denied agents.dispatch means an out-of-date allowlist: the plugin
            // swallows the RPC error and nothing surfaces to the operator (the
            // #1250 bug - 7 of 9 bound agents silently dead). Raise a throttled
            // toast pointing at the host-managed fix.
            if (method !== 'agents.dispatch')
                return;
            // Only a stale ALLOW LIST is actionable in Settings. If the plugin holds
            // no agents:dispatch grant at all (never consented, revoked, or invalid),
            // the editor is hidden and an "add the agent" toast would point at a fix
            // the user cannot perform - that denial is a consent problem, logged above.
            if (!grantsOf(pluginId).some((g) => g.capability === 'agents:dispatch'))
                return;
            const now = Date.now();
            if (now - (dispatchDenyToastAt.get(pluginId) ?? 0) < DISPATCH_DENY_TOAST_THROTTLE_MS) {
                return;
            }
            dispatchDenyToastAt.set(pluginId, now);
            if (!mainWindow || !(0, safe_send_1.isWebContentsAvailable)(mainWindow))
                return;
            const name = pluginManager?.getRegistry().records.find((r) => r.id === pluginId)?.manifest?.name ??
                pluginId;
            mainWindow.webContents.send('remote:notifyToast', {
                title: 'Plugin dispatch blocked',
                message: `"${name}" tried to dispatch to an agent that is not in its allow list. Add the agent in Settings -> Plugins.`,
                color: 'orange',
            });
        },
    });
    // Phase 1+2 host services backing the new brokered verbs.
    const pluginActionGuard = new action_guard_1.ActionGuard({
        audit: (e) => logger_1.logger.info(`[Plugins] high-risk ${e.capability} by "${e.pluginId}"${e.target ? ` -> ${e.target}` : ''}`, '[Plugins]'),
    });
    const pluginKvStore = new plugin_kv_store_1.PluginKvStore({
        baseDir: path_1.default.join(electron_1.app.getPath('userData'), 'plugin-data'),
    });
    const pluginEgressGuard = (0, net_egress_guard_1.createEgressGuard)({
        // The app's own web/CLI server. Loopback + RFC1918 are already blocked by
        // IP classification; this is belt-and-suspenders for a public-bind setup.
        blockedPorts: () => {
            const p = webServer?.getPort();
            return typeof p === 'number' && p > 0 ? [p] : [];
        },
    });
    // net:connect host sink. The SINK owns the raw ws.WebSocket objects; the
    // handler (plugin-host-handlers) owns the socketId -> {pluginId,url} map it
    // uses to re-authorize send/close and to count sockets per plugin. The
    // connect is pinned to the egress-guard lookup (same SSRF/DNS-rebind defense
    // as net.fetch) and inbound frame size is capped by maxPayload; the handler
    // already refused anything but wss:// and any untrusted plugin before here.
    const PLUGIN_SOCKET_MAX_FRAME_BYTES = 64 * 1024;
    const pluginSockets = new Map();
    // Set by the handler (via registerNetSocketRelease). Lets a self-closing
    // socket (remote close / error) free the handler's per-plugin quota slot, so
    // a normal server-initiated close does not leak a stale count toward the cap.
    let pluginNetSocketRelease;
    // v1: headers are dropped entirely. The connect URL and the broker host-scope
    // grant are the only client-controlled inputs; a plugin cannot smuggle a
    // forged Host/Origin/Authorization header. If a future gateway needs a bearer
    // token, add a narrow host-validated allowlist here - never a passthrough.
    const sanitizePluginSocketHeaders = (_headers) => undefined;
    const dropPluginSocket = (pluginId, socketId) => {
        const forPlugin = pluginSockets.get(pluginId);
        forPlugin?.delete(socketId);
        if (forPlugin && forPlugin.size === 0)
            pluginSockets.delete(pluginId);
    };
    const hostnameForAudit = (url) => {
        try {
            return new URL(url).hostname;
        }
        catch {
            return url;
        }
    };
    const pluginNetConnect = async (pluginId, url, opts) => {
        const socketId = `net_${Date.now()}_${Math.random().toString(36).slice(2)}`;
        const protocols = Array.isArray(opts.protocols)
            ? opts.protocols.filter((p) => typeof p === 'string')
            : undefined;
        const ws = new ws_1.default(url, protocols, {
            // Pin the TLS connect to the validated address (loopback / RFC1918 /
            // link-local / metadata are already refused by the classifier). The
            // guard's lookup is runtime-compatible with Node's LookupFunction; the
            // cast bridges the type-only `family` widening (string variants) the
            // same way net.fetch casts the undici dispatcher.
            agent: new https.Agent({
                lookup: pluginEgressGuard.lookup,
            }),
            handshakeTimeout: 15000,
            maxPayload: PLUGIN_SOCKET_MAX_FRAME_BYTES,
            headers: sanitizePluginSocketHeaders(opts.headers),
        });
        const forPlugin = pluginSockets.get(pluginId) ?? new Map();
        forPlugin.set(socketId, ws);
        pluginSockets.set(pluginId, forPlugin);
        const push = (payload) => {
            pluginSandboxHost?.pushEvent(pluginId, {
                topic: `net.connect:${socketId}`,
                at: new Date().toISOString(),
                payload: { socketId, ...payload },
            });
        };
        ws.on('message', (data, isBinary) => {
            // Defensive inbound cap on top of maxPayload.
            const buf = Array.isArray(data)
                ? Buffer.concat(data)
                : Buffer.isBuffer(data)
                    ? data
                    : Buffer.from(data);
            if (buf.byteLength > PLUGIN_SOCKET_MAX_FRAME_BYTES) {
                push({ type: 'error', message: 'inbound frame exceeds size limit' });
                return;
            }
            push({ type: 'message', data: buf.toString('utf8'), binary: isBinary });
        });
        ws.on('close', (code, reason) => {
            push({ type: 'close', code, reason: reason.toString('utf8') });
            dropPluginSocket(pluginId, socketId);
            // Free the handler's quota slot for this self-closed socket. (ws emits
            // 'close' after 'error' too, so this covers fatal errors as well.)
            pluginNetSocketRelease?.(pluginId, socketId);
        });
        ws.on('error', (err) => {
            // Message string only: never leak the Error object / stack to a plugin.
            push({ type: 'error', message: err.message });
        });
        // Resolve as soon as the socket is created and tracked; the plugin observes
        // the actual OPEN via the first event on the topic (simpler than buffering
        // an open handshake here, and handshakeTimeout still bounds a stuck
        // connect). A send before OPEN is rejected by pluginNetSend.
        logger_1.logger.info(`net.connect by "${pluginId}" -> ${hostnameForAudit(url)} (socket ${socketId})`, '[PluginAudit]');
        return { socketId };
    };
    const pluginNetSend = async (pluginId, socketId, data) => {
        const ws = pluginSockets.get(pluginId)?.get(socketId);
        if (!ws)
            throw new Error('net.send: unknown socketId');
        if (ws.readyState !== ws_1.default.OPEN)
            throw new Error('net.send: socket not open');
        ws.send(data);
        return { ok: true };
    };
    const pluginNetClose = async (pluginId, socketId, code, reason) => {
        const ws = pluginSockets.get(pluginId)?.get(socketId);
        try {
            ws?.close(code, reason);
        }
        catch {
            // best-effort: the socket may already be closing/closed
        }
        dropPluginSocket(pluginId, socketId);
        return { ok: true };
    };
    // Loose view of the settings store for dynamic plugin-namespaced keys.
    const pluginSettingsStore = store;
    const pluginSettingsGet = (key) => pluginSettingsStore.get(key);
    const pluginSettingsSet = (key, value) => pluginSettingsStore.set(key, value);
    const pluginSettingsDeleteNamespace = (prefix) => pluginSettingsStore.delete(prefix.replace(/\.$/, ''));
    const pluginSessionsList = () => {
        const sessions = sessionsStore.get('sessions', []);
        return sessions
            .filter((s) => typeof s?.id === 'string')
            .map((s) => ({
            id: s.id,
            ...(typeof s.name === 'string' ? { title: s.name } : {}),
            ...(typeof s.toolType === 'string' ? { agentId: s.toolType } : {}),
            ...(typeof s.status === 'string' ? { status: s.status } : {}),
            ...(typeof s.createdAt === 'number' ? { createdAt: s.createdAt } : {}),
            ...(typeof s.updatedAt === 'number' ? { updatedAt: s.updatedAt } : {}),
            ...(typeof s.cwd === 'string' ? { projectPath: s.cwd } : {}),
        }));
    };
    const pluginSessionsRaw = () => sessionsStore.get('sessions', []).filter((s) => typeof s?.id === 'string');
    const setPluginSessionsRaw = (sessions) => {
        sessionsStore.set('sessions', sessions);
        // Plugin create/delete changes the agent list without going through the
        // sessions persistence handlers, so refresh the crash-report inventory here.
        (0, sentry_1.noteSentryAgentInventory)(sessions);
    };
    const pluginTabsList = (sessionId) => {
        const out = [];
        for (const session of pluginSessionsRaw()) {
            if (sessionId && session.id !== sessionId)
                continue;
            const projectPath = typeof session.cwd === 'string'
                ? session.cwd
                : typeof session.projectRoot === 'string'
                    ? session.projectRoot
                    : undefined;
            for (const tab of Array.isArray(session.aiTabs) ? session.aiTabs : []) {
                if (!tab || typeof tab !== 'object')
                    continue;
                const rec = tab;
                if (typeof rec.id !== 'string')
                    continue;
                out.push({
                    id: rec.id,
                    sessionId: session.id,
                    type: 'ai',
                    ...(typeof rec.name === 'string' ? { title: rec.name } : {}),
                    ...(typeof rec.state === 'string' ? { status: rec.state } : {}),
                    ...(typeof rec.createdAt === 'number' ? { createdAt: rec.createdAt } : {}),
                    ...(rec.agentSessionId === null || typeof rec.agentSessionId === 'string'
                        ? { agentSessionId: rec.agentSessionId }
                        : {}),
                    ...(projectPath ? { projectPath } : {}),
                });
            }
            for (const tab of Array.isArray(session.terminalTabs) ? session.terminalTabs : []) {
                if (!tab || typeof tab !== 'object')
                    continue;
                const rec = tab;
                if (typeof rec.id !== 'string')
                    continue;
                out.push({
                    id: rec.id,
                    sessionId: session.id,
                    type: 'terminal',
                    ...(typeof rec.name === 'string' ? { title: rec.name } : {}),
                    ...(typeof rec.state === 'string' ? { status: rec.state } : {}),
                    ...(typeof rec.createdAt === 'number' ? { createdAt: rec.createdAt } : {}),
                    ...(projectPath ? { projectPath } : {}),
                });
            }
        }
        return out;
    };
    const pluginTabsCreate = async (params) => {
        const sessions = pluginSessionsRaw();
        const targetId = typeof params.sessionId === 'string'
            ? params.sessionId
            : typeof sessionsStore.get('activeSessionId', '') === 'string'
                ? sessionsStore.get('activeSessionId', '')
                : '';
        const session = sessions.find((s) => s.id === targetId);
        if (!session)
            return null;
        const now = Date.now();
        const tabId = crypto_1.default.randomUUID();
        const name = typeof params.title === 'string' ? params.title : null;
        const tab = {
            id: tabId,
            agentSessionId: null,
            name,
            starred: false,
            logs: [],
            inputValue: '',
            stagedImages: [],
            createdAt: now,
            state: 'idle',
        };
        const nextSession = {
            ...session,
            aiTabs: [...(Array.isArray(session.aiTabs) ? session.aiTabs : []), tab],
            activeTabId: tabId,
            activeFileTabId: null,
            activeBrowserTabId: null,
            activeTerminalTabId: null,
            inputMode: 'ai',
            unifiedTabOrder: [
                ...(Array.isArray(session.unifiedTabOrder) ? session.unifiedTabOrder : []),
                { type: 'ai', id: tabId },
            ],
            updatedAt: now,
        };
        setPluginSessionsRaw(sessions.map((s) => (s.id === session.id ? nextSession : s)));
        return {
            id: tabId,
            sessionId: session.id,
            type: 'ai',
            ...(name ? { title: name } : {}),
            status: 'idle',
            createdAt: now,
            agentSessionId: null,
            ...(typeof session.cwd === 'string' ? { projectPath: session.cwd } : {}),
        };
    };
    /**
     * Main-side mirror of the renderer's `aiTabFocusFields()`
     * (`src/renderer/utils/tabHelpers`): land a session on an AI tab by
     * clearing every non-AI view that would otherwise outrank it in the render
     * precedence. Shared by `tabs.focus` and `sessions.focus` so the two plugin
     * verbs can never drift into different notions of "focused".
     */
    const pluginAiFocusFields = (tabId) => ({
        ...(tabId ? { activeTabId: tabId } : {}),
        activeFileTabId: null,
        activeBrowserTabId: null,
        activeTerminalTabId: null,
        inputMode: 'ai',
        activeGroupId: null,
    });
    // Plugin focus verbs write sessionsStore directly, so they never reach the
    // sessions:setActiveSessionId IPC handler where session.activated is emitted
    // for event subscribers. Emit here so plugins observing focus changes see
    // plugin-driven jumps, not only user-driven Left Bar navigation.
    const emitPluginSessionActivated = (sessionId) => {
        if (!sessionId)
            return;
        pluginEventBus?.emit({
            topic: 'session.activated',
            at: new Date().toISOString(),
            payload: { sessionId },
        });
        // Keep the persistence-layer dedupe in sync: flushSessionActivated guards
        // repeats with its own last-emitted id, and this direct emit bypasses it.
        // Without recording here, a later user navigation back to the previously
        // focused session would be wrongly suppressed (see PersistenceHandlers).
        noteSessionActivatedInPersistence?.(sessionId);
    };
    const pluginTabsFocus = async (tabId) => {
        const sessions = pluginSessionsRaw();
        let focused = false;
        let focusedSessionId;
        const next = sessions.map((session) => {
            if ((Array.isArray(session.aiTabs) ? session.aiTabs : []).some((t) => t?.id === tabId)) {
                focused = true;
                focusedSessionId = session.id;
                sessionsStore.set('activeSessionId', session.id);
                return { ...session, ...pluginAiFocusFields(tabId) };
            }
            if ((Array.isArray(session.terminalTabs) ? session.terminalTabs : []).some((t) => t?.id === tabId)) {
                focused = true;
                focusedSessionId = session.id;
                sessionsStore.set('activeSessionId', session.id);
                return {
                    ...session,
                    activeTerminalTabId: tabId,
                    activeFileTabId: null,
                    activeBrowserTabId: null,
                    inputMode: 'terminal',
                };
            }
            return session;
        });
        if (focused) {
            setPluginSessionsRaw(next);
            if (focusedSessionId)
                emitPluginSessionActivated(focusedSessionId);
        }
        return focused;
    };
    /**
     * Jump the user to an existing session (the `sessions.focus` verb). Without
     * a tabId it keeps whichever AI tab the session already had active, falling
     * back to its first AI tab; with one, that tab must belong to the session or
     * the call is rejected rather than silently landing somewhere else.
     */
    const pluginSessionsFocus = async (sessionId, tabId) => {
        const sessions = pluginSessionsRaw();
        const session = sessions.find((s) => s.id === sessionId);
        if (!session)
            return false;
        const aiTabs = (Array.isArray(session.aiTabs) ? session.aiTabs : []);
        const hasAiTab = (id) => typeof id === 'string' && aiTabs.some((t) => t?.id === id) ? id : undefined;
        if (tabId !== undefined && !hasAiTab(tabId))
            return false;
        const target = tabId ??
            hasAiTab(session.activeTabId) ??
            (typeof aiTabs[0]?.id === 'string' ? aiTabs[0].id : undefined);
        sessionsStore.set('activeSessionId', sessionId);
        setPluginSessionsRaw(sessions.map((s) => (s.id === sessionId ? { ...s, ...pluginAiFocusFields(target) } : s)));
        emitPluginSessionActivated(sessionId);
        // The store write above is only the persistence path: the renderer's
        // Zustand session store is canonical and reads main's store only at
        // startup, then flushes its own tree back down - so a main-side write is
        // invisible to the live UI and gets clobbered on the next flush. Push a
        // focus-request event alongside it so a renderer listener applies the
        // jump through the same canonical helpers, moving the visible workspace.
        safeSend('sessions:focus-request', { sessionId, tabId: target });
        return true;
    };
    const pluginTabsClose = async (tabId) => {
        const sessions = pluginSessionsRaw();
        let closed = false;
        const next = sessions.map((session) => {
            const aiTabs = Array.isArray(session.aiTabs) ? session.aiTabs : [];
            const terminalTabs = Array.isArray(session.terminalTabs) ? session.terminalTabs : [];
            if (aiTabs.some((t) => t?.id === tabId)) {
                closed = true;
                const remaining = aiTabs.filter((t) => t?.id !== tabId);
                return {
                    ...session,
                    aiTabs: remaining,
                    activeTabId: session.activeTabId === tabId
                        ? (remaining[0]?.id ?? '')
                        : session.activeTabId,
                    unifiedTabOrder: Array.isArray(session.unifiedTabOrder)
                        ? session.unifiedTabOrder.filter((t) => t?.id !== tabId)
                        : [],
                };
            }
            if (terminalTabs.some((t) => t?.id === tabId)) {
                closed = true;
                const remaining = terminalTabs.filter((t) => t?.id !== tabId);
                return {
                    ...session,
                    terminalTabs: remaining,
                    activeTerminalTabId: session.activeTerminalTabId === tabId ? null : session.activeTerminalTabId,
                    unifiedTabOrder: Array.isArray(session.unifiedTabOrder)
                        ? session.unifiedTabOrder.filter((t) => t?.id !== tabId)
                        : [],
                };
            }
            return session;
        });
        if (closed)
            setPluginSessionsRaw(next);
        return closed;
    };
    const pluginSessionsGet = (sessionId) => pluginSessionsList().find((s) => s.id === sessionId) ?? null;
    const pluginSessionsCreate = async (params) => {
        const now = Date.now();
        const sessionId = typeof params.id === 'string' ? params.id : crypto_1.default.randomUUID();
        const tabId = crypto_1.default.randomUUID();
        const title = typeof params.title === 'string'
            ? params.title
            : typeof params.name === 'string'
                ? params.name
                : 'Plugin Session';
        const toolType = typeof params.agentId === 'string'
            ? params.agentId
            : typeof params.toolType === 'string'
                ? params.toolType
                : 'claude-code';
        const cwd = typeof params.projectPath === 'string'
            ? params.projectPath
            : typeof params.cwd === 'string'
                ? params.cwd
                : os_1.default.homedir();
        const session = {
            id: sessionId,
            name: title,
            toolType,
            state: 'idle',
            cwd,
            fullPath: cwd,
            projectRoot: cwd,
            createdAt: now,
            updatedAt: now,
            aiLogs: [],
            shellLogs: [],
            workLog: [],
            contextUsage: 0,
            inputMode: 'ai',
            aiPid: 0,
            terminalPid: 0,
            port: 0,
            isLive: false,
            changedFiles: [],
            isGitRepo: false,
            fileTree: [],
            fileExplorerExpanded: [],
            fileExplorerScrollPos: 0,
            executionQueue: [],
            activeTimeMs: 0,
            aiTabs: [
                {
                    id: tabId,
                    agentSessionId: null,
                    name: null,
                    starred: false,
                    logs: [],
                    inputValue: '',
                    stagedImages: [],
                    createdAt: now,
                    state: 'idle',
                },
            ],
            activeTabId: tabId,
            closedTabHistory: [],
            filePreviewTabs: [],
            activeFileTabId: null,
            browserTabs: [],
            activeBrowserTabId: null,
            terminalTabs: [],
            activeTerminalTabId: null,
            unifiedTabOrder: [{ type: 'ai', id: tabId }],
            unifiedClosedTabHistory: [],
        };
        setPluginSessionsRaw([...pluginSessionsRaw(), session]);
        sessionsStore.set('activeSessionId', sessionId);
        return {
            id: sessionId,
            title,
            agentId: toolType,
            status: 'idle',
            createdAt: now,
            projectPath: cwd,
        };
    };
    const pluginSessionsUpdate = async (sessionId, patch) => {
        const sessions = pluginSessionsRaw();
        let updated = null;
        const next = sessions.map((session) => {
            if (session.id !== sessionId)
                return session;
            updated = {
                ...session,
                ...(typeof patch.title === 'string' ? { name: patch.title } : {}),
                ...(typeof patch.name === 'string' ? { name: patch.name } : {}),
                ...(typeof patch.status === 'string' ? { state: patch.status } : {}),
                updatedAt: Date.now(),
            };
            return updated;
        });
        if (!updated)
            return null;
        setPluginSessionsRaw(next);
        return pluginSessionsGet(sessionId);
    };
    const pluginSessionsDelete = async (sessionId) => {
        const sessions = pluginSessionsRaw();
        if (!sessions.some((s) => s.id === sessionId))
            return false;
        setPluginSessionsRaw(sessions.filter((s) => s.id !== sessionId));
        if (sessionsStore.get('activeSessionId', '') === sessionId) {
            const nextActive = pluginSessionsRaw()[0]?.id;
            sessionsStore.set('activeSessionId', typeof nextActive === 'string' ? nextActive : '');
        }
        return true;
    };
    const pluginListHistoryEntries = async () => {
        const all = [];
        for (const session of pluginSessionsList()) {
            all.push(...(await (0, history_manager_1.getHistoryManager)().getEntries(session.id)));
        }
        return all;
    };
    const pluginGetHistoryEntry = async (entryId) => {
        for (const entry of await pluginListHistoryEntries()) {
            if (entry.id === entryId)
                return entry;
        }
        return null;
    };
    const pluginRecordDecision = async (pluginId, decision) => {
        const id = crypto_1.default.randomUUID();
        const at = Date.now();
        pluginSettingsSet(`plugins.${pluginId}.decisions.${id}`, { ...decision, id, at });
        return { id, at };
    };
    const eventBus = new plugin_event_bus_1.PluginEventBusImpl({
        isPermitted: (pluginId) => (0, permissions_1.isPermitted)(grantsOf(pluginId), 'events:subscribe'),
        hasCapability: (pluginId, capability) => (0, permissions_1.isPermitted)(grantsOf(pluginId), capability),
        push: (pluginId, event) => pluginSandboxHost?.pushEvent(pluginId, event) ?? false,
    });
    pluginEventBus = eventBus;
    // Background-service supervision (FC5): registered services survive sandbox
    // crashes via bounded-backoff restart of the owning plugin; the restarted
    // plugin's activate path re-registers. pluginManager is assigned later in
    // this function; both closures read it lazily (never before app-ready use).
    const backgroundSupervisor = new plugin_background_supervisor_1.PluginBackgroundSupervisor({
        // refresh() re-reads disk and reconciles sandboxes: it starts every
        // runnable plugin that is not running - i.e. the crashed one.
        restartPlugin: () => pluginManager?.refresh(),
        isPluginEnabled: (pluginId) => pluginManager?.getRegistry().records.some((r) => r.id === pluginId && r.enabled) ?? false,
    });
    pluginBackgroundSupervisor = backgroundSupervisor;
    // Shared FC2/FC3 dispatch sink: resolve a runtime session FAIL-CLOSED
    // (exact session id, else exact UNIQUE name - ambiguity is an error, never
    // a guess), audit the resolved id, then hand the prompt to the renderer -
    // the same single source of truth the web remote path uses. SYNCHRONOUS by
    // design: resolution/renderer failures throw INTO the caller (the scheduler
    // tick's try/catch, the handler's promise chain), never after a false
    // "dispatched" success.
    const dispatchPromptToSession = (agentId, prompt) => {
        const sessions = sessionsStore.get('sessions', []);
        const byId = sessions.find((s) => s.id === agentId);
        const byName = sessions.filter((s) => s.name === agentId);
        const target = byId ?? (byName.length === 1 ? byName[0] : undefined);
        if (!target?.id) {
            throw new Error(byName.length > 1
                ? `agents.dispatch: "${agentId}" matches ${byName.length} sessions - use the session id`
                : `agents.dispatch: no session "${agentId}"`);
        }
        logger_1.logger.info(`agents.dispatch -> session ${target.id} (requested "${agentId}", ${prompt.length} chars)`, '[PluginAudit]');
        const win = mainWindow;
        if (!win || win.isDestroyed() || !(0, safe_send_1.isWebContentsAvailable)(win)) {
            throw new Error('agents.dispatch: no renderer available to run the agent');
        }
        win.webContents.send('remote:executeCommand', target.id, prompt, 'ai');
        return { dispatched: true, sessionId: target.id };
    };
    // Host-owned spawn binary allowlist (FC2 / phase-4 §2). Ships EMPTY -
    // Maestro blesses no helper binaries by default. DEMO_MODE lets the e2e
    // harness bless ONE binary ('e2e-selftest') via an env-supplied absolute
    // path; the registry still enforces every invariant (absolute path, no
    // shells/interpreters, closed env), so the harness cannot bless bash.
    const spawnBinaryRegistry = new spawn_binary_registry_1.SpawnBinaryRegistry({
        onRegister: (entry) => logger_1.logger.info(`[Plugins] spawn binary blessed: ${entry.name} -> ${entry.binaryPath}`, '[PluginAudit]'),
    });
    if (constants_1.DEMO_MODE && process.env.MAESTRO_E2E_SPAWN_BINARY) {
        try {
            spawnBinaryRegistry.register({
                name: 'e2e-selftest',
                binaryPath: process.env.MAESTRO_E2E_SPAWN_BINARY,
            });
        }
        catch (err) {
            logger_1.logger.warn(`[Plugins] demo spawn blessing rejected: ${String(err)}`, '[Plugins]');
        }
    }
    let pluginResourceCleanup;
    const groupingRegistry = new plugin_grouping_registry_1.PluginGroupingRegistry(() => {
        try {
            mainWindow?.webContents.send('plugins:groupings-changed');
        }
        catch {
            // Renderer may be gone during shutdown; ignore.
        }
    });
    pluginGroupingRegistry = groupingRegistry;
    const sandboxHost = new plugin_sandbox_host_1.PluginSandboxHost({
        broker: pluginBroker,
        handlers: (0, plugin_host_handlers_1.buildHostCallHandlers)({
            broker: pluginBroker,
            actionGuard: pluginActionGuard,
            kvStore: pluginKvStore,
            eventBus,
            egressGuard: pluginEgressGuard,
            settingsGet: pluginSettingsGet,
            settingsSet: pluginSettingsSet,
            settingsDeleteNamespace: pluginSettingsDeleteNamespace,
            sessionsList: pluginSessionsList,
            sessionsGet: pluginSessionsGet,
            groupingRegistry,
            isDeclaredGrouping: (pluginId, localId) => pluginManager
                ?.getContributions()
                .groupings.some((grouping) => grouping.pluginId === pluginId && grouping.localId === localId) ?? false,
            sessionsCreate: pluginSessionsCreate,
            sessionsUpdate: pluginSessionsUpdate,
            sessionsDelete: pluginSessionsDelete,
            sessionsFocus: pluginSessionsFocus,
            tabsList: pluginTabsList,
            tabsCreate: pluginTabsCreate,
            tabsFocus: pluginTabsFocus,
            tabsClose: pluginTabsClose,
            listHistoryEntries: pluginListHistoryEntries,
            getHistoryEntry: pluginGetHistoryEntry,
            readSessionTranscript: (sessionId) => (0, history_manager_1.getHistoryManager)().getEntries(sessionId),
            assertTranscriptReadAllowed: (pluginId) => {
                const reg = pluginManager?.getRegistry();
                const rec = reg?.records?.find((r) => r.id === pluginId);
                const trusted = rec?.signature?.status === 'trusted';
                const reason = (0, capability_policy_1.transcriptReadEgressConflict)(grantsOf(pluginId), { trusted });
                if (reason)
                    throw new Error(reason);
            },
            auditTranscriptRead: (pluginId, info) => {
                logger_1.logger.info(`transcripts.read by "${pluginId}" session=${info.sessionId} project=${info.projectPath ?? '(none)'} fields=[${info.fields.join(',')}] rows=${info.count}`, '[PluginAudit]');
            },
            appendSessionTranscript: async (sessionId, projectPath, entries) => {
                for (const entry of entries) {
                    await (0, history_manager_1.getHistoryManager)().addEntry(sessionId, projectPath, entry);
                }
            },
            auditTranscriptWrite: (pluginId, info) => {
                logger_1.logger.info(`transcripts.append by "${pluginId}" session=${info.sessionId} project=${info.projectPath} rows=${info.count}`, '[PluginAudit]');
            },
            recordDecision: pluginRecordDecision,
            openExternal: async (url, opts) => {
                if (constants_1.DEMO_MODE) {
                    // [E2eGaps] An isolated demo instance must not open real browsers;
                    // the audit line is what the e2e PASS row asserts.
                    logger_1.logger.info(`shell.openExternal by plugin -> ${url} (demo no-op)`, '[PluginAudit]');
                    return;
                }
                await electron_1.shell.openExternal(url, opts);
            },
            powerPreventSleep: (reason) => power_manager_1.powerManager.addBlockReason(reason),
            powerReleaseSleep: (reason) => power_manager_1.powerManager.removeBlockReason(reason),
            registerResourceCleanup: (cleanup) => {
                pluginResourceCleanup = cleanup;
            },
            backgroundRegister: async (pluginId, service) => backgroundSupervisor.register(pluginId, service),
            backgroundUnregister: async (pluginId, serviceId) => backgroundSupervisor.unregister(pluginId, serviceId),
            backgroundList: (pluginId) => backgroundSupervisor.health(pluginId),
            storageSqlBaseDir: path_1.default.join(electron_1.app.getPath('userData'), 'plugin-data', 'sql'),
            pushPluginEvent: (pluginId, event) => pluginSandboxHost?.pushEvent(pluginId, event) ?? false,
            // [UiCommandeer] TEMP self-verify wiring for WS-ui-command. Main to
            // integrate canonically (index.ts also takes act-verbs). The dep type
            // is now (commandId, args?) => Promise<boolean>, so the old `() => false`
            // stub no longer type-checks; this round-trips to the renderer's shared
            // command registry (the SAME registry the command palette is built from).
            runUiCommand: (0, run_ui_command_1.createRunUiCommand)(() => mainWindow),
            isHostViewsEnabled: arePluginHostViewsEnabled,
            getHostView: (pluginId, localId) => pluginHostViews.getDeclared(pluginId, localId),
            forwardHostView: (pluginId, operation, localId, blocks) => {
                if (operation === 'remove')
                    return pluginHostViews.remove(pluginId, localId);
                return blocks === undefined ? false : pluginHostViews.update(pluginId, localId, blocks);
            },
            // ui.panelPost: resolve the caller's LOCAL panel id against its own
            // declarations (a foreign or already-namespaced id never matches), then
            // broadcast the validated, size-capped JSON to every renderer. The
            // renderer hands it to the matching panel webview; nothing evaluates it.
            getPanel: (pluginId, localId) => pluginManager
                ?.getContributions()
                .panels.find((p) => p.pluginId === pluginId && p.localId === localId) ?? null,
            panelPost: (pluginId, panelId, data) => {
                safeSend('plugins:panel-data', { pluginId, panelId, data });
            },
            // ui.openPanel/closePanel/togglePanel: a pure show/hide signal for the
            // caller's own modal panel, already resolved and namespaced by the
            // handler. The renderer owns the single modal-panel mount, so all main
            // does is broadcast the requested action.
            panelVisibility: (pluginId, panelId, action) => {
                safeSend('plugins:panel-visibility', { pluginId, panelId, action });
            },
            listAgents: () => {
                const sessions = sessionsStore.get('sessions', []);
                return sessions
                    .filter((s) => typeof s?.id === 'string')
                    .map((s) => ({
                    id: s.id,
                    name: s.name ?? '',
                    ...(s.cwd ? { cwd: s.cwd } : {}),
                    ...(s.toolType ? { toolType: s.toolType } : {}),
                }));
            },
            // agents.dispatch + process.spawn (FC2, Plans/feature-complete-workplan.md):
            // LIVE as of the FC1 trusted-to-run gate landing. Every call still
            // traverses the full phase-4 pipeline in plugin-host-handlers:
            // trusted-signed plugin + allowlist-scoped grant naming the exact
            // target + separate high-risk consent (+ unattended for scheduler
            // paths) + ActionGuard high caps + audit-before-effect. These sinks
            // are the LAST hop, not a gate.
            // Trust source for assertTrustedActVerb: the live registry's verified
            // signature status. Lazy - pluginManager is assigned below; handlers
            // only run once the sandbox is up. Fail-closed when absent.
            isPluginTrusted: (pluginId) => pluginManager?.getRegistry().records.find((r) => r.id === pluginId)?.signature?.status ===
                'trusted',
            dispatch: async (agentId, prompt) => dispatchPromptToSession(agentId, prompt),
            // Direct plugin dispatch is never user-present, so it requires the
            // separate unattended consent on TOP of the interactive allowlist grant
            // - the same grant source and check the time-based scheduler uses.
            dispatchUnattendedAllowed: (pluginId, agentId) => (0, permissions_1.isPermittedUnattended)(grantsOf(pluginId), 'agents:dispatch', agentId),
            spawn: async (pluginId, spec) => {
                logger_1.logger.info(`process.spawn by "${pluginId}": ${spec.name} (${spec.binaryPath}) argv=${JSON.stringify(spec.args)}`, '[PluginAudit]');
                // Shell-less by construction: execFile(binary, argv). Env/cwd are
                // host-owned registry values; output is bounded; never shell:true.
                return await new Promise((resolve, reject) => {
                    (0, child_process_1.execFile)(spec.binaryPath, spec.args, {
                        env: spec.env,
                        ...(spec.cwd ? { cwd: spec.cwd } : {}),
                        timeout: 30000,
                        maxBuffer: 1024 * 1024,
                        windowsHide: true,
                        shell: false,
                    }, (error, stdout, stderr) => {
                        if (error && error.code === undefined) {
                            // Spawn-level failure (missing binary, timeout kill).
                            reject(new Error(`process.spawn: ${error.message}`));
                            return;
                        }
                        resolve({
                            exitCode: typeof error?.code === 'number' ? error.code : 0,
                            stdout: String(stdout).slice(0, 64 * 1024),
                            stderr: String(stderr).slice(0, 64 * 1024),
                        });
                    });
                });
            },
            resolveSpawnBinary: (name) => spawnBinaryRegistry.resolve(name),
            // net:connect (persistent wss socket) sinks. Wired together so the
            // handler surface is never partial. The handler enforces wss-only,
            // trust, the broker host-scope grant, the per-plugin socket cap, and
            // the outbound frame cap; these sinks own the raw ws objects and pin
            // the connect to pluginEgressGuard.lookup.
            netConnect: pluginNetConnect,
            netSend: pluginNetSend,
            netClose: pluginNetClose,
            registerNetSocketRelease: (release) => {
                pluginNetSocketRelease = release;
            },
        }),
        onLog: (pluginId, level, message) => {
            logger_1.logger.info(`[Plugin:${pluginId}] ${level}: ${message}`, '[Plugins]');
        },
        onCrash: (pluginId, code) => {
            pluginResourceCleanup?.(pluginId);
            pluginHostViews.purge(pluginId);
            groupingRegistry.removePlugin(pluginId);
            logger_1.logger.warn(`[Plugins] plugin "${pluginId}" crashed (code ${code})`, '[Plugins]');
            backgroundSupervisor.onPluginCrash(pluginId, code);
        },
        onStop: (pluginId) => {
            pluginResourceCleanup?.(pluginId);
            pluginHostViews.purge(pluginId);
            groupingRegistry.removePlugin(pluginId);
            backgroundSupervisor.onPluginStopped(pluginId);
        },
    });
    pluginSandboxHost = sandboxHost;
    pluginManager = new plugin_manager_1.PluginManager({
        isEnabled: () => {
            const ef = store.get('encoreFeatures', {});
            return ef.plugins === true;
        },
        trustedKeys: trustedKeysFor,
        sandbox: sandboxHost,
        // Gate capability-scoped contributions by the SAME live grant source the
        // broker uses: the sealed authorization ledger.
        getGrants: (pluginId) => grantsOf(pluginId),
        // Refresh-time verifier: force-disable an enabled code-tier plugin whose
        // consented identity no longer matches the bytes on disk (tamper), or that
        // was removed, by checking it against the sealed ledger.
        verifyRecord: (record) => {
            const identity = (0, plugin_identity_1.pluginIdentity)(record.source, trustedKeysFor());
            if (!identity)
                return { disable: true };
            const requested = (record.manifest?.permissions ?? []).map((p) => p.capability);
            const result = authStore.verify(record.id, identity, requested);
            return {
                disable: (0, authorization_ledger_1.shouldDisablePluginForVerifyResult)(result),
            };
        },
        // Complete uninstall (invariant #8): purge the plugin's KV store, its
        // plugins.<id>.* settings, and its event subscriptions.
        purgePluginData: (id) => {
            (0, plugin_host_handlers_1.purgePluginData)(id, {
                kvStore: pluginKvStore,
                settingsDeleteNamespace: pluginSettingsDeleteNamespace,
                eventBus,
                hostViews: pluginHostViews,
            });
            groupingRegistry.removePlugin(id);
            backgroundSupervisor.teardown(id);
        },
        onChange: (registry) => {
            pluginHostViews.sync();
            try {
                mainWindow?.webContents.send('plugins:changed', registry);
            }
            catch {
                // Renderer may be gone during shutdown; ignore.
            }
        },
    });
    let consentWindowRef = null;
    const closeConsentWindow = () => {
        try {
            consentWindowRef?.window.close();
        }
        catch {
            // Already destroyed; ignore.
        }
        consentWindowRef = null;
    };
    // The isolated authorization minter: issues a one-time nonce inside this
    // main-owned open path, opens the dedicated consent window, and accepts a
    // confirm ONLY from that window's frame before minting the approved subset.
    const consentMinter = new consent_minter_1.ConsentMinter({
        registry: new consent_minter_1.ConsentNonceRegistry(),
        store: authStore,
        requested: (pluginId) => pluginManager?.getRequestedPermissions(pluginId) ?? [],
        identityOf: (pluginId) => {
            const record = pluginManager?.getRegistry().records.find((r) => r.id === pluginId);
            return record ? (0, plugin_identity_1.pluginIdentity)(record.source, trustedKeysFor()) : null;
        },
        openPrompt: async ({ pluginId, offered, nonce }) => {
            const record = pluginManager?.getRegistry().records.find((r) => r.id === pluginId);
            const requested = pluginManager?.getRequestedPermissions(pluginId) ?? [];
            // [FC1Finish] Full-trust banner for a CODE plugin (tier >= 1 with an
            // entry file): under Option-B trusted-to-run there is no OS sandbox,
            // so consent must say what enabling actually does.
            const isCodePlugin = (record?.manifest?.tier ?? 0) >= 1 &&
                typeof record?.manifest?.entry === 'string' &&
                record.manifest.entry !== '';
            const offer = {
                pluginId,
                pluginName: record?.manifest?.name ?? pluginId,
                nonce,
                ...(isCodePlugin
                    ? {
                        codeBanner: "This plugin's code will run with your account's privileges on this machine.",
                    }
                    : {}),
                offered: offered.map((cap) => {
                    const req = requested.find((r) => r.capability === cap);
                    // Phase-4 act verbs render in the consent page's SEPARATE
                    // high-risk section (unchecked by default) with the nested,
                    // separately-approvable unattended consent line.
                    const actVerb = (0, permissions_1.isHighRiskActCapability)(cap);
                    return {
                        capability: cap,
                        risk: (0, permissions_1.capabilityRisk)(cap),
                        ...(req?.scope ? { scope: req.scope } : {}),
                        ...(req?.reason ? { reason: req.reason } : {}),
                        description: (0, permissions_1.describeCapability)(cap),
                        ...(actVerb ? { actVerb: true, unattended: (0, permissions_1.describeUnattendedConsent)(cap) } : {}),
                    };
                }),
            };
            // Supersede any consent window still open (its nonce is now stale) so a
            // second request can never leave a live window that closes the new one.
            closeConsentWindow();
            const paths = (0, consent_window_1.consentSurfacePaths)(__dirname);
            const opened = await (0, consent_window_1.openConsentWindow)(offer, {
                parent: mainWindow ?? null,
                preloadPath: paths.preloadPath,
                htmlPath: paths.htmlPath,
            });
            consentWindowRef = opened;
            return opened.sender;
        },
    });
    const senderTokenOf = (event) => ({
        webContentsId: event.sender.id,
        frameId: event.senderFrame?.routingId ?? -1,
        url: event.senderFrame?.url,
    });
    // Open the consent window. Only the trusted main renderer may ask.
    electron_1.ipcMain.handle('plugins:request-consent', async (event, pluginId) => {
        if (event.sender !== mainWindow?.webContents)
            throw new Error('UntrustedConsentRequester');
        const ef = store.get('encoreFeatures', {});
        if (ef.plugins !== true)
            throw new Error('PluginsDisabled');
        if (typeof pluginId !== 'string' || !plugin_manifest_1.PLUGIN_ID_PATTERN.test(pluginId)) {
            throw new Error('InvalidPluginId');
        }
        await consentMinter.requestConsent(pluginId);
        return { opened: true };
    });
    // Confirm from the consent window: the minter validates the sender frame +
    // one-time nonce before minting. The window is closed either way.
    electron_1.ipcMain.handle('plugins:confirm-consent', (event, payload) => {
        const p = (payload ?? {});
        const pluginId = typeof p.pluginId === 'string' ? p.pluginId : '';
        const nonce = typeof p.nonce === 'string' ? p.nonce : '';
        const approved = Array.isArray(p.approved) ? p.approved.filter(permissions_1.isPluginCapability) : [];
        // Distinct Phase-4 channels: act verbs arrive ONLY on approvedHighRisk
        // (the minter rejects one smuggled into approved), and the revocable
        // unattended flag is minted only from the explicit unattended list.
        const approvedHighRisk = Array.isArray(p.approvedHighRisk)
            ? p.approvedHighRisk.filter(permissions_1.isPluginCapability)
            : [];
        const unattended = Array.isArray(p.unattended) ? p.unattended.filter(permissions_1.isPluginCapability) : [];
        const outcome = consentMinter.confirm(senderTokenOf(event), {
            pluginId,
            nonce,
            approved,
            approvedHighRisk,
            unattended,
        });
        closeConsentWindow();
        if (outcome.ok) {
            logger_1.logger.info(`[Plugins] consent minted for "${pluginId}": ${outcome.grants.map((g) => g.capability).join(', ') || '(none)'}`, '[Plugins]');
            try {
                // Minting IS consent: flip the enable toggle + reconcile the sandbox now
                // that the plugin holds sealed ledger grants. setEnabled fires onChange
                // -> plugins:changed for the renderer.
                pluginManager?.setEnabled(pluginId, true);
            }
            catch {
                // Best-effort; the grant is already minted.
            }
            return { ok: true, granted: outcome.grants };
        }
        logger_1.logger.warn(`[Plugins] consent confirm rejected: ${outcome.reason}`, '[Plugins]');
        // The consent window has already closed, so the rejection would otherwise be
        // silent. Surface why, and leave the plugin disabled (no setEnabled here).
        const reasonMsg = outcome.reason === 'conflict'
            ? `an untrusted plugin can't combine transcripts:read with net:fetch or process:spawn (only a trusted, signed plugin can).`
            : outcome.reason === 'bad-nonce'
                ? `the consent request expired or was superseded - try again.`
                : `consent was rejected (${outcome.reason}).`;
        logger_1.logger.toast(`Couldn't enable "${pluginId}": ${reasonMsg} Re-enable it to choose a different set.`, 'Plugins');
        return { ok: false, reason: outcome.reason };
    });
    electron_1.ipcMain.handle('plugins:cancel-consent', () => {
        closeConsentWindow();
        return { ok: false, reason: 'cancelled' };
    });
    // Host-managed dispatch allowlist (issue #1250). The USER, a DIFFERENT
    // principal from the plugin, edits which agents an already-consented
    // agents:dispatch grant may target. The host re-mints the grant's SCOPE
    // into the sealed ledger through the same authoritative path as
    // consent/revoke; the plugin is never involved and can never reach this.
    // Only the trusted main renderer may ask (like request-consent). The
    // capability, the unattended flag, and the plugin identity are untouched -
    // this only widens/narrows the scope of a capability the user already
    // granted, so a new agent needs no plugin re-pack or re-sign.
    electron_1.ipcMain.handle('plugins:set-agent-allowlist', async (event, pluginId, agentIds) => {
        if (event.sender !== mainWindow?.webContents) {
            throw new Error('UntrustedAllowlistRequester');
        }
        const ef = store.get('encoreFeatures', {});
        if (ef.plugins !== true)
            throw new Error('PluginsDisabled');
        if (typeof pluginId !== 'string' || !plugin_manifest_1.PLUGIN_ID_PATTERN.test(pluginId)) {
            throw new Error('InvalidPluginId');
        }
        if (!Array.isArray(agentIds))
            throw new Error('InvalidAgentIds');
        // The manifest must actually declare agents:dispatch - the host manages
        // the SCOPE of a declared capability, never one the plugin never asked for.
        const requested = pluginManager?.getRequestedPermissions(pluginId) ?? [];
        if (!requested.some((r) => r.capability === 'agents:dispatch')) {
            throw new Error('DispatchNotRequested');
        }
        // Intersect the submitted ids with the live session set (only a real
        // agent is dispatchable) and drop any token that could corrupt the
        // comma-joined scope. Deduped, order-stable.
        const sessions = sessionsStore.get('sessions', []);
        const existing = new Set(sessions.map((s) => s?.id).filter((id) => typeof id === 'string'));
        const seen = new Set();
        const members = [];
        for (const raw of agentIds) {
            if (!(0, permissions_1.isValidAllowlistMember)(raw) || !existing.has(raw) || seen.has(raw))
                continue;
            seen.add(raw);
            members.push(raw);
        }
        // Fails when the plugin holds no agents:dispatch grant yet (not
        // consented) - the user must approve the capability at the consent
        // window before its scope can be edited here.
        if (!authStore.setAllowlistScope(pluginId, 'agents:dispatch', members)) {
            throw new Error('DispatchNotGranted');
        }
        logger_1.logger.info(`[Plugins] agents:dispatch allowlist for "${pluginId}" set to ${members.length} agent(s): ${members.join(', ') || '(none)'}`, '[PluginAudit]');
        return { requested, granted: authStore.readGrants(pluginId) };
    });
    // Supervised plugin scheduler: fires plugins' declarative cue triggers
    // (interval / daily-time) on a poll loop. Self-gates on the plugins flag.
    // notify -> toast. Dispatch is risk-gated (evaluateScheduledDispatch): a
    // trigger is auto-eligible only when low/medium risk AND the plugin holds
    // agents:dispatch AND is trusted (signed). Eligible triggers are surfaced to
    // the user (notify); a blind auto-send sink is deliberately NOT wired because
    // a static manifest cueTrigger cannot safely address a runtime session id.
    const schedulerManager = pluginManager;
    // Expose the live manager + plugins-flag predicate to the web-server
    // message handlers (the MCP tool bridge) without threading it through
    // their constructor; mirrors the StatsDB singleton.
    (0, plugin_manager_singleton_1.setActivePluginManager)(pluginManager, () => {
        const ef = store.get('encoreFeatures', {});
        return ef.plugins === true;
    });
    pluginScheduler = new plugin_scheduler_host_1.PluginSchedulerHost({
        isEnabled: () => {
            const ef = store.get('encoreFeatures', {});
            return ef.plugins === true;
        },
        getTriggers: () => schedulerManager.getContributions().cueTriggers,
        notify: (trigger) => logger_1.logger.toast(trigger.payload, `Plugin: ${trigger.pluginId}`),
        // FC3: the auto-dispatch sink. Only reached when evaluateDispatch judged
        // the trigger eligible (allowlist grant naming trigger.agentId + trusted
        // signature + separate unattended consent). Session addressing resolves
        // AT FIRE TIME through the same fail-closed helper as agents.dispatch;
        // a vanished/ambiguous target throws, the scheduler catches + logs, and
        // the trigger is skipped loudly rather than silently dropped.
        dispatch: (trigger) => {
            if (!trigger.agentId) {
                throw new Error(`cue trigger "${trigger.id}" has no agentId to dispatch to`);
            }
            // Synchronous: a vanished/ambiguous session or missing renderer throws
            // HERE, into the scheduler tick's try/catch - never a false success.
            dispatchPromptToSession(trigger.agentId, trigger.payload);
        },
        evaluateDispatch: (trigger) => {
            const rec = pluginManager?.getRegistry().records.find((r) => r.id === trigger.pluginId);
            const grants = grantsOf(trigger.pluginId);
            // Allowlist scope: the grant must NAME the trigger's target agent; a
            // scheduler tick is unattended, so the separate unattended consent on
            // that grant is also required (FC3 / phase-4 §8). Without either, the
            // verdict is ineligible and the trigger falls back to notify-only.
            return (0, plugin_dispatch_gate_1.evaluateScheduledDispatch)(trigger.payload, {
                hasDispatchGrant: (0, permissions_1.isPermitted)(grants, 'agents:dispatch', trigger.agentId),
                trusted: rec?.signature?.status === 'trusted',
                hasUnattendedConsent: (0, permissions_1.isPermittedUnattended)(grants, 'agents:dispatch', trigger.agentId),
            });
        },
    });
    logger_1.logger.info('Core services initialized', 'Startup');
    // Initialize history manager (handles migration from legacy format if needed)
    logger_1.logger.info('Initializing history manager', 'Startup');
    const historyManager = (0, history_manager_1.getHistoryManager)();
    // Before initialize(): every writer that passes no explicit cap - and the
    // legacy-format migration, which never does - must trim to the user's
    // maxLogBuffer. A writer using the lower built-in fallback silently
    // truncates history the user raised the cap to keep.
    historyManager.setMaxEntriesResolver(() => store.get('maxLogBuffer', history_1.MAX_ENTRIES_PER_SESSION));
    try {
        await historyManager.initialize();
        logger_1.logger.info('History manager initialized', 'Startup');
        // Start watching history directory for external changes (from CLI, etc.)
        historyManager.startWatching((sessionId) => {
            logger_1.logger.debug(`History file changed for session ${sessionId}, notifying renderer`, 'HistoryWatcher');
            safeSend('history:externalChange', sessionId);
            // Surface a metadata-only update to subscribed plugins (events:subscribe).
            pluginEventBus?.emit({
                topic: 'session.updated',
                at: new Date().toISOString(),
                payload: { sessionId },
            });
        });
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        // Migration failed - log error but continue with app startup
        // History will be unavailable but the app will still function
        logger_1.logger.error(`Failed to initialize history manager: ${error}`, 'Startup');
        logger_1.logger.warn('Continuing without history - history features will be unavailable', 'Startup');
    }
    // Restore Claude tab names the origins store lost; history is the source.
    // Not awaited: it reads every history file and nothing at startup needs it.
    (0, claude_session_names_backfill_1.migrateClaudeSessionNamesFromHistory)(store, claudeSessionOriginsStore, historyManager).catch((error) => {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.error(`Claude session names backfill failed: ${error}`, 'Migration');
    });
    // Initialize stats database for usage tracking
    logger_1.logger.info('Initializing stats database', 'Startup');
    try {
        (0, stats_1.initializeStatsDB)();
        logger_1.logger.info('Stats database initialized', 'Startup');
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        // Stats initialization failed - log error but continue with app startup
        // Stats will be unavailable but the app will still function
        logger_1.logger.error(`Failed to initialize stats database: ${error}`, 'Startup');
        logger_1.logger.warn('Continuing without stats - usage tracking will be unavailable', 'Startup');
    }
    // Set up IPC handlers
    logger_1.logger.debug('Setting up IPC handlers', 'Startup');
    (0, bootstrap_1.setupIpcHandlers)({
        debugPackageDeps,
        getMainWindow: () => mainWindow,
        getProcessManager: () => processManager,
        getWebServer: () => webServer,
        setWebServer: (server) => {
            webServer = server;
        },
        getAgentDetector: () => agentDetector,
        getCueEngine: () => cueEngine,
        getPianolaSupervisor: () => pianolaSupervisor,
        getPluginManager: () => pluginManager,
        getPluginSandboxHost: () => pluginSandboxHost,
        getPluginGroupingRegistry: () => pluginGroupingRegistry,
        getPluginAuthStore: () => pluginAuthStore,
        getPluginEventBus: () => pluginEventBus,
        getInteractiveReplayController: () => interactiveReplayController,
        setNoteSessionActivated: (fn) => {
            noteSessionActivatedInPersistence = fn;
        },
        app: electron_1.app,
        settingsStore: store,
        sessionsStore,
        groupsStore,
        agentConfigsStore,
        windowStateStore,
        claudeSessionOriginsStore,
        agentSessionOriginsStore,
        bootstrapStore,
        safeSend,
        windowRegistry,
        windowManager,
        createWebServer,
        wakatimeManager,
        maestroCliManager,
        getAgentConfigForAgent,
        getCustomEnvVarsForAgent,
    });
    // Set up process event listeners
    logger_1.logger.debug('Setting up process event listeners', 'Startup');
    (0, process_listeners_wiring_1.wireProcessListeners)({
        getProcessManager: () => processManager,
        getWebServer: () => webServer,
        getAgentDetector: () => agentDetector,
        getCueEngine: () => cueEngine,
        getPluginEventBus: () => pluginEventBus,
        safeSend,
        settingsStore: store,
        wakatimeManager,
    });
    // Wire agent-run lifecycle capture to the ProcessManager (F1). Always-on
    // per D1: minimal metadata capture is observability, not an opt-in feature.
    if (processManager) {
        try {
            (0, setup_capture_listener_1.setupAgentRunCapture)(processManager);
            // F3 live push: forward every ledger write to the renderer + web clients.
            (0, broadcast_1.setAgentRunSink)({
                runUpdated: (run) => {
                    if ((0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                        mainWindow.webContents.send('agentRun:updated', run);
                    }
                    webServer?.broadcastToAll({ type: 'agentRun:updated', run });
                },
                eventAppended: (event) => {
                    if ((0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
                        mainWindow.webContents.send('agentRun:eventAppended', event);
                    }
                    webServer?.broadcastToAll({ type: 'agentRun:eventAppended', event });
                },
            });
            // F3: also watch the store files so CLI-origin writes (pianola/send/batch)
            // reach the renderer when the app is running (ISC-3.1).
            (0, store_watcher_1.startAgentRunStoreWatcher)();
            // F1/ISC-1.10 crash recovery: settle runs left non-terminal by a previous
            // crash. Runs once, before any new agent spawns; error-tolerant inside.
            (0, setup_recovery_1.setupAgentRunRecovery)(processManager);
        }
        catch (err) {
            logger_1.logger.warn('Failed to wire agent-run capture', 'Startup', { error: String(err) });
        }
    }
    // Start Cue engine if the Encore Feature flag is enabled
    const encoreFeatures = store.get('encoreFeatures', {});
    if (encoreFeatures.maestroCue && cueEngine) {
        logger_1.logger.info('Maestro Cue Encore Feature enabled - starting Cue engine', 'Startup');
        try {
            cueEngine.start('system-boot');
        }
        catch (err) {
            void (0, sentry_1.captureException)(err);
            logger_1.logger.error(`Cue engine failed to start at boot - will remain available for retry via Settings: ${err}`, 'Startup');
        }
    }
    // Start the Pianola supervisor unconditionally: it self-gates on the
    // pianola Encore flag (reconcile kills everything and spawns nothing when
    // off), and starting it always means its file-watch reconcile picks up
    // CLI/renderer changes the moment the feature is enabled, plus enabled
    // targets are relaunched on every app start.
    if (pianolaSupervisor) {
        try {
            pianolaSupervisor.start();
        }
        catch (err) {
            void (0, sentry_1.captureException)(err);
            logger_1.logger.error(`Pianola supervisor failed to start at boot: ${err}`, 'Startup');
        }
    }
    // Start the Pianola re-learn scheduler unconditionally: it self-gates per
    // tick on the pianola Encore flag, so enabling the feature later begins the
    // cadence without a restart. Each run only PROPOSES (stages suggestions) and
    // relaunches stale supervised targets; it never overwrites live state.
    pianolaRelearnScheduler?.start();
    // Prime the plugin registry from disk, then watch the plugin directory so
    // manual/plugin-fixture edits hot-reload through the same refresh() path.
    // refresh() is a no-op (empty registry) when the plugins Encore flag is off,
    // so this is safe to call unconditionally.
    if (pluginManager) {
        try {
            // Copy trusted bundled first-party plugins into the plugins dir before
            // discovery. Trust-gated + idempotent, so it is safe to run every boot.
            (0, bundled_plugins_1.seedBundledPlugins)({
                trustedKeys: trustedKeysFor,
                onLog: (message) => logger_1.logger.info(message, 'Startup'),
                onError: (error) => void (0, sentry_1.captureException)(error),
            });
            pluginManager.refresh();
            pluginManager.startWatching();
        }
        catch (err) {
            void (0, sentry_1.captureException)(err);
            logger_1.logger.error(`Plugin manager failed to start at boot: ${err}`, 'Startup');
        }
    }
    // Start the plugin scheduler unconditionally: it self-gates per tick on the
    // plugins flag, so enabling the feature later begins firing without a restart.
    pluginScheduler?.start();
    // Install the application menu (File / Edit / View / Window on macOS,
    // removed entirely on Windows/Linux). See src/main/app-menu.ts for why the
    // menu is display-only and how clicks are routed back to the renderer.
    (0, app_menu_1.installApplicationMenu)();
    // Restore the saved multi-window layout (or a single primary window when
    // there is nothing saved - backward compatible).
    logger_1.logger.info('Restoring window layout', 'Startup');
    restoreWindows();
    // Wire the global "summon Maestro" hotkey. Register the saved binding (if
    // any) and re-register live when the setting changes from any source
    // (settings UI, CLI, external file edit).
    (0, global_hotkey_manager_1.initGlobalHotkey)(() => mainWindow);
    const initialHotkey = store.get('globalShowHotkey', []);
    if (Array.isArray(initialHotkey) && initialHotkey.length > 0) {
        const ok = (0, global_hotkey_manager_1.setGlobalShowHotkey)(initialHotkey);
        // intentionally not bridged: window-specific
        if (!ok && mainWindow && (0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            mainWindow.webContents.send('globalHotkey:registrationFailed', initialHotkey);
        }
    }
    store.onDidChange('globalShowHotkey', (value) => {
        const keys = Array.isArray(value) ? value : [];
        const ok = (0, global_hotkey_manager_1.setGlobalShowHotkey)(keys);
        // intentionally not bridged: window-specific
        if (!ok && mainWindow && (0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            mainWindow.webContents.send('globalHotkey:registrationFailed', keys);
        }
    });
    // Electron auto-unregisters globalShortcuts on quit, but be explicit so the
    // behavior survives any future change to that policy.
    electron_1.app.on('will-quit', global_hotkey_manager_1.disposeGlobalHotkey);
    // Release parquet file descriptors (and their cached scans) on the way
    // out. The idle reaper would get to them eventually, but a preview tab
    // left open otherwise holds a descriptor until the process dies.
    electron_1.app.on('will-quit', () => void (0, parquet_file_1.closeAllParquetFiles)());
    // Flush any deep link URL that arrived before the window was ready (cold start)
    (0, deep_links_1.flushPendingDeepLink)(() => mainWindow);
    // Note: History file watching is handled by HistoryManager.startWatching() above
    // which uses the new per-session file format in the history/ directory
    // Start CLI activity watcher (Phase 4 refactoring)
    cliWatcher.start();
    // CLI server was already started + discovery file published earlier in
    // startup (see ensureCliServer call right after agentDetector init).
    // Republish here too, since callbacks like getMainWindow are now wired
    // to a real window and a stale file from a previous run shouldn't outlive
    // our actual port/token.
    await (0, handlers_1.ensureCliServer)(cliServerDeps);
    // Start settings file watcher for external changes (e.g., maestro-cli settings set)
    settingsWatcher.start();
    // Start watching for system timezone changes (laptop crossing zones).
    timeZoneWatcher.start();
    electron_1.app.on('activate', () => {
        if (electron_1.BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
    // The main process is the only place that can measure a sleep gap: the
    // renderer is frozen through the whole suspend and its Page Visibility
    // state never changes, so a renderer-side `Date.now()` span silently
    // counts an overnight sleep as work time.
    electron_1.powerMonitor.on('suspend', () => {
        logger_1.logger.info('System suspending', 'PowerMonitor');
        (0, sleep_tracker_1.noteSystemSuspend)();
    });
    // Listen for system resume (after sleep/suspend) and notify renderer
    // This allows the renderer to refresh settings that may have been reset
    // and to subtract the sleep gap from Auto Run / achievement durations.
    electron_1.powerMonitor.on('resume', () => {
        const sleptMs = (0, sleep_tracker_1.noteSystemResume)();
        logger_1.logger.info(`System resumed from sleep/suspend (slept ${Math.round(sleptMs / 1000)}s)`, 'PowerMonitor');
        // Broadcast: every window runs its own Auto Run timers, so a secondary
        // window must hear about the sleep too.
        for (const win of electron_1.BrowserWindow.getAllWindows()) {
            if ((0, safe_send_1.isWebContentsAvailable)(win)) {
                win.webContents.send('app:systemResume', { sleptMs });
            }
        }
        // A laptop that woke up on a different network is serving the web
        // interface on a new LAN address. Re-detect it now so the URL and QR
        // code are right before the user looks, instead of up to one poll
        // interval later.
        void webServer?.recheckLocalAddress();
        // Apply any timezone change BEFORE reconciling: a laptop that flew
        // across zones while asleep must measure the sleep gap and its missed
        // local-time slots in the zone it woke up in, not the one it left.
        timeZoneWatcher.check();
        // Replay missed time-based Cue triggers and kick GitHub pollers so a
        // laptop that's been asleep doesn't sit on stale subscriptions until
        // the next scheduled tick. Idempotent against multiple resume events
        // from the same wake (lid + display + monitor).
        if (cueEngine?.isEnabled()) {
            try {
                cueEngine.reconcileAfterWake();
            }
            catch (err) {
                logger_1.logger.error(`Cue reconcileAfterWake failed: ${err}`, 'PowerMonitor');
                void (0, sentry_1.captureException)(err, { operation: 'cue.reconcileAfterWake' });
            }
        }
    });
})
    .catch(async (err) => {
    // Without this, an unhandled rejection anywhere in the long startup chain
    // silently aborts initialization - historically the cause of the missing
    // CLI discovery file. Log loudly and report to Sentry so we can actually
    // diagnose future regressions instead of guessing.
    logger_1.logger.error(`Fatal error during app startup: ${err}`, 'Startup');
    await (0, sentry_1.captureException)(err instanceof Error ? err : new Error(String(err)), {
        operation: 'startup:whenReady',
    });
});
electron_1.app.on('window-all-closed', () => {
    // This fires only when every window (primary + any secondary windows) is
    // closed, so the primary is necessarily gone by now. Closing a single
    // secondary window while the primary stays open does NOT fire this event, so
    // secondary windows never trigger a quit here (the primary's own `closed`
    // handler covers the "primary gone, secondaries still open" case above).
    if (!(0, platformDetection_1.isMacOS)()) {
        electron_1.app.quit();
    }
    else {
        // On macOS the app stays alive after all windows close (dock click reopens).
        // Kill all managed PTY/child processes now so they don't leak - session
        // restoration will re-spawn fresh PTYs when the window is reopened.
        processManager?.killAll();
    }
});
// Create and setup quit handler with dependency injection (Phase 4 refactoring)
quitHandler = (0, app_lifecycle_1.createQuitHandler)({
    getMainWindow: () => mainWindow,
    getProcessManager: () => processManager,
    getWebServer: () => webServer,
    getHistoryManager: history_manager_1.getHistoryManager,
    tunnelManager: tunnel_manager_1.tunnelManager,
    closeStatsDB: stats_1.closeStatsDB,
    stopCliWatcher: () => {
        cliWatcher.stop();
        // Tear down the discovery-file watchdog so it doesn't try to rewrite
        // the file after the quit handler has just deleted it.
        (0, handlers_1.stopCliDiscoveryWatchdog)();
        // Stop Cue engine on app quit
        if (cueEngine?.isEnabled()) {
            cueEngine.stop();
        }
        // Kill all Pianola supervised children (watchers/orchestrations) and tear
        // down the store-file watcher so nothing is orphaned on quit. Idempotent.
        pianolaSupervisor?.stopAll();
        // Stop the Pianola re-learn cadence.
        pianolaRelearnScheduler?.stop();
        // Tear down plugin hot-reload watching and running sandboxes.
        pluginManager?.stopWatching();
        pluginManager?.stopAllSandboxes();
        // Clear background-service supervision state + pending restart timers
        // (after stopAllSandboxes so per-plugin onStop hooks fire first).
        pluginBackgroundSupervisor?.stopAll();
        // Stop the plugin scheduler poll loop.
        pluginScheduler?.stop();
        // Stop the coworking bridge socket so the file/pipe doesn't outlive the app.
        // Best-effort on quit, but capture unexpected failures so a stale socket on the
        // next launch is at least observable in Sentry.
        void (0, coworking_bridge_1.stopCoworkingBridge)().catch((error) => {
            void (0, sentry_1.captureException)(error instanceof Error ? error : new Error(String(error)), {
                operation: 'shutdown:coworkingBridge',
            });
            logger_1.logger.warn(`Failed to stop coworking bridge: ${String(error)}`, 'Shutdown');
        });
        // Tear down the background quota refresh timers.
        usageRefreshScheduler?.stop();
    },
    stopSettingsWatcher: () => {
        settingsWatcher.stop();
        timeZoneWatcher.stop();
    },
    powerManager: power_manager_1.powerManager,
    stopSessionCleanup: group_chat_moderator_1.stopSessionCleanup,
    getPersistedSessions: () => sessionsStore.get('sessions', []),
    // Multi-window persistence: snapshot every window's layout to the window-state
    // store on quit so the next launch can restore it (see window-state-persistence).
    windowStateStore,
    getWindowRegistry: () => windowRegistry,
});
quitHandler.setup();
