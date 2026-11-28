"use strict";
/**
 * Trigger source for `github.pull_request`, `github.issue`, and `github.label`
 * subscriptions.
 *
 * Thin wrapper around `createCueGitHubPoller` that adapts its callback shape
 * to the {@link CueTriggerSource} interface and routes events through the
 * centralized `passesFilter` helper before emitting.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCueGitHubPollerTriggerSource = createCueGitHubPollerTriggerSource;
const cue_active_state_1 = require("../cue-active-state");
const cue_github_poller_1 = require("../cue-github-poller");
const cue_susfactor_1 = require("../cue-susfactor");
const cue_types_1 = require("../cue-types");
const cue_trigger_filter_1 = require("./cue-trigger-filter");
const DEFAULT_GITHUB_POLL_MINUTES = 5;
function createCueGitHubPollerTriggerSource(ctx) {
    const eventType = ctx.subscription.event;
    if (eventType !== 'github.pull_request' &&
        eventType !== 'github.issue' &&
        eventType !== 'github.label') {
        return null;
    }
    if (!ctx.subscription.repo) {
        return null;
    }
    let cleanup = null;
    let pollNowFn = null;
    return {
        start() {
            if (cleanup)
                return; // idempotent
            cleanup = (0, cue_github_poller_1.createCueGitHubPoller)({
                eventType,
                repo: ctx.subscription.repo,
                pollMinutes: ctx.subscription.poll_minutes ?? DEFAULT_GITHUB_POLL_MINUTES,
                projectRoot: ctx.session.projectRoot,
                triggerName: ctx.subscription.name,
                subscriptionId: `${ctx.session.id}:${ctx.subscription.name}`,
                ghState: ctx.subscription.gh_state,
                labelTarget: ctx.subscription.gh_label_target,
                watchLabels: ctx.subscription.gh_labels,
                retriggerOnComments: ctx.subscription.retrigger_on_comments === true,
                maxNotifications: ctx.subscription.max_notifications,
                onLog: (level, message) => ctx.onLog(level, message),
                isActive: cue_active_state_1.isCueActive,
                onEvent: (event) => {
                    if (!ctx.enabled())
                        return;
                    if (!(0, cue_trigger_filter_1.passesFilter)(ctx.subscription, event, ctx.onLog))
                        return;
                    // SusFactor is the only async gate in this path, and the poller
                    // ignores onEvent's return value, so the emit is deferred into
                    // the promise rather than made to block the poll loop. The
                    // guard never rejects and fails open, so a 0DIN outage degrades
                    // to today's behaviour instead of stalling the subscription.
                    const settings = ctx.registry.get(ctx.session.id)?.config.settings;
                    void (0, cue_susfactor_1.guardGitHubEvent)({
                        event,
                        sessionId: ctx.session.id,
                        subscriptionId: `${ctx.session.id}:${ctx.subscription.name}`,
                        subscriptionName: ctx.subscription.name,
                        enabled: settings?.susfactor_enabled !== false,
                        threshold: settings?.susfactor_threshold ?? cue_types_1.DEFAULT_CUE_SETTINGS.susfactor_threshold ?? 0.95,
                        onLog: (level, message) => ctx.onLog(level, message),
                    }).then((allowed) => {
                        if (!allowed)
                            return;
                        ctx.onLog('cue', `[CUE] "${ctx.subscription.name}" triggered (${eventType})`);
                        ctx.emit(event);
                    });
                },
                onReady: (handle) => {
                    pollNowFn = handle.pollNow;
                },
            });
        },
        stop() {
            if (cleanup) {
                cleanup();
                cleanup = null;
            }
            pollNowFn = null;
        },
        nextTriggerAt() {
            // GitHub pollers fire whenever a matching PR/issue appears upstream -
            // no predictable next-fire time.
            return null;
        },
        pollNow() {
            pollNowFn?.();
        },
    };
}
