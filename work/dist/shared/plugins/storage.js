"use strict";
/**
 * Plugin subsystem storage contract: on-disk filenames, the persisted
 * enable-state shape, a schema version, and a forward migration runner.
 *
 * electron-store has no schema-version/migration mechanism, so the plugin
 * subsystem carries its own from day one (a Track B Phase 0 non-negotiable).
 * The migration runner here is generic - it is seeded with the plugin state
 * file's own steps but the `runMigrations` helper is written to be liftable to
 * any other versioned JSON store later.
 *
 * As with the pianola storage contract, validation is hand-rolled and pure so
 * this module is bundle-safe (renderer + main + CLI). The fs read/write lives in
 * the main process (src/main/plugins/plugin-store-main.ts).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PLUGIN_GRANTS_SCHEMA_VERSION = exports.PLUGIN_STATE_MIGRATIONS = exports.PLUGIN_STATE_SCHEMA_VERSION = exports.PLUGINS_DIRNAME = exports.PLUGIN_GRANTS_FILENAME = exports.PLUGIN_STATE_FILENAME = void 0;
exports.runMigrations = runMigrations;
exports.validatePluginGrantsFile = validatePluginGrantsFile;
exports.validatePluginStateFile = validatePluginStateFile;
/** Filename of the persisted plugin enable-state, in the Maestro user data dir. */
exports.PLUGIN_STATE_FILENAME = 'pianola-plugins.json';
/** Filename of the persisted per-plugin permission grants. */
exports.PLUGIN_GRANTS_FILENAME = 'pianola-plugin-grants.json';
/**
 * Directory name (under user data) where installed plugins live, one folder per
 * plugin, each containing a plugin.json. Kept as a constant so discovery, the
 * installer, and the uninstaller agree.
 */
exports.PLUGINS_DIRNAME = 'plugins';
/** Current schema version of the plugin state file. */
exports.PLUGIN_STATE_SCHEMA_VERSION = 1;
/**
 * Generic forward migration runner. Starting from the object's declared
 * `schemaVersion` (or 0 when absent), applies matching steps until it reaches
 * `targetVersion` or runs out of steps. Pure: never mutates the input.
 *
 * Throws only on a genuinely broken migration table (a step that does not
 * advance the version), which is a programming error, not bad user data.
 */
function runMigrations(raw, steps, targetVersion) {
    let current = { ...raw };
    let version = typeof current.schemaVersion === 'number' ? current.schemaVersion : 0;
    let guard = 0;
    while (version < targetVersion) {
        if (++guard > 100)
            throw new Error('migration runner exceeded step limit (cycle?)');
        const step = steps.find((s) => s.from === version);
        if (!step)
            break; // no path forward; caller falls back to defaults
        if (step.to <= step.from)
            throw new Error(`migration step ${step.from}->${step.to} does not advance`);
        current = { ...step.migrate(current), schemaVersion: step.to };
        version = step.to;
    }
    return current;
}
/**
 * Migration steps for the plugin state file.
 *
 * v0 -> v1: the pre-versioning shape was a bare `{ [pluginId]: boolean }` map
 * (no wrapper, no schemaVersion). Wrap each boolean into `{ enabled }` under a
 * `plugins` key. Anything already shaped like v1 falls through untouched because
 * a v1 file declares schemaVersion: 1 and the runner skips it.
 */
exports.PLUGIN_STATE_MIGRATIONS = [
    {
        from: 0,
        to: 1,
        migrate: (raw) => {
            // If it already has a `plugins` object, assume it is v1-shaped and keep it.
            if (raw.plugins && typeof raw.plugins === 'object') {
                return { plugins: raw.plugins };
            }
            const plugins = {};
            for (const [key, value] of Object.entries(raw)) {
                if (key === 'schemaVersion')
                    continue;
                if (typeof value === 'boolean')
                    plugins[key] = { enabled: value };
            }
            return { plugins };
        },
    },
];
function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/** Current schema version of the plugin grants file. */
exports.PLUGIN_GRANTS_SCHEMA_VERSION = 1;
/**
 * Validate (and migrate) a parsed grants file. Always returns a well-formed
 * file; malformed grants are dropped. Like the state file, a corrupt hand-edit
 * degrades to an empty grant set rather than throwing, but because grants are a
 * SECURITY boundary, an unparseable entry is dropped (deny) rather than guessed.
 */
function validatePluginGrantsFile(input) {
    const raw = isPlainObject(input) ? input : {};
    const grantsRaw = isPlainObject(raw.grants) ? raw.grants : {};
    const grants = {};
    for (const [pluginId, list] of Object.entries(grantsRaw)) {
        if (!Array.isArray(list))
            continue;
        const validated = [];
        for (const entry of list) {
            if (!isPlainObject(entry))
                continue;
            if (typeof entry.capability !== 'string' || entry.capability.trim() === '')
                continue;
            if (entry.scope !== undefined && typeof entry.scope !== 'string')
                continue;
            const grantedAt = typeof entry.grantedAt === 'number' ? entry.grantedAt : 0;
            validated.push({
                capability: entry.capability,
                ...(typeof entry.scope === 'string' && entry.scope.trim() !== ''
                    ? { scope: entry.scope }
                    : {}),
                grantedAt,
            });
        }
        if (validated.length > 0)
            grants[pluginId] = validated;
    }
    return { schemaVersion: exports.PLUGIN_GRANTS_SCHEMA_VERSION, grants };
}
/**
 * Validate (and migrate) a parsed plugin state file. Always returns a
 * well-formed PluginStateFile: unknown/old shapes are migrated, invalid entries
 * are dropped, and a totally unrecognizable input degrades to an empty state
 * rather than throwing. The persistence boundary calls this on both read and
 * write so a corrupt hand-edit can never poison the subsystem.
 */
function validatePluginStateFile(input) {
    const raw = isPlainObject(input) ? input : {};
    const migrated = runMigrations(raw, exports.PLUGIN_STATE_MIGRATIONS, exports.PLUGIN_STATE_SCHEMA_VERSION);
    const pluginsRaw = isPlainObject(migrated.plugins) ? migrated.plugins : {};
    const plugins = {};
    for (const [id, entry] of Object.entries(pluginsRaw)) {
        if (isPlainObject(entry) && typeof entry.enabled === 'boolean') {
            plugins[id] = { enabled: entry.enabled };
        }
    }
    return { schemaVersion: exports.PLUGIN_STATE_SCHEMA_VERSION, plugins };
}
