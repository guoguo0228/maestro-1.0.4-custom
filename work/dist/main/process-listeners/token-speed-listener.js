"use strict";
/**
 * Token speed listener.
 *
 * Writes every model call the process manager timed off a provider's live
 * stream (`'token-speed'`, see `StdoutHandler.recordCallTiming`) into the stats
 * database's hourly token speed table. Honors the stats collection setting like
 * every other stats write, and never lets a database failure reach the
 * process pipeline.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.setupTokenSpeedListener = setupTokenSpeedListener;
const singleton_1 = require("../stats/singleton");
const utils_1 = require("../stats/utils");
const sentry_1 = require("../utils/sentry");
function setupTokenSpeedListener(processManager, settingsStore) {
    processManager.on('token-speed', (_sessionId, agentType, sample) => {
        if (!(0, utils_1.isStatsCollectionEnabled)(settingsStore))
            return;
        const db = (0, singleton_1.getStatsDB)();
        if (!db.isReady())
            return;
        try {
            db.recordTokenSpeedSample(agentType, sample);
        }
        catch (error) {
            // A dropped sample costs one call's speed reading; it must not take
            // the agent's output stream down with it.
            void (0, sentry_1.captureException)(error, { operation: 'recordTokenSpeedSample', agentType });
        }
    });
}
