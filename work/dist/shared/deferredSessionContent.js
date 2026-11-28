"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_PERSISTED_AI_COMMAND_HISTORY = exports.MAX_PERSISTED_SESSION_LOGS = void 0;
exports.mergeDeferredItems = mergeDeferredItems;
exports.MAX_PERSISTED_SESSION_LOGS = 100;
/** Newest composer commands kept per agent (`Session.aiCommandHistory`). */
exports.MAX_PERSISTED_AI_COMMAND_HISTORY = 50;
/** Keep stored entries while folding in work that arrived before a deferred read finished. */
function mergeDeferredItems(stored, incoming, keyOf, limit) {
    const merged = [...(stored ?? [])];
    const positions = new Map();
    merged.forEach((item, index) => {
        const key = keyOf(item);
        if (key)
            positions.set(key, index);
    });
    for (const item of incoming ?? []) {
        const key = keyOf(item);
        const position = key ? positions.get(key) : undefined;
        if (position !== undefined) {
            merged[position] = item;
        }
        else {
            if (key)
                positions.set(key, merged.length);
            merged.push(item);
        }
    }
    return limit === undefined ? merged : merged.slice(-limit);
}
