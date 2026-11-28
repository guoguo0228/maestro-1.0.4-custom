"use strict";
/**
 * Agent Install - how to install each provider CLI, and how to tell that a
 * failed turn failed because the CLI is not there at all.
 *
 * A turn whose binary cannot be started used to surface as a bare
 * `Agent exited with code 1` (or `spawn codex ENOENT`), which gives the user
 * nothing to act on: the fix lives entirely outside Maestro, in a terminal they
 * have to think of opening. Classifying the failure as `agent_not_installed`
 * lets the error name the problem and print the install command for the
 * platform the user is actually on, as text they can copy.
 *
 * Safe to import from the main process and the renderer.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getAgentInstallInfo = getAgentInstallInfo;
exports.toInstallPlatform = toInstallPlatform;
exports.getAgentInstallCommand = getAgentInstallCommand;
exports.missingRuntimeLabel = missingRuntimeLabel;
exports.classifyMissingBinary = classifyMissingBinary;
exports.agentNotInstalledMessage = agentNotInstalledMessage;
exports.agentCliLabel = agentCliLabel;
const agentMetadata_1 = require("./agentMetadata");
/**
 * Install metadata per agent. `null` means Maestro has no install path to offer
 * (the Terminal agent is a plain shell; the providers at the bottom have no
 * verified install line yet).
 *
 * Keyed by AgentId so adding a new agent forces a decision here.
 */
const AGENT_INSTALL_INFO = {
    terminal: null,
    'claude-code': {
        commands: {
            darwin: "bash -c 'set -o pipefail; curl -fsSL https://claude.ai/install.sh | bash'",
            linux: "bash -c 'set -o pipefail; curl -fsSL https://claude.ai/install.sh | bash'",
            win32: 'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm -ErrorAction Stop https://claude.ai/install.ps1 | iex"',
        },
        docsUrl: 'https://docs.anthropic.com/en/docs/claude-code/setup',
    },
    codex: {
        commands: {
            darwin: 'npm install -g @openai/codex',
            linux: 'npm install -g @openai/codex',
            win32: 'npm install -g @openai/codex',
        },
        docsUrl: 'https://github.com/openai/codex#installing-and-running-codex-cli',
    },
    'gemini-cli': {
        commands: {
            darwin: 'npm install -g @google/gemini-cli',
            linux: 'npm install -g @google/gemini-cli',
            win32: 'npm install -g @google/gemini-cli',
        },
        docsUrl: 'https://github.com/google-gemini/gemini-cli#-installation',
    },
    'qwen3-coder': null,
    opencode: {
        commands: {
            darwin: 'npm install -g opencode-ai',
            linux: 'npm install -g opencode-ai',
            win32: 'npm install -g opencode-ai',
        },
        docsUrl: 'https://opencode.ai/docs/',
    },
    'factory-droid': {
        commands: {
            darwin: 'sh -c \'f=$(mktemp) && curl -fsSL https://app.factory.ai/cli -o "$f" && sh "$f"; rc=$?; rm -f "$f"; exit $rc\'',
            linux: 'sh -c \'f=$(mktemp) && curl -fsSL https://app.factory.ai/cli -o "$f" && sh "$f"; rc=$?; rm -f "$f"; exit $rc\'',
            win32: 'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm -ErrorAction Stop https://app.factory.ai/cli/windows | iex"',
        },
        docsUrl: 'https://docs.factory.ai/cli/getting-started/quickstart',
    },
    'copilot-cli': {
        commands: {
            darwin: 'npm install -g @github/copilot',
            linux: 'npm install -g @github/copilot',
            win32: 'npm install -g @github/copilot',
        },
        docsUrl: 'https://github.com/github/copilot-cli#installation',
    },
    // No verified one-line install yet. The error still says "not installed";
    // it just names no command, because a guessed install line runs in the
    // user's shell. Add an entry once the provider's install path is confirmed.
    antigravity: null,
    'deepseek-harness': null,
    hermes: null,
    pi: null,
    omp: null,
    grok: null,
};
/**
 * Install metadata for an agent, or null when Maestro has none (unknown ids
 * included - we never guess a command to run in a shell).
 */
function getAgentInstallInfo(agentId) {
    if (!Object.prototype.hasOwnProperty.call(AGENT_INSTALL_INFO, agentId))
        return null;
    return AGENT_INSTALL_INFO[agentId];
}
/** Narrow a `process.platform`-style string to a platform with install commands. */
function toInstallPlatform(platform) {
    return platform === 'darwin' || platform === 'linux' || platform === 'win32' ? platform : null;
}
/**
 * The one-line install command for an agent on a platform, or null when there
 * is no install path for that pairing.
 */
