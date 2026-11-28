"use strict";
/**
 * Groups Collector
 *
 * Collects Left Bar group structure without the user's labels.
 * Group names are user-chosen and routinely name a project, a client, or an
 * employer, so only the shape of the grouping is reported.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.collectGroups = collectGroups;
/**
 * Collect group metadata without group names.
 */
function collectGroups(groupsStore) {
    const storedGroups = groupsStore.get('groups', []);
    if (!Array.isArray(storedGroups)) {
        return [];
    }
    return storedGroups.map((group) => ({
        id: typeof group?.id === 'string' ? group.id : 'unknown',
        collapsed: !!group?.collapsed,
        nameLength: typeof group?.name === 'string' ? group.name.length : 0,
        hasEmoji: !!group?.emoji,
    }));
}
