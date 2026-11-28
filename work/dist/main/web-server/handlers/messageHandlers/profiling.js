"use strict";
/**
 * Profiling domain WebSocket message handlers.
 *
 * Extracted from WebSocketMessageHandler.ts. Handles: profiling_start,
 * profiling_status, profiling_stop.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleProfilingStart = handleProfilingStart;
exports.handleProfilingStatus = handleProfilingStatus;
exports.handleProfilingStop = handleProfilingStop;
const path_1 = __importDefault(require("path"));
const promises_1 = __importDefault(require("fs/promises"));
const electron_1 = require("electron");
const logger_1 = require("../../../utils/logger");
const profiling_1 = require("../../../profiling");
/**
 * Handle profiling_start - begin a Chromium contentTracing capture.
 *
 * contentTracing is an Electron main-process API, so the CLI (a plain bundle
 * with no Electron) cannot drive it directly - it routes through here. Mirrors
 * the desktop debug:startProfiling handler but with no renderer/dialog coupling
 * so it works headlessly for external instrumentation loops.
 */
async function handleProfilingStart(ctx, client, message) {
    try {
        // 'cli' origin: the buffer watchdog must NOT end this recording through
        // the desktop UI. That flow raises a save dialog and writes wherever the
        // user picks, which would hijack an unattended capture loop and put the
        // bundle somewhere the caller never looks. A CLI capture sees
        // `autoStopRequested` in `profiling status` and stops itself.
        const status = await (0, profiling_1.startProfiling)(undefined, 'cli');
        ctx.send(client, {
            type: 'profiling_start_result',
            success: true,
            active: status.active,
            startedAt: status.startedAt,
            categories: status.categories,
            bufferSizeKb: status.bufferSizeKb,
            requestId: message.requestId,
        });
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        ctx.send(client, {
            type: 'profiling_start_result',
            success: false,
            error: `Failed to start profiling: ${errMsg}`,
            requestId: message.requestId,
        });
    }
}
/**
 * Handle profiling_status - report whether a capture is in flight.
 */
function handleProfilingStatus(ctx, client, message) {
    const status = (0, profiling_1.getProfilingStatus)();
    ctx.send(client, {
        type: 'profiling_status_result',
        success: true,
        active: status.active,
        startedAt: status.startedAt,
        elapsedMs: status.elapsedMs,
        categories: status.categories,
        // Buffer pressure, and whether the watchdog has already decided this
        // recording should end. A scripted capture loop polls this to decide when
        // to stop; without it the loop can only guess a duration, which is how
        // truncated bundles got analyzed as if they were whole.
        bufferPercent: status.bufferPercent,
        peakBufferPercent: status.peakBufferPercent,
        bufferSizeKb: status.bufferSizeKb,
        autoStopRequested: status.autoStopRequested,
        requestId: message.requestId,
    });
}
/**
 * Handle profiling_stop - stop the capture and write the bundle to `outputPath`.
 *
 * Unlike the desktop flow (which prompts for a save location), the CLI supplies
 * an absolute output path so external scripts can capture -> analyze -> loop
 * unattended. The trace is flushed to a temp file first (ending the recording
 * overhead immediately), then compressed into the .zip bundle at `outputPath`.
 */
async function handleProfilingStop(ctx, client, message) {
    const sendResult = (success, extra) => {
        ctx.send(client, {
            type: 'profiling_stop_result',
            success,
            ...extra,
            requestId: message.requestId,
        });
    };
    const outputPath = typeof message.outputPath === 'string' ? message.outputPath : '';
    if (!outputPath) {
        sendResult(false, { error: 'Missing outputPath' });
        return;
    }
    // The CLI resolves to an absolute path (it knows the user's cwd); the app's
    // cwd is unrelated, so reject relative paths rather than guess.
    if (!path_1.default.isAbsolute(outputPath)) {
        sendResult(false, { error: `outputPath must be absolute, got: ${outputPath}` });
        return;
    }
    if (!(0, profiling_1.getProfilingStatus)().active) {
        sendResult(false, { error: 'No active profiling recording to stop' });
        return;
    }
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const tracePath = path_1.default.join(electron_1.app.getPath('temp'), `maestro-trace-${timestamp}.json`);
    try {
        const outcome = await (0, profiling_1.stopProfiling)(tracePath);
        const { durationMs } = outcome;
        // Ensure the destination directory exists so callers can point at a fresh
        // output dir per loop iteration without pre-creating it.
        await promises_1.default.mkdir(path_1.default.dirname(outputPath), { recursive: true });
        const finalized = await (0, profiling_1.finalizeCapture)(tracePath, outputPath, outcome);
        logger_1.logger.info(`[Profiling] CLI capture saved: ${finalized.path} (${durationMs}ms trace)`);
        // An unattended capture -> analyze loop has nobody watching a modal, so
        // completeness travels in the result. A caller that keeps analyzing
        // truncated bundles without knowing it is the failure mode this whole
        // change exists to end.
        sendResult(true, {
            path: finalized.path,
            bundleSizeBytes: finalized.bundleSizeBytes,
            traceSizeBytes: finalized.traceSizeBytes,
            durationMs,
            peakBufferPercent: outcome.peakBufferPercent,
            autoStopped: outcome.autoStopped,
            bufferExhausted: outcome.bufferExhausted,
        });
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        sendResult(false, { error: `Failed to save profile: ${errMsg}` });
    }
    finally {
        await promises_1.default.rm(tracePath, { force: true }).catch(() => { });
    }
}
