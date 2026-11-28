"use strict";
/**
 * Type contracts for Goal-Driven Auto Run mode.
 *
 * Goal-Driven mode is the document-less counterpart to Maestro's existing
 * task/document-driven Auto Run. Instead of counting `- [ ]` checkboxes, the
 * agent pursues a free-text goal and, at the end of each iteration, emits a
 * structured `<!-- maestro:... -->` marker (see `goalMarkers.ts`) that the
 * engine parses to drive a progress bar and decide when to stop (see
 * `goalExitEvaluator.ts`).
 *
 * These types are pure data contracts - no Electron, React, or IPC. They are
 * consumed by later phases (the engine, the modal, the progress UI).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GOAL_RUN_HARD_ITERATION_CAP = exports.STALL_THRESHOLD = void 0;
/**
 * Number of consecutive non-progressing iterations that trips stall detection.
 *
 * Mirrors `MAX_CONSECUTIVE_NO_CHANGES` (= 3) in the task-mode runner
 * (`src/renderer/hooks/batch/internal/useBatchRunner.ts`). Both detectors share
 * the same intent: an agent that keeps running without moving the needle is
 * making no real progress. Keeping the values aligned keeps the two Auto Run
 * modes conceptually consistent.
 */
exports.STALL_THRESHOLD = 3;
/**
 * Absolute upper bound on iterations for an "infinite" (`maxIterations: null`)
 * run.
 *
 * The normal exit paths - completion, deadlock, and stall detection - should
 * stop any healthy run long before this. But a buggy or adversarial agent can
 * defeat the stall detector indefinitely (e.g. oscillating its reported
 * progress 50 → 51 → 50 → 51 so a strict upward tick keeps resetting the stall
 * window) while never reaching 100 or declaring a deadlock. Without a hard
 * ceiling that pattern would spin forever, burning tokens and money. The cap is
 * deliberately high so it never interferes with a legitimately long goal; it is
 * a last-resort safety net, not a tuning knob, and hitting it is reported as a
 * "safety limit reached" stop rather than a normal completion.
 */
exports.GOAL_RUN_HARD_ITERATION_CAP = 500;
