"use strict";
/**
 * In-memory ring buffer of completed Cue run results.
 *
 * Keeps the most recent N results for the activity log view
 * in the Cue Modal dashboard.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCueActivityLog = createCueActivityLog;
const ACTIVITY_LOG_MAX = 1000;
function createCueActivityLog(maxSize = ACTIVITY_LOG_MAX) {
    let log = [];
    return {
        push(result) {
            log.push(result);
            if (log.length > maxSize) {
                log = log.slice(-maxSize);
            }
        },
        seed(results) {
            log = results.length > maxSize ? results.slice(-maxSize) : [...results];
        },
        getAll(limit) {
            if (limit !== undefined) {
                return log.slice(-limit);
            }
            return [...log];
        },
        clear() {
            log = [];
        },
    };
}
