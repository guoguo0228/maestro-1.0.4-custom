"use strict";
/**
 * @file crossAgentTypes.ts
 * @description Types shared by main + renderer for the cross-agent `@mention`
 * dispatch pipeline (Phase 03).
 *
 * Lives in `src/shared` with NO renderer imports so both the main process
 * (router / IPC handler) and the renderer (dispatch hook) can consume it.
 *
 * Note on `transcript`: the renderer's `LogEntry` is a renderer-only type
 * (`src/renderer/types/index.ts`). Importing it here would drag DOM-only
 * renderer code into the main/cli tsconfigs - exactly the boundary Phase 02's
 * `crossAgentContext.ts` was careful to preserve. So the transcript is typed as
 * {@link CrossAgentTranscriptEntry}, a structural subset of `LogEntry`. A
 * `LogEntry[]` is assignable to `CrossAgentTranscriptEntry[]`, so the renderer
 * can still pass its logs straight through.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CROSS_AGENT_SESSION_PREFIX = exports.AGENT_COLOR = void 0;
exports.isCrossAgentSessionId = isCrossAgentSessionId;
exports.crossAgentRequestIdFromSessionId = crossAgentRequestIdFromSessionId;
/**
 * Display color for cross-agent (AGENT) history entries and graph segments.
 *
 * A fixed hue rather than a theme token, matching the `CUE_COLOR` precedent:
 * the theme-derived slots are already spoken for (accent = USER, warning =
 * AUTO, success/error = the run indicator), so a token would collide in some
 * palette. Magenta sits far from CUE's cyan and AUTO's orange everywhere.
 * Lives here (not in a renderer module) so the shared widget library and the
 * History surfaces can both reach it.
 */
exports.AGENT_COLOR = '#ec4899';
/**
 * Session-id prefix for the ephemeral processes cross-agent dispatch spawns
 * (`cross-agent-<requestId>`).
 *
 * Lives in shared rather than beside the router because BOTH processes need it:
 * main mints the id, and the renderer's Process Monitor has to recognize one to
 * draw it. Before that, a consult was counted in the monitor's "N active" badge
 * and rendered nowhere - the process really was running, and the one surface a
 * user opens to check said nothing was.
 */
exports.CROSS_AGENT_SESSION_PREFIX = 'cross-agent-';
/**
 * Whether a ProcessManager session id belongs to a cross-agent consult.
 */
function isCrossAgentSessionId(sessionId) {
    return sessionId.startsWith(exports.CROSS_AGENT_SESSION_PREFIX);
}
/**
 * The `requestId` inside a `cross-agent-<requestId>` process session id, or null
 * when the id is not a consult. That id is the join key back to the renderer's
 * in-flight registry, which is where the source/target agent NAMES live - the
 * process id itself carries only a uuid.
 */
function crossAgentRequestIdFromSessionId(sessionId) {
    if (!isCrossAgentSessionId(sessionId))
        return null;
    return sessionId.slice(exports.CROSS_AGENT_SESSION_PREFIX.length) || null;
}
