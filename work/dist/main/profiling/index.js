"use strict";
/**
 * Performance profiling: public surface for the IPC layer.
 *
 * The recording state machine lives in content-tracing.ts; here we add the
 * "stop -> bundle" orchestration and re-export everything the IPC handlers need.
 * Trace analysis is deliberately NOT done in-app - it is a development-time
 * activity (see scripts/analyze-perf-trace.mjs and CLAUDE-PERFORMANCE.md).
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TRACE_BUFFER_SIZE_KB = exports.DEFAULT_TRACE_CATEGORIES = exports.BUFFER_STOP_THRESHOLD = exports.setProfilingAutoStopHandler = exports.getProfilingStatus = exports.isProfiling = exports.stopProfiling = exports.startProfiling = void 0;
exports.finalizeCapture = finalizeCapture;
const fs_1 = __importDefault(require("fs"));
const os_1 = __importDefault(require("os"));
const electron_1 = require("electron");
const bundle_1 = require("./bundle");
const categories_1 = require("./categories");
var content_tracing_1 = require("./content-tracing");
Object.defineProperty(exports, "startProfiling", { enumerable: true, get: function () { return content_tracing_1.startProfiling; } });
Object.defineProperty(exports, "stopProfiling", { enumerable: true, get: function () { return content_tracing_1.stopProfiling; } });
Object.defineProperty(exports, "isProfiling", { enumerable: true, get: function () { return content_tracing_1.isProfiling; } });
Object.defineProperty(exports, "getProfilingStatus", { enumerable: true, get: function () { return content_tracing_1.getProfilingStatus; } });
Object.defineProperty(exports, "setProfilingAutoStopHandler", { enumerable: true, get: function () { return content_tracing_1.setProfilingAutoStopHandler; } });
Object.defineProperty(exports, "BUFFER_STOP_THRESHOLD", { enumerable: true, get: function () { return content_tracing_1.BUFFER_STOP_THRESHOLD; } });
var categories_2 = require("./categories");
Object.defineProperty(exports, "DEFAULT_TRACE_CATEGORIES", { enumerable: true, get: function () { return categories_2.DEFAULT_TRACE_CATEGORIES; } });
Object.defineProperty(exports, "TRACE_BUFFER_SIZE_KB", { enumerable: true, get: function () { return categories_2.TRACE_BUFFER_SIZE_KB; } });
function buildMetadata(tracePath, outcome) {
    const mem = process.memoryUsage();
    let traceSizeBytes = 0;
    try {
        traceSizeBytes = fs_1.default.statSync(tracePath).size;
    }
    catch {
        // best-effort
    }
    return {
        capturedAt: new Date().toISOString(),
        appVersion: electron_1.app.getVersion(),
        electronVersion: process.versions.electron ?? 'unknown',
        chromeVersion: process.versions.chrome ?? 'unknown',
        v8Version: process.versions.v8 ?? 'unknown',
        platform: process.platform,
        arch: process.arch,
        cpuModel: os_1.default.cpus()[0]?.model ?? 'unknown',
        cpuCount: os_1.default.cpus().length,
        totalMemBytes: os_1.default.totalmem(),
        freeMemBytes: os_1.default.freemem(),
        loadAvg: os_1.default.loadavg(),
        profilingDurationMs: outcome.durationMs,
        recordingMode: 'record-until-full',
        categories: outcome.categories,
        traceSizeBytes,
        traceBufferSizeKb: categories_1.TRACE_BUFFER_SIZE_KB,
        peakBufferPercent: outcome.peakBufferPercent,
        autoStopped: outcome.autoStopped,
        bufferExhausted: outcome.bufferExhausted,
        mainProcessMemory: {
            rss: mem.rss,
            heapTotal: mem.heapTotal,
            heapUsed: mem.heapUsed,
            external: mem.external,
        },
    };
}
/**
 * Write the .zip bundle (raw trace + capture metadata) to `outputPath`.
 * Pure orchestration: caller owns the save dialog and temp-file cleanup.
 */
async function finalizeCapture(tracePath, outputPath, outcome, onProgress) {
    const meta = buildMetadata(tracePath, outcome);
    const { path: bundlePath, sizeBytes } = await (0, bundle_1.writeProfileBundle)(tracePath, meta, outputPath, onProgress);
    return {
        path: bundlePath,
        bundleSizeBytes: sizeBytes,
        traceSizeBytes: meta.traceSizeBytes,
    };
}
