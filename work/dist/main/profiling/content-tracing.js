"use strict";
/**
 * Recording state machine around Electron's `contentTracing`, plus the buffer
 * watchdog that decides when a recording has to end.
 *
 * contentTracing is a process-global singleton: only one recording can be in
 * flight across the whole app at a time. This module owns that single bit of
 * state so the IPC layer and the renderer always agree on whether profiling is
 * active. Nothing here runs while profiling is off, so the feature has no
 * steady-state cost.
 *
 * ## The buffer watchdog
 *
 * Chromium records into a fixed per-process ring of `TRACE_BUFFER_SIZE_KB`.
 * When it fills, events are dropped, and NOTHING in the app or the resulting
 * file says so - the trace simply covers less time than the recording ran for,
 * and every question asked of it is silently answered from a fragment.
 *
 * That is not hypothetical. Two field captures (Sep 2026) retained 22% and 43%
 * of their recordings. The guidance at the time was "keep captures short",
 * which asks a person to estimate trace-buffer pressure by looking at an app
 * window. Nobody can do that.
 *
 * So the buffer is polled while recording. Usage is reported live (the UI shows
 * it), and at {@link BUFFER_STOP_THRESHOLD} the watchdog calls the registered
 * auto-stop handler, which drives the same stop-and-save flow the user's own
 * "End Performance Profiling" does. The recording ends while its data is still
 * complete, instead of degrading into a fragment nobody knows to distrust.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.BUFFER_EXHAUSTED_THRESHOLD = exports.BUFFER_POLL_INTERVAL_MS = exports.BUFFER_STOP_THRESHOLD = void 0;
exports.setProfilingAutoStopHandler = setProfilingAutoStopHandler;
exports.isProfiling = isProfiling;
exports.getProfilingStatus = getProfilingStatus;
exports.startProfiling = startProfiling;
exports.stopProfiling = stopProfiling;
const electron_1 = require("electron");
const logger_1 = require("../utils/logger");
const categories_1 = require("./categories");
const LOG_CONTEXT = '[Profiling]';
/**
 * Fraction of the trace buffer at which a recording is stopped.
 *
 * Headroom matters more than squeezing out the last few percent: between two
 * polls a busy renderer can add tens of megabytes, and everything past 1.0 is
 * lost rather than merely unrecorded. Ending at 85% costs a few seconds of
 * window and guarantees the window is whole.
 */
exports.BUFFER_STOP_THRESHOLD = 0.85;
/** How often buffer usage is sampled while recording. */
exports.BUFFER_POLL_INTERVAL_MS = 1000;
/**
 * Peak usage above which events were probably dropped.
 *
 * Deliberately far above {@link BUFFER_STOP_THRESHOLD}. A recording the
 * watchdog stopped on purpose peaks just past 85% and is COMPLETE - that is the
 * whole point of stopping there. Only a buffer that got close to actually full
 * (because usage jumped between two one-second polls, or because nothing was
 * watching) indicates loss.
 *
 * The first watchdog-stopped capture (Sep 18 2026) peaked at 87.6%, covered
 * 100% of its 53s recording, and still labelled itself INCOMPLETE - because
 * this used to be the stop threshold, which every successful auto-stop crosses
 * by definition. A flag that is always true says nothing.
 */
exports.BUFFER_EXHAUSTED_THRESHOLD = 0.98;
let recording = null;
/**
 * Called when the buffer watchdog decides the recording must end now.
 *
 * The handler is expected to drive the normal stop-and-save flow rather than
 * stopping the recording itself, so an automatic stop and a user-initiated one
 * take byte-identical paths - including the save dialog, the progress modal,
 * and the bundling. Registered once by the IPC layer.
 */
let autoStopHandler = null;
/** Register the auto-stop handler. Passing null clears it. */
function setProfilingAutoStopHandler(handler) {
    autoStopHandler = handler;
}
function isProfiling() {
    return recording !== null;
}
function getProfilingStatus() {
    if (!recording) {
        return {
            active: false,
            startedAt: 0,
            elapsedMs: 0,
            categories: [],
            bufferPercent: 0,
            peakBufferPercent: 0,
            bufferSizeKb: categories_1.TRACE_BUFFER_SIZE_KB,
            autoStopRequested: false,
        };
    }
    return {
        active: true,
        startedAt: recording.startedAt,
        elapsedMs: Date.now() - recording.startedAt,
        categories: recording.categories,
        bufferPercent: recording.bufferPercent,
        peakBufferPercent: recording.peakBufferPercent,
        bufferSizeKb: categories_1.TRACE_BUFFER_SIZE_KB,
        autoStopRequested: recording.autoStopRequested,
    };
}
/**
 * Sample buffer usage once and trip the watchdog if the recording is close to
 * losing data.
 *
 * Failures are swallowed deliberately. A usage probe that throws (the tracing
 * service went away, the API is unavailable on this platform) must not kill the
 * recording it is only supposed to be observing - it just means the capture
 * runs unsupervised, which is exactly where this feature started.
 */
