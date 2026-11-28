"use strict";
/**
 * Group registry backup. See `registry-backup.ts` for why this exists.
 *
 * The group rows carry every group's name, emoji and collapsed state; agents
 * reference groups by `groupId` alone, so an emptied registry leaves every
 * agent silently ungrouped with nothing on disk to rebuild the rows from.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GROUPS_BACKUP_FILENAME = void 0;
exports.backupGroupsBeforeWipe = backupGroupsBeforeWipe;
const logger_1 = require("../utils/logger");
const registry_backup_1 = require("./registry-backup");
/** Filename written beside the live store when a non-empty registry is replaced by an empty one. */
exports.GROUPS_BACKUP_FILENAME = 'maestro-groups.backup.json';
/**
 * Snapshot the stored group registry when it is about to be replaced by an
 * empty one. Never throws: a store that cannot be read has nothing to
 * snapshot, and a snapshot that cannot be written must not block the write.
 */
async function backupGroupsBeforeWipe(store, incoming) {
    if (incoming && incoming.length > 0) {
        return;
    }
    let existing;
    try {
        existing = store.get('groups', []);
    }
    catch (err) {
        // Also the case where a corrupt registry is about to be overwritten,
        // and there is no good copy to preserve.
        logger_1.logger.warn(`Could not read groups before an empty write: ${err.message}`, 'Groups');
        return;
    }
    await (0, registry_backup_1.backupRegistryBeforeWipe)({
        existing,
        incoming,
        storePath: store.path,
        backupFilename: exports.GROUPS_BACKUP_FILENAME,
        label: 'Groups',
    });
}
