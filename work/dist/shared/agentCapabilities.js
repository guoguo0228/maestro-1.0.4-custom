"use strict";
/**
 * Shared types for agent capability snapshots.
 *
 * A snapshot captures the runtime-discovered state of an agent for a given
 * environment (local or per-SSH-remote). Persisted to disk so cold-launch
 * UI renders meaningful state before the next probe round-trip completes.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SNAPSHOT_UPDATED_CHANNEL = void 0;
exports.buildSnapshotKey = buildSnapshotKey;
/**
 * Build the persistence key for a snapshot. Local snapshots use the bare
 * agent id; SSH snapshots append the stable SSH remote UUID.
 */
function buildSnapshotKey(agentId, remoteId) {
    return remoteId ? `${agentId}:${remoteId}` : String(agentId);
}
/** IPC channel used to broadcast snapshot mutations to renderers. */
exports.SNAPSHOT_UPDATED_CHANNEL = 'agents:snapshot-updated';
