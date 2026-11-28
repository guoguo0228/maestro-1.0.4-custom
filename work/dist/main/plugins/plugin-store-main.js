"use strict";
/**
 * Plugin subsystem main-process storage.
 *
 * Resolves the on-disk plugins directory and reads/writes the versioned
 * enable-state file in the Maestro user data dir. Mirrors the pianola store
 * conventions: atomic temp-file + rename writes, validation at the persistence
 * boundary, ENOENT treated as empty. The fs logic lives here (not in src/shared)
 * because src/shared is bundled into the renderer where `fs` is unavailable; the
 * contracts and migrations ARE shared (src/shared/plugins/storage.ts).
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.pluginsDir = pluginsDir;
exports.isSafePluginFolderName = isSafePluginFolderName;
exports.readPluginState = readPluginState;
exports.writePluginState = writePluginState;
exports.setPluginEnabled = setPluginEnabled;
exports.forgetPlugin = forgetPlugin;
exports.readGrantsFile = readGrantsFile;
exports.readGrants = readGrants;
exports.writeGrantsFile = writeGrantsFile;
exports.setGrants = setGrants;
exports.forgetGrants = forgetGrants;
const electron_1 = require("electron");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const storage_1 = require("../../shared/plugins/storage");
/** Resolve the Maestro data dir, matching the pianola store / CLI semantics. */
function dataDir() {
    if (process.env.MAESTRO_USER_DATA)
        return path.resolve(process.env.MAESTRO_USER_DATA);
    return electron_1.app.getPath('userData');
}
/** Absolute path to the installed-plugins directory (one folder per plugin). */
function pluginsDir() {
    return path.join(dataDir(), storage_1.PLUGINS_DIRNAME);
}
function statePath() {
    return path.join(dataDir(), storage_1.PLUGIN_STATE_FILENAME);
}
function grantsPath() {
    return path.join(dataDir(), storage_1.PLUGIN_GRANTS_FILENAME);
}
/**
 * Guard a discovered folder name before it is joined onto pluginsDir().
 * Discovery only ever reads names from readdir, but the installer accepts ids,
 * so a single strict guard here keeps every join inside the plugins dir.
 */
/** Windows reserved device names that must never become a folder name. */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
function isSafePluginFolderName(name) {
    if (!name || name.trim() === '')
        return false;
    const trimmed = name.trim();
    if (WINDOWS_RESERVED.test(trimmed))
        return false;
    return !(trimmed.includes('..') ||
        trimmed.includes('/') ||
        trimmed.includes('\\') ||
        trimmed.startsWith('~') ||
        trimmed.startsWith('.') ||
        path.isAbsolute(trimmed));
}
/** Read and migrate the persisted enable-state. Returns an empty state when
 * the file is missing or unparseable (never throws on bad user data). */
function readPluginState() {
    let content;
    try {
        content = fs.readFileSync(statePath(), 'utf-8');
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            return (0, storage_1.validatePluginStateFile)({});
        }
        throw error;
    }
    try {
        return (0, storage_1.validatePluginStateFile)(JSON.parse(content));
    }
    catch {
        return (0, storage_1.validatePluginStateFile)({});
    }
}
/**
 * Persist the enable-state. Validated (and migrated to the current schema) at
 * this boundary, then written atomically via temp + rename so a concurrent
 * reader never observes a partial file.
 */
function writePluginState(state) {
    const validated = (0, storage_1.validatePluginStateFile)(state);
    const dir = dataDir();
    if (!fs.existsSync(dir))
        fs.mkdirSync(dir, { recursive: true });
    const target = statePath();
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(validated, null, '\t'), 'utf-8');
    fs.renameSync(tmp, target);
    return validated;
}
/** Set one plugin's enabled flag and persist. Returns the new state. */
function setPluginEnabled(id, enabled) {
    const current = readPluginState();
    const next = {
        ...current,
        plugins: { ...current.plugins, [id]: { enabled } },
    };
    return writePluginState(next);
}
/** Forget a plugin's persisted state (used on uninstall). Returns new state. */
function forgetPlugin(id) {
    const current = readPluginState();
    const plugins = { ...current.plugins };
    delete plugins[id];
    return writePluginState({ ...current, plugins });
}
// --- Permission grants (security boundary) ---
/** Read and validate persisted grants. Empty when missing/unparseable. */
function readGrantsFile() {
    let content;
    try {
        content = fs.readFileSync(grantsPath(), 'utf-8');
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return (0, storage_1.validatePluginGrantsFile)({});
        throw error;
    }
    try {
        return (0, storage_1.validatePluginGrantsFile)(JSON.parse(content));
    }
    catch {
        return (0, storage_1.validatePluginGrantsFile)({});
    }
}
/** The grants for one plugin, typed as PermissionGrant[]. Empty when none. */
function readGrants(pluginId) {
    const file = readGrantsFile();
    const list = file.grants[pluginId] ?? [];
    // PersistedGrant.capability is a string; narrow to PluginCapability. The
    // broker's matcher only ever compares against known capabilities, so an
    // unknown stored capability simply never matches (still default-deny).
    return list;
}
/** Persist the grants file (validated at the boundary), atomically. */
function writeGrantsFile(file) {
    const validated = (0, storage_1.validatePluginGrantsFile)(file);
    const dir = dataDir();
    if (!fs.existsSync(dir))
        fs.mkdirSync(dir, { recursive: true });
    const target = grantsPath();
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(validated, null, '\t'), 'utf-8');
    fs.renameSync(tmp, target);
    return validated;
}
/** Replace one plugin's grants and persist. Returns the new file. */
function setGrants(pluginId, grants) {
    const current = readGrantsFile();
    const next = {
        ...current,
        grants: { ...current.grants, [pluginId]: grants },
    };
    return writeGrantsFile(next);
}
/** Forget a plugin's grants (used on uninstall / revoke-all). */
function forgetGrants(pluginId) {
    const current = readGrantsFile();
    const grants = { ...current.grants };
    delete grants[pluginId];
    return writeGrantsFile({ ...current, grants });
}
