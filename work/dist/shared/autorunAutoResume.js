"use strict";
/**
 * Auto Run auto-resume policy: how long to wait before retrying a paused run,
 * and how many times to try before handing it back to the user.
 *
 * ## Why this exists alongside the two resume paths that came first
 *
 * An Auto Run that hits an agent error parks on its error-resolution promise
 * and waits for a human to click Resume. Two mechanisms already un-park it
 * automatically, and BOTH are conditional on what went wrong:
 *
 * - **Agent Resilience** (`retryStore` + `classifyRetryableError`) takes over
 *   only when the message classifies as an upstream availability blip or a
 *   quota wall, and then backs off on its own schedule.
 * - **Auto-Resume on Limit** (`useAutoResumeCoordinator`) takes over only for
 *   limit-paused sessions, probing the provider on an hour-scale interval.
 *
 * Everything else - the ordinary mid-run failure that just needs another go -
 * falls through both and sits there until someone notices. This policy is the
 * blanket fallback for that case: wait a fixed few minutes, resume, and give up
 * after a handful of tries rather than hammering a run that is genuinely stuck.
 *
 * It is deliberately NOT a third `RetryStrategy`. Agent Resilience's strategies
 * carry provider-outage meaning all the way into the transcript card's copy
 * ("waiting for your quota to reset"), the Resilience dashboard, and the
 * `resilience_events` table. A task that failed for an unclassified reason is
 * not an outage, and filing it as one would put a wrong sentence in front of
 * the user and wrong rows in their stats.
 *
 * Pure and dependency-free so the renderer coordinator, the run-config modal,
 * and the tests all agree on one set of bounds.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.AUTO_RESUME_MAX_ATTEMPTS = exports.AUTO_RESUME_MIN_ATTEMPTS = exports.AUTO_RESUME_MAX_MINUTES = exports.AUTO_RESUME_MIN_MINUTES = exports.AUTO_RESUME_DEFAULT_MAX_ATTEMPTS = exports.AUTO_RESUME_DEFAULT_MINUTES = void 0;
exports.autoResumeEnabled = autoResumeEnabled;
exports.clampAutoResumeMinutes = clampAutoResumeMinutes;
exports.clampMaxAutoResumes = clampMaxAutoResumes;
exports.resolveAutoResumePolicy = resolveAutoResumePolicy;
/** Minutes to wait before the first (and every) automatic resume attempt. */
exports.AUTO_RESUME_DEFAULT_MINUTES = 5;
/** Automatic resumes allowed per run before the user has to step in. */
exports.AUTO_RESUME_DEFAULT_MAX_ATTEMPTS = 5;
/** A wait shorter than this re-fires into the same failure before it clears. */
exports.AUTO_RESUME_MIN_MINUTES = 1;
/** Four hours. Past this the user is not waiting on a retry, they are away. */
exports.AUTO_RESUME_MAX_MINUTES = 240;
/** At least one attempt, or the feature is just an off switch with extra steps. */
exports.AUTO_RESUME_MIN_ATTEMPTS = 1;
/** Generous ceiling: the point is a guard rail, not a second opinion. */
exports.AUTO_RESUME_MAX_ATTEMPTS = 50;
/** True unless the run explicitly opted out. See `autoResumeOnError` above. */
function autoResumeEnabled(value) {
    return value !== false;
}
function clampInt(value, min, max, fallback) {
    const n = typeof value === 'number' ? Math.round(value) : NaN;
    if (!Number.isFinite(n))
        return fallback;
    return Math.min(max, Math.max(min, n));
}
/** Clamp a minutes input, falling back to the default for junk or absence. */
function clampAutoResumeMinutes(value) {
    return clampInt(value, exports.AUTO_RESUME_MIN_MINUTES, exports.AUTO_RESUME_MAX_MINUTES, exports.AUTO_RESUME_DEFAULT_MINUTES);
}
/** Clamp an attempt-ceiling input, falling back to the default. */
function clampMaxAutoResumes(value) {
    return clampInt(value, exports.AUTO_RESUME_MIN_ATTEMPTS, exports.AUTO_RESUME_MAX_ATTEMPTS, exports.AUTO_RESUME_DEFAULT_MAX_ATTEMPTS);
}
/**
 * The policy a run should use, or `null` when it opted out.
 *
 * Clamping happens here rather than at the input so a config that arrives from
 * the CLI, a saved playbook, or a remote client cannot schedule a 10ms resume
 * loop; the modal's own inputs are bounded too, but they are not the only door.
 */
function resolveAutoResumePolicy(config) {
    if (!autoResumeEnabled(config?.autoResumeOnError))
        return null;
    return {
        delayMs: clampAutoResumeMinutes(config?.autoResumeAfterMin) * 60000,
        maxAttempts: clampMaxAutoResumes(config?.maxAutoResumes),
    };
}
