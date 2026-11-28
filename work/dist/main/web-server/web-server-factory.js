"use strict";
/**
 * Web server factory for creating and configuring the web server.
 * Extracted from main/index.ts for better modularity.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createWebServerFactory = createWebServerFactory;
const crypto_1 = require("crypto");
const electron_1 = require("electron");
const WebServer_1 = require("./WebServer");
const tunnel_manager_1 = require("../tunnel-manager");
const logger_1 = require("../utils/logger");
const safe_send_1 = require("../utils/safe-send");
const sessionCallbacks_1 = require("./callbacks/sessionCallbacks");
const themeCallbacks_1 = require("./callbacks/themeCallbacks");
const notificationCallbacks_1 = require("./callbacks/notificationCallbacks");
const terminalCallbacks_1 = require("./callbacks/terminalCallbacks");
const commandCallbacks_1 = require("./callbacks/commandCallbacks");
const tabCallbacks_1 = require("./callbacks/tabCallbacks");
const browserTabCallbacks_1 = require("./callbacks/browserTabCallbacks");
const queueCallbacks_1 = require("./callbacks/queueCallbacks");
const gistCallbacks_1 = require("./callbacks/gistCallbacks");
const contextOpsCallbacks_1 = require("./callbacks/contextOpsCallbacks");
const usageAchievementsCallbacks_1 = require("./callbacks/usageAchievementsCallbacks");
const autoRunConfigCallbacks_1 = require("./callbacks/autoRunConfigCallbacks");
const sessionCrudCallbacks_1 = require("./callbacks/sessionCrudCallbacks");
const groupCrudCallbacks_1 = require("./callbacks/groupCrudCallbacks");
const windowCommandCallbacks_1 = require("./callbacks/windowCommandCallbacks");
const gitCallbacks_1 = require("./callbacks/gitCallbacks");
const groupChatCallbacks_1 = require("./callbacks/groupChatCallbacks");
const directorNotesCallbacks_1 = require("./callbacks/directorNotesCallbacks");
const autoRunControlCallbacks_1 = require("./callbacks/autoRunControlCallbacks");
const playbookCallbacks_1 = require("./callbacks/playbookCallbacks");
const cueCallbacks_1 = require("./callbacks/cueCallbacks");
const settingsCallbacks_1 = require("./callbacks/settingsCallbacks");
const marketplaceCallbacks_1 = require("./callbacks/marketplaceCallbacks");
const cadenzaMovementCallbacks_1 = require("./callbacks/cadenzaMovementCallbacks");
/** UUID v4 format regex for validating stored security tokens.
 *  Enforces version nibble (4) and variant bits ([89ab]). */
const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/**
 * Creates a factory function for creating web servers with the given dependencies.
 * This allows dependency injection and makes the code more testable.
 */
