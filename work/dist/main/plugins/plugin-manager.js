"use strict";
/**
 * Plugin manager (main process).
 *
 * Owns discovery and lifecycle for installed plugins. Phase 0 deliberately does
 * NOT execute any plugin code or wire `contributes` into host registries - it
 * discovers plugin folders, validates their manifests, derives a registry, and
 * persists the user's enable/disable toggle. That makes the whole subsystem
 * inert by default (gated behind the `plugins` Encore flag) while establishing
 * the permanent contract every later tier builds on.
 *
 * Side effects (fs, logging) live here; the rules (validation, registry shape,
 * migrations) are pure and shared.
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
exports.PluginManager = void 0;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const crypto = __importStar(require("crypto"));
const semver_1 = __importDefault(require("semver"));
const host_api_1 = require("../../shared/plugins/host-api");
const plugin_registry_1 = require("../../shared/plugins/plugin-registry");
const plugin_manifest_1 = require("../../shared/plugins/plugin-manifest");
const contributions_1 = require("../../shared/plugins/contributions");
const permissions_1 = require("../../shared/plugins/permissions");
const agent_registry_1 = require("../../shared/plugins/agent-registry");
const plugin_store_main_1 = require("./plugin-store-main");
const plugin_signature_1 = require("./plugin-signature");
const plugin_archive_1 = require("../../shared/plugins/plugin-archive");
const MANIFEST_FILENAME = 'plugin.json';
const HOT_RELOAD_DEBOUNCE_MS = 150;
/**
 * Discovers and tracks installed plugins. Stateless between calls except for a
 * cached registry; discovery re-reads disk so external changes (manual install,
 * uninstall) are picked up on the next refresh.
 */
