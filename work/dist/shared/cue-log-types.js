"use strict";
/**
 * Cue Log Payload - typed discriminated union for structured activity updates.
 *
 * Every `onLog(level, message, data?)` emission in the Cue engine should pass a
 * payload conforming to this union (or omit it entirely). The renderer narrows
 * on `payload.type` to route toasts, refreshes, and inline banners.
 *
 * Adding a new log type:
 *   1) Add a new union member here.
 *   2) Emit it from the appropriate Cue module.
 *   3) If the renderer needs to react specifically, narrow in useCue's
 *      onActivityUpdate listener.
 */
Object.defineProperty(exports, "__esModule", { value: true });
