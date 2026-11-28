"use strict";
/**
 * Shared contract for in-app feedback (GitHub issues filed via `gh`).
 *
 * Three callers speak it: the desktop Feedback modal (over IPC), the preload
 * bridge, and `maestro-cli feedback` (over the WS bridge). The limits live here
 * so the CLI refuses exactly what the modal refuses, instead of letting the
 * main process reject a payload the caller already spent an upload on.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GH_LOGIN_ARGS = exports.MAX_FEEDBACK_FIELD_LENGTH = exports.MAX_FEEDBACK_SUMMARY_LENGTH = exports.MAX_FEEDBACK_ATTACHMENT_BYTES = exports.MAX_FEEDBACK_ATTACHMENTS = exports.FEEDBACK_CATEGORY_ALIASES = exports.FEEDBACK_CATEGORIES = void 0;
exports.isFeedbackCategory = isFeedbackCategory;
exports.resolveFeedbackCategory = resolveFeedbackCategory;
exports.feedbackReportFingerprint = feedbackReportFingerprint;
exports.FEEDBACK_CATEGORIES = [
    'bug_report',
    'feature_request',
    'improvement',
    'general_feedback',
];
/** Short spellings the CLI accepts for `--category`. */
exports.FEEDBACK_CATEGORY_ALIASES = {
    bug: 'bug_report',
    feature: 'feature_request',
    improvement: 'improvement',
    general: 'general_feedback',
};
function isFeedbackCategory(value) {
    return typeof value === 'string' && exports.FEEDBACK_CATEGORIES.includes(value);
}
/** Resolve a full category id or a short alias; `null` when neither matches. */
function resolveFeedbackCategory(value) {
    const needle = value.trim().toLowerCase();
    if (isFeedbackCategory(needle))
        return needle;
    return exports.FEEDBACK_CATEGORY_ALIASES[needle] ?? null;
}
/** Screenshot limits enforced by the modal's drop zone and the CLI's `--attach`. */
exports.MAX_FEEDBACK_ATTACHMENTS = 5;
exports.MAX_FEEDBACK_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** Field limits enforced by the main process before anything is filed. */
exports.MAX_FEEDBACK_SUMMARY_LENGTH = 120;
exports.MAX_FEEDBACK_FIELD_LENGTH = 5000;
/**
 * Arguments for signing the GitHub CLI in. The device-code web flow needs no
 * typed password or token, so it works the same from the embedded terminal,
 * a plain terminal, or an agent's non-interactive shell; the host and protocol
 * flags skip the two questions gh would otherwise ask first.
 */
exports.GH_LOGIN_ARGS = [
    'auth',
    'login',
    '--hostname',
    'github.com',
    '--git-protocol',
    'https',
    '--web',
];
/**
 * Canonical identity of a structured report.
 *
 * Used to refuse a report that changed after the user reviewed it, and to
 * refuse filing the same report twice. Normalizes line endings and surrounding
 * whitespace per field so the renderer and the main process agree on the same
 * report, and scopes the identity to what the user wrote: text, attachment
 * names, and the support-package choice. Temp paths (the performance trace) are
 * deliberately excluded because they change on every capture.
 */
function feedbackReportFingerprint(input) {
    const field = (value) => (value ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    return [
        input.category,
        field(input.summary),
        field(input.expectedBehavior),
        field(input.actualBehavior),
        field(input.reproductionSteps),
        field(input.additionalContext),
        input.includeDebugPackage ? 'debug-package' : '',
        (input.attachments ?? []).map((attachment) => field(attachment.name)).join('\u0000'),
    ].join('\u0001');
}
