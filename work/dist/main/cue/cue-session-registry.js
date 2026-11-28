"use strict";
/**
 * Cue Session Registry - single owner of per-session Cue runtime state.
 *
 * Holds `Map<sessionId, SessionState>` plus the dedup key sets that previously
 * lived on CueEngine and were mutated by three different files. All mutations
 * to dedup state must go through registry methods so the policy lives in one
 * place.
 *
 * Public surface:
 * - register / unregister / get / has / values / size - session lifecycle
 * - markScheduledFired / evictStaleScheduledKeys / clearScheduledForSession
 *   - `time.scheduled` dedup (one fire per `(session, sub, HH:MM)`)
 * - markStartupFired / clearStartupForSession / clearAllStartupKeys
 *   - `app.startup` dedup (one fire per `(session, sub)` per engine cycle).
 *   `markStartupFired` returns true on first fire within the current cycle,
 *   false if already fired. `engine.stop()` calls `clearAllStartupKeys()` to
 *   reset the dedup set so that the next `start('system-boot')` re-fires
 *   startup subscriptions for all sessions.
 * - clear - drops all sessions and `time.scheduled` dedup state; `app.startup`
 *   keys are NOT cleared by `clear()` (they remain valid within the current
 *   engine cycle). To reset startup keys, call `clearAllStartupKeys()` or
 *   use `engine.stop()`, which does so automatically.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCueSessionRegistry = createCueSessionRegistry;
function createCueSessionRegistry() {
    const sessions = new Map();
    const scheduledFiredKeys = new Set();
    const startupFiredKeys = new Set();
    const onceFiredKeys = new Set();
    function scheduledKey(sessionId, subName, time) {
        return `${sessionId}:${subName}:${time}`;
    }
    function startupKey(sessionId, subName) {
        return `${sessionId}:${subName}`;
    }
    function onceKey(sessionId, subName, fireAt) {
        return `${sessionId}:${subName}:${fireAt}`;
    }
    return {
        register(sessionId, state) {
            sessions.set(sessionId, state);
        },
        unregister(sessionId) {
            sessions.delete(sessionId);
        },
        get(sessionId) {
            return sessions.get(sessionId);
        },
        has(sessionId) {
            return sessions.has(sessionId);
        },
        snapshot() {
            return new Map(sessions);
        },
        size() {
            return sessions.size;
        },
        markScheduledFired(sessionId, subName, time) {
            const key = scheduledKey(sessionId, subName, time);
            if (scheduledFiredKeys.has(key))
                return false;
            scheduledFiredKeys.add(key);
            return true;
        },
        evictStaleScheduledKeys(sessionId, subName, currentTime) {
            const prefix = `${sessionId}:${subName}:`;
            const currentKey = scheduledKey(sessionId, subName, currentTime);
            for (const key of scheduledFiredKeys) {
                if (key.startsWith(prefix) && key !== currentKey) {
                    scheduledFiredKeys.delete(key);
                }
            }
        },
        clearScheduledForSession(sessionId) {
            const prefix = `${sessionId}:`;
            for (const key of scheduledFiredKeys) {
                if (key.startsWith(prefix)) {
                    scheduledFiredKeys.delete(key);
                }
            }
        },
        markStartupFired(sessionId, subName) {
            const key = startupKey(sessionId, subName);
            if (startupFiredKeys.has(key))
                return false;
            startupFiredKeys.add(key);
            return true;
        },
        clearStartupForSession(sessionId) {
            const prefix = `${sessionId}:`;
            for (const key of startupFiredKeys) {
                if (key.startsWith(prefix)) {
                    startupFiredKeys.delete(key);
                }
            }
        },
        clearAllStartupKeys() {
            startupFiredKeys.clear();
        },
        markOnceFired(sessionId, subName, fireAt) {
            const key = onceKey(sessionId, subName, fireAt);
            if (onceFiredKeys.has(key))
                return false;
            onceFiredKeys.add(key);
            return true;
        },
        clear() {
            sessions.clear();
            scheduledFiredKeys.clear();
        },
        sweepStaleScheduledKeys(currentTime) {
            // Keys have format: ${sessionId}:${subName}:HH:MM
            // The time is always the trailing ":HH:MM" suffix (e.g. ":09:30").
            const suffix = `:${currentTime}`;
            let evicted = 0;
            for (const key of scheduledFiredKeys) {
                if (!key.endsWith(suffix)) {
                    scheduledFiredKeys.delete(key);
                    evicted++;
                }
            }
            return evicted;
        },
    };
}
