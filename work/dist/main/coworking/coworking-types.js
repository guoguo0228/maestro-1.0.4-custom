"use strict";
/**
 * Shared types for the coworking subsystem.
 *
 * Coworking exposes the active AI tab's session terminals to the agent as MCP
 * tools (`list_terminals`, `read_terminal`). The MCP server runs as a stdio
 * subprocess spawned by the agent's MCP client; it talks back to Maestro main
 * via a private Unix-domain-socket / named-pipe IPC bridge.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.COWORKING_SESSION_ID_ENV_VAR = exports.COWORKING_SOCKET_OVERRIDE_ENV_VAR = exports.COWORKING_SOCKET_ENV_VAR = exports.COWORKING_MCP_SERVER_NAME = void 0;
exports.formatCoworkingId = formatCoworkingId;
exports.parseCoworkingId = parseCoworkingId;
exports.formatBrowserId = formatBrowserId;
exports.parseBrowserId = parseBrowserId;
/** Public name of the MCP server entry written into each agent's user-level config. */
exports.COWORKING_MCP_SERVER_NAME = 'maestro-coworking';
/** Env var name read by the MCP-server subprocess to find the IPC bridge socket. */
exports.COWORKING_SOCKET_ENV_VAR = 'MAESTRO_COWORKING_SOCKET';
/**
 * Env var name carrying the OWNING Maestro window's bridge socket path, injected
 * per-spawn by ProcessManager into the agent CLI env. Takes precedence over
 * COWORKING_SOCKET_ENV_VAR, which lives in the shared user-level MCP config as a
 * single global value (last install wins). Agent CLIs that propagate parent env
 * to their MCP subprocess (Claude Code, OpenCode) therefore bind to the bridge of
 * the window that spawned them, even with multiple windows open or a stale global
 * config. CLIs that do NOT propagate env (Codex) fall back to
 * COWORKING_SOCKET_ENV_VAR and are single-window only.
 */
exports.COWORKING_SOCKET_OVERRIDE_ENV_VAR = 'MAESTRO_COWORKING_SOCKET_OVERRIDE';
/**
 * Env var name carrying the Maestro session id of the agent process that owns
 * this MCP subprocess. Set by the main process at agent-CLI spawn time; relied
 * on at handshake to bind the bridge connection to one Maestro session, so an
 * agent can never read another agent's terminals regardless of UI focus.
 */
exports.COWORKING_SESSION_ID_ENV_VAR = 'MAESTRO_COWORKING_SESSION_ID';
/** Format a numeric coworkingId into the public readable form. */
function formatCoworkingId(coworkingId) {
    return `term:${coworkingId}`;
}
/** Parse a public coworking id back into the numeric coworkingId. Returns null on bad input. */
function parseCoworkingId(id) {
    if (!id.startsWith('term:'))
        return null;
    const n = Number(id.slice('term:'.length));
    if (!Number.isInteger(n) || n <= 0)
        return null;
    return n;
}
/** Format a numeric browser id into the public readable form. */
function formatBrowserId(browserId) {
    return `browser:${browserId}`;
}
/** Parse a public browser id back into the numeric id. Returns null on bad input. */
function parseBrowserId(id) {
    if (!id.startsWith('browser:'))
        return null;
    const n = Number(id.slice('browser:'.length));
    if (!Number.isInteger(n) || n <= 0)
        return null;
    return n;
}
