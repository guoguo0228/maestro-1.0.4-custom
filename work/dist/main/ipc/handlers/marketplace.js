"use strict";
/**
 * Marketplace IPC Handlers
 *
 * Thin IPC wrappers around the marketplace service. The heavy lifting
 * (cache, fetch, merge, import) lives in
 * `src/main/services/marketplace-service.ts` so the web-server (mobile
 * clients) can reuse the exact same logic.
 *
 * Cache Strategy:
 * - Manifest is cached locally with 6-hour TTL
 * - Individual documents are fetched on-demand (not cached)
 * - Force refresh bypasses cache and fetches fresh data
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerMarketplaceHandlers = registerMarketplaceHandlers;
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const ipcHandler_1 = require("../../utils/ipcHandler");
const safe_send_1 = require("../../utils/safe-send");
const marketplace_service_1 = require("../../services/marketplace-service");
const LOG_CONTEXT = '[Marketplace]';
let marketplaceSettingsStore;
let manifestWatcher;
/**
 * Get SSH remote configuration by ID from the settings store.
 * Returns undefined if not found or store not provided.
 */
function getSshRemoteById(sshRemoteId) {
    if (!marketplaceSettingsStore) {
        logger_1.logger.warn(`${LOG_CONTEXT} Settings store not available for SSH remote lookup`, LOG_CONTEXT);
        return undefined;
    }
    const sshRemotes = marketplaceSettingsStore.get('sshRemotes', []);
    return sshRemotes.find((r) => r.id === sshRemoteId && r.enabled);
}
const handlerOpts = (operation, logSuccess = true) => ({
    context: LOG_CONTEXT,
    operation,
    logSuccess,
});
/**
 * Register all Marketplace-related IPC handlers.
 */
function registerMarketplaceHandlers(deps) {
    const { app, settingsStore, getMainWindow } = deps;
    const safeSend = (0, safe_send_1.createSafeSend)(getMainWindow ?? (() => null));
    marketplaceSettingsStore = settingsStore;
    // Setup hot reload watcher for local manifest
    manifestWatcher?.stop();
    manifestWatcher = (0, marketplace_service_1.createLocalManifestWatcher)(app, () => {
        logger_1.logger.info('Local manifest changed, broadcasting refresh event', LOG_CONTEXT);
        // safeSend reaches the desktop renderer (when alive) and always fans out
        // to web-desktop bridge clients, so mobile/web users see the refresh too.
        safeSend('marketplace:manifestChanged');
    });
    app.on('will-quit', () => {
        manifestWatcher?.stop();
        manifestWatcher = undefined;
    });
    // marketplace:getManifest - Get manifest (from cache if valid, else fetch)
    electron_1.ipcMain.handle('marketplace:getManifest', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getManifest'), async () => {
        const result = await (0, marketplace_service_1.getMarketplaceManifest)(app);
        return { ...result };
    }));
    // marketplace:refreshManifest - Force refresh (bypass cache)
    electron_1.ipcMain.handle('marketplace:refreshManifest', (0, ipcHandler_1.createIpcHandler)(handlerOpts('refreshManifest'), async () => {
        logger_1.logger.info('Force refreshing manifest (bypass cache)', LOG_CONTEXT);
        return (0, marketplace_service_1.refreshMarketplaceManifest)(app);
    }));
    // marketplace:getDocument - Fetch a single document
    electron_1.ipcMain.handle('marketplace:getDocument', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getDocument'), async (playbookPath, filename) => {
        return (0, marketplace_service_1.getMarketplaceDocument)(playbookPath, filename);
    }));
    // marketplace:getReadme - Fetch README for a playbook
    electron_1.ipcMain.handle('marketplace:getReadme', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getReadme'), async (playbookPath) => {
        return (0, marketplace_service_1.getMarketplaceReadme)(playbookPath);
    }));
    // marketplace:importPlaybook - Import a playbook (local or remote via SSH)
    electron_1.ipcMain.handle('marketplace:importPlaybook', (0, ipcHandler_1.createIpcHandler)(handlerOpts('importPlaybook'), async (playbookId, targetFolderName, autoRunFolderPath, sessionId, sshRemoteId) => {
        const sshConfig = sshRemoteId ? getSshRemoteById(sshRemoteId) : undefined;
        // Fail loudly when the user opted into SSH but the remote
        // can't be resolved - silently importing locally would land
        // the playbook on the wrong host (mirrors the SSH spawn
        // pattern in CLAUDE.md: never silently downgrade to local).
        if (sshRemoteId && !sshConfig) {
            throw new Error(`SSH remote not found or disabled: ${sshRemoteId}`);
        }
        const result = await (0, marketplace_service_1.importMarketplacePlaybook)({
            app,
            playbookId,
            targetFolderName,
            autoRunFolderPath,
            sessionId,
            sshConfig,
        });
        return { ...result };
    }));
    logger_1.logger.debug(`${LOG_CONTEXT} Marketplace IPC handlers registered`);
}