function getAgentInstallCommand(agentId, platform) {
    const info = getAgentInstallInfo(agentId);
    const target = toInstallPlatform(platform);
    if (!info || !target)
        return null;
    return info.commands[target] ?? null;
}
/** GNU `env` quotes the missing interpreter with ASCII or UTF-8 quotes. */
const RUNTIME_MISSING_PATTERN = /\benv:\s*['"‘’]?(node|bun|deno|python3?)['"‘’]?:\s*No such file or directory/i;
const RUNTIME_LABELS = {
    node: 'Node.js',
    bun: 'Bun',
    deno: 'Deno',
    python: 'Python',
};
/** Display name for an interpreter named by a failed `/usr/bin/env` line. */
function missingRuntimeLabel(runtime) {
    return RUNTIME_LABELS[runtime];
}
/** The interpreter named by the stderr line, or null when the line does not name one. */
function missingRuntimeFromStderr(stderr) {
    const match = stderr.match(RUNTIME_MISSING_PATTERN);
    if (!match)
        return null;
    const runtime = match[1].toLowerCase();
    return runtime === 'python3' ? 'python' : runtime;
}
function normalizeExecutableName(name) {
    const unquoted = name.trim().replace(/^['"‘’`]+|['"‘’`]+$/g, '');
    const base = unquoted.split(/[\\/]/).pop() ?? unquoted;
    return base.replace(/\.(cmd|exe|bat|ps1)$/i, '').toLowerCase();
}
/** The executable named by a shell's failure, or null when the wording is unknown. */
function missingExecutableFromStderr(stderr) {
    const commandNotFound = stderr.match(/command not found:\s*([^\s:]+)/i);
    if (commandNotFound)
        return commandNotFound[1];
    const fish = stderr.match(/Unknown command:\s*([^\s]+)/i);
    if (fish)
        return fish[1];
    const posix = stderr.match(/(?:^|[\s:])([^\s:]+):\s*not found\b/i);
    if (posix)
        return posix[1];
    const windowsQuoted = stderr.match(/'([^']+)'\s+is not recognized as/i);
    if (windowsQuoted)
        return windowsQuoted[1];
    const windowsTerm = stderr.match(/^\s*([^\s:]+)\s*:\s*The term\s+'([^']+)'\s+is not recognized/i);
    if (windowsTerm)
        return windowsTerm[2];
    return null;
}
/**
 * Why the binary could not be run, or null when the evidence does not say.
 *
 * - `not-found`: the binary is not on disk or not on PATH. `ENOENT` from the
 *   spawn, a shell's exit 127 WITH its "command not found" wording, or Windows'
 *   "is not recognized" (cmd exits 9009, a PowerShell wrapper exits 1).
 * - `runtime-missing`: the binary exists, but the interpreter its shebang names
 *   does not (`env: node: No such file or directory`). The classification
 *   carries which runtime (`node`, `bun`, `deno`, `python`) was named, so the
 *   message can give the right remedy. Node is the nvm/volta case: an
 *   npm-installed CLI found in a Node version directory, run from a PATH where
 *   that Node is not.
 *
 * Only stderr is consulted. Stdout carries the agent's own transcript, which
 * can legitimately quote "command not found" from a tool call it ran.
 *
 * Exit-status evidence also requires `command`: a started CLI can propagate a
 * 127 from a child it ran, so the missing name in stderr must match the binary
 * Maestro launched. `ENOENT` is different, because it comes from the spawn of
 * that binary rather than from output.
 */
function classifyMissingBinary(evidence) {
    if (evidence.errorCode === 'ENOENT')
        return { reason: 'not-found' };
    const stderr = evidence.stderr ?? '';
    // `/usr/bin/env` with no node on PATH. Only a shell reports this as a 127;
    // a direct spawn of a script whose interpreter is missing is an ENOENT.
    const runtime = evidence.exitCode === 127 ? missingRuntimeFromStderr(stderr) : null;
    if (runtime)
        return { reason: 'runtime-missing', runtime };
    if (evidence.exitCode !== 127 && evidence.exitCode !== 9009 && evidence.exitCode !== 1) {
        return null;
    }
    const missing = missingExecutableFromStderr(stderr);
    if (!missing || !evidence.command)
        return null;
    return normalizeExecutableName(missing) === normalizeExecutableName(evidence.command)
        ? { reason: 'not-found' }
        : null;
}
/**
 * The user-facing message for an agent whose CLI cannot be started. Names the
 * provider and the concrete reason, then the exact install command for the
 * platform it was given, so the user can copy it into a terminal. When no
 * command is known, the message points at the provider's install guide instead
 * of inventing a line to run.
 */
function agentNotInstalledMessage(agentId, reason, platform, runtime = 'node') {
    const name = (0, agentMetadata_1.getAgentDisplayName)(agentId);
    const cli = agentCliLabel(agentId);
    const command = platform ? getAgentInstallCommand(agentId, platform) : null;
    const docsUrl = getAgentInstallInfo(agentId)?.docsUrl;
    if (reason === 'runtime-missing') {
        const label = missingRuntimeLabel(runtime);
        if (runtime === 'node') {
            return `${cli} is installed, but the runtime it needs (${label}) is not on PATH. Restore ${label} to PATH first (for example with \`nvm use\`), then send the message again. Reinstall the CLI under that ${label} only if it still does not start.`;
        }
        return `${cli} is installed, but the runtime it needs (${label}) is not on PATH. Install ${label} or put it on PATH, then send the message again.`;
    }
    const remedy = command
        ? `Install it with: ${command}`
        : docsUrl
            ? `Install it from ${docsUrl}`
            : `Follow the ${name} install guide.`;
    return `${cli} not installed. Maestro could not find the ${name} command on this machine's PATH. ${remedy}`;
}
/**
 * "Codex CLI", but "Gemini CLI" rather than "Gemini CLI CLI" for a provider
 * whose display name already says it.
 */
function agentCliLabel(agentId) {
    const name = (0, agentMetadata_1.getAgentDisplayName)(agentId);
    return /\bcli$/i.test(name) ? name : `${name} CLI`;
}
