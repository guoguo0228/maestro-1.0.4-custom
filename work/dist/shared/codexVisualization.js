"use strict";
/**
 * Wire types for rendering a Codex `visualize` content reference inline.
 * See `src/main/codex-visualization.ts` for how the document is built.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CODEX_VISUALIZATION_WIDE_MAX_WIDTH = exports.MAX_CODEX_VISUALIZATION_HEIGHT = void 0;
/** Largest height the bridge may ask for, matching Codex's own shell. */
exports.MAX_CODEX_VISUALIZATION_HEIGHT = 10000;
/** Width of a `mode: "wide"` visualization, per the skill's contract. */
exports.CODEX_VISUALIZATION_WIDE_MAX_WIDTH = 1024;
