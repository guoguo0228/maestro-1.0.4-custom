"use strict";
/**
 * Ask Claude Code which slash commands it offers in a folder.
 *
 * `claude --print` names them in its `init` event, so a `--print` turn fills
 * the composer's slash-command list as a side effect. A maestro-p turn drives
 * the interactive TUI, which announces nothing, so that list stayed empty for
 * every agent on the TUI token source. Both the New Agent wizard and the
 * maestro-p tab spawn get the list from here instead.
 *
 * The probe runs `/help`, a local command: it costs no tokens and returns in
 * under two seconds. `--no-session-persistence` keeps it from leaving a
 * transcript behind, which would otherwise show up as a stray session in the
 * folder's session list on every probe.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseInitSlashCommands = parseInitSlashCommands;
exports.probeClaudeSlashCommands = probeClaudeSlashCommands;
exports.probeClaudeSlashCommandsCached = probeClaudeSlashCommandsCached;
exports.clearClaudeSlashCommandCache = clearClaudeSlashCommandCache;
const execFile_1 = require("../utils/execFile");
const logger_1 = require("../utils/logger");
const LOG_CONTEXT = '[ClaudeSlashCommands]';
const PROBE_ARGS = [
    '--print',
    '--verbose',
    '--output-format',
    'stream-json',
    '--dangerously-skip-permissions',
];
const NO_PERSISTENCE_FLAG = '--no-session-persistence';
// Commands change when the user adds a skill, plugin, or MCP server, which is
// rare; one probe per folder in this window is plenty.
const CACHE_TTL_MS = 30 * 60 * 1000;
/** The `slash_commands` of the first `init` event in stream-json output, or null. */
function parseInitSlashCommands(stdout) {
    for (const line of stdout.split('\n')) {
        if (!line.trim())
            continue;
        try {
            const msg = JSON.parse(line);
            if (msg?.type === 'system' && msg.subtype === 'init' && Array.isArray(msg.slash_commands)) {
                return msg.slash_commands.filter((c) => typeof c === 'string');
            }
        }
        catch {
            // Not JSON (a warning line); keep looking.
        }
    }
    return null;
}
/**
 * Run the probe. Returns the command names, or null when claude could not be
 * run or reported none. `env` is the full environment for the probe, so a
 * caller can point it at the same `CLAUDE_CONFIG_DIR` its agent runs with.
 */
async function probeClaudeSlashCommands(commandPath, cwd, env) {
    const run = (args) => env
        ? (0, execFile_1.execFileNoThrow)(commandPath, [...args, '--', '/help'], cwd, { env })
        : (0, execFile_1.execFileNoThrow)(commandPath, [...args, '--', '/help'], cwd);
    let result = await run([...PROBE_ARGS, NO_PERSISTENCE_FLAG]);
    // A claude too old to know the flag refuses to start; ask again without it.
    if (result.exitCode !== 0 && /unknown option/i.test(result.stderr ?? '')) {
        result = await run(PROBE_ARGS);
    }
    if (result.exitCode !== 0 && !result.stdout) {
        logger_1.logger.warn(`Slash command probe failed with exit code ${result.exitCode}`, LOG_CONTEXT, {
            stderr: result.stderr?.substring(0, 500),
        });
        return null;
    }
    const commands = parseInitSlashCommands(result.stdout);
    if (!commands) {
        logger_1.logger.warn('No init message found in slash command probe output', LOG_CONTEXT);
    }
    return commands;
}
const cache = new Map();
/**
 * {@link probeClaudeSlashCommands}, at most once per binary, folder, and config
 * dir in {@link CACHE_TTL_MS}. Concurrent callers share one probe, so several
 * tabs starting at once spawn one claude, not several. A failed probe is not
 * cached, so the next turn tries again.
 */
function probeClaudeSlashCommandsCached(commandPath, cwd, env) {
    const key = [commandPath, cwd, env.CLAUDE_CONFIG_DIR ?? ''].join('\0');
    const now = Date.now();
    const hit = cache.get(key);
    if (hit && now - hit.at < CACHE_TTL_MS)
        return hit.commands;
    const commands = probeClaudeSlashCommands(commandPath, cwd, env).then((found) => {
        if (!found)
            cache.delete(key);
        return found;
    });
    cache.set(key, { at: now, commands });
    return commands;
}
/** For tests: forget every cached probe. */
function clearClaudeSlashCommandCache() {
    cache.clear();
}