function createWebServerFactory(deps) {
    const { settingsStore } = deps;
    /**
     * Create and configure the web server with all necessary callbacks.
     * Pass `lanAccess` only for Live Mode; the default is the loopback-only
     * server that backs maestro-cli.
     */
    return function createWebServer(options = {}) {
        // Use custom port if enabled, otherwise 0 for random port assignment
        const useCustomPort = settingsStore.get('webInterfaceUseCustomPort', false);
        const customPort = settingsStore.get('webInterfaceCustomPort', 8080);
        const port = useCustomPort ? customPort : 0;
        // Determine security token: persistent or ephemeral
        let securityToken;
        const persistentWebLink = settingsStore.get('persistentWebLink', false);
        if (persistentWebLink) {
            const storedToken = settingsStore.get('webAuthToken', null);
            // Validate stored token is a proper UUID before trusting it
            if (storedToken && UUID_V4_REGEX.test(storedToken)) {
                securityToken = storedToken;
            }
            else {
                if (storedToken) {
                    logger_1.logger.warn('Stored webAuthToken is not a valid UUID, generating new token', 'WebServerFactory');
                }
                securityToken = (0, crypto_1.randomUUID)();
                try {
                    settingsStore.set('webAuthToken', securityToken);
                }
                catch {
                    // Persist failure is non-fatal - server starts with an ephemeral token
                    logger_1.logger.warn('Failed to persist new webAuthToken, URL will not survive restart', 'WebServerFactory');
                }
            }
        }
        const server = new WebServer_1.WebServer(port, securityToken, options);
        // The Remote Control tunnel serves the web interface from a public
        // trycloudflare.com origin; accept it alongside the request's own host.
        server.setTrustedOriginsProvider(() => {
            const { url } = tunnel_manager_1.tunnelManager.getStatus();
            return url ? [url] : [];
        });
        // Roaming to a different network changes the LAN IP the URL and QR code
        // are built from. A LAN server keeps serving (it binds 0.0.0.0), so all
        // that is needed is telling every window to redraw the new address -
        // no restart, no token rotation, and any phone already connected over
        // the old address just reconnects. Broadcast rather than main-window
        // only: each window draws its own Left Bar with its own LIVE panel.
        server.setOnLocalAddressChanged((url) => {
            logger_1.logger.info(`Local network address changed, new web URL: ${url}`, 'WebServerFactory');
            for (const win of electron_1.BrowserWindow.getAllWindows()) {
                if ((0, safe_send_1.isWebContentsAvailable)(win)) {
                    win.webContents.send('live:urlChanged', { url });
                }
            }
        });
        (0, sessionCallbacks_1.registerSessionCallbacks)(server, deps);
        (0, themeCallbacks_1.registerThemeCallbacks)(server, deps);
        (0, terminalCallbacks_1.registerTerminalCallbacks)(server, deps);
        (0, commandCallbacks_1.registerCommandCallbacks)(server, deps);
        (0, tabCallbacks_1.registerTabCallbacks)(server, deps);
        (0, notificationCallbacks_1.registerNotificationCallbacks)(server, deps);
        (0, cadenzaMovementCallbacks_1.registerCadenzaMovementCallbacks)(server, deps);
        (0, browserTabCallbacks_1.registerBrowserTabCallbacks)(server, deps);
        (0, queueCallbacks_1.registerQueueCallbacks)(server, deps);
        (0, autoRunConfigCallbacks_1.registerAutoRunConfigCallbacks)(server, deps);
        (0, settingsCallbacks_1.registerSettingsCallbacks)(server, deps);
        (0, sessionCrudCallbacks_1.registerSessionCrudCallbacks)(server, deps);
        (0, groupCrudCallbacks_1.registerGroupCrudCallbacks)(server, deps);
        (0, windowCommandCallbacks_1.registerWindowCommandCallbacks)(server, deps);
        (0, gitCallbacks_1.registerGitCallbacks)(server, deps);
        (0, autoRunControlCallbacks_1.registerAutoRunControlCallbacks)(server, deps);
        (0, playbookCallbacks_1.registerPlaybookCallbacks)(server, deps);
        (0, groupChatCallbacks_1.registerGroupChatCallbacks)(server, deps);
        (0, contextOpsCallbacks_1.registerContextOpsCallbacks)(server, deps);
        (0, gistCallbacks_1.registerGistCallbacks)(server, deps);
        (0, cueCallbacks_1.registerCueCallbacks)(server, deps);
        (0, usageAchievementsCallbacks_1.registerUsageAchievementsCallbacks)(server, deps);
        (0, directorNotesCallbacks_1.registerDirectorNotesCallbacks)(server, deps);
        (0, marketplaceCallbacks_1.registerMarketplaceCallbacks)(server, deps);
        if (deps.getDebugPackageDeps) {
            server.setGetDebugPackageDepsCallback(deps.getDebugPackageDeps);
        }
        if (deps.addGroupChatParticipant) {
            server.setAddGroupChatParticipantCallback(deps.addGroupChatParticipant);
        }
        return server;
    };
}
