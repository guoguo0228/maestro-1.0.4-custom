"use strict";
/**
 * Path Access Cache
 *
 * Caches positive readability checks for filesystem paths to avoid repeated
 * `fs.accessSync` calls on the same path within a short window. Designed for
 * the SSH validation surfaces ([SshRemoteManager.validateConfig] and
 * [parseSshConfig]) where the same identity-file or `~/.ssh/config` path
 * gets re-checked across consecutive Test Connection clicks or rapid Save
 * operations.
 *
 * Invalidation strategy:
 *   - Positive results (`true`) are cached for `ttlMs`.
 *   - Negative results are NEVER cached. False is the user-actionable error
 *     path: if a user fixes file permissions or writes a missing key and
 *     immediately retries, they must see a fresh check, not a stale `false`.
 *
 * SRP: the cache class itself does not perform the access - callers pass an
 * access function. The default probe is exported alongside (rather than
 * embedded in `check()`) so the cache stays a pure predicate-cache and
 * tests can still inject any boolean function. SOC: production deps in
 * SSH modules import {@link defaultReadableProbe} once instead of each
 * carrying their own try/`accessSync`/catch copy.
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
exports.PathAccessCache = exports.DEFAULT_PATH_ACCESS_TTL_MS = void 0;
exports.defaultReadableProbe = defaultReadableProbe;
exports.getPathAccessCache = getPathAccessCache;
exports.setPathAccessCacheForTest = setPathAccessCacheForTest;
const fs = __importStar(require("fs"));
exports.DEFAULT_PATH_ACCESS_TTL_MS = 30000;
/**
 * Default synchronous read-permission probe. Returns `true` iff the path
 * exists AND is readable by the current process; swallows ENOENT/EACCES/
 * etc. as `false`.
 *
 * Shared by every SSH `defaultDeps` site so the try/`accessSync`/catch
 * pattern lives in exactly one place. Tests that wire their own
 * `checkFileAccess` / `fileExists` predicate via DI bypass this entirely
 * - the helper is only used by production deps.
 */
function defaultReadableProbe(filePath) {
    try {
        fs.accessSync(filePath, fs.constants.R_OK);
        return true;
    }
    catch {
        return false;
    }
}
class PathAccessCache {
    constructor(ttlMs = exports.DEFAULT_PATH_ACCESS_TTL_MS) {
        this.cache = new Map();
        this.ttlMs = ttlMs;
    }
    /**
     * Returns whether `filePath` is readable. If a cached `true` exists and
     * is younger than `ttlMs`, returns it without invoking `accessFn`.
     * Otherwise calls `accessFn(filePath)` and caches `true` results only.
     */
    check(filePath, accessFn) {
        const cached = this.cache.get(filePath);
        if (cached && Date.now() - cached.checkedAt < this.ttlMs) {
            return true;
        }
        const result = accessFn(filePath);
        if (result) {
            this.cache.set(filePath, { readable: true, checkedAt: Date.now() });
        }
        else {
            // Drop any stale `true` entry for this path so a previously-readable
            // file that was just removed/permissioned-out doesn't keep returning true.
            this.cache.delete(filePath);
        }
        return result;
    }
    /** Clear all cached entries. Used by tests and on explicit reset. */
    clear() {
        this.cache.clear();
    }
}
exports.PathAccessCache = PathAccessCache;
let instance = null;
/** Process-wide singleton used by production deps in SSH modules. */
function getPathAccessCache() {
    if (!instance)
        instance = new PathAccessCache();
    return instance;
}
/** Test seam - replace the singleton with a controllable cache. */
function setPathAccessCacheForTest(cache) {
    instance = cache;
}
