"use strict";
/**
 * Shared Cue contracts used across main, preload, and renderer.
 *
 * Keep these types runtime-agnostic and free of Node/Electron dependencies.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_CUE_SETTINGS = exports.CUE_GITHUB_LABEL_TARGETS = exports.CUE_GITHUB_STATES = exports.CUE_EVENT_TYPES = exports.CUE_SCHEDULE_DAYS = void 0;
exports.normalizeWebhookPath = normalizeWebhookPath;
/** All valid schedule day values */
exports.CUE_SCHEDULE_DAYS = [
    'mon',
    'tue',
    'wed',
    'thu',
    'fri',
    'sat',
    'sun',
];
/** All valid event type values */
exports.CUE_EVENT_TYPES = [
    'app.startup',
    'time.heartbeat',
    'time.scheduled',
    'time.once',
    'file.changed',
    'agent.completed',
    'github.pull_request',
    'github.issue',
    'github.label',
    'task.pending',
    'cli.trigger',
    'webhook.received',
];
/**
 * Normalize a user-supplied webhook path (or a subscription name used as the
 * fallback) into a URL segment: lowercase, non-alphanumerics collapsed to
 * single hyphens, trimmed. Returns an empty string when nothing usable
 * survives, which the config validator reports as an error.
 *
 * Lives in the shared contract rather than the listener so the validator can
 * check a config without pulling the HTTP server into its import graph.
 */
function normalizeWebhookPath(raw) {
    return raw
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}
/** All valid GitHub state values */
exports.CUE_GITHUB_STATES = ['open', 'closed', 'merged', 'all'];
/** All valid `gh_label_target` values */
exports.CUE_GITHUB_LABEL_TARGETS = ['pr', 'issue', 'both'];
/** Default Cue settings */
exports.DEFAULT_CUE_SETTINGS = {
    timeout_minutes: 30,
    timeout_on_fail: 'break',
    max_concurrent: 1,
    queue_size: 512,
    susfactor_enabled: true,
    susfactor_threshold: 0.95,
};
