"use strict";
/**
 * Remembered Quota Accounts
 *
 * Durable, provider-keyed list of the plan accounts Maestro has actually used
 * on this machine (canonical `CLAUDE_CONFIG_DIR` / `CODEX_HOME` paths).
 *
 * Why this exists: the Usage Dashboard derived its account list from live
 * agents, on-disk discovery, and unexpired snapshots. When an account hits its
 * limit the user moves every agent off it, and the row then depends entirely on
 * the other two sources. Discovery only finds real directories named
 * `~/.claude-*` / `~/.codex-*` (it skips symlinks, dirs outside $HOME, and
 * names like `-local` / `-old`), and the snapshot expires 24h after the last
 * sample - so the account the user most wants to watch, the one they are
 * waiting on a reset for, is exactly the one that disappears.
 *
 * A remembered key is not a guess: it is written when a sampler actually
 * targeted that account for a session. Entries are dropped only when their
 * directory is gone from disk (`pruneMissingQuotaAccounts`), so deleting an
 * account dir still removes the row. The cached usage snapshots follow the same
 * rule through `dropSnapshotsForMissingAccounts`.
 *
 * The `Store` instance is created lazily on first call so tests can
 * `vi.mock('electron-store')` before the module is touched.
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
exports.rememberQuotaAccounts = rememberQuotaAccounts;
exports.getRememberedQuotaAccounts = getRememberedQuotaAccounts;
exports.getRememberedQuotaAccountKeys = getRememberedQuotaAccountKeys;
exports.forgetQuotaAccounts = forgetQuotaAccounts;
exports.findMissingAccountDirs = findMissingAccountDirs;
exports.pruneMissingQuotaAccounts = pruneMissingQuotaAccounts;
exports.dropSnapshotsForMissingAccounts = dropSnapshotsForMissingAccounts;
exports.clearRememberedQuotaAccounts = clearRememberedQuotaAccounts;
exports.__resetForTests = __resetForTests;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const electron_store_1 = __importDefault(require("electron-store"));
const STORE_NAME = 'quota-accounts';
const STORE_DEFAULTS = { accounts: {} };
let _store = null;
function getStore() {
    if (_store === null) {
        _store = new electron_store_1.default({
            name: STORE_NAME,
            defaults: STORE_DEFAULTS,
        });
    }
    return _store;
}
function readAll() {
    const raw = getStore().get('accounts', {});
    return raw && typeof raw === 'object' ? raw : {};
}
/**
 * Record every key in `accountKeys` as an account this provider has used.
 * Existing entries keep their `firstSeenAt` and refresh `lastSeenAt`. Empty or
 * non-string keys are ignored, so a caller can pass a raw map's keys.
 */
function rememberQuotaAccounts(providerId, accountKeys) {
    const keys = Array.from(accountKeys).filter((key) => typeof key === 'string' && key.length > 0);
    if (keys.length === 0)
        return;
    const now = Date.now();
    const all = readAll();
    const forProvider = { ...(all[providerId] ?? {}) };
    for (const accountKey of keys) {
        const existing = forProvider[accountKey];
        forProvider[accountKey] = {
            accountKey,
            firstSeenAt: existing?.firstSeenAt ?? now,
            lastSeenAt: now,
        };
    }
    getStore().set('accounts', { ...all, [providerId]: forProvider });
}
/** Every remembered account for a provider, oldest-known first. */
function getRememberedQuotaAccounts(providerId) {
    return Object.values(readAll()[providerId] ?? {}).sort((a, b) => a.firstSeenAt - b.firstSeenAt);
}
/** Just the canonical keys, in the same order as `getRememberedQuotaAccounts`. */
function getRememberedQuotaAccountKeys(providerId) {
    return getRememberedQuotaAccounts(providerId).map((entry) => entry.accountKey);
}
/** Drop specific remembered accounts (no-op for keys that aren't remembered). */
function forgetQuotaAccounts(providerId, accountKeys) {
    const keys = new Set(Array.from(accountKeys));
    if (keys.size === 0)
        return;
    const all = readAll();
    const forProvider = all[providerId];
    if (!forProvider)
        return;
    const next = {};
    let removedAny = false;
    for (const [key, entry] of Object.entries(forProvider)) {
        if (keys.has(key)) {
            removedAny = true;
            continue;
        }
        next[key] = entry;
    }
    if (!removedAny)
        return;
    getStore().set('accounts', { ...all, [providerId]: next });
}
/**
 * The account keys (canonical dir paths) whose directory is definitely gone.
 * Only a definite "not there" (ENOENT / ENOTDIR) counts: an unreadable or
 * temporarily unmounted dir is treated as present rather than silently losing
 * the account the user is waiting on. A key that is not an absolute path is
 * not a local directory, so it is never reported missing.
 *
 * One rule for every surface that drops an account on deletion: the remembered
 * account list below, and the cached usage snapshots the dashboard draws
 * (`dropSnapshotsForMissingAccounts`).
 */
async function findMissingAccountDirs(accountKeys) {
    const missing = new Set();
    await Promise.all(Array.from(new Set(accountKeys)).map(async (key) => {
        if (!path.isAbsolute(key))
            return;
        try {
            await fs.promises.access(key, fs.constants.F_OK);
        }
        catch (err) {
            const code = err.code;
            if (code === 'ENOENT' || code === 'ENOTDIR')
                missing.add(key);
        }
    }));
    return missing;
}
/**
 * Forget remembered accounts whose directory no longer exists, and return the
 * keys that survived (see `findMissingAccountDirs` for what counts as gone).
 */
async function pruneMissingQuotaAccounts(providerId) {
    const keys = getRememberedQuotaAccountKeys(providerId);
    if (keys.length === 0)
        return [];
    const missing = await findMissingAccountDirs(keys);
    if (missing.size > 0) {
        forgetQuotaAccounts(providerId, missing);
    }
    // Preserve the store's ordering.
    return keys.filter((key) => !missing.has(key));
}
/**
 * Remove snapshots whose account dir is gone, from both the returned map and
 * the backing store (`forget`). Snapshots are retained for weeks past their TTL
 * so an idle account keeps its dashboard row, which also kept a DELETED
 * account's row on the panel for those weeks: the account list forgot it, but
 * every snapshot key is a row of its own.
 */
async function dropSnapshotsForMissingAccounts(snapshots, forget) {
    const missing = await findMissingAccountDirs(Object.keys(snapshots));
    if (missing.size === 0)
        return snapshots;
    forget(missing);
    const kept = {};
    for (const [key, snapshot] of Object.entries(snapshots)) {
        if (!missing.has(key))
            kept[key] = snapshot;
    }
    return kept;
}
/** Drop every remembered account for every provider. Test/reset helper. */
function clearRememberedQuotaAccounts() {
    getStore().set('accounts', {});
}
function __resetForTests() {
    _store = null;
}
