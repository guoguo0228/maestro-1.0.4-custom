"use strict";
/**
 * Factory that maps a Cue event type to its trigger source implementation.
 *
 * Replaces the imperative if/else ladder that previously lived in
 * `cue-session-runtime-service.ts:131-146`. The runtime now iterates a
 * subscription list, calls `createTriggerSource(eventType, ctx)`, and pushes
 * the returned source onto the session's `triggerSources` array - no more
 * per-event-type setup functions.
 *
 * Returns `null` when:
 *  - the event type has no corresponding source (e.g. `agent.completed`,
 *    `app.startup` - those are handled directly by the runtime, not via a
 *    timer/watcher)
 *  - the subscription is missing required fields (e.g. `time.heartbeat`
 *    without `interval_minutes`, `file.changed` without `watch`)
 *
 * The runtime treats `null` as "no source needed" and continues silently.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createTriggerSource = createTriggerSource;
const cue_file_watcher_trigger_source_1 = require("./cue-file-watcher-trigger-source");
const cue_github_poller_trigger_source_1 = require("./cue-github-poller-trigger-source");
const cue_heartbeat_trigger_source_1 = require("./cue-heartbeat-trigger-source");
const cue_once_trigger_source_1 = require("./cue-once-trigger-source");
const cue_scheduled_trigger_source_1 = require("./cue-scheduled-trigger-source");
const cue_task_scanner_trigger_source_1 = require("./cue-task-scanner-trigger-source");
const cue_webhook_trigger_source_1 = require("./cue-webhook-trigger-source");
function createTriggerSource(eventType, ctx) {
    switch (eventType) {
        case 'time.heartbeat':
            return (0, cue_heartbeat_trigger_source_1.createCueHeartbeatTriggerSource)(ctx);
        case 'time.scheduled':
            return (0, cue_scheduled_trigger_source_1.createCueScheduledTriggerSource)(ctx);
        case 'time.once':
            return (0, cue_once_trigger_source_1.createCueOnceTriggerSource)(ctx);
        case 'file.changed':
            return (0, cue_file_watcher_trigger_source_1.createCueFileWatcherTriggerSource)(ctx);
        case 'task.pending':
            return (0, cue_task_scanner_trigger_source_1.createCueTaskScannerTriggerSource)(ctx);
        case 'github.pull_request':
        case 'github.issue':
        case 'github.label':
            return (0, cue_github_poller_trigger_source_1.createCueGitHubPollerTriggerSource)(ctx);
        case 'webhook.received':
            return (0, cue_webhook_trigger_source_1.createCueWebhookTriggerSource)(ctx);
        case 'agent.completed':
        case 'app.startup':
        case 'cli.trigger':
            // These are not timer/watcher-driven - the runtime handles them
            // directly via the completion service / startup loop / CLI command.
            return null;
        default: {
            const unsupported = eventType;
            console.warn(`[CUE] createTriggerSource: unsupported event type "${unsupported}"`);
            return null;
        }
    }
}
