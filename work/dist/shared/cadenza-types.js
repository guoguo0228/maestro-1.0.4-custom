"use strict";
/**
 * Cadenza views - small, agent-openable panels that display or track what the
 * user is working on. Opened via `maestro-cli view` (a "Poke" primitive), they
 * ride the same CLI -> WebSocket -> main -> `remote:cadenza` -> renderer bridge
 * that `notify_toast` uses.
 *
 * This is the first, additive slice of the larger view-first "dynamic interface"
 * the widget library is scaffolded toward: the agent composes what the user
 * sees, and the app handles how it looks (no agent-authored CSS).
 *
 * Shared across the CLI command, the main-process bridge handler, the preload
 * bridge, and the renderer store so all four layers agree on one payload shape.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CADENZA_OPS = exports.CADENZA_VIEW_TYPES = exports.CADENZA_COLORS = void 0;
exports.CADENZA_COLORS = [
    'green',
    'yellow',
    'orange',
    'red',
    'theme',
];
exports.CADENZA_VIEW_TYPES = [
    'tracker',
    'file',
    'markdown',
    'image',
    'code',
    'view',
    'html',
    'decision',
];
exports.CADENZA_OPS = ['open', 'update', 'close'];
