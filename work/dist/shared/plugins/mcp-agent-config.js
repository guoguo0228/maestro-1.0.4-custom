"use strict";
/**
 * Per-agent ephemeral MCP-config adapters (pure, bundle-safe).
 *
 * Maestro exposes registered plugin tools to a spawned agent's model by pointing
 * the agent at an MCP server it launches over stdio (`maestro-cli mcp serve`).
 * Crucially there is **no global config mutation**: each agent ingests the server
 * spec via an ephemeral, per-invocation mechanism (a CLI flag, a `-c` override, or
 * an env var pointing at a temp file we own). This module is the single source of
 * truth for how each agent is injected.
 *
 * The installed agents claude + codex were verified against the live CLIs and
 * auto-inject: claude uses `--mcp-config <json>` (additive - the user's own MCP servers stay loaded); codex has
 * `-c, --config <key=value>` overrides that also apply to `exec` (both additive /
 * isolated, so they can't disturb Maestro's existing spawn flags). opencode and
 * the remaining agents are best-guess (`verified: false`) and are NOT auto-injected
 * - the spawn wiring only injects verified strategies.
 *
 * Pure: no Node, no Electron. The caller writes `files`, merges `env`, and
 * prepends `globalArgs` to the agent argv.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MCP_CONFIG_BY_AGENT = exports.MCP_SERVER_NAME = void 0;
exports.buildMcpInjection = buildMcpInjection;
/** Fixed server name used across every strategy's config payload. */
exports.MCP_SERVER_NAME = 'maestro';
/** `{ mcpServers: { maestro: { command, args, env? } } }` - the claude/generic shape. */
function mcpServersJson(spec) {
    const entry = { command: spec.command, args: spec.args };
    if (spec.env && Object.keys(spec.env).length > 0)
        entry.env = spec.env;
    return JSON.stringify({ mcpServers: { [exports.MCP_SERVER_NAME]: entry } });
}
/**
 * Build the ephemeral injection for an agent's MCP strategy. Pure and
 * deterministic given its inputs; the caller is responsible for writing `files`,
 * merging `env`, and prepending `globalArgs`.
 */
function buildMcpInjection(cap, spec, opts) {
    switch (cap.strategy) {
        case 'claude-mcp-config':
            return {
                globalArgs: ['--mcp-config', mcpServersJson(spec)],
                env: {},
                files: [],
            };
        case 'codex-config-override': {
            // codex `-c key=value` parses the value as TOML. Our inputs (paths/flags)
            // have no control chars, so a JSON string literal is a valid TOML basic
            // string; this `toml` callback formats command/args/env entries.
            const toml = (s) => JSON.stringify(s);
            const key = `mcp_servers.${exports.MCP_SERVER_NAME}`;
            const globalArgs = [
                '-c',
                `${key}.command=${toml(spec.command)}`,
                '-c',
                `${key}.args=[${spec.args.map(toml).join(', ')}]`,
            ];
            if (spec.env && Object.keys(spec.env).length > 0) {
                const table = Object.entries(spec.env)
                    .map(([k, v]) => `${k} = ${toml(v)}`)
                    .join(', ');
                globalArgs.push('-c', `${key}.env={ ${table} }`);
            }
            return { globalArgs, env: {}, files: [] };
        }
        case 'opencode-env-config': {
            const file = opts.join(opts.tmpDir, cap.fileName ?? 'opencode.json');
            const server = {
                type: 'local',
                command: [spec.command, ...spec.args],
                enabled: true,
            };
            if (spec.env && Object.keys(spec.env).length > 0)
                server.environment = spec.env;
            const content = JSON.stringify({
                $schema: 'https://opencode.ai/config.json',
                mcp: { [exports.MCP_SERVER_NAME]: server },
            });
            return {
                globalArgs: [],
                env: { [cap.envVar ?? 'OPENCODE_CONFIG']: file },
                files: [{ path: file, content }],
            };
        }
        case 'mcp-json-file': {
            const file = opts.join(opts.tmpDir, cap.fileName ?? 'mcp.json');
            return {
                globalArgs: [],
                env: cap.envVar ? { [cap.envVar]: file } : {},
                files: [{ path: file, content: mcpServersJson(spec) }],
            };
        }
        default:
            return { globalArgs: [], env: {}, files: [] };
    }
}
/**
 * MCP-config strategy per Maestro agent id. claude + codex were verified against
 * `--help` and auto-inject; the rest (incl. opencode - see its note) are
 * best-guess, flagged `verified: false`. The spawn wiring auto-injects ONLY
 * verified strategies, so a wrong/uncertain shape can never break an agent's
 * startup - it stays inert metadata until confirmed.
 *
 * Static string-keyed table -> `Record` (not a Map): membership is fixed at
 * authoring time.
 */
exports.MCP_CONFIG_BY_AGENT = {
    // Verified against the installed CLIs.
    'claude-code': { strategy: 'claude-mcp-config', verified: true },
    codex: { strategy: 'codex-config-override', verified: true },
    // opencode: installed, and the config strategy is written + tested - BUT Maestro
    // drives opencode in batch mode via `OPENCODE_CONFIG_CONTENT` (inline JSON that
    // sets permission/`question: deny` to stop prompt hangs). It is unconfirmed
    // whether a separate `OPENCODE_CONFIG` file MERGES with that inline content or
    // replaces it; replacing would re-enable prompts and hang the agent. Kept
    // best-guess (not auto-injected) until a live run confirms the merge.
    opencode: {
        strategy: 'opencode-env-config',
        verified: false,
        envVar: 'OPENCODE_CONFIG',
        fileName: 'maestro-opencode-mcp.json',
    },
    // Best-guess (not auto-injected): gemini/qwen read a `{ mcpServers }` settings
    // file; copilot/droid likewise expose an MCP config file. Shapes are our best
    // reading of their docs and need live verification before flipping `verified`.
    'gemini-cli': { strategy: 'mcp-json-file', verified: false, fileName: 'maestro-gemini-mcp.json' },
    'qwen3-coder': { strategy: 'mcp-json-file', verified: false, fileName: 'maestro-qwen-mcp.json' },
    'copilot-cli': {
        strategy: 'mcp-json-file',
        verified: false,
        fileName: 'maestro-copilot-mcp.json',
    },
    'factory-droid': {
        strategy: 'mcp-json-file',
        verified: false,
        fileName: 'maestro-droid-mcp.json',
    },
    // hermes / pi: MCP support is unconfirmed. Carried as inert best-guess entries
    // (the generic `{ mcpServers }` file shape) so the map covers every shipping
    // agent id; never auto-injected while `verified: false`.
    hermes: { strategy: 'mcp-json-file', verified: false, fileName: 'maestro-hermes-mcp.json' },
    pi: { strategy: 'mcp-json-file', verified: false, fileName: 'maestro-pi-mcp.json' },
};
