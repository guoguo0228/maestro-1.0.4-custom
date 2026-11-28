"use strict";
/**
 * Preload API for the plugin subsystem (window.maestro.plugins).
 *
 * Phase 0 is list-only management: enumerate discovered plugins, toggle them,
 * and install/uninstall by path. No plugin code executes yet. All channels are
 * gated in the main process on the `plugins` Encore flag; when it is off they
 * reject with 'PluginsDisabled', which callers treat as "feature off".
 *
 * NOTE: this object becomes part of the permanent, semver-managed public host
 * contract the moment the first plugin ships. Add to it additively; do not
 * remove or change the meaning of an existing method without a host-API major.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPluginsApi = createPluginsApi;
const electron_1 = require("electron");
/** Creates the plugins API object for contextBridge exposure. */
function createPluginsApi() {
    return {
        /**
         * List discovered plugins (re-reads disk) plus the host API version the UI
         * should display. Each record carries its manifest (or null when invalid),
         * load status, enable toggle, and any validation/compat errors.
         */
        list: () => electron_1.ipcRenderer.invoke('plugins:list'),
        /** Enable or disable a plugin by id; returns the updated snapshot. */
        setEnabled: (id, enabled) => electron_1.ipcRenderer.invoke('plugins:set-enabled', id, enabled),
        /**
         * Enable/disable a first-party Encore feature through its host-owned
         * lifecycle bridge (grant mint + supervised-service reconcile/stop), not a
         * bare settings write. Returns the settled bridge state. NOT gated on the
         * `plugins` subsystem flag - first-party features are independent of it.
         */
        setFirstPartyEnabled: (flag, enabled) => electron_1.ipcRenderer.invoke('plugins:first-party-set-enabled', flag, enabled),
        /** Install a plugin by copying a directory that contains a plugin.json. */
        install: (sourceDir) => electron_1.ipcRenderer.invoke('plugins:install', sourceDir),
        /**
         * Update an already-installed plugin to a newer version by copying a new
         * source directory over it. Rejects unless the id is already installed and
         * the source version is strictly newer (semver). Returns the updated list.
         */
        update: (sourceDir) => electron_1.ipcRenderer.invoke('plugins:update', sourceDir),
        /** Uninstall a plugin by id (removes its directory and forgets its toggle). */
        uninstall: (id) => electron_1.ipcRenderer.invoke('plugins:uninstall', id),
        /**
         * Tier 0 contributions (themes, prompts, settings, command macros)
         * aggregated across all active plugins, plus per-plugin errors. This is the
         * read seam host registries consume plugin-supplied data from.
         */
        contributions: () => electron_1.ipcRenderer.invoke('plugins:contributions'),
        /** Read a plugin's requested permissions and what the user has granted. */
        getGrants: (id) => electron_1.ipcRenderer.invoke('plugins:get-grants', id),
        /**
         * Ask the MAIN process to open the dedicated, host-owned consent window for
         * a plugin. The window (not this renderer) collects the approval and mints
         * the grant through the isolated minter; the renderer never sees the nonce.
         */
        requestConsent: (id) => electron_1.ipcRenderer.invoke('plugins:request-consent', id),
        /** Revoke all of a plugin's grants. */
        revokeGrants: (id) => electron_1.ipcRenderer.invoke('plugins:revoke-grants', id),
        /**
         * Host-managed dispatch allowlist (issue #1250): replace which agents a
         * plugin's already-consented agents:dispatch grant may target. The main
         * process re-mints the grant SCOPE into the sealed ledger; the plugin is
         * never involved. Only the trusted main renderer may call it. Returns the
         * refreshed requested/granted snapshot.
         */
        setAgentAllowlist: (id, agentIds) => electron_1.ipcRenderer.invoke('plugins:set-agent-allowlist', id, agentIds),
        /** Invoke a contributed command (`<pluginId>/<localId>`) in its sandbox. */
        invokeCommand: (commandId, args) => electron_1.ipcRenderer.invoke('plugins:invoke-command', commandId, args),
        /**
         * Invoke a contributed tool (`<pluginId>/<localId>`) and await its result.
         * Unlike invokeCommand (fire-and-forget), this is a brokered request/
         * response round-trip: the resolved value carries the plugin handler's
         * return value under `result`.
         */
        invokeTool: (toolId, args) => electron_1.ipcRenderer.invoke('plugins:invoke-tool', toolId, args),
        /**
         * Read-only per-plugin observability for running tier-1 plugins: total
         * host calls, current/peak in-flight, last-activity timestamp, crash count,
         * and a bounded buffer of recent log lines. Keyed by plugin id.
         */
        getActivity: () => electron_1.ipcRenderer.invoke('plugins:get-activity'),
        /** Presentation-only virtual groupings from currently running plugins. */
        getGroupings: () => electron_1.ipcRenderer.invoke('plugins:get-groupings'),
        /**
         * Subscribe to plugin-registry changes (install/uninstall/enable/disable/
         * refresh). The callback receives no payload - it is a signal to re-read
         * `list()` / `contributions()`. Returns an unsubscribe function.
         */
        onChanged: (callback) => {
            const handler = () => callback();
            electron_1.ipcRenderer.on('plugins:changed', handler);
            return () => {
                electron_1.ipcRenderer.removeListener('plugins:changed', handler);
            };
        },
        /**
         * Subscribe to host-to-panel data pushes (`ui.panelPost`). The main process
         * broadcasts `plugins:panel-data` with the already-namespaced panel id and
         * validated, size-capped JSON data; the panel frame forwards it into the
         * matching webview guest. Read-only signal - there is no reply channel.
         */
        onPanelData: (callback) => {
            const handler = (_event, payload) => callback(payload);
            electron_1.ipcRenderer.on('plugins:panel-data', handler);
            return () => {
                electron_1.ipcRenderer.removeListener('plugins:panel-data', handler);
            };
        },
        /**
         * Subscribe to plugin-requested modal-panel show/hide (`ui.openPanel` /
         * `ui.closePanel` / `ui.togglePanel`). The main process broadcasts
         * `plugins:panel-visibility` with the already-namespaced panel id (resolved
         * against the calling plugin's OWN declarations) and the requested action;
         * the renderer's single modal-panel mount applies it. Read-only signal -
         * there is no reply channel and no payload data.
         */
        onPanelVisibility: (callback) => {
            const handler = (_event, payload) => callback(payload);
            electron_1.ipcRenderer.on('plugins:panel-visibility', handler);
            return () => {
                electron_1.ipcRenderer.removeListener('plugins:panel-visibility', handler);
            };
        },
        onGroupingsChanged: (callback) => {
            const handler = () => callback();
            electron_1.ipcRenderer.on('plugins:groupings-changed', handler);
            return () => electron_1.ipcRenderer.removeListener('plugins:groupings-changed', handler);
        },
        /**
         * Subscribe to the host's `ui.runCommand` round-trip. When a plugin
         * invokes the `ui:command` host method, the main process forwards the
         * requested command id (+ args) here on `plugins:run-ui-command` with a
         * unique responseChannel. The callback runs the command against the
         * renderer's shared command registry and returns whether it ran; we ack
         * that boolean on the responseChannel so the host resolves the plugin
         * call (true) or reports "unknown command" (false). The responseChannel
         * never leaves preload - the renderer callback only sees (commandId, args).
         */
        onRunUiCommand: (callback) => {
            const handler = (_, commandId, args, responseChannel) => {
                try {
                    Promise.resolve(callback(commandId, args)).then((ok) => electron_1.ipcRenderer.send(responseChannel, ok === true), () => electron_1.ipcRenderer.send(responseChannel, false));
                }
                catch {
                    electron_1.ipcRenderer.send(responseChannel, false);
                }
            };
            electron_1.ipcRenderer.on('plugins:run-ui-command', handler);
            return () => electron_1.ipcRenderer.removeListener('plugins:run-ui-command', handler);
        },
    };
}