async function sampleBuffer() {
    if (!recording)
        return;
    let percentage;
    try {
        const usage = await electron_1.contentTracing.getTraceBufferUsage();
        percentage = usage?.percentage ?? 0;
    }
    catch (err) {
        logger_1.logger.warn(`${LOG_CONTEXT} getTraceBufferUsage failed; capture is unsupervised`, undefined, {
            error: err instanceof Error ? err.message : String(err),
        });
        return;
    }
    // The recording may have been stopped while the probe was in flight.
    if (!recording)
        return;
    recording.bufferPercent = percentage;
    if (percentage > recording.peakBufferPercent) {
        recording.peakBufferPercent = percentage;
    }
    if (percentage < exports.BUFFER_STOP_THRESHOLD || recording.autoStopRequested)
        return;
    recording.autoStopRequested = true;
    const elapsedMs = Date.now() - recording.startedAt;
    logger_1.logger.info(`${LOG_CONTEXT} Trace buffer at ${(percentage * 100).toFixed(0)}% after ${elapsedMs}ms; ` +
        `requesting auto-stop to keep the capture complete`);
    if (recording.origin === 'cli') {
        // Nothing to do but flag it. The CLI owns its own output path and its own
        // stop call; taking the recording out from under it would be worse than a
        // truncated trace, because the bundle would land somewhere it never looks.
        logger_1.logger.info(`${LOG_CONTEXT} CLI-owned capture: flagged autoStopRequested, waiting for the caller to stop`);
        return;
    }
    if (!autoStopHandler) {
        logger_1.logger.warn(`${LOG_CONTEXT} No auto-stop handler registered; the buffer will overflow and ` +
            `the capture will be truncated`);
        return;
    }
    try {
        autoStopHandler('buffer-full');
    }
    catch (err) {
        logger_1.logger.error(`${LOG_CONTEXT} auto-stop handler threw`, undefined, err);
    }
}
function startBufferWatchdog() {
    if (!recording || recording.pollTimer)
        return;
    const timer = setInterval(() => {
        void sampleBuffer();
    }, exports.BUFFER_POLL_INTERVAL_MS);
    // Never hold the process open for a profiling poll.
    timer.unref?.();
    recording.pollTimer = timer;
}
function stopBufferWatchdog(state) {
    if (state.pollTimer) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
    }
}
/**
 * Begin a recording. Returns the resulting status. No-ops (returns the existing
 * active status) if a recording is already in flight, so a double "Start" can
 * never desync the singleton.
 */
async function startProfiling(categories = categories_1.DEFAULT_TRACE_CATEGORIES, origin = 'desktop') {
    if (recording) {
        logger_1.logger.warn(`${LOG_CONTEXT} startProfiling called while already recording; ignoring`);
        return getProfilingStatus();
    }
    await electron_1.contentTracing.startRecording((0, categories_1.buildTraceConfig)(categories));
    recording = {
        startedAt: Date.now(),
        origin,
        categories,
        bufferPercent: 0,
        peakBufferPercent: 0,
        autoStopRequested: false,
        pollTimer: null,
    };
    startBufferWatchdog();
    logger_1.logger.info(`${LOG_CONTEXT} Recording started (${categories.length} categories, origin ${origin})`);
    return getProfilingStatus();
}
/**
 * Stop the active recording and flush it to `outputPath`.
 *
 * The returned {@link StopProfilingOutcome} carries what the capture knows
 * about its own completeness. That travels into the bundle's metadata so a
 * trace can state whether it is whole, rather than leaving a reader to infer it
 * from a covered-window calculation that only ever produced a suspicion.
 *
 * Throws if nothing was recording so callers do not silently produce an empty
 * trace.
 */
async function stopProfiling(outputPath) {
    if (!recording) {
        throw new Error('No active profiling recording to stop');
    }
    const state = recording;
    const durationMs = Date.now() - state.startedAt;
    // Clear state before awaiting so a failure can't leave us wedged "recording",
    // and stop the watchdog so it cannot fire against a dead recording.
    stopBufferWatchdog(state);
    recording = null;
    try {
        await electron_1.contentTracing.stopRecording(outputPath);
    }
    catch (err) {
        logger_1.logger.error(`${LOG_CONTEXT} stopRecording failed`, undefined, err);
        throw err;
    }
    const outcome = {
        durationMs,
        categories: state.categories,
        peakBufferPercent: state.peakBufferPercent,
        autoStopped: state.autoStopRequested,
        // Only a near-full buffer means loss. Crossing the STOP threshold is the
        // watchdog succeeding, not failing. Usage is sampled once a second, so
        // this cannot be certain either way - the analyzer corroborates it by
        // comparing the trace's covered window against the recording duration,
        // which is the one measurement that can actually see dropped events.
        bufferExhausted: state.peakBufferPercent >= exports.BUFFER_EXHAUSTED_THRESHOLD,
    };
    logger_1.logger.info(`${LOG_CONTEXT} Recording stopped after ${durationMs}ms ` +
        `(peak buffer ${(state.peakBufferPercent * 100).toFixed(0)}%` +
        `${state.autoStopRequested ? ', auto-stopped' : ''}) -> ${outputPath}`);
    return outcome;
}
