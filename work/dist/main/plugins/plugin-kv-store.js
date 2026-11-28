"use strict";
/**
 * Per-plugin key-value store (main process).
 *
 * Backs the `storage:read` / `storage:write` capabilities. Each plugin gets its
 * OWN directory under an injected base dir (the integrator passes the real
 * `<userData>/plugin-data` path; injection keeps this unit-testable without
 * Electron). A plugin can only ever touch its own store: every op keys off the
 * authenticated pluginId the sandbox host supplies, never a plugin-controlled
 * id, and the resolved per-plugin path is asserted to stay inside the base dir.
 *
 * Bounded by construction (a hostile-but-permitted plugin must not be able to
 * fill the disk): value byte cap, key byte cap, and key-count cap. Writes are
 * atomic (temp file + rename) so a crash mid-write never leaves a torn store and
 * a concurrent reader never observes a partial file.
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
exports.PluginKvStore = exports.DEFAULT_KV_LIMITS = void 0;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
exports.DEFAULT_KV_LIMITS = {
    maxValueBytes: 64 * 1024,
    maxKeyBytes: 512,
    maxKeys: 512,
};
const STORE_FILENAME = 'store.json';
/**
 * A plugin folder/id is used as a path segment, so it must be a single safe
 * segment: no separators, no traversal, no absolute/drive prefixes, no Windows
 * reserved device names. This mirrors the installer's folder-name guard but is
 * inlined so this module stays free of any Electron import (testability).
 */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
function isSafeKvId(id) {
    if (typeof id !== 'string' || id.length === 0 || id.length > 128)
        return false;
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id))
        return false;
    if (id === '.' || id === '..' || id.includes('..'))
        return false;
    if (WINDOWS_RESERVED.test(id))
        return false;
    return true;
}
/** A bounded, atomic, per-plugin key-value store. */
class PluginKvStore {
    constructor(deps) {
        /** Loaded-store cache. This process is the only writer, so the cache is
         * authoritative once loaded; purge() drops it. */
        this.cache = new Map();
        this.baseDir = path.resolve(deps.baseDir);
        this.limits = {
            maxValueBytes: deps.limits?.maxValueBytes ?? exports.DEFAULT_KV_LIMITS.maxValueBytes,
            maxKeyBytes: deps.limits?.maxKeyBytes ?? exports.DEFAULT_KV_LIMITS.maxKeyBytes,
            maxKeys: deps.limits?.maxKeys ?? exports.DEFAULT_KV_LIMITS.maxKeys,
        };
    }
    /** Read one value, or null when the key is absent. */
    get(pluginId, key) {
        this.assertKey(key);
        const store = this.load(pluginId);
        return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    }
    /** All keys currently stored for a plugin. */
    keys(pluginId) {
        return Object.keys(this.load(pluginId));
    }
    /**
     * Write one value. Throws when a cap is exceeded (key bytes, value bytes, or
     * key count for a NEW key) so a permitted-but-hostile plugin cannot exhaust
     * disk. Persisted atomically.
     */
    set(pluginId, key, value) {
        this.assertKey(key);
        if (typeof value !== 'string')
            throw new Error('storage value must be a string');
        if (Buffer.byteLength(value, 'utf8') > this.limits.maxValueBytes) {
            throw new Error(`storage value exceeds ${this.limits.maxValueBytes} bytes`);
        }
        const store = this.load(pluginId);
        const isNew = !Object.prototype.hasOwnProperty.call(store, key);
        if (isNew && Object.keys(store).length >= this.limits.maxKeys) {
            throw new Error(`storage key limit reached (${this.limits.maxKeys})`);
        }
        store[key] = value;
        this.persist(pluginId, store);
    }
    /** Delete one key. Returns whether it existed. */
    delete(pluginId, key) {
        this.assertKey(key);
        const store = this.load(pluginId);
        if (!Object.prototype.hasOwnProperty.call(store, key))
            return false;
        delete store[key];
        this.persist(pluginId, store);
        return true;
    }
    /** Remove a plugin's entire store (uninstall purge). */
    purge(pluginId) {
        this.cache.delete(pluginId);
        const dir = this.dirFor(pluginId);
        fs.rmSync(dir, { recursive: true, force: true });
    }
    assertKey(key) {
        if (typeof key !== 'string' || key.length === 0)
            throw new Error('storage key is required');
        if (/(^|\.)(__proto__|prototype|constructor)(\.|$)/.test(key)) {
            throw new Error('invalid storage key');
        }
        if (Buffer.byteLength(key, 'utf8') > this.limits.maxKeyBytes) {
            throw new Error(`storage key exceeds ${this.limits.maxKeyBytes} bytes`);
        }
    }
    /** Resolve a plugin's directory, refusing any id that would escape baseDir. */
    dirFor(pluginId) {
        if (!isSafeKvId(pluginId))
            throw new Error(`invalid plugin id for storage: ${pluginId}`);
        const dir = path.resolve(this.baseDir, pluginId);
        if (dir !== path.join(this.baseDir, pluginId)) {
            throw new Error('plugin storage path escapes the base directory');
        }
        if (dir !== this.baseDir && !dir.startsWith(this.baseDir + path.sep)) {
            throw new Error('plugin storage path escapes the base directory');
        }
        return dir;
    }
    fileFor(pluginId) {
        return path.join(this.dirFor(pluginId), STORE_FILENAME);
    }
    load(pluginId) {
        const cached = this.cache.get(pluginId);
        if (cached)
            return cached;
        // Resolve (and validate) the path BEFORE the try, so an invalid/escaping
        // plugin id throws rather than being swallowed as "missing store".
        const file = this.fileFor(pluginId);
        let store = Object.create(null);
        try {
            const raw = fs.readFileSync(file, 'utf8');
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                // Only keep string-valued entries; ignore any tampered shape.
                for (const [k, v] of Object.entries(parsed)) {
                    if (typeof v === 'string')
                        store[k] = v;
                }
            }
        }
        catch {
            // Missing or unparseable store reads as empty (never throws on bad data).
            store = Object.create(null);
        }
        this.cache.set(pluginId, store);
        return store;
    }
    persist(pluginId, store) {
        const dir = this.dirFor(pluginId);
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, STORE_FILENAME);
        const tmp = path.join(dir, `${STORE_FILENAME}.tmp-${process.pid}-${Date.now()}`);
        fs.writeFileSync(tmp, JSON.stringify(store), 'utf8');
        fs.renameSync(tmp, file);
        this.cache.set(pluginId, store);
    }
}
exports.PluginKvStore = PluginKvStore;