class PluginManager {
    constructor(deps) {
        this.deps = deps;
        this.registry = (0, plugin_registry_1.emptyRegistry)();
        this.pluginFingerprints = new Map();
        this.watchRoot = null;
        this.watchedPluginDirs = new Map();
        this.watchDebounceMs = HOT_RELOAD_DEBOUNCE_MS;
    }
    /** The last discovered registry (call refresh() to rebuild from disk). */
    getRegistry() {
        return this.registry;
    }
    /** Records the host should activate (enabled AND loadable). Empty when the
     * Encore flag is off, regardless of what is on disk. Tampered code (signature
     * `invalid`) is excluded here - the single authoritative "active" filter - so
     * no path (refresh, setEnabled, or any future toggle) can make it contribute,
     * since `listActive` itself does not check the signature. */
    getActiveRecords() {
        if (!this.deps.isEnabled())
            return [];
        return (0, plugin_registry_1.listActive)(this.registry).filter((r) => r.signature?.status !== 'invalid');
    }
    /**
     * Tier 0 contributions aggregated across all active plugins. Empty when the
     * Encore flag is off. This is the single seam host registries (theme picker,
     * prompt catalog, command palette) read plugin-supplied data from.
     */
    getContributions() {
        const manifests = this.getActiveRecords()
            .map((r) => r.manifest)
            .filter((m) => m !== null);
        // Secure-by-default: gate capability-scoped contributions (ui:contribute
        // items, ui:panel panels) by each plugin's VERIFIED grants. The grant source
        // is injected (`deps.getGrants`); production supplies the authorization
        // ledger, so this reads sealed, anti-rollback grants rather than the
        // forgeable plain-JSON store the default falls back to.
        const getGrants = this.deps.getGrants ?? plugin_store_main_1.readGrants;
        return (0, contributions_1.aggregateContributions)(manifests, (pluginId, cap) => (0, permissions_1.isPermitted)(getGrants(pluginId), cap));
    }
    /**
     * The runtime agent registry: built-in agents plus any agents contributed by
     * active plugins. Built-ins always win on a collision, so a plugin can never
     * shadow a first-party agent. Empty of runtime agents when the Encore flag is
     * off. NOTE: this exposes runtime agents for discovery/UI; actually spawning
     * one is a separate, security-reviewed step (arbitrary binary execution).
     */
    getAgentRegistry() {
        return (0, agent_registry_1.createAgentRegistry)(this.getContributions().agents);
    }
    /**
     * Rebuild the registry from disk: read each folder's plugin.json, validate,
     * apply the persisted enable toggle (defaulting newly seen plugins to
     * enabled), and host-compatibility-check. Returns the new registry. When the
     * Encore flag is off this returns an empty registry without touching disk.
     */
    refresh() {
        if (!this.deps.isEnabled()) {
            this.registry = (0, plugin_registry_1.emptyRegistry)();
            this.pluginFingerprints.clear();
            this.reconcileSandboxes();
            this.syncPluginWatchers();
            return this.registry;
        }
        const dir = (0, plugin_store_main_1.pluginsDir)();
        let folders;
        try {
            folders = fs
                .readdirSync(dir, { withFileTypes: true })
                .filter((e) => e.isDirectory())
                .map((e) => e.name)
                .filter(plugin_store_main_1.isSafePluginFolderName);
        }
        catch (error) {
            if (error.code === 'ENOENT') {
                this.registry = (0, plugin_registry_1.emptyRegistry)();
                this.pluginFingerprints.clear();
                this.reconcileSandboxes();
                this.syncPluginWatchers();
                return this.registry;
            }
            throw error;
        }
        const state = (0, plugin_store_main_1.readPluginState)();
        const trustedKeys = this.deps.trustedKeys?.() ?? [];
        let next = (0, plugin_registry_1.emptyRegistry)();
        const previousFingerprints = this.pluginFingerprints;
        const nextFingerprints = new Map();
        for (const folder of folders) {
            const source = path.join(dir, folder);
            const rawManifest = this.readManifest(source);
            // A folder without a readable manifest still gets a record so the user
            // can see (and uninstall) it; buildRecord marks it invalid.
            const parsed = (0, plugin_manifest_1.validatePluginManifest)(rawManifest);
            const id = parsed.manifest?.id;
            const tier = parsed.manifest?.tier ?? 0;
            // Default: tier 0 (data-only) auto-enables on discovery; tier >= 1 runs
            // code, so it stays DISABLED until the user explicitly enables it (the
            // consent gate). A stored toggle always wins over the default.
            const enabled = id && id in state.plugins ? state.plugins[id].enabled : tier === 0;
            const record = (0, plugin_registry_1.buildRecord)({
                source,
                folderName: folder,
                rawManifest,
                enabled,
                hostVersion: host_api_1.HOST_API_VERSION,
            });
            // Attach signature trust (the pure builder cannot read files).
            let signed = record;
            try {
                const check = (0, plugin_signature_1.verifyPluginSignature)(source, trustedKeys);
                signed = {
                    ...record,
                    signature: {
                        status: check.status,
                        ...(check.signerKey ? { signerKey: check.signerKey } : {}),
                        ...(check.detail ? { detail: check.detail } : {}),
                    },
                };
            }
            catch {
                // Verification failure is non-fatal for listing; leave signature unset.
            }
            // Refresh-time LEDGER authorization gate: a code plugin eligible to be
            // active (enabled, loadable, tier>=1, has entry) is force-DISABLED when the
            // injected gate rejects it (consented identity no longer matches the bytes
            // on disk, or it was removed). Absent by default. Signature trust is
            // enforced separately and centrally: tampered code (`invalid`) is inert via
            // getActiveRecords(), and CODE EXECUTION additionally requires `trusted`
            // via isRunnable() - regardless of this gate or the enable toggle.
            let gated = signed;
            if (this.deps.verifyRecord) {
                const eligibleCode = signed.enabled &&
                    signed.loadStatus === 'ok' &&
                    !!signed.manifest &&
                    signed.manifest.tier >= 1 &&
                    !!signed.manifest.entry;
                if (eligibleCode && this.deps.verifyRecord(signed).disable) {
                    gated = { ...signed, enabled: false };
                }
            }
            next = (0, plugin_registry_1.upsertRecord)(next, gated);
            nextFingerprints.set(gated.id, this.fingerprintPluginDir(source));
        }
        this.registry = next;
        this.reconcileSandboxes(previousFingerprints, nextFingerprints);
        this.pluginFingerprints = nextFingerprints;
        this.syncPluginWatchers();
        this.deps.onChange?.(this.registry);
        return this.registry;
    }
    /** Toggle a plugin on/off, persist, rebuild the registry, and reconcile the
     * sandbox (start a newly-enabled tier-1 plugin, stop a disabled one). */
    setEnabled(id, enabled) {
        if (!this.deps.isEnabled())
            return this.registry;
        (0, plugin_store_main_1.setPluginEnabled)(id, enabled);
        this.registry = (0, plugin_registry_1.setEnabled)(this.registry, id, enabled);
        this.reconcileSandboxes(this.pluginFingerprints, this.pluginFingerprints);
        this.deps.onChange?.(this.registry);
        return this.registry;
    }
    /**
     * Whether a record is allowed to RUN sandboxed code: enabled, loadable, a
     * code tier, has an entry, and its signature is TRUSTED (Option-B gate:
     * running code requires a valid signature from a trusted publisher key).
     * Unsigned/untrusted/tampered plugins never execute code; they remain
     * installable + enableable for DECLARATIVE contributions only (themes,
     * prompts, UI slots - see getActiveRecords/getContributions, which
     * deliberately do NOT use this gate and only exclude tampered `invalid`).
     */
    isRunnable(record) {
        return (record.enabled &&
            record.loadStatus === 'ok' &&
            !!record.manifest &&
            record.manifest.tier >= 1 &&
            !!record.manifest.entry &&
            record.signature?.status === 'trusted');
    }
    /**
     * Start sandboxes that should be running and stop those that should not. Safe
     * to call repeatedly; no-op when no sandbox controller is injected. A runnable
     * plugin whose on-disk fingerprint changed is deliberately stopped first so
     * the next start observes the edited manifest/code instead of leaving a stale
     * sandbox alive.
     */
    reconcileSandboxes(previousFingerprints = this.pluginFingerprints, nextFingerprints = this.pluginFingerprints) {
        const sandbox = this.deps.sandbox;
        if (!sandbox)
            return;
        const shouldRun = new Set();
        for (const record of this.registry.records) {
            if (!this.isRunnable(record) || !record.manifest?.entry)
                continue;
            shouldRun.add(record.id);
            const fingerprintChanged = previousFingerprints.get(record.id) !== nextFingerprints.get(record.id);
            if (sandbox.isRunning(record.id) && fingerprintChanged) {
                sandbox.stop(record.id);
            }
            if (!sandbox.isRunning(record.id)) {
                try {
                    sandbox.start(record.id, record.source, record.manifest.entry);
                }
                catch {
                    // A failed start is isolated to that plugin; leave it stopped.
                }
            }
        }
        // Stop anything running that should no longer run (disabled, uninstalled,
        // or now-invalid), using the sandbox's own view of what is alive.
        for (const id of sandbox.runningIds()) {
            if (!shouldRun.has(id))
                sandbox.stop(id);
        }
    }
    /**
     * Watch the installed plugin tree and refresh on adds/removes/edits. The
     * watcher is intentionally thin: refresh() remains the single source of truth
     * for registry rebuilds and sandbox reconciliation.
     */
    startWatching(debounceMs = HOT_RELOAD_DEBOUNCE_MS) {
        if (this.watchRoot)
            return;
        this.watchDebounceMs = debounceMs;
        try {
            fs.mkdirSync((0, plugin_store_main_1.pluginsDir)(), { recursive: true });
            this.watchRoot = fs.watch((0, plugin_store_main_1.pluginsDir)(), () => this.scheduleWatchedRefresh());
            this.watchRoot.on('error', (error) => this.deps.onWatchError?.(error));
            this.syncPluginWatchers();
        }
        catch (error) {
            this.deps.onWatchError?.(error);
            this.stopWatching();
        }
    }
    /** Stop the plugin hot-reload watcher and release all directory handles. */
    stopWatching() {
        if (this.watchRefreshTimer) {
            clearTimeout(this.watchRefreshTimer);
            this.watchRefreshTimer = undefined;
        }
        if (this.watchRoot) {
            this.watchRoot.close();
            this.watchRoot = null;
        }
        for (const watcher of this.watchedPluginDirs.values()) {
            watcher.close();
        }
        this.watchedPluginDirs.clear();
    }
    scheduleWatchedRefresh() {
        clearTimeout(this.watchRefreshTimer);
        this.watchRefreshTimer = setTimeout(() => {
            this.watchRefreshTimer = undefined;
            try {
                this.refresh();
            }
            catch (error) {
                this.deps.onWatchError?.(error);
            }
        }, this.watchDebounceMs);
    }
    syncPluginWatchers() {
        if (!this.watchRoot)
            return;
        const expected = new Set();
        for (const record of this.registry.records) {
            for (const dir of this.collectWatchableDirs(record.source)) {
                expected.add(dir);
                if (this.watchedPluginDirs.has(dir))
                    continue;
                try {
                    const watcher = fs.watch(dir, () => this.scheduleWatchedRefresh());
                    watcher.on('error', (error) => this.deps.onWatchError?.(error));
                    this.watchedPluginDirs.set(dir, watcher);
                }
                catch (error) {
                    this.deps.onWatchError?.(error);
                }
            }
        }
        for (const [source, watcher] of this.watchedPluginDirs) {
            if (expected.has(source))
                continue;
            watcher.close();
            this.watchedPluginDirs.delete(source);
        }
    }
    collectWatchableDirs(source) {
        const dirs = [];
        const visit = (dir) => {
            dirs.push(dir);
            let entries;
            try {
                entries = fs.readdirSync(dir, { withFileTypes: true });
            }
            catch {
                return;
            }
            for (const entry of entries) {
                if (entry.isDirectory() && !entry.isSymbolicLink()) {
                    visit(path.join(dir, entry.name));
                }
            }
        };
        visit(source);
        return dirs;
    }
    fingerprintPluginDir(source) {
        const hash = crypto.createHash('sha256');
        const visit = (dir, relDir) => {
            let entries;
            try {
                entries = fs
                    .readdirSync(dir, { withFileTypes: true })
                    .sort((a, b) => a.name.localeCompare(b.name));
            }
            catch {
                return;
            }
            for (const entry of entries) {
                const abs = path.join(dir, entry.name);
                const rel = relDir ? path.join(relDir, entry.name) : entry.name;
                hash.update(rel.split(path.sep).join('/'));
                hash.update('\0');
                try {
                    const stat = fs.lstatSync(abs);
                    hash.update(`${stat.mode}:${stat.size}:`);
                    if (entry.isDirectory() && !entry.isSymbolicLink()) {
                        hash.update('dir\n');
                        visit(abs, rel);
                    }
                    else if (entry.isFile()) {
                        hash.update('file\n');
                        hash.update(fs.readFileSync(abs));
                    }
                    else if (entry.isSymbolicLink()) {
                        hash.update(`link:${fs.readlinkSync(abs)}\n`);
                    }
                    else {
                        hash.update('other\n');
                    }
                }
                catch {
                    hash.update('unreadable\n');
                }
            }
        };
        visit(source, '');
        return hash.digest('hex');
    }
    /**
     * Copy a validated plugin source directory into the plugins dir under the
     * manifest id. Refuses an invalid manifest, id collision, or symlinked tree.
     */
    installDirectory(sourceDir) {
        const rawManifest = this.readManifest(sourceDir);
        const { manifest, errors } = (0, plugin_manifest_1.validatePluginManifest)(rawManifest);
        if (!manifest) {
            return { success: false, error: `invalid plugin.json: ${errors.join('; ')}` };
        }
        if (!(0, plugin_store_main_1.isSafePluginFolderName)(manifest.id)) {
            return { success: false, error: `plugin id "${manifest.id}" is not a safe folder name` };
        }
        const dest = path.join((0, plugin_store_main_1.pluginsDir)(), manifest.id);
        if (fs.existsSync(dest)) {
            return { success: false, error: `plugin "${manifest.id}" is already installed` };
        }
        // Reject a source tree containing symlinks: they can point outside the
        // plugin dir (a read/write escape) and would otherwise be copied verbatim.
        if (containsSymlink(sourceDir)) {
            return { success: false, error: 'plugin source contains symlinks, which are not allowed' };
        }
        fs.mkdirSync((0, plugin_store_main_1.pluginsDir)(), { recursive: true });
        // dereference:false keeps the copy faithful; we already rejected symlinks.
        fs.cpSync(sourceDir, dest, { recursive: true });
        this.refresh();
        const record = this.registry.records.find((r) => r.id === manifest.id);
        return { success: true, ...(record ? { record } : {}) };
    }
    /**
     * Install a plugin from a source directory or a packed .tgz/.tar.gz archive.
     * Archives are extracted into temporary staging outside installed plugins,
     * reject traversal/link entries before writing, then use the same directory
     * install path so manifest validation and symlink checks stay centralized.
     */
    install(sourcePath) {
        if (!this.deps.isEnabled())
            return { success: false, error: 'plugins feature is disabled' };
        const resolvedSource = path.resolve(sourcePath);
        if (!(0, plugin_archive_1.isPackedPluginArchivePath)(resolvedSource)) {
            return this.installDirectory(resolvedSource);
        }
        let extracted = null;
        try {
            extracted = (0, plugin_archive_1.extractPluginArchive)(resolvedSource);
            return this.installDirectory(extracted.root);
        }
        catch (error) {
            return { success: false, error: error instanceof Error ? error.message : String(error) };
        }
        finally {
            extracted?.cleanup();
        }
    }
    /**
     * Update an already-installed plugin in place from a new source directory.
     *
     * This is NOT install: the manifest id MUST already be installed. Updating an
     * id that is not installed REJECTS (callers use install() for a first-time
     * add) - update never creates a plugin, it only replaces the bytes of one the
     * user already has. The source version MUST be strictly greater (semver) than
     * the installed version; a downgrade or an equal version is REJECTED.
     * Symlinks in the source tree are refused (the same escape guard install()
     * uses). The running sandbox for the id is stopped before the files are
     * swapped.
     *
     * The swap is atomic and OS-agnostic: the new tree is staged in a temp dir
     * INSIDE the plugins dir (same filesystem, so fs.renameSync is a real atomic
     * move on Windows/macOS/Linux), the old dir is moved aside, the staged dir is
     * renamed into place, and the old dir is only then discarded. On any failure
     * mid-swap the old dir is restored, so a partial update can never leave the
     * plugin half-replaced.
     *
     * Trust is NOT carried forward: the persisted enable toggle survives (we never
     * touch the state file, so an enabled plugin stays enabled), but refresh()
     * re-validates the manifest and re-verifies the signature from the NEW bytes,
     * so a new (possibly unsigned or tampered) version never inherits the old
     * version's trust.
     */
    async update(sourceDir) {
        if (!this.deps.isEnabled())
            throw new Error('plugins feature is disabled');
        const rawManifest = this.readManifest(sourceDir);
        const { manifest, errors } = (0, plugin_manifest_1.validatePluginManifest)(rawManifest);
        if (!manifest) {
            throw new Error(`invalid plugin.json: ${errors.join('; ')}`);
        }
        const id = manifest.id;
        if (!(0, plugin_store_main_1.isSafePluginFolderName)(id)) {
            throw new Error(`plugin id "${id}" is not a safe folder name`);
        }
        const dir = (0, plugin_store_main_1.pluginsDir)();
        const dest = path.join(dir, id);
        // Update is not install: the id must already be installed on disk.
        if (!fs.existsSync(dest)) {
            throw new Error(`plugin "${id}" is not installed; install it before updating`);
        }
        const installed = (0, plugin_manifest_1.validatePluginManifest)(this.readManifest(dest)).manifest;
        if (!installed) {
            throw new Error(`installed plugin "${id}" has an unreadable manifest; cannot update`);
        }
        // Require a strictly newer version. Refuse a downgrade or an equal version.
        if (!semver_1.default.valid(manifest.version) || !semver_1.default.valid(installed.version)) {
            throw new Error(`cannot compare versions "${installed.version}" -> "${manifest.version}" (not valid semver)`);
        }
        if (!semver_1.default.gt(manifest.version, installed.version)) {
            throw new Error(`update version ${manifest.version} is not newer than installed ${installed.version}`);
        }
        // Reject a source tree containing symlinks (same escape guard as install()).
        if (containsSymlink(sourceDir)) {
            throw new Error('plugin source contains symlinks, which are not allowed');
        }
        // Stage the new tree on the SAME filesystem (inside the plugins dir) so the
        // rename into place is a real atomic move everywhere.
        fs.mkdirSync(dir, { recursive: true });
        const staging = fs.mkdtempSync(path.join(dir, `.update-${id}-`));
        const staged = path.join(staging, id);
        const backup = path.join(staging, `${id}.old`);
        try {
            // dereference:false keeps the copy faithful; we already rejected symlinks.
            fs.cpSync(sourceDir, staged, { recursive: true });
            // Stop the running sandbox before swapping files (mirrors uninstall's stop
            // path); refresh() below restarts it if the new version is still runnable.
            this.deps.sandbox?.stop(id);
            // Move the old dir aside, then move the new one into place. If the second
            // rename fails, restore the old dir so we never leave a partial state.
            fs.renameSync(dest, backup);
            try {
                fs.renameSync(staged, dest);
            }
            catch (swapError) {
                fs.renameSync(backup, dest);
                throw swapError;
            }
        }
        finally {
            fs.rmSync(staging, { recursive: true, force: true });
        }
        // refresh() re-reads the NEW bytes: re-validates the manifest and recomputes
        // signature trust from scratch. The enable toggle survives because we never
        // touched the persisted state, so an enabled plugin stays enabled.
        return this.refresh();
    }
    /**
     * Uninstall a plugin: remove its directory and forget its persisted toggle.
     * No-op (success:false) when the id is unknown.
     */
    uninstall(id) {
        if (!this.deps.isEnabled())
            return { success: false, error: 'plugins feature is disabled' };
        const record = this.registry.records.find((r) => r.id === id);
        if (!record)
            return { success: false, error: `plugin "${id}" is not installed` };
        // Defense in depth: only delete inside the plugins dir.
        const dir = (0, plugin_store_main_1.pluginsDir)();
        const resolved = path.resolve(record.source);
        if (resolved !== path.resolve(dir, path.basename(resolved)) || !resolved.startsWith(dir)) {
            return { success: false, error: 'refusing to remove a path outside the plugins directory' };
        }
        // Stop any running sandbox for this plugin before removing its files, then
        // purge everything it owns: enable toggle, permission grants, and (via the
        // injected host-data purge) its KV store, plugins.<id>.* settings, and live
        // event subscriptions - so uninstall leaves nothing behind (invariant #8).
        this.deps.sandbox?.stop(id);
        fs.rmSync(resolved, { recursive: true, force: true });
        (0, plugin_store_main_1.forgetPlugin)(id);
        (0, plugin_store_main_1.forgetGrants)(id);
        this.deps.purgePluginData?.(id);
        this.pluginFingerprints.delete(id);
        this.registry = (0, plugin_registry_1.removeRecord)(this.registry, id);
        this.syncPluginWatchers();
        this.deps.onChange?.(this.registry);
        return { success: true };
    }
    /** Stop all sandboxes (app shutdown / feature disable). */
    stopAllSandboxes() {
        this.deps.sandbox?.stopAll();
    }
    /** The permissions a plugin's manifest requests (empty for tier 0 / unknown). */
    getRequestedPermissions(id) {
        const record = this.registry.records.find((r) => r.id === id);
        return record?.manifest?.permissions ?? [];
    }
    /**
     * Invoke a contributed command. `commandId` is the namespaced contribution id
     * (`<pluginId>/<localId>`); the local part is dispatched into the plugin's
     * sandbox. Returns false if the plugin is not running or the id is malformed.
     */
    invokeCommand(commandId, args) {
        const sep = commandId.indexOf('/');
        if (sep <= 0)
            return false;
        const pluginId = commandId.slice(0, sep);
        const localId = commandId.slice(sep + 1);
        return this.deps.sandbox?.invokeCommand(pluginId, localId, args) ?? false;
    }
    /**
     * Invoke a contributed tool and await its result. `toolId` is the namespaced
     * contribution id (`<pluginId>/<localId>`); the local part is dispatched into
     * the sandbox via a brokered request/response round-trip and the plugin
     * handler's awaited return value is returned. Rejects if the id is malformed,
     * no sandbox is wired, or the sandbox rejects (plugin not running, timeout,
     * early child exit, handler error).
     */
    invokeTool(toolId, args) {
        const sep = toolId.indexOf('/');
        if (sep <= 0 || sep === toolId.length - 1) {
            return Promise.reject(new Error('InvalidToolId'));
        }
        const pluginId = toolId.slice(0, sep);
        const localId = toolId.slice(sep + 1);
        if (!this.deps.sandbox)
            return Promise.reject(new Error('sandbox not available'));
        return this.deps.sandbox.invokeTool(pluginId, localId, args);
    }
    /**
     * Read a contributed panel's HTML, for rendering in a sandboxed iframe. Reads
     * the panel entry file from inside the (active) plugin's directory, with a
     * containment check. Returns null if the panel id is unknown or unreadable.
     */
    getPanelHtml(panelId) {
        const contributions = this.getContributions();
        const panel = contributions.panels.find((p) => p.id === panelId);
        if (!panel)
            return null;
        const record = this.registry.records.find((r) => r.id === panel.pluginId);
        if (!record)
            return null;
        const dir = path.resolve(record.source);
        const entryAbs = path.resolve(dir, panel.entry);
        if (entryAbs !== dir && !entryAbs.startsWith(dir + path.sep))
            return null;
        try {
            // Re-resolve symlinks and re-check containment against the REAL path: the
            // string check above is necessary but not sufficient (a symlink placed
            // inside the plugin dir could resolve outside it). Mirrors the fs broker's
            // realpath re-authorization; install()/update() also reject symlinked trees.
            const realDir = fs.realpathSync(dir);
            const realEntry = fs.realpathSync(entryAbs);
            if (realEntry !== realDir && !realEntry.startsWith(realDir + path.sep))
                return null;
            return fs.readFileSync(realEntry, 'utf-8');
        }
        catch {
            return null;
        }
    }
    /** Read and JSON-parse a plugin's manifest, or null when absent/unreadable. */
    readManifest(source) {
        try {
            const content = fs.readFileSync(path.join(source, MANIFEST_FILENAME), 'utf-8');
            return JSON.parse(content);
        }
        catch {
            return null;
        }
    }
}
exports.PluginManager = PluginManager;
/** Does a directory tree contain any symbolic link? Used to refuse installing a
 * plugin whose files could escape the plugin directory via a symlink. */
function containsSymlink(dir) {
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    }
    catch {
        return false;
    }
    for (const entry of entries) {
        if (entry.isSymbolicLink())
            return true;
        if (entry.isDirectory() && containsSymlink(path.join(dir, entry.name)))
            return true;
    }
    return false;
}
