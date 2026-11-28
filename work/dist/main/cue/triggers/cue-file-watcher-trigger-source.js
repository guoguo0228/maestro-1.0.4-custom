"use strict";
/**
 * Trigger source for `file.changed` subscriptions.
 *
 * Thin wrapper around `createCueFileWatcher` that adapts its callback shape
 * to the {@link CueTriggerSource} interface and routes events through the
 * centralized `passesFilter` helper before emitting.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCueFileWatcherTriggerSource = createCueFileWatcherTriggerSource;
const cue_active_state_1 = require("../cue-active-state");
const cue_file_watcher_1 = require("../cue-file-watcher");
const cue_trigger_filter_1 = require("./cue-trigger-filter");
const DEFAULT_FILE_DEBOUNCE_MS = 5000;
function createCueFileWatcherTriggerSource(ctx) {
    const watchGlob = ctx.subscription.watch;
    if (!watchGlob)
        return null;
    let cleanup = null;
    return {
        start() {
            if (cleanup)
                return; // idempotent
            cleanup = (0, cue_file_watcher_1.createCueFileWatcher)({
                watchGlob,
                projectRoot: ctx.session.projectRoot,
                debounceMs: DEFAULT_FILE_DEBOUNCE_MS,
                triggerName: ctx.subscription.name,
                onLog: (level, message) => ctx.onLog(level, message),
                isActive: cue_active_state_1.isCueActive,
                onEvent: (event) => {
                    if (!ctx.enabled())
                        return;
                    if (!(0, cue_trigger_filter_1.passesFilter)(ctx.subscription, event, ctx.onLog))
                        return;
                    ctx.onLog('cue', `[CUE] "${ctx.subscription.name}" triggered (file.changed)`);
                    ctx.emit(event);
                },
            });
        },
        stop() {
            if (cleanup) {
                cleanup();
                cleanup = null;
            }
        },
        nextTriggerAt() {
            // File watchers fire on demand - there is no scheduled "next" time.
            return null;
        },
    };
}
