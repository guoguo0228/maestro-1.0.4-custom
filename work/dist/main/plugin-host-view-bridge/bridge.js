"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPluginHostViewBridge = createPluginHostViewBridge;
const plugin_host_view_registry_1 = require("../plugins/plugin-host-view-registry");
const plugin_host_view_forwarder_1 = require("../plugins/plugin-host-view-forwarder");
const app_lifecycle_1 = require("../app-lifecycle");
const safe_send_1 = require("../utils/safe-send");
/**
 * Concerto/plugin host-view forwarding gate + PluginHostViewRegistry
 * construction. This is a cross-cutting concern between the Cadenza and
 * plugin subsystems - it needs plugin state (getPluginManager) as much as
 * cadenza state (deliverCadenza), so it's its own bridge rather than folded
 * into cadenza-bridge/.
 */
function createPluginHostViewBridge(deps) {
    /** Host views are a bridge between two opt-in Encore features. Re-read both
     * flags on every mutation: a disabled feature must never retain a pending view. */
    const arePluginHostViewsEnabled = () => {
        const features = deps.settingsStore.get('encoreFeatures', {});
        return features.plugins === true && features.concerto === true;
    };
    /** Forward one host-owned mutation over the exact Concerto renderer channels
     * used by the CLI bridge. No renderer handles or plugin code cross this seam. */
    const forwardPluginHostView = (mutation) => {
        if (!(mutation.kind === 'remove' && mutation.force) && !arePluginHostViewsEnabled())
            return false;
        const mainWindow = deps.getMainWindow();
        if (!mainWindow || mainWindow.isDestroyed() || !(0, safe_send_1.isWebContentsAvailable)(mainWindow))
            return false;
        const targetWindow = mainWindow;
        const pluginManager = deps.getPluginManager();
        const sourcePlugin = pluginManager?.getRegistry().records.find((record) => record.id === mutation.view.pluginId)
            ?.manifest?.name ?? mutation.view.pluginId;
        return (0, plugin_host_view_forwarder_1.forwardPluginHostViewToRenderer)(mutation, {
            sourcePlugin,
            isCadenzaEnabled: deps.settingsStore.get('encoreFeatures', {})?.concerto === true,
            sendToMain: (channel, payload) => targetWindow.webContents.send(channel, payload),
            deliverCadenza: deps.deliverCadenza,
            deliverCadenzaToExistingHud: app_lifecycle_1.deliverCadenzaToExistingHud,
        });
    };
    const pluginHostViews = new plugin_host_view_registry_1.PluginHostViewRegistry({
        isEnabled: arePluginHostViewsEnabled,
        getHostViews: () => deps.getPluginManager()?.getContributions().hostViews ?? [],
        isPluginRecordPresent: (pluginId) => deps
            .getPluginManager()
            ?.getRegistry()
            .records.some((record) => record.id === pluginId) ?? false,
        forward: forwardPluginHostView,
    });
    return { arePluginHostViewsEnabled, pluginHostViews };
}
