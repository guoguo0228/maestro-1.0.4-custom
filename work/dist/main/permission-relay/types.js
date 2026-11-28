"use strict";
/**
 * Shared types for the Claude Code permission relay.
 *
 * When Claude Code runs in `standard` permission mode on the API/print path,
 * it aborts the entire run on the first non-allowed tool call unless a
 * `--permission-prompt-tool` MCP tool answers the request. Maestro supplies
 * that tool via a tiny stdio MCP bridge (`bridge.ts`) that Claude spawns; the
 * bridge dials back to a Maestro-owned unix-domain socket
 * (`PermissionRelayServer`) which surfaces the request to the user and returns
 * their decision.
 *
 * See `docs/agent-guides/` and PR #1155 for the wider 3-way permission-mode
 * design. This module is claude-code-only; other agents do not use the relay.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.RELAY_DECISION_TIMEOUT_MS = exports.RELAY_TOKEN_ENV = exports.RELAY_SOCKET_ENV = exports.RELAY_PERMISSION_PROMPT_TOOL = exports.RELAY_MCP_TOOL_NAME = exports.RELAY_MCP_SERVER_NAME = exports.ASK_USER_QUESTION_TOOL = void 0;
var askUserQuestion_1 = require("../../shared/askUserQuestion");
Object.defineProperty(exports, "ASK_USER_QUESTION_TOOL", { enumerable: true, get: function () { return askUserQuestion_1.ASK_USER_QUESTION_TOOL; } });
/** The MCP server name Maestro registers for the relay. */
exports.RELAY_MCP_SERVER_NAME = 'maestro_permissions';
/** The MCP tool name (unprefixed) the bridge exposes for approvals. */
exports.RELAY_MCP_TOOL_NAME = 'approve';
/**
 * The fully-qualified tool name Claude expects for `--permission-prompt-tool`.
 * Claude prefixes MCP tools with `mcp__<serverName>__<toolName>`.
 */
exports.RELAY_PERMISSION_PROMPT_TOOL = `mcp__${exports.RELAY_MCP_SERVER_NAME}__${exports.RELAY_MCP_TOOL_NAME}`;
/** Env var names the bridge reads to find + authenticate to the socket. */
exports.RELAY_SOCKET_ENV = 'MAESTRO_RELAY_SOCKET';
exports.RELAY_TOKEN_ENV = 'MAESTRO_RELAY_TOKEN';
/** How long a request waits for a user decision before auto-denying (ms). */
exports.RELAY_DECISION_TIMEOUT_MS = 300000;
