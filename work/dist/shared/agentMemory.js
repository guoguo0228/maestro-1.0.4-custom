"use strict";
/**
 * Wire types for the Memory Viewer (`window.maestro.memory`).
 *
 * One definition shared by the main-process memory manager, the preload
 * bridge, and the renderer, so the three cannot drift on what an entry is.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MEMORY_INDEX_FILE = void 0;
exports.memoryEntryGroup = memoryEntryGroup;
exports.memoryGroupDisplay = memoryGroupDisplay;
exports.memoryEntryLabel = memoryEntryLabel;
/** The index every store pins to the top of its list. */
exports.MEMORY_INDEX_FILE = 'MEMORY.md';
/**
 * The list group a nested entry belongs to: '' for a file at the root,
 * `extensions/<name>` for anything inside one extension (each is its own
 * corpus, written by a different process), else the top-level directory.
 */
function memoryEntryGroup(name) {
    const segments = name.split('/');
    if (segments.length === 1)
        return '';
    if (segments[0] === 'extensions' && segments.length > 2)
        return `extensions/${segments[1]}`;
    return segments[0];
}
/** `rollout_summaries` -> `Rollout summaries`. */
function humanizeSegment(segment) {
    const words = segment.replace(/[-_]+/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
}
/**
 * How a nested store's groups are shown: the root files first (the index and
 * whatever the provider generates beside it), then the group new memories are
 * written into, then everything else alphabetically.
 */
function memoryGroupDisplay(group, newEntryDir) {
    if (group === '')
        return { label: 'Core', order: 0 };
    if (newEntryDir && group === memoryEntryGroup(`${newEntryDir}/x.md`)) {
        return { label: 'Your notes', order: 1 };
    }
    return { label: humanizeSegment(group.split('/').pop() ?? group) };
}
/**
 * An entry's name as its list row shows it: relative to the directory its
 * group is about, since the group header already says the rest.
 */
function memoryEntryLabel(name, newEntryDir) {
    if (newEntryDir && name.startsWith(`${newEntryDir}/`)) {
        return name.slice(newEntryDir.length + 1);
    }
    const group = memoryEntryGroup(name);
    return group ? name.slice(group.length + 1) : name;
}
