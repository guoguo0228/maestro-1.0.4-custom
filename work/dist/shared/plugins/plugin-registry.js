"use strict";
/**
 * Pure plugin registry.
 *
 * Holds the set of discovered plugins and their derived load status plus the
 * user's enable/disable toggle. Everything here is pure and immutable so it can
 * be unit-tested without a filesystem and reused by main, renderer, and CLI. The
 * main process owns discovery (reading dirs) and persistence (the enable state);
 * this module owns the shape and the rules.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.emptyRegistry = emptyRegistry;
exports.buildRecord = buildRecord;
exports.getRecord = getRecord;
exports.upsertRecord = upsertRecord;
exports.removeRecord = removeRecord;
exports.setEnabled = setEnabled;
exports.listActive = listActive;
exports.toEnableState = toEnableState;
const plugin_manifest_1 = require("./plugin-manifest");
const host_api_1 = require("./host-api");
/** A fresh, empty registry. */
function emptyRegistry() {
    return { records: [] };
}
/**
 * Build a record from a raw (parsed-JSON) manifest discovered at `source`.
 * Validates the manifest, then host-compatibility, and folds both into a single
 * record. `enabled` is the persisted user toggle (defaults to true for a freshly
 * discovered, valid plugin unless the caller knows otherwise).
 */
function buildRecord(args) {
    const { source, folderName, rawManifest, enabled, hostVersion } = args;
    const { manifest, errors } = (0, plugin_manifest_1.validatePluginManifest)(rawManifest);
    if (!manifest) {
        return {
            id: folderName,
            manifest: null,
            source,
            loadStatus: 'invalid',
            enabled: false,
            errors,
        };
    }
    if (!(0, plugin_manifest_1.isManifestHostCompatible)(manifest, hostVersion)) {
        const reason = (0, host_api_1.isHostApiCompatible)(manifest.maestro.minHostApi, hostVersion).reason;
        return {
            id: manifest.id,
            manifest,
            source,
            loadStatus: 'incompatible',
            enabled: false,
            errors: [reason],
        };
    }
    return { id: manifest.id, manifest, source, loadStatus: 'ok', enabled, errors: [] };
}
/** Find a record by id, or undefined. */
function getRecord(registry, id) {
    return registry.records.find((r) => r.id === id);
}
/**
 * Insert or replace a record by id. Immutable: returns a new registry. A later
 * record with the same id wins (last discovery overwrites), preserving array
 * order for an existing id.
 */
function upsertRecord(registry, record) {
    const index = registry.records.findIndex((r) => r.id === record.id);
    const records = index >= 0
        ? registry.records.map((r, i) => (i === index ? record : r))
        : [...registry.records, record];
    return { records };
}
/** Remove a record by id. Immutable. */
function removeRecord(registry, id) {
    return { records: registry.records.filter((r) => r.id !== id) };
}
/**
 * Set the enable toggle for a record. Immutable, no-op when the id is unknown.
 * Enabling a non-ok plugin is refused (the toggle stays false) because running
 * an invalid/incompatible plugin makes no sense; callers should surface why.
 */
function setEnabled(registry, id, enabled) {
    return {
        records: registry.records.map((r) => {
            if (r.id !== id)
                return r;
            if (enabled && r.loadStatus !== 'ok')
                return r;
            return { ...r, enabled };
        }),
    };
}
/** All records the host should actually activate: enabled AND loadable. */
function listActive(registry) {
    return registry.records.filter((r) => r.enabled && r.loadStatus === 'ok');
}
/** The persisted enable-state map (id -> enabled), derived from the registry. */
function toEnableState(registry) {
    const state = {};
    for (const r of registry.records) {
        if (r.loadStatus === 'ok')
            state[r.id] = r.enabled;
    }
    return state;
}
