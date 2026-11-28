"use strict";
/**
 * Cue backup - shared types between main and renderer.
 *
 * A backup is a zip file capturing every workspace's `.maestro/cue.yaml`
 * plus the contents of `.maestro/prompts/` so that Cue configuration can
 * be snapshot and restored independently of the project's own VCS.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CUE_BACKUP_MANIFEST_VERSION = void 0;
exports.cueBackupStatusKey = cueBackupStatusKey;
exports.CUE_BACKUP_MANIFEST_VERSION = 1;
function cueBackupStatusKey(workspaceId, relativePath) {
    return `${workspaceId}::${relativePath}`;
}
