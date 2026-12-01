"use strict";
/**
 * The rules a group chat's pending-send queue follows, as pure functions.
 *
 * The queue itself is owned by the main process (`group-chat-queue.ts`), which
 * adds persistence, broadcasting and the actual send. Everything that decides
 * WHAT the queue should become lives here instead, for two reasons: the
 * transitions are where the user-visible behaviour is, and they are the part
 * worth testing without spawning a moderator or touching a disk.
 *
 * The invariant that motivates the whole module: a message the user typed is
 * never discarded without telling them. It is delivered, or it stays in the
 * queue with a per-message result for retry or inspection.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.emptyQueueState = emptyQueueState;
exports.enqueueMessage = enqueueMessage;
exports.mustQueue = mustQueue;
exports.canDrain = canDrain;
exports.completeHead = completeHead;
exports.markSending = markSending;
exports.completeItem = completeItem;
exports.requeueFailedAtFront = requeueFailedAtFront;
exports.failItem = failItem;
exports.failHead = failHead;
exports.pauseQueue = pauseQueue;
exports.resumeQueue = resumeQueue;
exports.removeItem = removeItem;
exports.reorderItem = reorderItem;
exports.parseQueueState = parseQueueState;
/** An empty queue. Not paused: there is nothing to hold back. */
function emptyQueueState() {
    return { items: [], paused: false };
}
/** A repeated IPC delivery must not append or re-send the same message. */
function enqueueMessage(state, item) {
    if (state.deliveredIds?.includes(item.id) || state.items.some(entry => entry.id === item.id)) return state;
    return { ...state, items: [...state.items, item] };
}
function mustQueue(state, moderatorIsIdle) {
    return !moderatorIsIdle || state.items.some(item => !item.failed) || state.paused;
}
function canDrain(state, moderatorIsIdle) {
    return !state.paused && moderatorIsIdle && state.items.some(item => !item.failed && !item.sending);
}
function completeHead(state) {
    return state.items.length ? completeItem(state, state.items[0].id) : state;
}
/**
 * Mark an item as handed to the moderator.
 *
 * Broadcast so every client can show it, and load-bearing for `removeItem` and
 * `reorderItem`, which refuse to touch an item in this state.
 */
function markSending(state, itemId) {
    return {
        ...state,
        items: state.items.map((item) => (item.id === itemId ? { ...item, sending: true } : item)),
    };
}
/**
 * Remove the item that was actually delivered, BY ID.
 *
 * Never by position. A send is awaited, and the queue can be edited while it is
 * in flight, so "drop whatever is first now" discards a message the moderator
 * never received - the silent loss this whole feature exists to end. Returns the
 * state unchanged when the id is gone, so a caller can notice and log it.
 */
function completeItem(state, itemId) {
    if (!state.items.some(item => item.id === itemId)) return state;
    return { ...state, items: state.items.filter(item => item.id !== itemId),
        deliveredIds: [...(state.deliveredIds || []), itemId] };
}
function requeueFailedAtFront(state, item, reason) {
    return failItem({ ...state, items: [item, ...state.items.filter(entry => entry.id !== item.id)] }, item.id, reason);
}
function failItem(state, itemId, reason) {
    return { ...state, items: state.items.map(item => item.id === itemId
        ? { ...item, sending: undefined, failed: true, failureReason: reason } : item) };
}
function failHead(state, reason) {
    return state.items.length ? failItem(state, state.items[0].id, reason) : state;
}
function pauseQueue(state, pauseReason = 'user') {
    return { ...state, paused: true, pauseReason };
}
function resumeQueue(state, itemId) {
    const retryId = itemId ?? (state.paused && state.items.find(item => item.failed && !item.deliveryUncertain)?.id);
    const items = state.items.map(item => {
        if (item.id !== retryId || !item.failed || item.deliveryUncertain) return item;
        const { failed, failureReason, ...ready } = item;
        return ready;
    });
    if (itemId != null) return { ...state, items };
    const { pauseReason, ...running } = state;
    return { ...running, items, paused: false };
}
/**
 * Drop one item by id. Used by the per-item remove control.
 *
 * Refuses an item that is `sending`: the moderator already has it, so removing
 * it here would not un-send anything and would leave the completion with no item
 * to land on.
 */
function removeItem(state, itemId) {
    const target = state.items.find((item) => item.id === itemId);
    if (target?.sending)
        return state;
    return { ...state, items: state.items.filter((item) => item.id !== itemId) };
}
/**
 * Move an item to a new index.
 *
 * Reorder is clamped rather than validated, so a stale index from a client whose
 * queue moved under it lands at an end instead of throwing away the drag.
 */
function reorderItem(state, itemId, toIndex) {
    const from = state.items.findIndex((item) => item.id === itemId);
    if (from === -1)
        return state;
    // Moving an in-flight item would reorder the queue under a send that is
    // already on its way to the moderator.
    if (state.items[from].sending)
        return state;
    const items = [...state.items];
    const [moved] = items.splice(from, 1);
    const clamped = Math.max(0, Math.min(toIndex, items.length));
    items.splice(clamped, 0, moved);
    return { ...state, items };
}
/**
 * Normalize whatever was read off disk.
 *
 * THROWS on anything that is not a well-formed queue: a non-object top level,
 * an `items` that is not an array, or an item without a string `id`. Throwing
 * rather than degrading is deliberate. A file that parses as JSON but is the
 * wrong SHAPE is just as much a damaged queue as one that does not parse at
 * all, and quietly returning an empty queue lets the next save overwrite it -
 * the user's messages gone with no trace and no warning. The caller catches
 * this, moves the file aside and reports it, so the bytes survive and a human
 * finds out. Dropping a malformed item silently would be the same loss one
 * element down.
 */
function parseQueueState(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('Queue file is not an object');
    }
    const record = raw;
    if (!Array.isArray(record.items)) {
        throw new Error('Queue file has no items array');
    }
    for (const item of record.items) {
        if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id.length) {
            throw new Error('Queue file contains a malformed item');
        }
    }
    if (record.deliveredIds !== undefined && (!Array.isArray(record.deliveredIds) ||
        !record.deliveredIds.every(id => typeof id === 'string'))) throw new Error('Queue delivery history is malformed');
    const delivered = new Set(record.deliveredIds || []);
    const seen = new Set(delivered);
    const items = record.items.filter(item => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
    });
    return { items, paused: record.paused === true,
        ...(record.pauseReason ? { pauseReason: record.pauseReason } : {}),
        ...(delivered.size ? { deliveredIds: [...delivered] } : {}) };
}
