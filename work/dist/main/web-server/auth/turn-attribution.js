"use strict";
/**
 * Turn attribution - which account STARTED the turn running on a tab.
 *
 * The account is known at spawn time (the bridge wraps the spawn in
 * {@link getActingUser}) but the History entry and the stats row for that
 * turn are written later, by the DESKTOP renderer's exit listener - it is the
 * single owner of one-shot turn effects (see useOwnedSideEffectGate) - and by
 * then no acting user is in scope. So the spawn path notes the actor here,
 * keyed by agent + tab, and the History and stats handlers look it up.
 *
 * One entry per tab, overwritten by the next spawn: a tab runs one turn at a
 * time, and an entry left behind by a finished turn is harmless because the
 * next spawn on that tab replaces it before anything is recorded for it. A
 * desktop-started turn CLEARS the entry, so a phone's earlier turn is never
 * credited to a later one typed at the keyboard.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.noteTurnActor = noteTurnActor;
exports.resolveTurnActor = resolveTurnActor;
exports.forgetAgentActors = forgetAgentActors;
exports.resetTurnActors = resetTurnActors;
const actors = new Map();
function key(agentId, tabId) {
    return `${agentId}:${tabId ?? ''}`;
}
/** Record (or clear, when `user` is undefined) who started the turn on this tab. */
function noteTurnActor(agentId, tabId, user) {
    const k = key(agentId, tabId);
    if (user)
        actors.set(k, user);
    else
        actors.delete(k);
}
/** Who started the most recent turn on this tab, or `undefined` for the desktop. */
function resolveTurnActor(agentId, tabId) {
    return actors.get(key(agentId, tabId));
}
/** Forget every actor for an agent (agent closed). */
function forgetAgentActors(agentId) {
    for (const k of actors.keys()) {
        if (k.startsWith(`${agentId}:`))
            actors.delete(k);
    }
}
/** Test seam. */
function resetTurnActors() {
    actors.clear();
}
