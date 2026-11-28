"use strict";
/**
 * Movement types - the agent-driven, free-placement "living view" surface. Unlike
 * cadenzas (small floating cards) the movement is a roomy main-window view where
 * the agent positions items at (x, y) and each item renders a BlockView tree
 * (see components/BlockView). Shared across the CLI command, the main-process
 * bridge, the preload bridge, and the renderer store so every layer agrees on
 * one payload shape.
 *
 * The agent composes with awareness of the current layout via a `state` read
 * (MovementStateSnapshot), so it can place new items without overlapping.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MOVEMENT_VIEW_TYPES = exports.CONCERTO_PROGRESS_NOTE_VALUES = exports.CONCERTO_PROGRESS_MAX_STEPS = exports.CONCERTO_CREATION_PHASES = exports.MOVEMENT_OPS = void 0;
exports.MOVEMENT_OPS = [
    'begin',
    'add',
    'update',
    'move',
    'remove',
    'clear',
    'progress',
];
exports.CONCERTO_CREATION_PHASES = [
    'composing',
    'refining',
    'arranging',
    'reviewing',
    'testing',
];
/** Keep score subdivisions compact enough to remain legible inside one measure. */
exports.CONCERTO_PROGRESS_MAX_STEPS = 8;
exports.CONCERTO_PROGRESS_NOTE_VALUES = [
    'quarter',
    'eighth',
    'sixteenth',
];
exports.MOVEMENT_VIEW_TYPES = ['view', 'html'];
