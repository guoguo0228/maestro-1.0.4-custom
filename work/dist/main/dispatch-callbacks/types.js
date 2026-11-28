"use strict";
/**
 * Types for `maestro-cli dispatch --notify-on-complete` (dispatch with callback).
 *
 * A dispatch callback is an ephemeral, in-memory promise that "when THIS
 * dispatch finishes, wake the caller with a real turn in its live tab". It is
 * deliberately NOT a Cue subscription: Cue subscriptions are persistent YAML and
 * Cue dispatch spawns a fresh headless process, which would answer without the
 * orchestrator's accumulated context.
 */
Object.defineProperty(exports, "__esModule", { value: true });
