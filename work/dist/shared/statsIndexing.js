"use strict";
/**
 * Stats indexing: the long transcript scans behind the usage caches, reported
 * so a surface can show how far along they are.
 *
 * A scan has two causes and the user is told which one is running:
 *  - `upgrade`: a cache version bump. The DERIVATION changed (a counting fix),
 *    which no mtime/size fingerprint can see, so every live transcript is read
 *    again once. On a machine with gigabytes of history this is the slow one.
 *  - `index`: nothing was cached yet (a fresh install, a new account dir).
 *
 * The main process owns the state (`src/main/stats/stats-indexing.ts`); the
 * renderer and the CLI only read it. Pure and import-free so the desktop
 * modal, the web-desktop mirror and `maestro-cli stats-indexing` share the
 * same arithmetic and cannot disagree about what "done" means.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.STATS_INDEXING_ETA_MIN_ELAPSED_MS = exports.STATS_INDEXING_ETA_MIN_FRACTION = exports.STATS_INDEXING_VISIBLE_MIN_REMAINING_MS = exports.STATS_INDEXING_VISIBLE_AFTER_MS = exports.STATS_INDEXING_VISIBLE_MIN_FILES = exports.EMPTY_STATS_INDEXING_STATE = void 0;
exports.visibleIndexingJobs = visibleIndexingJobs;
exports.indexingJobFraction = indexingJobFraction;
exports.shouldSurfaceIndexingJob = shouldSurfaceIndexingJob;
exports.summarizeStatsIndexing = summarizeStatsIndexing;
exports.estimateRemainingMs = estimateRemainingMs;
exports.statsIndexingTitle = statsIndexingTitle;
exports.statsIndexingExplanation = statsIndexingExplanation;
exports.EMPTY_STATS_INDEXING_STATE = { jobs: [] };
/**
 * Files a job must cover before it is worth showing. Opening a dashboard
 * routinely parses a handful of new transcripts in well under a second, and a
 * modal that flashes for that is noise, not information.
 */
exports.STATS_INDEXING_VISIBLE_MIN_FILES = 25;
/**
 * How long a scan runs silently before it may be shown. File count alone is a
 * poor proxy for duration: on a machine with tens of thousands of transcripts
 * and Cue writing new ones all day, nearly every dashboard open finds 25+
 * changed files and still finishes in a few seconds. The progress surface is
 * for the scans that take minutes (a cache upgrade, a first index), so a scan
 * has to prove it is slow before it interrupts anyone.
 */
exports.STATS_INDEXING_VISIBLE_AFTER_MS = 10000;
/**
 * Projected time left a scan must still have, once past the silent window, to
 * be shown. One that is about to finish is left alone rather than opening a
 * modal only to close it a moment later.
 */
exports.STATS_INDEXING_VISIBLE_MIN_REMAINING_MS = 30000;
/** Bytes that must be done before an ETA is offered (the first files skew it). */
exports.STATS_INDEXING_ETA_MIN_FRACTION = 0.05;
/** Milliseconds a scan must have run before an ETA is offered. */
exports.STATS_INDEXING_ETA_MIN_ELAPSED_MS = 3000;
/** Jobs main has surfaced: large and slow enough to report. */
function visibleIndexingJobs(state) {
    return state.jobs.filter((job) => job.surfaced === true);
}
/** 0-1 progress of one job, by bytes when known (file counts lie), else by files. */
function indexingJobFraction(job) {
    if (job.totalBytes > 0)
        return clampFraction(job.doneBytes / job.totalBytes);
    if (job.totalFiles > 0)
        return clampFraction(job.doneFiles / job.totalFiles);
    return 0;
}
/**
 * Whether a running scan has earned the progress surface: enough files, past
 * the silent window, and either still too early to project (under 5% done
 * after ten seconds is itself a slow scan) or projected to need at least
 * {@link STATS_INDEXING_VISIBLE_MIN_REMAINING_MS} more. Main latches the
 * answer onto the job as `surfaced`, so this is asked only until it says yes.
 */
function shouldSurfaceIndexingJob(job, now) {
    if (job.totalFiles < exports.STATS_INDEXING_VISIBLE_MIN_FILES)
        return false;
    const elapsedMs = now - job.startedAt;
    if (elapsedMs < exports.STATS_INDEXING_VISIBLE_AFTER_MS)
        return false;
    const fraction = indexingJobFraction(job);
    if (fraction >= 1)
        return false;
    const etaMs = estimateRemainingMs(fraction, elapsedMs);
    return etaMs === undefined || etaMs >= exports.STATS_INDEXING_VISIBLE_MIN_REMAINING_MS;
}
/**
 * Everything visible, folded into one bar. Returns null when nothing is worth
 * showing, so a caller can gate rendering on the summary alone.
 */
function summarizeStatsIndexing(state, now) {
    const jobs = visibleIndexingJobs(state);
    if (jobs.length === 0)
        return null;
    let doneFiles = 0;
    let totalFiles = 0;
    let doneBytes = 0;
    let totalBytes = 0;
    let startedAt = Number.POSITIVE_INFINITY;
    for (const job of jobs) {
        doneFiles += job.doneFiles;
        totalFiles += job.totalFiles;
        doneBytes += job.doneBytes;
        totalBytes += job.totalBytes;
        startedAt = Math.min(startedAt, job.startedAt);
    }
    const fraction = indexingJobFraction({ doneBytes, totalBytes, doneFiles, totalFiles });
    return {
        reason: jobs.some((job) => job.reason === 'upgrade') ? 'upgrade' : 'index',
        labels: jobs.map((job) => job.label),
        doneFiles,
        totalFiles,
        doneBytes,
        totalBytes,
        fraction,
        etaMs: estimateRemainingMs(fraction, now - startedAt),
    };
}
/** Remaining time at the pace so far, or undefined while it is still warming up. */
function estimateRemainingMs(fraction, elapsedMs) {
    if (fraction < exports.STATS_INDEXING_ETA_MIN_FRACTION)
        return undefined;
    if (elapsedMs < exports.STATS_INDEXING_ETA_MIN_ELAPSED_MS)
        return undefined;
    if (fraction >= 1)
        return 0;
    return (elapsedMs / fraction) * (1 - fraction);
}
function clampFraction(value) {
    if (!Number.isFinite(value))
        return 0;
    return Math.min(1, Math.max(0, value));
}
/** Heading for the progress surface. */
function statsIndexingTitle(reason) {
    return reason === 'upgrade' ? 'Upgrading usage data' : 'Indexing session history';
}
/** One-sentence explanation shown under the heading. */
function statsIndexingExplanation(reason) {
    return reason === 'upgrade'
        ? 'This version counts tokens and cost more accurately, so Maestro is reading your session history once. Progress is kept if you quit.'
        : 'Maestro is reading your session history for the first time. Progress is kept if you quit.';
}
