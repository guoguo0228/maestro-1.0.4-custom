"use strict";
/**
 * Plugins IPC Handlers
 *
 * Exposes the (Phase 0, list-only) plugin subsystem to the renderer: list
 * discovered plugins, toggle a plugin on/off, and install/uninstall by path.
 * Thin transport over the main-process PluginManager.
 *
 * Gated at the handler on `encoreFeatures.plugins`. Unlike a read-only feature,
 * a disabled flag throws `'PluginsDisabled'` so the renderer can tell "feature
 * off" from "no plugins installed". The gate runs OUTSIDE withIpcErrorLogging so
 * the sentinel is not logged as an unexpected IPC failure.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerPluginsHandlers = registerPluginsHandlers;
const electron_1 = require("electron");
const ipcHandler_1 = require("../../utils/ipcHandler");
const host_api_1 = require("../../../shared/plugins/host-api");
const plugin_manifest_1 = require("../../../shared/plugins/plugin-manifest");
const plugin_panel_host_1 = require("../../plugins/plugin-panel-host");
const first_party_bridge_1 = require("../../plugins/first-party-bridge");
const first_party_1 = require("../../../shared/plugins/first-party");
const LOG_CONTEXT = '[Plugins]';
const handlerOpts = (operation) => ({
    context: LOG_CONTEXT,
    operation,
});
/** True only when `encoreFeatures.plugins` is explicitly enabled. Read per call. */
function isPluginsEnabled(settingsStore) {
    const ef = (settingsStore.get('encoreFeatures') ?? {});
    return ef.plugins === true;
}
function snapshotOf(registry) {
    return { hostApiVersion: host_api_1.HOST_API_VERSION, plugins: registry.records };
}
function registerPluginsHandlers(deps) {
    const { settingsStore, manager, sandboxHost, authStore, groupingRegistry } = deps;
    const wrappedList = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('list'), async () => snapshotOf(manager.getRegistry()));
    const wrappedSetEnabled = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('setEnabled'), async (id, enabled) => {
        if (typeof id !== 'string' || id.length === 0)
            throw new Error('InvalidPluginId');
        if (!plugin_manifest_1.PLUGIN_ID_PATTERN.test(id))
            throw new Error('InvalidPluginId');
        if (typeof enabled !== 'boolean')
            throw new Error('InvalidEnabledFlag');
        if (enabled) {
            const record = manager.getRegistry().records.find((r) => r.id === id);
            const tier = record?.manifest?.tier ?? 0;
            // A code-tier plugin runs sandboxed code, so it may only be enabled once
            // it holds a consented ledger grant (minted by the host-owned consent
            // window via plugins:request-consent). The renderer cannot flip it on.
            if (tier >= 1 && !authStore.isEnabled(id))
                throw new Error('PluginNotAuthorized');
        }
        return snapshotOf(manager.setEnabled(id, enabled));
    });
    const wrappedInstall = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('install'), async (sourceDir) => {
        if (typeof sourceDir !== 'string' || sourceDir.length === 0) {
            throw new Error('InvalidSourceDir');
        }
        return manager.install(sourceDir);
    });
    const wrappedUpdate = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('update'), async (sourceDir) => {
        if (typeof sourceDir !== 'string' || sourceDir.length === 0) {
            throw new Error('InvalidSourceDir');
        }
        return snapshotOf(await manager.update(sourceDir));
    });
    const wrappedUninstall = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('uninstall'), async (id) => {
        if (typeof id !== 'string' || id.length === 0)
            throw new Error('InvalidPluginId');
        if (!plugin_manifest_1.PLUGIN_ID_PATTERN.test(id))
            throw new Error('InvalidPluginId');
        const result = manager.uninstall(id);
        // Authoritative removal in the ledger too (tombstone), so a restored folder
        // is recognized as removed-by-user and cannot silently re-enable.
        authStore.uninstall(id);
        return result;
    });
    const wrappedContributions = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('contributions'), 
    // Reads are pure: they MUST NOT call refresh(), which reconciles sandboxes
    // and fires onChange -> 'plugins:changed' -> renderer re-fetch -> read again
    // (an infinite IPC loop that freezes the app). Discovery happens at startup
    // and on mutations (install/uninstall/setEnabled).
    async () => manager.getContributions());
    const wrappedGetGrants = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getGrants'), async (id) => {
        if (typeof id !== 'string' || id.length === 0)
            throw new Error('InvalidPluginId');
        if (!plugin_manifest_1.PLUGIN_ID_PATTERN.test(id))
            throw new Error('InvalidPluginId');
        return {
            requested: manager.getRequestedPermissions(id) ?? [],
            granted: authStore.readGrants(id),
        };
    });
    const wrappedGetGroupings = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getGroupings'), async () => groupingRegistry?.snapshot() ?? []);
    const wrappedRevokeGrants = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('revokeGrants'), async (id) => {
        if (typeof id !== 'string' || id.length === 0)
            throw new Error('InvalidPluginId');
        if (!plugin_manifest_1.PLUGIN_ID_PATTERN.test(id))
            throw new Error('InvalidPluginId');
        // Revoke drops the sealed grant AND disables the plugin: a code-tier plugin
        // must not keep running without grants.
        authStore.revoke(id);
        manager.setEnabled(id, false);
        return { requested: manager.getRequestedPermissions(id) ?? [], granted: [] };
    });
    const wrappedInvokeCommand = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('invokeCommand'), async (commandId, args) => {
        if (typeof commandId !== 'string' || commandId.length === 0) {
            throw new Error('InvalidCommandId');
        }
        return { dispatched: manager.invokeCommand(commandId, args) };
    });
    const wrappedInvokeTool = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('invokeTool'), async (toolId, args) => {
        if (typeof toolId !== 'string' || toolId.length === 0) {
            throw new Error('InvalidToolId');
        }
        return { result: await manager.invokeTool(toolId, args) };
    });
    // The render host (plugin-panel-host) serves panel documents over the
    // per-plugin `plugin-panel://` protocol. The provider re-checks the Encore
    // flag and the grant-gated contribution set (inside getPanelHtml) on EVERY
    // document fetch, so disable/revoke takes effect on the next panel load.
    (0, plugin_panel_host_1.setPanelHtmlProvider)((panelId) => isPluginsEnabled(settingsStore) ? manager.getPanelHtml(panelId) : null);
    const wrappedGetActivity = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getActivity'), async () => sandboxHost?.getActivity() ?? {});
    // First-party Encore features: route the marketplace toggle through the
    // host-owned lifecycle bridge (flag flip + grant mint + supervised-work
    // reconcile/stop) instead of a bare settings write. Deliberately NOT gated
    // on `encoreFeatures.plugins` - first-party features are independent of the
    // community-plugin subsystem, and their tiles render even when it is off.
    const wrappedFirstPartySetEnabled = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('firstPartySetEnabled'), async (flag, enabled) => {
        if (typeof flag !== 'string' ||
            !Object.prototype.hasOwnProperty.call(first_party_1.FIRST_PARTY_PLUGINS, flag)) {
            throw new Error('InvalidFirstPartyFlag');
        }
        if (typeof enabled !== 'boolean')
            throw new Error('InvalidEnabledFlag');
        const bridge = (0, first_party_bridge_1.getFirstPartyBridge)(flag);
        if (!bridge)
            throw new Error('FirstPartyBridgeUnavailable');
        return bridge.setEnabled(enabled);
    });
    electron_1.ipcMain.handle('plugins:list', async (event) => {
        if (!isPluginsEnabled(settingsStore))
            throw new Error('PluginsDisabled');
        return wrappedList(event);
    });
    electron_1.ipcMain.handle('plugins:set-enabled', async (event, id, enabled) => {
        if (!isPluginsEnabled(settingsStore))
            throw new Error('PluginsDisabled');
        return wrappedSetEnabled(event, id, enabled);
    });
    electron_1.ipcMain.handle('plugins:install', async (event, sourceDir) => {
        if (!isPluginsEnabled(settingsStore))
            throw new Error('PluginsDisabled');
        return wrappedInstall(event, sourceDir);
    });
    electron_1.ipcMain.handle('plugins:update', async (event, sourceDir) => {
        if (!isPluginsEnabled(settingsStore))
            throw new Error('PluginsDisabled');
        return wrappedUpdate(event, sourceDir);
    });
    electron_1.ipcMain.handle('plugins:uninstall', async (event, id) => {
        if (!isPluginsEnabled(settingsStore))
            throw new Error('PluginsDisabled');
        return wrappedUninstall(event, id);
    });
    electron_1.ipcMain.handle('plugins:contributions', async (event) => {
        if (!isPluginsEnabled(settingsStore))
            throw new Error('PluginsDisabled');
        return wrappedContributions(event);
    });
    electron_1.ipcMain.handle('plugins:get-grants', async (event, id) => {
        if (!isPluginsEnabled(settingsStore))
            throw new Error('PluginsDisabled');
        return wrappedGetGrants(event, id);
    });
    electron_1.ipcMain.handle('plugins:revoke-grants', async (event, id) => {
        if (!isPluginsEnabled(settingsStore))
            throw new Error('PluginsDisabled');
        return wrappedRevokeGrants(event, id);
    });
    electron_1.ipcMain.handle('plugins:invoke-command', async (event, commandId, args) => {
        if (!isPluginsEnabled(settingsStore))
            throw new Error('PluginsDisabled');
        return wrappedInvokeCommand(event, commandId, args);
    });
    electron_1.ipcMain.handle('plugins:invoke-tool', async (event, toolId, args) => {
        if (!isPluginsEnabled(settingsStore))
            throw new Error('PluginsDisabled');
        return wrappedInvokeTool(event, toolId, args);
    });
    electron_1.ipcMain.handle('plugins:get-activity', async (event) => {
        if (!isPluginsEnabled(settingsStore))
            throw new Error('PluginsDisabled');
        return wrappedGetActivity(event);
    });
    electron_1.ipcMain.handle('plugins:get-groupings', async (event) => {
        if (!isPluginsEnabled(settingsStore))
            throw new Error('PluginsDisabled');
        return wrappedGetGroupings(event);
    });
    electron_1.ipcMain.handle('plugins:first-party-set-enabled', async (event, flag, enabled) => wrappedFirstPartySetEnabled(event, flag, enabled));
}
