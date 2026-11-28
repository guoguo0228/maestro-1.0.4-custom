"use strict";
/**
 * Per-agent installer contract for the coworking MCP server.
 *
 * Each strategy:
 *   - knows where its agent reads MCP config from (user-level path)
 *   - can answer "is the maestro-coworking entry currently installed?"
 *   - can install / uninstall the entry idempotently, preserving any
 *     unrelated user content (other MCP servers, comments, formatting).
 */
Object.defineProperty(exports, "__esModule", { value: true });
