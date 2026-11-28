"use strict";
/**
 * Shared types for the performance-profiling feature.
 *
 * Profiling is driven by Electron's `contentTracing` (Chromium's built-in trace
 * engine). When recording is off the trace points compile to a single disabled
 * atomic-flag check, so there is no measurable runtime cost. A capture produces
 * a raw Chromium trace that we bundle (with capture metadata) into a compressed
 * .zip. Analysis is intentionally a development-time activity: process the
 * bundle with `scripts/analyze-perf-trace.mjs` or load `trace.json` into
 * https://ui.perfetto.dev. See CLAUDE-PERFORMANCE.md.
 */
Object.defineProperty(exports, "__esModule", { value: true });
