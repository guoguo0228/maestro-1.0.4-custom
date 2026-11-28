"use strict";
/**
 * Per-SSH-remote cache of whether `maestro-p` is available on the remote host's
 * PATH.
 *
 * Over SSH, a Claude agent on TUI (Max-plan) token mode runs `maestro-p` on the
 * remote to drive the claude TUI. If the user never installed maestro-p there,
 * the spawn exits 127 (command not found) on every turn. Probing the remote
 * once (an SSH `command -v maestro-p`, see `detectRemoteMaestroP` in the agents
 * IPC handler) and caching the result here lets two surfaces avoid that trap:
 *
 *   - `resolveClaudeSpawnMode`'s SSH branch falls a remote TUI spawn back to API
 *     when maestro-p is known-absent (mirrors the local `fileExists` fallback);
 *   - `AgentConfigPanel` (via IPC) disables the TUI token-source option, and
 *     defaults an unconfigured remote agent to API, when the remote can't run it.
 *
 * `undefined` means "never probed" (unknown). Callers stay optimistic on unknown
 * and let a probe resolve it, so a cold cache never silently downgrades a
 * correctly-configured remote.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.REMOTE_MAESTRO_P_TTL_MS = void 0;
exports.setRemoteMaestroPAvailable = setRemoteMaestroPAvailable;
exports.getRemoteMaestroPAvailable = getRemoteMaestroPAvailable;
exports.isRemoteMaestroPProbeStale = isRemoteMaestroPProbeStale;
exports.__clearRemoteMaestroPCache = __clearRemoteMaestroPCache;
/** How long a probe result stays fresh before a re-probe is warranted. */
exports.REMOTE_MAESTRO_P_TTL_MS = 5 * 60 * 1000;
const cache = new Map();
/** Record the outcome of a remote maestro-p probe, keyed by the SSH remote id. */
function setRemoteMaestroPAvailable(remoteId, available, now = Date.now()) {
    if (!remoteId) {
        return;
    }
    cache.set(remoteId, { available, probedAt: now });
}
/** Latest known availability for a remote, or `undefined` if never probed. */
function getRemoteMaestroPAvailable(remoteId) {
    if (!remoteId) {
        return undefined;
    }
    return cache.get(remoteId)?.available;
}
/** True when there is no cached result, or the cached one is older than the TTL. */
function isRemoteMaestroPProbeStale(remoteId, now = Date.now()) {
    if (!remoteId) {
        return true;
    }
    const entry = cache.get(remoteId);
    return !entry || now - entry.probedAt > exports.REMOTE_MAESTRO_P_TTL_MS;
}
/** Test seam: drop all cached results. */
function __clearRemoteMaestroPCache() {
    cache.clear();
}
