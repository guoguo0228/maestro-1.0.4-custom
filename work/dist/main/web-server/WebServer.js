"use strict";
/**
 * WebServer - HTTP and WebSocket server for remote access
 *
 * Architecture:
 * - Single server on random port
 * - Security token (UUID) per startup or persistent across restarts, required in all URLs
 * - Routes: /$TOKEN/ (dashboard), /$TOKEN/session/:id (session view)
 * - Live sessions: Only sessions marked as "live" appear in dashboard
 * - WebSocket: Real-time updates for session state, logs, theme
 *
 * URL Structure:
 *   http://LAN_IP:PORT/$TOKEN/                  → Dashboard (all live sessions)
 *   http://LAN_IP:PORT/$TOKEN/session/$UUID     → Single session view
 *   http://LAN_IP:PORT/$TOKEN/api/*             → REST API
 *   http://LAN_IP:PORT/$TOKEN/ws                → WebSocket
 *
 * Security:
 * - Token regenerated on each app restart (unless Persistent Web Link is enabled)
 * - Invalid/missing token redirects to website
 * - No access without knowing the token
 * - Bound to 127.0.0.1 unless created with `lanAccess` (Live Mode), so the
 *   always-on CLI channel is never reachable from the network
 * - Requests carrying a foreign `Origin` are refused (see originPolicy.ts), and
 *   no CORS headers are sent, so a web page cannot drive the server even when
 *   it knows the URL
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebServer = void 0;
const fastify_1 = __importDefault(require("fastify"));
const websocket_1 = __importDefault(require("@fastify/websocket"));
const rate_limit_1 = __importDefault(require("@fastify/rate-limit"));
const static_1 = __importDefault(require("@fastify/static"));
const crypto_1 = require("crypto");
const path_1 = __importDefault(require("path"));
const fs_1 = require("fs");
const logger_1 = require("../utils/logger");
const networkUtils_1 = require("../utils/networkUtils");
const network_address_watcher_1 = require("../utils/network-address-watcher");
const sentry_1 = require("../utils/sentry");
const handlers_1 = require("./handlers");
const services_1 = require("./services");
const routes_1 = require("./routes");
const mediaRoutes_1 = require("./routes/mediaRoutes");
const asset_cache_policy_1 = require("./asset-cache-policy");
const web_login_hook_1 = require("./auth/web-login-hook");
const web_user_store_1 = require("./auth/web-user-store");
const webLogin_1 = require("../../shared/webLogin");
const managers_1 = require("./managers");
const originPolicy_1 = require("./originPolicy");
// Logger context for all web server logs
const LOG_CONTEXT = 'WebServer';
// Default rate limit configuration
const DEFAULT_RATE_LIMIT_CONFIG = {
    max: 100, // 100 requests per minute for GET endpoints
    timeWindow: 60000, // 1 minute in milliseconds
    maxPost: 30, // 30 requests per minute for POST endpoints (more restrictive)
    enabled: true,
};
/** Interface the server listens on when it is reachable from the LAN (Live Mode). */
const LAN_BIND_HOST = '0.0.0.0';
/** Interface the server listens on otherwise: the CLI channel only. */
const LOOPBACK_BIND_HOST = '127.0.0.1';
class WebServer {
    constructor(port = 0, securityToken, options = {}) {
        this.isRunning = false;
        this.webClients = new Map();
        this.rateLimitConfig = { ...DEFAULT_RATE_LIMIT_CONFIG };
        // Directory that ships the PWA assets (manifest.json, service worker, icons/).
        // These are copied into the web-desktop bundle by its vite `publicDir`, so
        // they live alongside the bundle's index.html. Null until the bundle is built.
        this.webAssetsPath = null;
        // Cached on first hit so we don't existsSync 3 candidate paths on every
        // desktop page load. The HTML itself is intentionally NOT cached: Vite
        // changes the asset hash on every rebuild, so a long-lived cache would
        // keep serving stale `<script src="assets/main-OLD.js">` references that
        // 404 against the new bundle.
        this.webDesktopPathCache = null;
        // Resolved web-desktop bundle root (or null if not built). Set once in the
        // constructor; shared by StaticRoutes (index.html) and the asset mount.
        this.webDesktopPath = null;
        // Read-only token for the Concerto HTML document route. Deliberately NOT the
        // security token above: a Concerto document is sandboxed but can still
        // navigate its own frame, so anything in its URL can leave the machine.
        // Regenerated every startup - documents are in-memory and never outlive it.
        this.concertoToken = (0, crypto_1.randomUUID)().replace(/-/g, '');
        // Origins allowed besides the request's own host (the active tunnel URL).
        // Read on every request so a tunnel started after the server is honored.
        this.getTrustedOrigins = () => [];
        // Local IP address for generating URLs (detected at startup, then kept
        // current by the address watcher below - see onLocalAddressChanged).
        // Loopback servers advertise 127.0.0.1 and never watch the network.
        this.localIpAddress = LOOPBACK_BIND_HOST;
        // Watches for the machine moving between networks. A LAN server binds
        // 0.0.0.0 and keeps serving, but every displayed URL and QR code is built
        // from localIpAddress, so a roam would otherwise advertise a dead address.
        this.addressWatcher = null;
        this.onLocalAddressChanged = null;
        /** Releases the Web Login revocation watcher installed in start(). */
        this.unsubscribeWebUsers = null;
        this.writeToTerminalCallback = null;
        this.resizeTerminalCallback = null;
        this.spawnTerminalForWebCallback = null;
        this.killTerminalForWebCallback = null;
        // Use port 0 to let OS assign a random available port
        this.port = port;
        this.lanAccess = options.lanAccess === true;
        this.server = (0, fastify_1.default)({
            logger: {
                level: 'info',
            },
            // The media route carries a hex-encoded absolute path as a param; the
            // default 100-character cap 404s any real file (see mediaRoutes.ts).
            routerOptions: {
                maxParamLength: mediaRoutes_1.MEDIA_PATH_PARAM_MAX_LENGTH,
            },
        });
        // Use provided token (persistent mode) or generate a new one (ephemeral mode)
        if (securityToken) {
            this.securityToken = securityToken;
            logger_1.logger.debug('Using persistent security token', LOG_CONTEXT);
        }
        else {
            this.securityToken = (0, crypto_1.randomUUID)();
            logger_1.logger.debug('Security token generated', LOG_CONTEXT);
        }
        // Determine web assets path (production vs development)
        this.webAssetsPath = this.resolveWebAssetsPath();
        // Resolve the web-desktop bundle once. It is now the default interface
        // served at the token root, so StaticRoutes needs the path to serve its
        // index.html and the asset mount needs it to expose /<token>/desktop/assets/.
        this.webDesktopPath = this.resolveWebDesktopAssetsPath();
        // Initialize managers
        this.liveSessionManager = new managers_1.LiveSessionManager();
        this.callbackRegistry = new managers_1.CallbackRegistry();
        // Initialize the WebSocket message handler
        this.messageHandler = new handlers_1.WebSocketMessageHandler();
        // Initialize the broadcast service
        this.broadcastService = new services_1.BroadcastService();
        this.broadcastService.setGetWebClientsCallback(() => this.webClients);
        // Wire up live session manager to broadcast service
        this.liveSessionManager.setBroadcastCallbacks({
            broadcastSessionLive: (sessionId, agentSessionId) => this.broadcastService.broadcastSessionLive(sessionId, agentSessionId),
            broadcastSessionOffline: (sessionId) => this.broadcastService.broadcastSessionOffline(sessionId),
            broadcastAutoRunState: (sessionId, state) => this.broadcastService.broadcastAutoRunState(sessionId, state),
        });
        // Initialize route handlers
        this.apiRoutes = new routes_1.ApiRoutes(this.securityToken, this.rateLimitConfig);
        this.authRoutes = new routes_1.AuthRoutes(this.securityToken);
        this.concertoRoutes = new routes_1.ConcertoRoutes(this.concertoToken);
        this.mediaRoutes = new routes_1.MediaRoutes(this.securityToken);
        this.imageRoutes = new routes_1.ImageRoutes(this.securityToken);
        this.staticRoutes = new routes_1.StaticRoutes(this.securityToken, this.webAssetsPath, this.webDesktopPath, this.concertoToken);
        this.wsRoute = new routes_1.WsRoute(this.securityToken);
        // Note: setupMiddleware and setupRoutes are called in start() to handle async properly
    }
    /**
     * Resolve the directory that ships the PWA assets (manifest.json, service
     * worker, icons/). The web-desktop bundle's vite `publicDir` copies
     * `src/web/public/*` into the bundle output, so the assets live alongside the
     * bundle's index.html. `manifest.json` is the marker file we probe for.
     * Returns null when the bundle has not been built.
     */
    resolveWebAssetsPath() {
        const possiblePaths = [
            // Development: from project root
            path_1.default.join(process.cwd(), 'dist', 'web-desktop'),
            // Production: relative to the compiled main process
            path_1.default.join(__dirname, '..', '..', 'web-desktop'),
            // Alternative: relative to __dirname going up to dist
            path_1.default.join(__dirname, '..', 'web-desktop'),
        ];
        for (const p of possiblePaths) {
            if ((0, fs_1.existsSync)(path_1.default.join(p, 'manifest.json'))) {
                logger_1.logger.debug(`Web PWA assets found at: ${p}`, LOG_CONTEXT);
                return p;
            }
        }
        logger_1.logger.warn('Web PWA assets not found. Manifest/service worker/icons will not be served. Run "npm run build:web-desktop" to build the web interface.', LOG_CONTEXT);
        return null;
    }
    // ============ Live Session Management (Delegated to LiveSessionManager) ============
    /**
     * Mark a session as live (visible in web interface)
     */
    setSessionLive(sessionId, agentSessionId) {
        this.liveSessionManager.setSessionLive(sessionId, agentSessionId);
    }
    /**
     * Mark a session as offline (no longer visible in web interface)
     */
    setSessionOffline(sessionId) {
        this.liveSessionManager.setSessionOffline(sessionId);
    }
    /**
     * Check if a session is currently live
     */
    isSessionLive(sessionId) {
        return this.liveSessionManager.isSessionLive(sessionId);
    }
    /**
     * Get all live session IDs
     */
    getLiveSessions() {
        return this.liveSessionManager.getLiveSessions();
    }
    /**
     * Get the security token (for constructing URLs)
     */
    getSecurityToken() {
        return this.securityToken;
    }
    /**
     * Whether this server listens on the LAN (Live Mode) rather than loopback only.
     */
    isLanAccessible() {
        return this.lanAccess;
    }
    /**
     * Supply origins to accept besides the request's own host, read on every
     * request. The factory points this at the Cloudflare tunnel's public URL.
     */
    setTrustedOriginsProvider(provider) {
        this.getTrustedOrigins = provider;
    }
    /**
     * Get the full secure URL (with token)
     */
    getSecureUrl() {
        return `http://${this.localIpAddress}:${this.port}/${this.securityToken}`;
    }
    /**
     * Get URL for a specific session
     */
    getSessionUrl(sessionId) {
        return `http://${this.localIpAddress}:${this.port}/${this.securityToken}/session/${sessionId}`;
    }
    // ============ Callback Setters (Delegated to CallbackRegistry) ============
    setGetSessionsCallback(callback) {
        this.callbackRegistry.setGetSessionsCallback(callback);
    }
    setGetSessionDetailCallback(callback) {
        this.callbackRegistry.setGetSessionDetailCallback(callback);
    }
    setGetThemeCallback(callback) {
        this.callbackRegistry.setGetThemeCallback(callback);
    }
    setGetBionifyReadingModeCallback(callback) {
        this.callbackRegistry.setGetBionifyReadingModeCallback(callback);
    }
    setGetCustomCommandsCallback(callback) {
        this.callbackRegistry.setGetCustomCommandsCallback(callback);
    }
    setWriteToSessionCallback(callback) {
        this.callbackRegistry.setWriteToSessionCallback(callback);
    }
    setWriteToTerminalCallback(callback) {
        this.writeToTerminalCallback = callback;
    }
    setResizeTerminalCallback(callback) {
        this.resizeTerminalCallback = callback;
    }
    setSpawnTerminalForWebCallback(callback) {
        this.spawnTerminalForWebCallback = callback;
    }
    setKillTerminalForWebCallback(callback) {
        this.killTerminalForWebCallback = callback;
    }
    setExecuteCommandCallback(callback) {
        this.callbackRegistry.setExecuteCommandCallback(callback);
    }
    setInterruptSessionCallback(callback) {
        this.callbackRegistry.setInterruptSessionCallback(callback);
    }
    setSwitchModeCallback(callback) {
        this.callbackRegistry.setSwitchModeCallback(callback);
    }
    setSelectSessionCallback(callback) {
        this.callbackRegistry.setSelectSessionCallback(callback);
    }
    setSelectTabCallback(callback) {
        this.callbackRegistry.setSelectTabCallback(callback);
    }
    setNewTabCallback(callback) {
        this.callbackRegistry.setNewTabCallback(callback);
    }
    setCloseTabCallback(callback) {
        this.callbackRegistry.setCloseTabCallback(callback);
    }
    setRenameTabCallback(callback) {
        this.callbackRegistry.setRenameTabCallback(callback);
    }
    setStarTabCallback(callback) {
        this.callbackRegistry.setStarTabCallback(callback);
    }
    setReopenClosedTabCallback(callback) {
        this.callbackRegistry.setReopenClosedTabCallback(callback);
    }
    setSnoozeCommandCallback(callback) {
        this.callbackRegistry.setSnoozeCommandCallback(callback);
    }
    setAutoRunSteeringCommandCallback(callback) {
        this.callbackRegistry.setAutoRunSteeringCommandCallback(callback);
    }
    setDiffReviewCommandCallback(callback) {
        this.callbackRegistry.setDiffReviewCommandCallback(callback);
    }
    setWindowCommandCallback(callback) {
        this.callbackRegistry.setWindowCommandCallback(callback);
    }
    setReorderTabCallback(callback) {
        this.callbackRegistry.setReorderTabCallback(callback);
    }
    setToggleBookmarkCallback(callback) {
        this.callbackRegistry.setToggleBookmarkCallback(callback);
    }
    setOpenFileTabCallback(callback) {
        this.callbackRegistry.setOpenFileTabCallback(callback);
    }
    setOpenDocumentGraphCallback(callback) {
        this.callbackRegistry.setOpenDocumentGraphCallback(callback);
    }
    /** Register the request-response bridge to the desktop history store. */
    setNotificationInboxCallback(callback) {
        this.callbackRegistry.setNotificationInboxCallback(callback);
    }
    setOpenModalCallback(callback) {
        this.callbackRegistry.setOpenModalCallback(callback);
    }
    setRefreshFileTreeCallback(callback) {
        this.callbackRegistry.setRefreshFileTreeCallback(callback);
    }
    setOpenBrowserTabCallback(callback) {
        this.callbackRegistry.setOpenBrowserTabCallback(callback);
    }
    setCloseBrowserTabCallback(callback) {
        this.callbackRegistry.setCloseBrowserTabCallback(callback);
    }
    setPickBrowserElementCallback(callback) {
        this.callbackRegistry.setPickBrowserElementCallback(callback);
    }
    setOpenTerminalTabCallback(callback) {
        this.callbackRegistry.setOpenTerminalTabCallback(callback);
    }
    setWriteTerminalTabCallback(callback) {
        this.callbackRegistry.setWriteTerminalTabCallback(callback);
    }
    setListTerminalTabsCallback(callback) {
        this.callbackRegistry.setListTerminalTabsCallback(callback);
    }
    setReadTerminalTabCallback(callback) {
        this.callbackRegistry.setReadTerminalTabCallback(callback);
    }
    setNewAITabWithPromptCallback(callback) {
        this.callbackRegistry.setNewAITabWithPromptCallback(callback);
    }
    setConsultAgentCallback(callback) {
        this.callbackRegistry.setConsultAgentCallback(callback);
    }
    setNoteAgentDelegationCallback(callback) {
        this.callbackRegistry.setNoteAgentDelegationCallback(callback);
    }
    setEnqueueCommandCallback(callback) {
        this.callbackRegistry.setEnqueueCommandCallback(callback);
    }
    /**
     * Enqueue a prompt into a session's execution queue from inside the main
     * process (not from a web client). Used by dispatch callbacks to deliver a
     * wake-up turn into the caller's live tab: busy callers queue instead of
     * being rejected, which is exactly the `dispatch --queue` semantics.
     *
     * ALWAYS background. This delivery has no user gesture behind it: the turn
     * arrives whenever the OTHER agent happens to finish, which can be minutes
     * later while the user is reading something else entirely. Letting it focus
     * yanks them to the agent that armed the dispatch at a moment they did not
     * choose, which is the one thing `--background` exists to prevent. The
     * parameter was simply not passed before, and an absent value is read as
     * "not background", so every `dispatch --notify-on-complete` callback stole
     * the screen.
     */
    enqueueCommandFromMain(sessionId, command, tabId) {
        return this.callbackRegistry.enqueueCommand(sessionId, command, 'ai', tabId, undefined, true);
    }
    setListQueueCallback(callback) {
        this.callbackRegistry.setListQueueCallback(callback);
    }
    setRemoveQueueItemCallback(callback) {
        this.callbackRegistry.setRemoveQueueItemCallback(callback);
    }
    setRefreshAutoRunDocsCallback(callback) {
        this.callbackRegistry.setRefreshAutoRunDocsCallback(callback);
    }
    setConfigureAutoRunCallback(callback) {
        this.callbackRegistry.setConfigureAutoRunCallback(callback);
    }
    setLaunchGoalRunCallback(callback) {
        this.callbackRegistry.setLaunchGoalRunCallback(callback);
    }
    setSessionAutoRunFolderCallback(callback) {
        this.callbackRegistry.setSessionAutoRunFolderCallback(callback);
    }
    setGetHistoryCallback(callback) {
        this.callbackRegistry.setGetHistoryCallback(callback);
    }
    setGetAutoRunDocsCallback(callback) {
        this.callbackRegistry.setGetAutoRunDocsCallback(callback);
    }
    setGetAutoRunDocContentCallback(callback) {
        this.callbackRegistry.setGetAutoRunDocContentCallback(callback);
    }
    setSaveAutoRunDocCallback(callback) {
        this.callbackRegistry.setSaveAutoRunDocCallback(callback);
    }
    setStopAutoRunCallback(callback) {
        this.callbackRegistry.setStopAutoRunCallback(callback);
    }
    setResetAutoRunDocTasksCallback(callback) {
        this.callbackRegistry.setResetAutoRunDocTasksCallback(callback);
    }
    setResumeAutoRunErrorCallback(callback) {
        this.callbackRegistry.setResumeAutoRunErrorCallback(callback);
    }
    setSkipAutoRunDocumentCallback(callback) {
        this.callbackRegistry.setSkipAutoRunDocumentCallback(callback);
    }
    setAbortAutoRunErrorCallback(callback) {
        this.callbackRegistry.setAbortAutoRunErrorCallback(callback);
    }
    setListPlaybooksCallback(callback) {
        this.callbackRegistry.setListPlaybooksCallback(callback);
    }
    setCreatePlaybookCallback(callback) {
        this.callbackRegistry.setCreatePlaybookCallback(callback);
    }
    setUpdatePlaybookCallback(callback) {
        this.callbackRegistry.setUpdatePlaybookCallback(callback);
    }
    setDeletePlaybookCallback(callback) {
        this.callbackRegistry.setDeletePlaybookCallback(callback);
    }
    setGetSettingsCallback(callback) {
        this.callbackRegistry.setGetSettingsCallback(callback);
    }
    setSetSettingCallback(callback) {
        this.callbackRegistry.setSetSettingCallback(callback);
    }
    setGetGroupsCallback(callback) {
        this.callbackRegistry.setGetGroupsCallback(callback);
    }
    setCreateGroupCallback(callback) {
        this.callbackRegistry.setCreateGroupCallback(callback);
    }
    setRenameGroupCallback(callback) {
        this.callbackRegistry.setRenameGroupCallback(callback);
    }
    setUpdateGroupCallback(callback) {
        this.callbackRegistry.setUpdateGroupCallback(callback);
    }
    setDeleteGroupCallback(callback) {
        this.callbackRegistry.setDeleteGroupCallback(callback);
    }
    setMoveSessionToGroupCallback(callback) {
        this.callbackRegistry.setMoveSessionToGroupCallback(callback);
    }
    setCreateSessionCallback(callback) {
        this.callbackRegistry.setCreateSessionCallback(callback);
    }
    setCreateWorktreeSessionCallback(callback) {
        this.callbackRegistry.setCreateWorktreeSessionCallback(callback);
    }
    setDeleteSessionCallback(callback) {
        this.callbackRegistry.setDeleteSessionCallback(callback);
    }
    setRenameSessionCallback(callback) {
        this.callbackRegistry.setRenameSessionCallback(callback);
    }
    setUpdateSessionCwdCallback(callback) {
        this.callbackRegistry.setUpdateSessionCwdCallback(callback);
    }
    setUpdateSessionSshCallback(callback) {
        this.callbackRegistry.setUpdateSessionSshCallback(callback);
    }
    setUpdateSessionConfigCallback(callback) {
        this.callbackRegistry.setUpdateSessionConfigCallback(callback);
    }
    setGetGitStatusCallback(callback) {
        this.callbackRegistry.setGetGitStatusCallback(callback);
    }
    setGetGitDiffCallback(callback) {
        this.callbackRegistry.setGetGitDiffCallback(callback);
    }
    setGetGitBranchesForSessionCallback(callback) {
        this.callbackRegistry.setGetGitBranchesForSessionCallback(callback);
    }
    setListWorktreesForSessionCallback(callback) {
        this.callbackRegistry.setListWorktreesForSessionCallback(callback);
    }
    setGetGroupChatsCallback(callback) {
        this.callbackRegistry.setGetGroupChatsCallback(callback);
    }
    setStartGroupChatCallback(callback) {
        this.callbackRegistry.setStartGroupChatCallback(callback);
    }
    setGetGroupChatStateCallback(callback) {
        this.callbackRegistry.setGetGroupChatStateCallback(callback);
    }
    setStopGroupChatCallback(callback) {
        this.callbackRegistry.setStopGroupChatCallback(callback);
    }
    setArchiveGroupChatCallback(callback) {
        this.callbackRegistry.setArchiveGroupChatCallback(callback);
    }
    setAddGroupChatParticipantCallback(callback) {
        this.callbackRegistry.setAddGroupChatParticipantCallback(callback);
    }
    setSendGroupChatMessageCallback(callback) {
        this.callbackRegistry.setSendGroupChatMessageCallback(callback);
    }
    setMergeContextCallback(callback) {
        this.callbackRegistry.setMergeContextCallback(callback);
    }
    setTransferContextCallback(callback) {
        this.callbackRegistry.setTransferContextCallback(callback);
    }
    setSummarizeContextCallback(callback) {
        this.callbackRegistry.setSummarizeContextCallback(callback);
    }
    setCreateGistCallback(callback) {
        this.callbackRegistry.setCreateGistCallback(callback);
    }
    setGetCueSubscriptionsCallback(callback) {
        this.callbackRegistry.setGetCueSubscriptionsCallback(callback);
    }
    setToggleCueSubscriptionCallback(callback) {
        this.callbackRegistry.setToggleCueSubscriptionCallback(callback);
    }
    setTriggerCueSubscriptionCallback(callback) {
        this.callbackRegistry.setTriggerCueSubscriptionCallback(callback);
    }
    setGetCueActivityCallback(callback) {
        this.callbackRegistry.setGetCueActivityCallback(callback);
    }
    setGetAchievementsCallback(callback) {
        this.callbackRegistry.setGetAchievementsCallback(callback);
    }
    setGenerateDirectorNotesSynopsisCallback(callback) {
        this.callbackRegistry.setGenerateDirectorNotesSynopsisCallback(callback);
    }
    setNotifyToastCallback(callback) {
        this.callbackRegistry.setNotifyToastCallback(callback);
    }
    setCadenzaViewCallback(callback) {
        this.callbackRegistry.setCadenzaViewCallback(callback);
    }
    setMovementViewCallback(callback) {
        this.callbackRegistry.setMovementViewCallback(callback);
    }
    setGetMovementStateCallback(callback) {
        this.callbackRegistry.setGetMovementStateCallback(callback);
    }
    setGetMovementDesignerInspectionCallback(callback) {
        this.callbackRegistry.setGetMovementDesignerInspectionCallback(callback);
    }
    setInteractMovementDesignerCallback(callback) {
        this.callbackRegistry.setInteractMovementDesignerCallback(callback);
    }
    setNotifyCenterFlashCallback(callback) {
        this.callbackRegistry.setNotifyCenterFlashCallback(callback);
    }
    setGetDebugPackageDepsCallback(callback) {
        this.callbackRegistry.setGetDebugPackageDepsCallback(callback);
    }
    setGetMarketplaceManifestCallback(callback) {
        this.callbackRegistry.setGetMarketplaceManifestCallback(callback);
    }
    setGetMarketplaceDocumentCallback(callback) {
        this.callbackRegistry.setGetMarketplaceDocumentCallback(callback);
    }
    setGetMarketplaceReadmeCallback(callback) {
        this.callbackRegistry.setGetMarketplaceReadmeCallback(callback);
    }
    setImportMarketplacePlaybookCallback(callback) {
        this.callbackRegistry.setImportMarketplacePlaybookCallback(callback);
    }
    setListDesktopSessionsCallback(callback) {
        this.callbackRegistry.setListDesktopSessionsCallback(callback);
    }
    setGetSessionHistoryCallback(callback) {
        this.callbackRegistry.setGetSessionHistoryCallback(callback);
    }
    broadcastGroupsChanged(groups) {
        this.broadcastService.broadcastGroupsChanged(groups);
    }
    // ============ Rate Limiting ============
    setRateLimitConfig(config) {
        this.rateLimitConfig = { ...this.rateLimitConfig, ...config };
        logger_1.logger.info(`Rate limiting ${this.rateLimitConfig.enabled ? 'enabled' : 'disabled'} (max: ${this.rateLimitConfig.max}/min, maxPost: ${this.rateLimitConfig.maxPost}/min)`, LOG_CONTEXT);
    }
    getRateLimitConfig() {
        return { ...this.rateLimitConfig };
    }
    // ============ Server Setup ============
    /** Whether a request with these headers may reach a route (see originPolicy.ts). */
    isRequestOriginAllowed(origin, host) {
        return (0, originPolicy_1.isAllowedRequestOrigin)({ origin, host, trustedOrigins: this.getTrustedOrigins() });
    }
    async setupMiddleware() {
        // No CORS plugin on purpose: every legitimate client is same-origin (the
        // web interface this server serves) or not a browser (maestro-cli), so a
        // cross-origin page gets no Access-Control-Allow-Origin and cannot read
        // a response. Refusing the request outright also stops "simple" requests
        // (a form POST) that a browser sends without a preflight.
        //
        // WebSocket upgrades are left to wsRoute, which closes the socket itself:
        // a reply sent from a hook does not reliably reach an upgrading socket.
        this.server.addHook('onRequest', async (request, reply) => {
            if (request.headers.upgrade?.toLowerCase() === 'websocket')
                return;
            if (this.isRequestOriginAllowed(request.headers.origin, request.headers.host))
                return;
            logger_1.logger.warn(`Refused cross-origin request from ${String(request.headers.origin)}`, LOG_CONTEXT);
            await reply.code(403).send({ error: 'Forbidden', message: 'Cross-origin request refused' });
        });
        // The Web Login gate, registered ONCE and globally so a route added later
        // under /<token>/ is covered the moment it exists. It no-ops when the
        // Encore flag is off and exempts the login flow, the PWA assets, the HTML
        // index (which redirects to the form itself) and the WebSocket upgrade
        // (which closes with its own code). See auth/web-login-hook.ts.
        this.server.addHook('preHandler', (0, web_login_hook_1.webLoginPreHandler)(this.securityToken));
        // Enable WebSocket support
        await this.server.register(websocket_1.default);
        // Enable rate limiting for web interface endpoints to prevent abuse
        await this.server.register(rate_limit_1.default, {
            global: false,
            max: this.rateLimitConfig.max,
            timeWindow: this.rateLimitConfig.timeWindow,
            errorResponseBuilder: (_request, context) => {
                return {
                    statusCode: 429,
                    error: 'Too Many Requests',
                    message: `Rate limit exceeded. Try again later.`,
                    retryAfter: context.after,
                };
            },
            allowList: (request) => {
                if (!this.rateLimitConfig.enabled)
                    return true;
                if (request.url === '/health')
                    return true;
                return false;
            },
            keyGenerator: (request) => {
                return request.ip;
            },
        });
        // Register the PWA icons directory. The icons ship inside the web-desktop
        // bundle (copied there by its vite publicDir), so webAssetsPath points at
        // that bundle root. The bundle's own JS/CSS assets are served separately
        // at /<token>/desktop/assets/ (see below).
        if (this.webAssetsPath) {
            const iconsPath = path_1.default.join(this.webAssetsPath, 'icons');
            if ((0, fs_1.existsSync)(iconsPath)) {
                await this.server.register(static_1.default, {
                    root: iconsPath,
                    prefix: `/${this.securityToken}/icons/`,
                    decorateReply: false,
                });
            }
        }
        // Web-Desktop bundle assets - the default interface. Served at
        // /<token>/desktop/assets/ to match the absolute asset references the
        // desktop index.html is rewritten to use, regardless of the URL the HTML
        // itself was served from. Mounted whenever the bundle has been built.
        if (this.webDesktopPath) {
            const wdAssets = path_1.default.join(this.webDesktopPath, 'assets');
            if ((0, fs_1.existsSync)(wdAssets)) {
                await this.server.register(static_1.default, {
                    root: wdAssets,
                    prefix: `/${this.securityToken}/desktop/assets/`,
                    decorateReply: false,
                    // Runs after the plugin's own headers (200, 206 and 304 alike), so
                    // this replaces its default `max-age=0` for hashed files only.
                    // See asset-cache-policy.ts for why revalidating them broke boot
                    // over a Cloudflare quick tunnel.
                    setHeaders: (reply, filePath) => {
                        if ((0, asset_cache_policy_1.isContentHashedAsset)(wdAssets, filePath)) {
                            reply.header('Cache-Control', asset_cache_policy_1.IMMUTABLE_ASSET_CACHE_CONTROL);
                        }
                    },
                });
            }
        }
    }
    resolveWebDesktopAssetsPath() {
        if (this.webDesktopPathCache)
            return this.webDesktopPathCache;
        const candidates = [
            path_1.default.join(process.cwd(), 'dist', 'web-desktop'),
            path_1.default.join(__dirname, '..', '..', 'web-desktop'),
            path_1.default.join(__dirname, '..', 'web-desktop'),
        ];
        for (const p of candidates) {
            if ((0, fs_1.existsSync)(path_1.default.join(p, 'index.html'))) {
                this.webDesktopPathCache = p;
                return p;
            }
        }
        return null;
    }
    setupRoutes() {
        // Setup static routes (web-desktop SPA, PWA files, health check). The
        // desktop bundle is served at the token root and at /<token>/desktop -
        // see StaticRoutes.registerRoutes.
        this.staticRoutes.registerRoutes(this.server);
        // Web Login: the served form plus the three JSON endpoints behind it.
        // Registered before the API routes only for readability - they share no
        // paths.
        this.authRoutes.registerRoutes(this.server);
        // Setup API routes callbacks and register routes
        this.apiRoutes.setCallbacks({
            getSessions: () => this.callbackRegistry.getSessions(),
            getSessionDetail: (sessionId, tabId) => this.callbackRegistry.getSessionDetail(sessionId, tabId),
            getTheme: () => this.callbackRegistry.getTheme(),
            writeToSession: (sessionId, data) => this.callbackRegistry.writeToSession(sessionId, data),
            interruptSession: async (sessionId) => this.callbackRegistry.interruptSession(sessionId),
            getHistory: (projectPath, sessionId) => this.callbackRegistry.getHistory(projectPath, sessionId),
            getLiveSessionInfo: (sessionId) => this.liveSessionManager.getLiveSessionInfo(sessionId),
            isSessionLive: (sessionId) => this.liveSessionManager.isSessionLive(sessionId),
        });
        this.apiRoutes.registerRoutes(this.server);
        // Concerto HTML documents for browser clients (no custom-scheme handler).
        this.concertoRoutes.registerRoutes(this.server);
        // Local audio/video for browser clients, same reason: no maestro-media://.
        this.mediaRoutes.registerRoutes(this.server);
        // Session image store files for browser clients: the desktop loads them
        // through the maestro-image:// protocol, which a browser cannot resolve.
        this.imageRoutes.registerRoutes(this.server);
        // Setup WebSocket route callbacks and register route
        this.wsRoute.setCallbacks({
            isOriginAllowed: (origin, host) => this.isRequestOriginAllowed(origin, host),
            getSessions: () => this.callbackRegistry.getSessions(),
            getTheme: () => this.callbackRegistry.getTheme(),
            getBionifyReadingMode: () => this.callbackRegistry.getBionifyReadingMode(),
            getCustomCommands: () => this.callbackRegistry.getCustomCommands(),
            getAutoRunStates: () => this.liveSessionManager.getAutoRunStates(),
            getLiveSessionInfo: (sessionId) => this.liveSessionManager.getLiveSessionInfo(sessionId),
            isSessionLive: (sessionId) => this.liveSessionManager.isSessionLive(sessionId),
            onClientConnect: (client) => {
                this.webClients.set(client.id, client);
                logger_1.logger.info(`Client connected: ${client.id} (total: ${this.webClients.size})`, LOG_CONTEXT);
            },
            onClientDisconnect: (clientId) => {
                const client = this.webClients.get(clientId);
                if (client?.subscribedSessionId) {
                    // Kill any terminal PTY spawned for this web client's session
                    const killed = this.killTerminalForWebCallback?.(client.subscribedSessionId);
                    if (killed) {
                        logger_1.logger.info(`Killed terminal PTY for disconnected client ${clientId} (session: ${client.subscribedSessionId})`, LOG_CONTEXT);
                    }
                }
                this.webClients.delete(clientId);
                logger_1.logger.info(`Client disconnected: ${clientId} (total: ${this.webClients.size})`, LOG_CONTEXT);
            },
            onClientError: (clientId) => {
                this.webClients.delete(clientId);
            },
            handleMessage: (clientId, message) => {
                this.handleWebClientMessage(clientId, message);
            },
            getBridgeEpoch: () => this.broadcastService.bridgeEpoch,
            getBridgeSeq: () => this.broadcastService.getBridgeSeq(),
            resumeBridgeClient: (epoch, lastSeq, subscribedSessionId) => this.broadcastService.resumeBridgeClient(epoch, lastSeq, subscribedSessionId),
        });
        this.wsRoute.registerRoute(this.server);
    }
    handleWebClientMessage(clientId, message) {
        const client = this.webClients.get(clientId);
        if (!client)
            return;
        this.messageHandler.handleMessage(client, message);
    }
    setupMessageHandlerCallbacks() {
        this.messageHandler.setCallbacks({
            getSessionDetail: (sessionId) => this.callbackRegistry.getSessionDetail(sessionId),
            getAutoRunState: (sessionId) => this.liveSessionManager.getAutoRunState(sessionId),
            executeCommand: async (sessionId, command, inputMode, tabId, force, images, background) => this.callbackRegistry.executeCommand(sessionId, command, inputMode, tabId, force, images, background),
            switchMode: async (sessionId, mode, background) => this.callbackRegistry.switchMode(sessionId, mode, background),
            selectSession: async (sessionId, tabId, focus) => this.callbackRegistry.selectSession(sessionId, tabId, focus),
            selectTab: async (sessionId, tabId) => this.callbackRegistry.selectTab(sessionId, tabId),
            newTab: async (sessionId, background) => this.callbackRegistry.newTab(sessionId, background),
            closeTab: async (sessionId, tabId) => this.callbackRegistry.closeTab(sessionId, tabId),
            renameTab: async (sessionId, tabId, newName) => this.callbackRegistry.renameTab(sessionId, tabId, newName),
            starTab: async (sessionId, tabId, starred) => this.callbackRegistry.starTab(sessionId, tabId, starred),
            reopenClosedTab: async (sessionId, background) => this.callbackRegistry.reopenClosedTab(sessionId, background),
            snoozeCommand: async (request) => this.callbackRegistry.snoozeCommand(request),
            autoRunSteeringCommand: async (request) => this.callbackRegistry.autoRunSteeringCommand(request),
            diffReviewCommand: async (request) => this.callbackRegistry.diffReviewCommand(request),
            windowCommand: async (request) => this.callbackRegistry.windowCommand(request),
            reorderTab: async (sessionId, fromIndex, toIndex) => this.callbackRegistry.reorderTab(sessionId, fromIndex, toIndex),
            toggleBookmark: async (sessionId) => this.callbackRegistry.toggleBookmark(sessionId),
            openFileTab: async (sessionId, filePath, options) => this.callbackRegistry.openFileTab(sessionId, filePath, options),
            openDocumentGraph: async (params) => this.callbackRegistry.openDocumentGraph(params),
            openModal: async (params) => this.callbackRegistry.openModal(params),
            notificationInbox: (request) => this.callbackRegistry.notificationInbox(request),
            refreshFileTree: async (sessionId) => this.callbackRegistry.refreshFileTree(sessionId),
            openBrowserTab: async (sessionId, url, options) => this.callbackRegistry.openBrowserTab(sessionId, url, options),
            closeBrowserTab: async (tabId) => this.callbackRegistry.closeBrowserTab(tabId),
            pickBrowserElement: async (request) => this.callbackRegistry.pickBrowserElement(request),
            openTerminalTab: async (sessionId, config, options) => this.callbackRegistry.openTerminalTab(sessionId, config, options),
            writeTerminalTab: async (sessionId, payload) => this.callbackRegistry.writeTerminalTab(sessionId, payload),
            listTerminalTabs: async (sessionId) => this.callbackRegistry.listTerminalTabs(sessionId),
            readTerminalTab: async (sessionId, payload) => this.callbackRegistry.readTerminalTab(sessionId, payload),
            newAITabWithPrompt: async (sessionId, prompt, background) => this.callbackRegistry.newAITabWithPrompt(sessionId, prompt, background),
            consultAgent: async (params) => this.callbackRegistry.consultAgent(params),
            noteAgentDelegation: (notice) => this.callbackRegistry.noteAgentDelegation(notice),
            enqueueCommand: async (sessionId, command, inputMode, tabId, images, background) => this.callbackRegistry.enqueueCommand(sessionId, command, inputMode, tabId, images, background),
            listQueue: async (sessionId) => this.callbackRegistry.listQueue(sessionId),
            removeQueueItem: async (sessionId, itemId) => this.callbackRegistry.removeQueueItem(sessionId, itemId),
            refreshAutoRunDocs: async (sessionId, background) => this.callbackRegistry.refreshAutoRunDocs(sessionId, background),
            configureAutoRun: async (sessionId, config) => this.callbackRegistry.configureAutoRun(sessionId, config),
            launchGoalRun: async (sessionId, config) => this.callbackRegistry.launchGoalRun(sessionId, config),
            setSessionAutoRunFolder: async (sessionId, folderPath) => this.callbackRegistry.setSessionAutoRunFolder(sessionId, folderPath),
            getSessions: () => this.callbackRegistry.getSessions(),
            getLiveSessionInfo: (sessionId) => this.liveSessionManager.getLiveSessionInfo(sessionId),
            isSessionLive: (sessionId) => this.liveSessionManager.isSessionLive(sessionId),
            getAutoRunDocs: async (sessionId) => this.callbackRegistry.getAutoRunDocs(sessionId),
            getAutoRunDocContent: async (sessionId, filename) => this.callbackRegistry.getAutoRunDocContent(sessionId, filename),
            saveAutoRunDoc: async (sessionId, filename, content) => this.callbackRegistry.saveAutoRunDoc(sessionId, filename, content),
            stopAutoRun: async (sessionId) => this.callbackRegistry.stopAutoRun(sessionId),
            resetAutoRunDocTasks: async (sessionId, filename) => this.callbackRegistry.resetAutoRunDocTasks(sessionId, filename),
            resumeAutoRunError: async (sessionId) => this.callbackRegistry.resumeAutoRunError(sessionId),
            skipAutoRunDocument: async (sessionId) => this.callbackRegistry.skipAutoRunDocument(sessionId),
            abortAutoRunError: async (sessionId) => this.callbackRegistry.abortAutoRunError(sessionId),
            listPlaybooks: async (sessionId) => this.callbackRegistry.listPlaybooks(sessionId),
            createPlaybook: async (sessionId, playbook) => this.callbackRegistry.createPlaybook(sessionId, playbook),
            updatePlaybook: async (sessionId, playbookId, updates) => this.callbackRegistry.updatePlaybook(sessionId, playbookId, updates),
            deletePlaybook: async (sessionId, playbookId) => this.callbackRegistry.deletePlaybook(sessionId, playbookId),
            getSettings: () => this.callbackRegistry.getSettings(),
            setSetting: async (key, value) => this.callbackRegistry.setSetting(key, value),
            getGroups: () => this.callbackRegistry.getGroups(),
            createGroup: async (name, emoji, parentGroupId, appearance) => this.callbackRegistry.createGroup(name, emoji, parentGroupId, appearance),
            renameGroup: async (groupId, name) => this.callbackRegistry.renameGroup(groupId, name),
            updateGroup: async (groupId, update) => this.callbackRegistry.updateGroup(groupId, update),
            deleteGroup: async (groupId) => this.callbackRegistry.deleteGroup(groupId),
            moveSessionToGroup: async (sessionId, groupId) => this.callbackRegistry.moveSessionToGroup(sessionId, groupId),
            createSession: async (name, toolType, cwd, groupId, config, background) => this.callbackRegistry.createSession(name, toolType, cwd, groupId, config, background),
            createWorktreeSession: async (parentSessionId, config, background) => this.callbackRegistry.createWorktreeSession(parentSessionId, config, background),
            deleteSession: async (sessionId) => this.callbackRegistry.deleteSession(sessionId),
            renameSession: async (sessionId, newName) => this.callbackRegistry.renameSession(sessionId, newName),
            updateSessionCwd: async (sessionId, newCwd) => this.callbackRegistry.updateSessionCwd(sessionId, newCwd),
            updateSessionSsh: async (sessionId, sshPatch) => this.callbackRegistry.updateSessionSsh(sessionId, sshPatch),
            updateSessionConfig: async (sessionId, configPatch) => this.callbackRegistry.updateSessionConfig(sessionId, configPatch),
            getGitStatus: async (sessionId) => this.callbackRegistry.getGitStatus(sessionId),
            getGitDiff: async (sessionId, filePath) => this.callbackRegistry.getGitDiff(sessionId, filePath),
            getGitBranchesForSession: async (sessionId) => this.callbackRegistry.getGitBranchesForSession(sessionId),
            listWorktreesForSession: async (sessionId) => this.callbackRegistry.listWorktreesForSession(sessionId),
            getGroupChats: async () => this.callbackRegistry.getGroupChats(),
            startGroupChat: async (topic, participantIds, options) => this.callbackRegistry.startGroupChat(topic, participantIds, options),
            getGroupChatState: async (chatId) => this.callbackRegistry.getGroupChatState(chatId),
            stopGroupChat: async (chatId) => this.callbackRegistry.stopGroupChat(chatId),
            archiveGroupChat: async (chatId, archived) => this.callbackRegistry.archiveGroupChat(chatId, archived),
            addGroupChatParticipant: async (chatId, agentId) => this.callbackRegistry.addGroupChatParticipant(chatId, agentId),
            sendGroupChatMessage: async (chatId, message) => this.callbackRegistry.sendGroupChatMessage(chatId, message),
            mergeContext: async (sourceSessionId, targetSessionId) => this.callbackRegistry.mergeContext(sourceSessionId, targetSessionId),
            transferContext: async (sourceSessionId, targetSessionId) => this.callbackRegistry.transferContext(sourceSessionId, targetSessionId),
            summarizeContext: async (sessionId) => this.callbackRegistry.summarizeContext(sessionId),
            createGist: async (sessionId, description, isPublic, agentSessionId) => this.callbackRegistry.createGist(sessionId, description, isPublic, agentSessionId),
            getCueSubscriptions: async (sessionId) => this.callbackRegistry.getCueSubscriptions(sessionId),
            toggleCueSubscription: async (subscriptionId, enabled) => this.callbackRegistry.toggleCueSubscription(subscriptionId, enabled),
            getCueActivity: async (sessionId, limit) => this.callbackRegistry.getCueActivity(sessionId, limit),
            triggerCueSubscription: async (subscriptionName, prompt, sourceAgentId) => this.callbackRegistry.triggerCueSubscription(subscriptionName, prompt, sourceAgentId),
            // Cue pipeline-layout mutations operate directly on the
            // main-process layout file via the mutation primitives - no
            // renderer round-trip needed. The Pipeline Graph (when open)
            // keeps its own in-memory state, so CLI edits made while the
            // editor is open will be overwritten on the editor's next
            // save. The CLI surface documents this; we don't gate here.
            listCuePipelines: async () => {
                const { listPipelinesFromDisk } = await Promise.resolve().then(() => __importStar(require('../cue/pipeline-layout-mutations')));
                const result = listPipelinesFromDisk();
                return { pipelines: result.pipelines };
            },
            getCuePipeline: async (identifier) => {
                const { getPipelineFromDisk } = await Promise.resolve().then(() => __importStar(require('../cue/pipeline-layout-mutations')));
                return getPipelineFromDisk(identifier);
            },
            setCuePipeline: async (identifier, pipeline, policy) => {
                const { setPipelineOnDisk } = await Promise.resolve().then(() => __importStar(require('../cue/pipeline-layout-mutations')));
                return setPipelineOnDisk(pipeline, policy, identifier);
            },
            removeCuePipeline: async (identifier) => {
                const { removePipelineOnDisk } = await Promise.resolve().then(() => __importStar(require('../cue/pipeline-layout-mutations')));
                return removePipelineOnDisk(identifier);
            },
            getAchievements: async () => this.callbackRegistry.getAchievements(),
            generateDirectorNotesSynopsis: async (lookbackDays, provider) => this.callbackRegistry.generateDirectorNotesSynopsis(lookbackDays, provider),
            writeToTerminal: (sessionId, data) => this.writeToTerminalCallback?.(sessionId, data) ?? false,
            resizeTerminal: (sessionId, cols, rows) => this.resizeTerminalCallback?.(sessionId, cols, rows) ?? false,
            spawnTerminalForWeb: (sessionId, config) => this.spawnTerminalForWebCallback?.(sessionId, config) ??
                Promise.resolve({ success: false, pid: 0 }),
            killTerminalForWeb: (sessionId) => this.killTerminalForWebCallback?.(sessionId) ?? false,
            notifyToast: async (params) => this.callbackRegistry.notifyToast(params),
            cadenzaView: async (params) => this.callbackRegistry.cadenzaView(params),
            movementView: async (params) => this.callbackRegistry.movementView(params),
            getMovementState: async () => this.callbackRegistry.getMovementState(),
            getMovementDesignerInspection: async (id) => this.callbackRegistry.getMovementDesignerInspection(id),
            interactMovementDesigner: async (id, action) => this.callbackRegistry.interactMovementDesigner(id, action),
            notifyCenterFlash: async (params) => this.callbackRegistry.notifyCenterFlash(params),
            getDebugPackageDeps: () => this.callbackRegistry.getDebugPackageDeps(),
            getMarketplaceManifest: async (options) => this.callbackRegistry.getMarketplaceManifest(options),
            getMarketplaceDocument: async (playbookPath, filename) => this.callbackRegistry.getMarketplaceDocument(playbookPath, filename),
            getMarketplaceReadme: async (playbookPath) => this.callbackRegistry.getMarketplaceReadme(playbookPath),
            importMarketplacePlaybook: async (sessionId, playbookId, targetFolderName) => this.callbackRegistry.importMarketplacePlaybook(sessionId, playbookId, targetFolderName),
            listDesktopSessions: () => this.callbackRegistry.listDesktopSessions(),
            getSessionHistory: (tabId, options) => this.callbackRegistry.getSessionHistory(tabId, options),
        });
    }
    // ============ Broadcast Methods (Delegated to BroadcastService) ============
    broadcastToWebClients(message) {
        this.broadcastService.broadcastToAll(message);
    }
    broadcastNotificationEvent(event) {
        this.broadcastService.broadcastNotificationEvent(event);
    }
    broadcastToSessionClients(sessionId, message) {
        this.broadcastService.broadcastToSession(sessionId, message);
    }
    broadcastToAll(message) {
        this.broadcastService.broadcastToAll(message);
    }
    broadcastSessionStateChange(sessionId, state, additionalData) {
        this.broadcastService.broadcastSessionStateChange(sessionId, state, additionalData);
    }
    broadcastSessionAdded(session) {
        this.broadcastService.broadcastSessionAdded(session);
    }
    broadcastSessionRemoved(sessionId) {
        this.broadcastService.broadcastSessionRemoved(sessionId);
    }
    broadcastSessionsList(sessions) {
        this.broadcastService.broadcastSessionsList(sessions);
    }
    broadcastActiveSessionChange(sessionId) {
        this.broadcastService.broadcastActiveSessionChange(sessionId);
    }
    /**
     * Broadcast the canonical tab inventory and whether its active tab came from
     * an explicit desktop selection.
     */
    broadcastTabsChange(sessionId, aiTabs, activeTabId, activeTabChanged = false) {
        this.broadcastService.broadcastTabsChange(sessionId, aiTabs, activeTabId, activeTabChanged);
    }
    requestNewTab(sessionId, background) {
        return this.callbackRegistry.newTab(sessionId, background);
    }
    requestCloseTab(sessionId, tabId) {
        return this.callbackRegistry.closeTab(sessionId, tabId);
    }
    broadcastThemeChange(theme) {
        this.broadcastService.broadcastThemeChange(theme);
    }
    broadcastBionifyReadingModeChange(enabled) {
        this.broadcastService.broadcastBionifyReadingModeChange(enabled);
    }
    broadcastCustomCommands(commands) {
        this.broadcastService.broadcastCustomCommands(commands);
    }
    broadcastSettingsChanged(settings) {
        this.broadcastService.broadcastSettingsChanged(settings);
    }
    broadcastAutoRunState(sessionId, state) {
        this.liveSessionManager.setAutoRunState(sessionId, state);
    }
    broadcastAutoRunDocsChanged(sessionId, documents) {
        this.broadcastService.broadcastAutoRunDocsChanged(sessionId, documents);
    }
    broadcastUserInput(sessionId, command, inputMode) {
        this.broadcastService.broadcastUserInput(sessionId, command, inputMode);
    }
    broadcastGroupChatMessage(chatId, message) {
        this.broadcastService.broadcastGroupChatMessage(chatId, message);
    }
    broadcastGroupChatStateChange(chatId, state) {
        this.broadcastService.broadcastGroupChatStateChange(chatId, state);
    }
    broadcastContextOperationProgress(sessionId, operation, progress) {
        this.broadcastService.broadcastContextOperationProgress(sessionId, operation, progress);
    }
    broadcastContextOperationComplete(sessionId, operation, success) {
        this.broadcastService.broadcastContextOperationComplete(sessionId, operation, success);
    }
    broadcastCueActivity(entry) {
        this.broadcastService.broadcastCueActivity(entry);
    }
    broadcastCueSubscriptionsChanged(subscriptions) {
        this.broadcastService.broadcastCueSubscriptionsChanged(subscriptions);
    }
    broadcastToolEvent(sessionId, tabId, toolLog) {
        this.broadcastService.broadcastToolEvent(sessionId, tabId, toolLog);
    }
    // ============ Server Lifecycle ============
    getWebClientCount() {
        return this.webClients.size;
    }
    /**
     * Close the socket of any client whose account went away.
     *
     * A session cookie is checked at the UPGRADE and never again, which is
     * right - re-resolving it per frame would put a file read in front of every
     * keystroke - but it means deleting, disabling or resetting an account has
     * no effect on a browser that is already connected. Its socket is the whole
     * app, so "revoked" would mean nothing until the user happened to reload.
     *
     * The store reports every mutation, so each one re-resolves the SESSION
     * behind every signed-in socket and drops the ones that no longer resolve.
     * Keyed on the session rather than the account on purpose: a password
     * reset and a logout remove the session and keep the account, and both are
     * exactly the moments a stolen socket has to die. The dedicated close code
     * is what sends the browser to the login page rather than into a reconnect
     * loop.
     */
    watchWebUserStore() {
        if (this.unsubscribeWebUsers)
            return;
        try {
            const store = (0, web_user_store_1.getWebUserStore)();
            this.unsubscribeWebUsers = store.onChange(() => {
                for (const client of this.webClients.values()) {
                    if (!client.user)
                        continue;
                    if (store.resolveSession(client.sessionId))
                        continue;
                    logger_1.logger.info(`Closing ${client.id}: session for "${client.user.username}" was revoked`, LOG_CONTEXT);
                    try {
                        client.socket.close(webLogin_1.WEB_LOGIN_WS_CLOSE_CODE, 'Login required');
                    }
                    catch {
                        // A socket already tearing down throws here; the disconnect
                        // handler removes it from webClients either way.
                    }
                }
            });
        }
        catch (err) {
            // The store needs Electron's userData path. Without it there are no
            // accounts to revoke, so there is nothing for this watcher to do.
            logger_1.logger.warn(`Web Login revocation watcher not installed: ${err.message}`, LOG_CONTEXT);
        }
    }
    async start() {
        if (this.isRunning) {
            return {
                port: this.port,
                token: this.securityToken,
                url: this.getSecureUrl(),
            };
        }
        try {
            // LAN servers (Live Mode) bind every interface and advertise the LAN
            // address; everything else binds loopback and advertises 127.0.0.1.
            // The URL token is a capability, not an authentication scheme, so it
            // is never put on the network unless the user asked for that.
            const bindHost = this.lanAccess ? LAN_BIND_HOST : LOOPBACK_BIND_HOST;
            this.localIpAddress = this.lanAccess ? await (0, networkUtils_1.getLocalIpAddress)() : LOOPBACK_BIND_HOST;
            logger_1.logger.info(`Listening on ${bindHost}, advertising ${this.localIpAddress}`, LOG_CONTEXT);
            // Setup middleware and routes (must be done before listen)
            await this.setupMiddleware();
            this.setupRoutes();
            // Wire up message handler callbacks
            this.setupMessageHandlerCallbacks();
            // Install IPC-bridge fanout so every webContents.send is also
            // broadcast to web clients as a bridge.event. The web-desktop bundle
            // is the default interface and relies on this fanout to mirror the
            // desktop renderer 1:1.
            const { installWebContentsBridgeHook } = await Promise.resolve().then(() => __importStar(require('./handlers/bridgeHandlers')));
            installWebContentsBridgeHook(this.broadcastService);
            this.watchWebUserStore();
            await this.server.listen({ port: this.port, host: bindHost });
            // Get the actual port (important when using port 0 for random assignment)
            const address = this.server.server.address();
            if (address && typeof address === 'object') {
                this.port = address.port;
            }
            this.isRunning = true;
            if (this.lanAccess)
                this.startAddressWatcher();
            return {
                port: this.port,
                token: this.securityToken,
                url: this.getSecureUrl(),
            };
        }
        catch (error) {
            logger_1.logger.error('Failed to start server', LOG_CONTEXT, error);
            throw error;
        }
    }
    /**
     * Notified with the new secure URL whenever the machine's LAN address moves
     * (WiFi to hotspot, dock to undock, VPN up). The server keeps running - only
     * the address we advertise changed - so this is how the UI stops showing a
     * URL nothing on the new network can reach.
     */
    setOnLocalAddressChanged(callback) {
        this.onLocalAddressChanged = callback;
    }
    /**
     * Re-detect the LAN address now instead of waiting for the next poll.
     * Called on system resume: a laptop that woke on a different network should
     * be right before the user looks at the panel.
     */
    async recheckLocalAddress() {
        await this.addressWatcher?.check();
    }
    startAddressWatcher() {
        if (this.addressWatcher)
            return;
        this.addressWatcher = (0, network_address_watcher_1.createNetworkAddressWatcher)({
            initialAddress: this.localIpAddress,
            onChange: ({ address }) => {
                this.localIpAddress = address;
                this.onLocalAddressChanged?.(this.getSecureUrl());
            },
            onLog: (level, message) => {
                if (level === 'warn')
                    logger_1.logger.warn(message, LOG_CONTEXT);
                else
                    logger_1.logger.info(message, LOG_CONTEXT);
            },
        });
        this.addressWatcher.start();
    }
    async stop() {
        if (!this.isRunning) {
            return;
        }
        this.addressWatcher?.stop();
        this.addressWatcher = null;
        this.unsubscribeWebUsers?.();
        this.unsubscribeWebUsers = null;
        // Clear all session state (handles live sessions and autorun states)
        this.liveSessionManager.clearAll();
        // Restore WebContents.prototype.send so the now-defunct BroadcastService
        // isn't called the next time main pushes a renderer event.
        try {
            const { uninstallWebContentsBridgeHook } = await Promise.resolve().then(() => __importStar(require('./handlers/bridgeHandlers')));
            uninstallWebContentsBridgeHook();
        }
        catch (err) {
            logger_1.logger.warn(`Failed to uninstall bridge hook: ${err.message}`, LOG_CONTEXT);
        }
        try {
            await this.server.close();
            this.isRunning = false;
            logger_1.logger.info('Server stopped', LOG_CONTEXT);
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('Failed to stop server', LOG_CONTEXT, error);
        }
    }
    getUrl() {
        return `http://${this.localIpAddress}:${this.port}`;
    }
    getPort() {
        return this.port;
    }
    isActive() {
        return this.isRunning;
    }
    getServer() {
        return this.server;
    }
}
exports.WebServer = WebServer;
