"use strict";
/**
 * Codex Usage Snapshot Store
 *
 * Caches ChatGPT/Codex quota snapshots per canonical CODEX_HOME account. This
 * mirrors the Claude plan usage store shape without coupling Codex quota
 * data to Claude's `CLAUDE_CONFIG_DIR` semantics - including the two-clock
 * rule: expired at 24h (no longer returned as live), kept on disk until
 * `SNAPSHOT_RETENTION_MS` so the dashboard can still draw the account's last
 * known bars instead of dropping the row.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CODEX_USAGE_SNAPSHOT_TTL_MS = exports.SNAPSHOT_RETENTION_MS = void 0;
exports.setCodexUsageSnapshot = setCodexUsageSnapshot;
exports.getAllCodexUsageSnapshots = getAllCodexUsageSnapshots;
exports.getRetainedCodexUsageSnapshots = getRetainedCodexUsageSnapshots;
exports.forgetCodexUsageSnapshots = forgetCodexUsageSnapshots;
exports.clearCodexUsageSnapshots = clearCodexUsageSnapshots;
exports.resolveCodexHomeKey = resolveCodexHomeKey;
exports.__resetForTests = __resetForTests;
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const electron_store_1 = __importDefault(require("electron-store"));
const usageSnapshotRetention_1 = require("./usageSnapshotRetention");
var usageSnapshotRetention_2 = require("./usageSnapshotRetention");
Object.defineProperty(exports, "SNAPSHOT_RETENTION_MS", { enumerable: true, get: function () { return usageSnapshotRetention_2.SNAPSHOT_RETENTION_MS; } });
exports.CODEX_USAGE_SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;
const STORE_NAME = 'codex-usage-snapshots';
const STORE_DEFAULTS = { snapshots: {} };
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
function readPartitioned(now) {
    const store = getStore();
    const current = store.get('snapshots', {});
    const partitioned = (0, usageSnapshotRetention_1.partitionSnapshotsByAge)(current, now, exports.CODEX_USAGE_SNAPSHOT_TTL_MS, usageSnapshotRetention_1.SNAPSHOT_RETENTION_MS);
    if (partitioned.prunedAny) {
        store.set('snapshots', partitioned.retained);
    }
    return partitioned;
}
function setCodexUsageSnapshot(snapshot) {
    const store = getStore();
    const { retained } = readPartitioned(Date.now());
    store.set('snapshots', { ...retained, [snapshot.codexHomeKey]: snapshot });
}
/** Decision-grade map: unexpired snapshots only. */
function getAllCodexUsageSnapshots() {
    return readPartitioned(Date.now()).live;
}
/**
 * Display-grade map: everything still within retention, expired included, so a
 * Codex account with no agents on it keeps its dashboard row.
 */
function getRetainedCodexUsageSnapshots() {
    return readPartitioned(Date.now()).retained;
}
/** Drop the snapshots stored under `keys` (no-op for keys with no snapshot). */
function forgetCodexUsageSnapshots(keys) {
    const drop = new Set(keys);
    if (drop.size === 0)
        return;
    const { retained } = readPartitioned(Date.now());
    if (!Object.keys(retained).some((key) => drop.has(key)))
        return;
    const next = {};
    for (const [key, snapshot] of Object.entries(retained)) {
        if (!drop.has(key))
            next[key] = snapshot;
    }
    getStore().set('snapshots', next);
}
function clearCodexUsageSnapshots() {
    getStore().set('snapshots', {});
}
function resolveCodexHomeKey(env) {
    const raw = typeof env.CODEX_HOME === 'string' && env.CODEX_HOME.length > 0
        ? env.CODEX_HOME
        : path_1.default.join(os_1.default.homedir(), '.codex');
    return path_1.default.resolve(raw);
}
function __resetForTests() {
    _store = null;
}
