"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerAgentsHandlers = registerAgentsHandlers;
const electron_1 = require("electron");
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const agents_1 = require("../../agents");
const capability_snapshot_1 = require("../../agents/capability-snapshot");
const probeRemoteMaestroP_1 = require("../../agents/probeRemoteMaestroP");
const execFile_1 = require("../../utils/execFile");
const claude_slash_command_probe_1 = require("../../agents/claude-slash-command-probe");
const logger_1 = require("../../utils/logger");
const platformDetection_1 = require("../../../shared/platformDetection");
const ipcHandler_1 = require("../../utils/ipcHandler");
const ssh_command_builder_1 = require("../../utils/ssh-command-builder");
const stripAnsi_1 = require("../../utils/stripAnsi");
const model_discovery_1 = require("../../agents/model-discovery");
const sentry_1 = require("../../utils/sentry");
const claudeUsageStore_1 = require("../../stores/claudeUsageStore");
const limitResetEstimator_1 = require("../../agents/limitResetEstimator");
const codexUsageStore_1 = require("../../stores/codexUsageStore");
const quotaAccountsStore_1 = require("../../stores/quotaAccountsStore");
const claude_usage_startup_1 = require("../../agents/claude-usage-startup");
const codex_usage_startup_1 = require("../../agents/codex-usage-startup");
const codex_reset_credits_1 = require("../../agents/codex-reset-credits");
const envVarCatalog_1 = require("../../../shared/envVarCatalog");
const LOG_CONTEXT = '[AgentDetector]';
const CONFIG_LOG_CONTEXT = '[AgentConfig]';
// Helper to create handler options with consistent context
const handlerOpts = (operation, context = LOG_CONTEXT) => ({
    context,
    operation,
});
function getCustomEnvVars(value) {
    if (!value || typeof value !== 'object' || !('customEnvVars' in value)) {
        return {};
    }
    const customEnvVars = value.customEnvVars;
    return customEnvVars && typeof customEnvVars === 'object'
        ? customEnvVars
        : {};
}
function isSshEnabled(value) {
    if (value === true || value === 1)
        return true;
    return typeof value === 'string' && (value === '1' || value.toLowerCase() === 'true');
}
function isLocalSession(session) {
    if (typeof session.sshRemoteId === 'string' && session.sshRemoteId.length > 0) {
        return false;
    }
    const sshRemoteConfig = session.sessionSshRemoteConfig;
    if (sshRemoteConfig &&
        typeof sshRemoteConfig === 'object' &&
        'enabled' in sshRemoteConfig &&
        isSshEnabled(sshRemoteConfig.enabled)) {
        return false;
    }
    return typeof session.cwd !== 'string' || !session.cwd.includes('://');
}
function collectKnownAuthPaths(agentEnvVars, sessions, toolType, envVarName, resolveKey) {
    const pathsByKey = new Map();
    const addPath = (envVars) => {
        const value = envVars[envVarName];
        if (typeof value !== 'string' || value.length === 0)
            return;
        const canonicalPath = resolveKey({ [envVarName]: value });
        if (!pathsByKey.has(canonicalPath)) {
            pathsByKey.set(canonicalPath, canonicalPath);
        }
    };
    addPath(agentEnvVars);
    for (const session of sessions) {
        if (session.toolType !== toolType || !isLocalSession(session))
            continue;
        addPath({ ...agentEnvVars, ...getCustomEnvVars(session) });
    }
    return Array.from(pathsByKey.values()).sort((a, b) => a.localeCompare(b));
}
/** One env-var record off a config or session, active or parked. */
function envVarRecord(value, field) {
    if (!value || typeof value !== 'object' || !(field in value))
        return {};
    const record = value[field];
    return record && typeof record === 'object' ? record : {};
}
// Copilot CLI built-in slash commands (always available in interactive mode)
const COPILOT_BUILTIN_COMMANDS = [
    'help',
    'clear',
    'compact',
    'context',
    'model',
    'usage',
    'session',
    'share',
    'mcp',
    'fleet',
    'tasks',
    'delegate',
    'review',
];
/**
 * Discover GitHub Copilot CLI slash commands.
 *
 * Unlike Claude Code (which emits commands via its init JSON event), Copilot
 * commands are interactive-only and cannot be discovered by spawning the CLI
 * in batch mode.  We return a static list of well-documented built-in commands.
 */
function discoverCopilotSlashCommands() {
    logger_1.logger.info(`Discovered ${COPILOT_BUILTIN_COMMANDS.length} Copilot slash commands`, LOG_CONTEXT);
    return COPILOT_BUILTIN_COMMANDS.map((cmd) => ({ name: cmd, description: '' }));
}
/**
 * Read descriptions for Claude Code skills from disk.
 *
 * Claude Code emits skill names via its init message but without descriptions,
 * so we read the frontmatter from each skill's SKILL.md (with skill.md fallback
 * for legacy layouts). Project-local skills take precedence over user-level skills.
 *
 * Returns a map of skill directory name → description. Names with no description
 * frontmatter are omitted rather than returned as empty strings, so the renderer
 * can fall back to its built-in description table.
 */
async function readClaudeSkillDescriptions(cwd) {
    const descriptions = new Map();
    const homeDir = os.homedir();
    const skillDirs = [
        path.join(cwd, '.claude', 'skills'), // project-local (wins)
        path.join(homeDir, '.claude', 'skills'), // user-level
    ];
    // Extract the YAML frontmatter block from a file so we don't pick up a
    // body line that happens to start with "description:". Matches the
    // bounded parser used by scanSkillsDir in claude.ts.
    const extractFrontmatter = (content) => {
        const trimmed = content.trimStart();
        if (!trimmed.startsWith('---'))
            return null;
        const endIndex = trimmed.indexOf('\n---', 3);
        if (endIndex === -1)
            return null;
        return trimmed.slice(3, endIndex);
    };
    for (const dir of skillDirs) {
        let entries;
        try {
            entries = await fs.promises.readdir(dir, { withFileTypes: true });
        }
        catch (error) {
            // Missing skills directory is the norm - skip. Anything else
            // (permission errors, IO errors) should surface to Sentry.
            if (isMissingEntryError(error))
                continue;
            throw error;
        }
        if (!Array.isArray(entries))
            continue;
        for (const entry of entries) {
            if (!entry.isDirectory())
                continue;
            if (descriptions.has(entry.name))
                continue; // project-local already set
            for (const candidate of ['SKILL.md', 'skill.md']) {
                let content;
                try {
                    content = await fs.promises.readFile(path.join(dir, entry.name, candidate), 'utf-8');
                }
                catch (error) {
                    if (isMissingEntryError(error))
                        continue;
                    throw error;
                }
                const frontmatter = extractFrontmatter(content);
                if (frontmatter) {
                    const match = frontmatter.match(/^description:\s*(.+)$/m);
                    if (match) {
                        descriptions.set(entry.name, match[1].trim().replace(/^["']|["']$/g, ''));
                    }
                }
                break;
            }
        }
    }
    return descriptions;
}
function isMissingEntryError(error) {
    const code = error?.code;
    return code === 'ENOENT' || code === 'ENOTDIR';
}
async function discoverOpenCodeSlashCommands(cwd) {
    const commands = new Map();
    // Strip YAML frontmatter (---\n...\n---) from command file content,
    // returning only the body text that serves as the prompt.
    const stripFrontmatter = (content) => {
        const trimmed = content.trimStart();
        if (!trimmed.startsWith('---'))
            return content;
        const endIndex = trimmed.indexOf('\n---', 3);
        if (endIndex === -1)
            return content;
        return trimmed.slice(endIndex + 4).trim();
    };
    // Helper: read .md files from a commands directory (name + content)
    const addCommandsFromDir = async (dir) => {
        let files;
        try {
            files = await fs.promises.readdir(dir);
        }
        catch (error) {
            if (error?.code === 'ENOENT') {
                logger_1.logger.debug(`OpenCode commands directory not found: ${dir}`, LOG_CONTEXT);
                return;
            }
            throw error;
        }
        for (const file of files) {
            if (!file.endsWith('.md'))
                continue;
            const name = file.replace(/\.md$/, '');
            if (commands.has(name))
                continue; // project-local wins over global
            try {
                const raw = await fs.promises.readFile(path.join(dir, file), 'utf-8');
                const prompt = stripFrontmatter(raw);
                commands.set(name, { name, prompt: prompt || undefined });
            }
            catch (error) {
                if (error?.code !== 'ENOENT')
                    throw error;
            }
        }
    };
    // Helper: read command definitions from an opencode.json config file
    const addCommandsFromConfig = async (configPath) => {
        let content;
        try {
            content = await fs.promises.readFile(configPath, 'utf-8');
        }
        catch (error) {
            if (error?.code === 'ENOENT') {
                logger_1.logger.debug(`OpenCode config not found: ${configPath}`, LOG_CONTEXT);
                return;
            }
            throw error;
        }
        const config = (0, agents_1.parseOpenCodeConfig)(content);
        if (!config) {
            logger_1.logger.warn(`OpenCode config has invalid JSON, skipping: ${configPath}`, LOG_CONTEXT);
            return;
        }
        if (config.command && typeof config.command === 'object' && !Array.isArray(config.command)) {
            for (const [name, value] of Object.entries(config.command)) {
                if (commands.has(name))
                    continue;
                const prompt = typeof value === 'string'
                    ? value
                    : typeof value?.prompt === 'string'
                        ? value.prompt
                        : undefined;
                commands.set(name, { name, prompt });
            }
        }
    };
    // Probe command directories and config files using shared path resolution
    for (const dir of (0, agents_1.getOpenCodeCommandDirs)(cwd)) {
        await addCommandsFromDir(dir);
    }
    for (const configPath of (0, agents_1.getOpenCodeConfigPaths)(cwd)) {
        await addCommandsFromConfig(configPath);
    }
    const commandList = Array.from(commands.values());
    logger_1.logger.info(`Discovered ${commandList.length} OpenCode slash commands`, LOG_CONTEXT);
    return commandList;
}
/**
 * Discover Codex slash commands by reading from disk.
 *
 * Codex commands come from these sources (checked in priority order):
 * 1. Project-local skills:  <cwd>/.codex/skills/<name>/SKILL.md
 * 2. User-global skills:    <CODEX_HOME>/skills/<name>/SKILL.md
 * 3. Project-local prompts: <cwd>/.codex/prompts/<name>.md
 * 4. User-global prompts:   <CODEX_HOME>/prompts/<name>.md
 *
 * Every discovered command carries the file body as its `prompt`, because
 * Maestro drives Codex through headless `codex exec`, where the CLI does not
 * expand `/name` itself - the renderer substitutes the body before sending
 * (see `useInputProcessing`), exactly as it already does for OpenCode.
 *
 * Codex's own built-in commands (/init, /compact, /review, ...) are excluded:
 * they are implemented inside the TUI and have no on-disk prompt to inline, so
 * offering them would send a literal "/compact" to the model.
 */
async function discoverCodexSlashCommands(cwd) {
    const commands = new Map();
    const addCommand = (name, content) => {
        if (commands.has(name))
            return; // project-local wins over global
        const doc = (0, agents_1.parseCodexMarkdownDoc)(content);
        // `user-invocable: false` marks a background/reference skill that Codex
        // itself never offers as a `/name`, so Maestro must not either.
        if (!doc.userInvocable)
            return;
        if (!doc.body)
            return;
        commands.set(name, { name, prompt: doc.body, description: doc.description });
    };
    // Skills: one directory per command, holding a SKILL.md.
    const addSkillsFromDir = async (dir) => {
        let entries;
        try {
            entries = await fs.promises.readdir(dir, { withFileTypes: true });
        }
        catch (error) {
            if (isMissingEntryError(error)) {
                logger_1.logger.debug(`Codex skills directory not found: ${dir}`, LOG_CONTEXT);
                return;
            }
            throw error;
        }
        for (const entry of entries) {
            if (!entry.isDirectory())
                continue;
            // `.system/` holds Codex's own internal skills, and dotted names are
            // hidden from its picker.
            if (entry.name.startsWith('.'))
                continue;
            if (commands.has(entry.name))
                continue;
            try {
                const raw = await fs.promises.readFile(path.join(dir, entry.name, 'SKILL.md'), 'utf-8');
                addCommand(entry.name, raw);
            }
            catch (error) {
                // A directory without a SKILL.md is not a skill.
                if (!isMissingEntryError(error))
                    throw error;
            }
        }
    };
    // Prompts: one .md file per command.
    const addPromptsFromDir = async (dir) => {
        let files;
        try {
            files = await fs.promises.readdir(dir);
        }
        catch (error) {
            if (isMissingEntryError(error)) {
                logger_1.logger.debug(`Codex prompts directory not found: ${dir}`, LOG_CONTEXT);
                return;
            }
            throw error;
        }
        for (const file of files) {
            if (!file.endsWith('.md'))
                continue;
            const name = file.replace(/\.md$/, '');
            if (commands.has(name))
                continue;
            try {
                addCommand(name, await fs.promises.readFile(path.join(dir, file), 'utf-8'));
            }
            catch (error) {
                if (!isMissingEntryError(error))
                    throw error;
            }
        }
    };
    for (const dir of (0, agents_1.getCodexSkillDirs)(cwd)) {
        await addSkillsFromDir(dir);
    }
    for (const dir of (0, agents_1.getCodexPromptDirs)(cwd)) {
        await addPromptsFromDir(dir);
    }
    const commandList = Array.from(commands.values());
    logger_1.logger.info(`Discovered ${commandList.length} Codex slash commands`, LOG_CONTEXT);
    return commandList;
}
/**
 * Get SSH remote configuration by ID from the settings store.
 * Returns undefined if not found or store not provided.
 * Note: Does not check the 'enabled' flag - if user explicitly selects a remote, we should try to use it.
 */
function getSshRemoteById(store, sshRemoteId) {
    if (!store) {
        logger_1.logger.warn(`${LOG_CONTEXT} Settings store not available for SSH remote lookup`, LOG_CONTEXT);
        return undefined;
    }
    const sshRemotes = store.get('sshRemotes', []);
    const config = sshRemotes.find((r) => r.id === sshRemoteId);
    if (!config) {
        logger_1.logger.warn(`${LOG_CONTEXT} SSH remote not found: ${sshRemoteId}`, LOG_CONTEXT);
        return undefined;
    }
    return config;
}
/** Drop every function-valued property so the object survives structured clone. */
function withoutFunctionProps(obj) {
    return Object.fromEntries(Object.entries(obj).filter(([, value]) => typeof value !== 'function'));
}
/**
 * Helper to strip non-serializable functions from agent configs.
 * Agent definitions carry arg builders (resumeArgs, modelArgs, additionalDirArgs,
 * argBuilder in configOptions, ...) that cannot be sent over IPC - a single one left
 * behind makes the whole detect response fail to clone, so this drops them by type
 * rather than by name.
 *
 * Also attaches the current capability snapshot (if any) for the requested
 * environment so renderer code can render status pills directly from the
 * detect result.
 */
function stripAgentFunctions(agent, sshRemoteId) {
    if (!agent)
        return null;
    const snapshot = agent.id ? capability_snapshot_1.capabilitySnapshots.get(agent.id, sshRemoteId) : undefined;
    return {
        ...withoutFunctionProps(agent),
        configOptions: agent.configOptions?.map(withoutFunctionProps),
        ...(snapshot ? { snapshot } : {}),
    };
}
/**
 * Detect agents on a remote SSH host.
 * Uses POSIX 'command -v' over SSH to check for agent binaries.
 * Includes a timeout to handle unreachable hosts gracefully.
 */
async function detectAgentsRemote(sshRemote) {
    const agents = [];
    const SSH_TIMEOUT_MS = 10000; // 10 second timeout per agent check
    // Track if we've had any successful connection to detect unreachable hosts
    let connectionSucceeded = false;
    let connectionError;
    for (const agentDef of agents_1.AGENT_DEFINITIONS) {
        // Build SSH command to check for the binary using POSIX 'command -v'.
        // Preferred over 'which' because it's a shell builtin (no PATH lookup needed),
        // avoids /usr/bin/which on hosts without it, and behaves consistently across
        // bash/dash/zsh. The command runs inside /bin/bash via buildSshCommand().
        const remoteOptions = {
            command: 'command',
            args: ['-v', agentDef.binaryName],
        };
        try {
            const sshCommand = await (0, ssh_command_builder_1.buildSshCommand)(sshRemote, remoteOptions);
            // Execute with timeout
            const resultPromise = (0, ssh_command_builder_1.execSshCommand)(sshRemote, sshCommand);
            const timeoutPromise = new Promise((_, reject) => {
                setTimeout(() => reject(new Error(`SSH connection timed out after ${SSH_TIMEOUT_MS / 1000}s`)), SSH_TIMEOUT_MS);
            });
            const result = await Promise.race([resultPromise, timeoutPromise]);
            // Check for SSH connection errors in stderr
            if (result.stderr &&
                (result.stderr.includes('Connection refused') ||
                    result.stderr.includes('Connection timed out') ||
                    result.stderr.includes('No route to host') ||
                    result.stderr.includes('Could not resolve hostname') ||
                    result.stderr.includes('Permission denied'))) {
                connectionError = result.stderr.trim().split('\n')[0];
                logger_1.logger.warn(`SSH connection error for ${sshRemote.host}: ${connectionError}`, LOG_CONTEXT);
            }
            else if (result.exitCode === 0 || result.exitCode === 1) {
                // Exit code 0 = found, 1 = not found (both indicate successful connection)
                connectionSucceeded = true;
            }
            // Strip ANSI/OSC escape sequences from output (shell integration sequences from interactive shells)
            const cleanedOutput = (0, stripAnsi_1.stripAnsi)(result.stdout);
            const available = result.exitCode === 0 && cleanedOutput.trim().length > 0;
            const path = available ? cleanedOutput.trim().split('\n')[0] : undefined;
            if (available) {
                logger_1.logger.info(`Agent "${agentDef.name}" found on remote at: ${path}`, LOG_CONTEXT);
            }
            else {
                logger_1.logger.debug(`Agent "${agentDef.name}" not found on remote`, LOG_CONTEXT);
            }
            agents.push({
                ...agentDef,
                available,
                path,
                capabilities: (0, agents_1.getAgentCapabilities)(agentDef.id),
                error: connectionError,
            });
            // Mirror remote detection into the snapshot store, keyed by the
            // stable SSH remote UUID so each host has its own readiness pill.
            // Skip when the observed state matches the existing snapshot -
            // otherwise an `agents:reprobe` for a single agent would emit
            // snapshot-updated broadcasts for every other agent on the host.
            if (agentDef.id !== 'terminal') {
                const existing = capability_snapshot_1.capabilitySnapshots.get(agentDef.id, sshRemote.id);
                if (available) {
                    if (existing?.status === 'auth_required') {
                        // no-op: reactive auth_required state stays intact
                    }
                    else if (existing?.status !== 'ok' || existing.path !== path) {
                        capability_snapshot_1.capabilitySnapshots.markOk(agentDef.id, { path }, sshRemote.id);
                    }
                }
                else if (!connectionError && existing?.status !== 'not_installed') {
                    capability_snapshot_1.capabilitySnapshots.markNotInstalled(agentDef.id, sshRemote.id);
                }
                else if (connectionError && existing?.status !== 'failed') {
                    // In-band SSH connection failure: stderr matched a connection
                    // error without throwing, so the catch below never runs. Resolve
                    // a pending `probing` snapshot (from an `agents:reprobe`) to
                    // `failed` instead of leaving the status pill spinning forever.
                    capability_snapshot_1.capabilitySnapshots.markFailed(agentDef.id, connectionError, sshRemote.id);
                }
            }
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            connectionError = errorMessage;
            logger_1.logger.warn(`Failed to check agent "${agentDef.name}" on remote: ${errorMessage}`, LOG_CONTEXT);
            agents.push({
                ...agentDef,
                available: false,
                capabilities: (0, agents_1.getAgentCapabilities)(agentDef.id),
                error: `Failed to connect: ${errorMessage}`,
            });
            if (agentDef.id !== 'terminal') {
                capability_snapshot_1.capabilitySnapshots.markFailed(agentDef.id, errorMessage, sshRemote.id);
            }
        }
    }
    // If no connection succeeded and we have an error, log a summary
    if (!connectionSucceeded && connectionError) {
        logger_1.logger.error(`Failed to connect to SSH remote ${sshRemote.host}: ${connectionError}`, LOG_CONTEXT);
    }
    // Piggyback a maestro-p availability probe on the same connection. The
    // Token Source selector disables the TUI option, and resolveClaudeSpawnMode
    // falls a remote TUI spawn back to API, when the remote can't run it. Only
    // when the connection actually worked - an unreachable host leaves the
    // availability unknown rather than caching a false.
    if (connectionSucceeded) {
        await (0, probeRemoteMaestroP_1.probeRemoteMaestroP)(sshRemote);
    }
    return agents;
}
/**
 * Register all Agent-related IPC handlers.
 *
 * These handlers provide agent detection and configuration management:
 * - Agent detection: detect, refresh, get
 * - Configuration: getConfig, setConfig, getConfigValue, setConfigValue
 * - Custom paths: setCustomPath, getCustomPath, getAllCustomPaths
 */
/**
 * Discover OpenCode slash commands from a remote SSH host.
 *
 * Reads .opencode/commands/*.md files and opencode.json command definitions
 * from the remote host using a single SSH invocation with execFileNoThrow.
 */
async function discoverOpenCodeSlashCommandsRemote(sshRemote, cwd) {
    // Shell script probes command directories and config files on the remote host.
    // All paths are static (no user-controlled interpolation).
    const commandDirs = [
        `${cwd}/.opencode/commands`,
        '~/.opencode/commands',
        '${XDG_CONFIG_HOME:-$HOME/.config}/opencode/commands',
    ];
    const configPaths = [
        `${cwd}/opencode.json`,
        '~/.opencode/opencode.json',
        '~/.opencode.json',
        '${XDG_CONFIG_HOME:-$HOME/.config}/opencode/opencode.json',
    ];
    const dirScript = commandDirs
        .map((dir) => `if [ -d ${dir} ]; then for f in ${dir}/*.md; do [ -f "$f" ] && echo "___CMD_FILE_START___ $(basename "$f")" && cat "$f" && echo "___CMD_FILE_END___"; done; fi`)
        .join('; ');
    const configScript = configPaths
        .map((p) => `if [ -f ${p} ]; then echo "___OPENCODE_CONFIG_START___"; cat ${p}; echo "___OPENCODE_CONFIG_END___"; fi`)
        .join('; ');
    const fullScript = `${dirScript}; ${configScript}`;
    const remoteOptions = {
        command: 'sh',
        args: ['-c', fullScript],
        env: sshRemote.remoteEnv,
    };
    try {
        const sshCommand = await (0, ssh_command_builder_1.buildSshCommand)(sshRemote, remoteOptions);
        const resultPromise = (0, ssh_command_builder_1.execSshCommand)(sshRemote, sshCommand);
        const timeoutPromise = new Promise((_, reject) => {
            setTimeout(() => reject(new Error('SSH slash command discovery timed out')), model_discovery_1.SSH_MODEL_TIMEOUT_MS);
        });
        const result = await Promise.race([resultPromise, timeoutPromise]);
        if (result.exitCode !== 0 && !result.stdout) {
            logger_1.logger.warn(`Remote slash command discovery failed on ${sshRemote.host}`, LOG_CONTEXT, {
                exitCode: result.exitCode,
                stderr: result.stderr?.substring(0, 500),
            });
            return [];
        }
        const commands = new Map();
        const output = result.stdout;
        // Parse .md command files
        const cmdFileRegex = /___CMD_FILE_START___ (.+?)\n([\s\S]*?)___CMD_FILE_END___/g;
        let match;
        while ((match = cmdFileRegex.exec(output)) !== null) {
            const filename = match[1].trim();
            const content = match[2].trim();
            const name = filename.replace(/\.md$/, '');
            if (!commands.has(name)) {
                // Strip YAML frontmatter
                let prompt = content;
                const trimmed = prompt.trimStart();
                if (trimmed.startsWith('---')) {
                    const endIndex = trimmed.indexOf('\n---', 3);
                    if (endIndex !== -1) {
                        prompt = trimmed.slice(endIndex + 4).trim();
                    }
                }
                commands.set(name, { name, prompt: prompt || undefined });
            }
        }
        // Parse config file command definitions
        const configBlocks = output.split('___OPENCODE_CONFIG_START___').slice(1);
        for (const block of configBlocks) {
            const endIdx = block.indexOf('___OPENCODE_CONFIG_END___');
            const jsonStr = endIdx >= 0 ? block.slice(0, endIdx).trim() : block.trim();
            if (!jsonStr)
                continue;
            const config = (0, agents_1.parseOpenCodeConfig)(jsonStr);
            if (!config?.command || typeof config.command !== 'object')
                continue;
            for (const [name, value] of Object.entries(config.command)) {
                if (commands.has(name))
                    continue;
                const prompt = typeof value === 'string'
                    ? value
                    : typeof value?.prompt === 'string'
                        ? value.prompt
                        : undefined;
                commands.set(name, { name, prompt });
            }
        }
        const commandList = Array.from(commands.values());
        logger_1.logger.info(`Discovered ${commandList.length} OpenCode slash commands on remote ${sshRemote.host}`, LOG_CONTEXT);
        return commandList;
    }
    catch (error) {
        if (error instanceof Error && error.message.includes('timed out')) {
            logger_1.logger.warn(`Timed out discovering slash commands on ${sshRemote.host}`, LOG_CONTEXT);
            return [];
        }
        logger_1.logger.warn(`Failed to discover slash commands on ${sshRemote.host}`, LOG_CONTEXT, { error });
        return [];
    }
}
function registerAgentsHandlers(deps) {
    require('../../stats/sidebar-quota').registerSidebarQuota(deps);
    const { getAgentDetector, agentConfigsStore, settingsStore, sessionsStore } = deps;
    // Detect all available agents (supports SSH remote detection via optional sshRemoteId)
    electron_1.ipcMain.handle('agents:detect', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('detect'), async (sshRemoteId) => {
        // If SSH remote ID provided, detect agents on remote host
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                // Return all agents as unavailable with error info instead of throwing
                logger_1.logger.warn(`SSH remote not found or disabled: ${sshRemoteId}, returning unavailable agents`, LOG_CONTEXT);
                return agents_1.AGENT_DEFINITIONS.map((agentDef) => stripAgentFunctions({
                    ...agentDef,
                    available: false,
                    path: undefined,
                    capabilities: (0, agents_1.getAgentCapabilities)(agentDef.id),
                    error: `SSH remote configuration not found: ${sshRemoteId}`,
                }, sshRemoteId));
            }
            logger_1.logger.info(`Detecting agents on remote host: ${sshConfig.host}`, LOG_CONTEXT);
            const agents = await detectAgentsRemote(sshConfig);
            logger_1.logger.info(`Detected ${agents.filter((a) => a.available).length} agents on remote`, LOG_CONTEXT, {
                agents: agents.map((a) => a.id),
            });
            return agents.map((a) => stripAgentFunctions(a, sshConfig.id));
        }
        // Local detection
        const agentDetector = (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector');
        logger_1.logger.info('Detecting available agents', LOG_CONTEXT);
        const agents = await agentDetector.detectAgents();
        logger_1.logger.info(`Detected ${agents.length} agents`, LOG_CONTEXT, {
            agents: agents.map((a) => a.id),
        });
        // Strip argBuilder functions before sending over IPC
        return agents.map((a) => stripAgentFunctions(a));
    }));
    // Refresh agent detection with debug info (clears cache and returns detailed error info)
    electron_1.ipcMain.handle('agents:refresh', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('refresh'), async (agentId) => {
        const agentDetector = (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector');
        // Clear the cache to force re-detection
        agentDetector.clearCache();
        // Get environment info for debugging
        const envPath = process.env.PATH || '';
        const homeDir = process.env.HOME || '';
        // Detect all agents fresh
        const agents = await agentDetector.detectAgents();
        // If a specific agent was requested, return detailed debug info
        if (agentId) {
            const agent = agents.find((a) => a.id === agentId);
            const command = (0, platformDetection_1.getWhichCommand)();
            // Try to find the binary manually to get error info
            const debugInfo = {
                agentId,
                available: agent?.available || false,
                path: agent?.path || null,
                binaryName: agent?.binaryName || agentId,
                envPath,
                homeDir,
                platform: process.platform,
                whichCommand: command,
                error: null,
            };
            if (!agent?.available) {
                // Try running which/where to get error output
                const result = await (0, execFile_1.execFileNoThrow)(command, [agent?.binaryName || agentId]);
                debugInfo.error =
                    result.exitCode !== 0
                        ? `${command} ${agent?.binaryName || agentId} failed (exit code ${result.exitCode}): ${result.stderr || 'Binary not found in PATH'}`
                        : null;
            }
            logger_1.logger.info(`Agent refresh debug info for ${agentId}`, LOG_CONTEXT, debugInfo);
            return { agents: agents.map((a) => stripAgentFunctions(a)), debugInfo };
        }
        logger_1.logger.info(`Refreshed agent detection`, LOG_CONTEXT, {
            agents: agents.map((a) => ({ id: a.id, available: a.available, path: a.path })),
        });
        return { agents: agents.map((a) => stripAgentFunctions(a)), debugInfo: null };
    }));
    // Get a specific agent by ID (supports SSH remote detection via optional sshRemoteId)
    electron_1.ipcMain.handle('agents:get', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('get'), async (agentId, sshRemoteId) => {
        logger_1.logger.debug(`Getting agent: ${agentId}`, LOG_CONTEXT, { sshRemoteId });
        // If SSH remote ID provided, detect agent on remote host
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                logger_1.logger.warn(`SSH remote not found or disabled: ${sshRemoteId}`, LOG_CONTEXT);
                // Return the agent definition with unavailable status
                const agentDef = agents_1.AGENT_DEFINITIONS.find((a) => a.id === agentId);
                if (!agentDef) {
                    throw new Error(`Unknown agent: ${agentId}`);
                }
                return stripAgentFunctions({
                    ...agentDef,
                    available: false,
                    path: undefined,
                    capabilities: (0, agents_1.getAgentCapabilities)(agentDef.id),
                    error: `SSH remote configuration not found: ${sshRemoteId}`,
                }, sshRemoteId);
            }
            logger_1.logger.info(`Getting agent ${agentId} on remote host: ${sshConfig.host}`, LOG_CONTEXT);
            // Find the agent definition
            const agentDef = agents_1.AGENT_DEFINITIONS.find((a) => a.id === agentId);
            if (!agentDef) {
                throw new Error(`Unknown agent: ${agentId}`);
            }
            // Build SSH command to check for the binary using POSIX 'command -v'.
            // See detectAgentsRemote() for rationale.
            const remoteOptions = {
                command: 'command',
                args: ['-v', agentDef.binaryName],
            };
            try {
                const sshCommand = await (0, ssh_command_builder_1.buildSshCommand)(sshConfig, remoteOptions);
                logger_1.logger.info(`Executing SSH detection command for '${agentDef.binaryName}'`, LOG_CONTEXT, {
                    command: sshCommand.command,
                    args: sshCommand.args,
                });
                // Execute with timeout
                const SSH_TIMEOUT_MS = 10000;
                const resultPromise = (0, ssh_command_builder_1.execSshCommand)(sshConfig, sshCommand);
                const timeoutPromise = new Promise((_, reject) => {
                    setTimeout(() => reject(new Error(`SSH connection timed out after ${SSH_TIMEOUT_MS / 1000}s`)), SSH_TIMEOUT_MS);
                });
                const result = await Promise.race([resultPromise, timeoutPromise]);
                logger_1.logger.info(`SSH command result for '${agentDef.binaryName}'`, LOG_CONTEXT, {
                    exitCode: result.exitCode,
                    stdout: result.stdout,
                    stderr: result.stderr,
                });
                // Check for SSH connection errors
                let connectionError;
                if (result.stderr &&
                    (result.stderr.includes('Connection refused') ||
                        result.stderr.includes('Connection timed out') ||
                        result.stderr.includes('No route to host') ||
                        result.stderr.includes('Could not resolve hostname') ||
                        result.stderr.includes('Permission denied'))) {
                    connectionError = result.stderr.trim().split('\n')[0];
                    logger_1.logger.warn(`SSH connection error for ${sshConfig.host}: ${connectionError}`, LOG_CONTEXT);
                }
                // Strip ANSI/OSC escape sequences from output
                const cleanedOutput = (0, stripAnsi_1.stripAnsi)(result.stdout);
                const available = result.exitCode === 0 && cleanedOutput.trim().length > 0;
                const path = available ? cleanedOutput.trim().split('\n')[0] : undefined;
                if (available) {
                    logger_1.logger.info(`Agent "${agentDef.name}" found on remote at: ${path}`, LOG_CONTEXT);
                }
                else {
                    logger_1.logger.debug(`Agent "${agentDef.name}" not found on remote`, LOG_CONTEXT);
                }
                if (agentDef.id !== 'terminal') {
                    if (available) {
                        const existing = capability_snapshot_1.capabilitySnapshots.get(agentDef.id, sshConfig.id);
                        if (existing?.status !== 'auth_required') {
                            capability_snapshot_1.capabilitySnapshots.markOk(agentDef.id, { path }, sshConfig.id);
                        }
                    }
                    else if (!connectionError) {
                        capability_snapshot_1.capabilitySnapshots.markNotInstalled(agentDef.id, sshConfig.id);
                    }
                }
                return stripAgentFunctions({
                    ...agentDef,
                    available,
                    path,
                    capabilities: (0, agents_1.getAgentCapabilities)(agentDef.id),
                    error: connectionError,
                }, sshConfig.id);
            }
            catch (error) {
                const errorMessage = error instanceof Error ? error.message : String(error);
                logger_1.logger.warn(`Failed to check agent "${agentDef.name}" on remote: ${errorMessage}`, LOG_CONTEXT);
                if (agentDef.id !== 'terminal') {
                    capability_snapshot_1.capabilitySnapshots.markFailed(agentDef.id, errorMessage, sshConfig.id);
                }
                return stripAgentFunctions({
                    ...agentDef,
                    available: false,
                    capabilities: (0, agents_1.getAgentCapabilities)(agentDef.id),
                    error: `Failed to connect: ${errorMessage}`,
                }, sshConfig.id);
            }
        }
        // Local detection
        const agentDetector = (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector');
        const agent = await agentDetector.getAgent(agentId);
        // Debug logging for agent availability
        logger_1.logger.debug(`Agent retrieved: ${agentId}`, LOG_CONTEXT, {
            available: agent?.available,
            hasPath: !!agent?.path,
            path: agent?.path,
            command: agent?.command,
            hasCustomPath: !!agent?.customPath,
            customPath: agent?.customPath,
        });
        // Strip argBuilder functions before sending over IPC
        return stripAgentFunctions(agent);
    }));
    // Get capabilities for a specific agent
    electron_1.ipcMain.handle('agents:getCapabilities', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getCapabilities'), async (agentId) => {
        logger_1.logger.debug(`Getting capabilities for agent: ${agentId}`, LOG_CONTEXT);
        return (0, agents_1.getAgentCapabilities)(agentId);
    }));
    // Get capabilities for EVERY known agent type in one round trip.
    // The renderer capability cache is otherwise only populated for the agent
    // types the user has actually opened, which makes "never looked it up"
    // indistinguishable from "unsupported" for background work such as CLI
    // dispatch. The lookup is a synchronous static map, so this is cheap.
    electron_1.ipcMain.handle('agents:getAllCapabilities', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getAllCapabilities'), async () => {
        const all = {};
        for (const agentDef of agents_1.AGENT_DEFINITIONS) {
            all[agentDef.id] = (0, agents_1.getAgentCapabilities)(agentDef.id);
        }
        logger_1.logger.debug(`Getting capabilities for all ${Object.keys(all).length} agents`, LOG_CONTEXT);
        return all;
    }));
    // Get all configuration for an agent
    // Merges stored config with defaults from agent's configOptions
    electron_1.ipcMain.handle('agents:getConfig', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getConfig', CONFIG_LOG_CONTEXT), async (agentId) => {
        const allConfigs = agentConfigsStore.get('configs', {});
        const storedConfig = allConfigs[agentId] || {};
        // Get defaults from agent definition's configOptions
        const agentDef = agents_1.AGENT_DEFINITIONS.find((a) => a.id === agentId);
        const defaults = {};
        if (agentDef?.configOptions) {
            for (const option of agentDef.configOptions) {
                if (option.default !== undefined) {
                    defaults[option.key] = option.default;
                }
            }
        }
        // Merge: stored config takes precedence over defaults
        return { ...defaults, ...storedConfig };
    }));
    // Set all configuration for an agent
    electron_1.ipcMain.handle('agents:setConfig', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('setConfig', CONFIG_LOG_CONTEXT), async (agentId, config) => {
        const allConfigs = agentConfigsStore.get('configs', {});
        allConfigs[agentId] = config;
        agentConfigsStore.set('configs', allConfigs);
        logger_1.logger.info(`Updated config for agent: ${agentId}`, CONFIG_LOG_CONTEXT, config);
        return true;
    }));
    // Get a specific configuration value for an agent
    // Falls back to default from agent's configOptions if not stored
    electron_1.ipcMain.handle('agents:getConfigValue', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getConfigValue', CONFIG_LOG_CONTEXT), async (agentId, key) => {
        const allConfigs = agentConfigsStore.get('configs', {});
        const agentConfig = allConfigs[agentId] || {};
        // Return stored value if present
        if (agentConfig[key] !== undefined) {
            return agentConfig[key];
        }
        // Fall back to default from agent definition
        const agentDef = agents_1.AGENT_DEFINITIONS.find((a) => a.id === agentId);
        const option = agentDef?.configOptions?.find((o) => o.key === key);
        return option?.default;
    }));
    // Set a specific configuration value for an agent
    electron_1.ipcMain.handle('agents:setConfigValue', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('setConfigValue', CONFIG_LOG_CONTEXT), async (agentId, key, value) => {
        const allConfigs = agentConfigsStore.get('configs', {});
        if (!allConfigs[agentId]) {
            allConfigs[agentId] = {};
        }
        allConfigs[agentId][key] = value;
        agentConfigsStore.set('configs', allConfigs);
        logger_1.logger.debug(`Updated config ${key} for agent ${agentId}`, CONFIG_LOG_CONTEXT, { value });
        return true;
    }));
    // Set custom path for an agent - used when agent is not in standard PATH locations
    electron_1.ipcMain.handle('agents:setCustomPath', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('setCustomPath', CONFIG_LOG_CONTEXT), async (agentId, customPath) => {
        const agentDetector = (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector');
        const allConfigs = agentConfigsStore.get('configs', {});
        if (!allConfigs[agentId]) {
            allConfigs[agentId] = {};
        }
        if (customPath) {
            allConfigs[agentId].customPath = customPath;
            logger_1.logger.info(`Set custom path for agent ${agentId}: ${customPath}`, CONFIG_LOG_CONTEXT);
        }
        else {
            delete allConfigs[agentId].customPath;
            logger_1.logger.info(`Cleared custom path for agent ${agentId}`, CONFIG_LOG_CONTEXT);
        }
        agentConfigsStore.set('configs', allConfigs);
        // Update agent detector with all custom paths
        const allCustomPaths = {};
        for (const [id, config] of Object.entries(allConfigs)) {
            if (config && typeof config === 'object' && 'customPath' in config && config.customPath) {
                allCustomPaths[id] = config.customPath;
            }
        }
        agentDetector.setCustomPaths(allCustomPaths);
        return true;
    }));
    // Get custom path for an agent
    electron_1.ipcMain.handle('agents:getCustomPath', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getCustomPath', CONFIG_LOG_CONTEXT), async (agentId) => {
        const allConfigs = agentConfigsStore.get('configs', {});
        return allConfigs[agentId]?.customPath || null;
    }));
    // Get all custom paths for agents
    electron_1.ipcMain.handle('agents:getAllCustomPaths', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getAllCustomPaths', CONFIG_LOG_CONTEXT), async () => {
        const allConfigs = agentConfigsStore.get('configs', {});
        const customPaths = {};
        for (const [agentId, config] of Object.entries(allConfigs)) {
            if (config && typeof config === 'object' && 'customPath' in config && config.customPath) {
                customPaths[agentId] = config.customPath;
            }
        }
        return customPaths;
    }));
    // Set custom CLI arguments for an agent - arbitrary args appended to all agent invocations
    electron_1.ipcMain.handle('agents:setCustomArgs', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('setCustomArgs', CONFIG_LOG_CONTEXT), async (agentId, customArgs) => {
        const allConfigs = agentConfigsStore.get('configs', {});
        if (!allConfigs[agentId]) {
            allConfigs[agentId] = {};
        }
        if (customArgs && customArgs.trim()) {
            allConfigs[agentId].customArgs = customArgs.trim();
            logger_1.logger.info(`Set custom args for agent ${agentId}: ${customArgs}`, CONFIG_LOG_CONTEXT);
        }
        else {
            delete allConfigs[agentId].customArgs;
            logger_1.logger.info(`Cleared custom args for agent ${agentId}`, CONFIG_LOG_CONTEXT);
        }
        agentConfigsStore.set('configs', allConfigs);
        return true;
    }));
    // Get custom CLI arguments for an agent
    electron_1.ipcMain.handle('agents:getCustomArgs', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getCustomArgs', CONFIG_LOG_CONTEXT), async (agentId) => {
        const allConfigs = agentConfigsStore.get('configs', {});
        return allConfigs[agentId]?.customArgs || null;
    }));
    // Get all custom CLI arguments for agents
    electron_1.ipcMain.handle('agents:getAllCustomArgs', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getAllCustomArgs', CONFIG_LOG_CONTEXT), async () => {
        const allConfigs = agentConfigsStore.get('configs', {});
        const customArgs = {};
        for (const [agentId, config] of Object.entries(allConfigs)) {
            if (config && typeof config === 'object' && 'customArgs' in config && config.customArgs) {
                customArgs[agentId] = config.customArgs;
            }
        }
        return customArgs;
    }));
    // Set custom environment variables for an agent - passed to all agent invocations
    electron_1.ipcMain.handle('agents:setCustomEnvVars', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('setCustomEnvVars', CONFIG_LOG_CONTEXT), async (agentId, customEnvVars) => {
        const allConfigs = agentConfigsStore.get('configs', {});
        if (!allConfigs[agentId]) {
            allConfigs[agentId] = {};
        }
        if (customEnvVars && Object.keys(customEnvVars).length > 0) {
            allConfigs[agentId].customEnvVars = customEnvVars;
            logger_1.logger.info(`Set custom env vars for agent ${agentId}`, CONFIG_LOG_CONTEXT, {
                keys: Object.keys(customEnvVars),
            });
        }
        else {
            delete allConfigs[agentId].customEnvVars;
            logger_1.logger.info(`Cleared custom env vars for agent ${agentId}`, CONFIG_LOG_CONTEXT);
        }
        agentConfigsStore.set('configs', allConfigs);
        return true;
    }));
    // Get custom environment variables for an agent
    electron_1.ipcMain.handle('agents:getCustomEnvVars', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getCustomEnvVars', CONFIG_LOG_CONTEXT), async (agentId) => {
        const allConfigs = agentConfigsStore.get('configs', {});
        return allConfigs[agentId]?.customEnvVars || null;
    }));
    // Get all custom environment variables for agents
    electron_1.ipcMain.handle('agents:getAllCustomEnvVars', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getAllCustomEnvVars', CONFIG_LOG_CONTEXT), async () => {
        const allConfigs = agentConfigsStore.get('configs', {});
        const customEnvVars = {};
        for (const [agentId, config] of Object.entries(allConfigs)) {
            if (config &&
                typeof config === 'object' &&
                'customEnvVars' in config &&
                config.customEnvVars) {
                customEnvVars[agentId] = config.customEnvVars;
            }
        }
        return customEnvVars;
    }));
    // Return only account paths explicitly configured on local sessions or
    // agent settings. This deliberately does not inspect the filesystem: stale
    // config directories can trigger provider OAuth flows when sampled.
    electron_1.ipcMain.handle('agents:getKnownAuthDirs', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getKnownAuthDirs', CONFIG_LOG_CONTEXT), async () => {
        const allConfigs = agentConfigsStore.get('configs', {});
        const sessions = sessionsStore?.get('sessions', []) ?? [];
        return {
            claudeConfigDirs: collectKnownAuthPaths(getCustomEnvVars(allConfigs['claude-code']), sessions, 'claude-code', 'CLAUDE_CONFIG_DIR', claudeUsageStore_1.resolveConfigDirKey),
            codexHomes: collectKnownAuthPaths(getCustomEnvVars(allConfigs.codex), sessions, 'codex', 'CODEX_HOME', codexUsageStore_1.resolveCodexHomeKey),
        };
    }));
    // Names the user has already set, so the env-var editors can offer them back
    // instead of asking everyone to retype a variable they configured once. Only
    // names travel; values stay where they were set, because a remembered value
    // is often a credential and nothing here needs one.
    electron_1.ipcMain.handle('agents:getKnownEnvVarKeys', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getKnownEnvVarKeys', CONFIG_LOG_CONTEXT), async () => {
        const allConfigs = agentConfigsStore.get('configs', {});
        const sessions = sessionsStore?.get('sessions', []) ?? [];
        const byProvider = new Map();
        const remember = (toolType, source) => {
            if (typeof toolType !== 'string' || toolType.length === 0)
                return;
            const keys = [
                ...(0, envVarCatalog_1.rememberableEnvVarKeys)(envVarRecord(source, 'customEnvVars')),
                ...(0, envVarCatalog_1.rememberableEnvVarKeys)(envVarRecord(source, 'customEnvVarsDisabled')),
            ];
            if (keys.length === 0)
                return;
            let bucket = byProvider.get(toolType);
            if (!bucket) {
                bucket = new Set();
                byProvider.set(toolType, bucket);
            }
            for (const key of keys)
                bucket.add(key);
        };
        for (const [toolType, config] of Object.entries(allConfigs)) {
            if (config && typeof config === 'object') {
                remember(toolType, config);
            }
        }
        for (const session of sessions) {
            if (session && typeof session === 'object') {
                remember(session.toolType, session);
            }
        }
        const globalKeys = new Set([
            ...(0, envVarCatalog_1.rememberableEnvVarKeys)(settingsStore?.get('shellEnvVars', {})),
            ...(0, envVarCatalog_1.rememberableEnvVarKeys)(settingsStore?.get('shellEnvVarsDisabled', {})),
        ]);
        return {
            byProvider: Object.fromEntries(Array.from(byProvider.entries())
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([toolType, keys]) => [
                toolType,
                Array.from(keys).sort((a, b) => a.localeCompare(b)),
            ])),
            global: Array.from(globalKeys).sort((a, b) => a.localeCompare(b)),
        };
    }));
    // Discover available models for an agent that supports model selection
    // Supports SSH remote discovery via optional sshRemoteId parameter
    electron_1.ipcMain.handle('agents:getModels', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getModels'), async (agentId, forceRefresh, sshRemoteId) => {
        // A forced discovery also broadcasts the list to every open picker.
        return (0, model_discovery_1.discoverAgentModels)({
            getAgentDetector: () => (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector'),
            getSshRemote: (id) => getSshRemoteById(settingsStore, id),
        }, { agentId, forceRefresh: forceRefresh ?? false, sshRemoteId });
    }));
    electron_1.ipcMain.handle('agents:getAntigravityModelCatalog', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getAntigravityModelCatalog'), async (forceRefresh, sshRemoteId) =>
        (0, model_discovery_1.discoverAntigravityModelCatalog)({
            getAgentDetector: () => (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector'),
            getSshRemote: id => getSshRemoteById(settingsStore, id),
        }, forceRefresh === true, sshRemoteId)));
    electron_1.ipcMain.handle('agents:getModelCapabilities', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getModelCapabilities'), async (agentId, customPath, sshRemoteId) => {
        const agentDetector = (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector');
        return agentDetector.getModelCapabilities(agentId, customPath, sshRemoteId);
    }));
    // Discover available values for a dynamic select config option
    electron_1.ipcMain.handle('agents:getConfigOptions', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getConfigOptions'), async (agentId, optionKey, forceRefresh) => {
        const agentDetector = (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector');
        return agentDetector.discoverConfigOptions(agentId, optionKey, forceRefresh ?? false);
    }));
    // Discover available slash commands for an agent by spawning it briefly
    // This allows the UI to show available commands before the user sends their first message
    electron_1.ipcMain.handle('agents:discoverSlashCommands', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('discoverSlashCommands'), async (agentId, cwd, customPath, sshRemoteId) => {
        const agentDetector = (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector');
        logger_1.logger.info(`Discovering slash commands for agent: ${agentId} in ${cwd}`, LOG_CONTEXT);
        // SSH remote: discover OpenCode commands from remote host
        if (agentId === 'opencode' && sshRemoteId) {
            const sshRemote = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshRemote) {
                logger_1.logger.warn(`SSH remote ${sshRemoteId} not found for slash command discovery`, LOG_CONTEXT);
                return null;
            }
            return discoverOpenCodeSlashCommandsRemote(sshRemote, cwd);
        }
        const agent = await agentDetector.getAgent(agentId);
        if (!agent?.available) {
            logger_1.logger.warn(`Agent ${agentId} not available for slash command discovery`, LOG_CONTEXT);
            return null;
        }
        // Agent-specific discovery paths
        if (agentId === 'opencode') {
            return discoverOpenCodeSlashCommands(cwd);
        }
        if (agentId === 'codex') {
            // Codex skills/prompts live on the machine that runs the CLI.
            // For an SSH-remote agent that is the remote host, so return
            // nothing rather than offering this machine's commands - a
            // command the remote Codex has never heard of is worse than none.
            if (sshRemoteId) {
                logger_1.logger.debug('Skipping Codex slash command discovery for SSH remote agent', LOG_CONTEXT);
                return null;
            }
            return discoverCodexSlashCommands(cwd);
        }
        if (agentId === 'copilot-cli') {
            return discoverCopilotSlashCommands();
        }
        // Only Claude Code supports slash command discovery via init message
        if (agentId !== 'claude-code') {
            logger_1.logger.debug(`Agent ${agentId} does not support slash command discovery`, LOG_CONTEXT);
            return null;
        }
        try {
            // Use custom path if provided, otherwise use detected path
            const commandPath = customPath || agent.path || agent.command;
            // Check if the command path exists before attempting to spawn
            if (!fs.existsSync(commandPath)) {
                logger_1.logger.warn(`Command path does not exist for slash command discovery: ${commandPath}`, LOG_CONTEXT);
                return null;
            }
            // The init message of a `/help` probe names every command; see
            // claude-slash-command-probe.ts.
            const names = await (0, claude_slash_command_probe_1.probeClaudeSlashCommands)(commandPath, cwd);
            if (!names)
                return null;
            logger_1.logger.info(`Discovered ${names.length} slash commands for ${agentId}`, LOG_CONTEXT);
            // Description enrichment is best-effort: a permission/IO
            // error on the skills dir shouldn't lose the user's
            // entire slash-command list. Capture the exception for
            // Sentry and fall back to names-only.
            let skillDescriptions = new Map();
            try {
                skillDescriptions = await readClaudeSkillDescriptions(cwd);
            }
            catch (err) {
                void (0, sentry_1.captureException)(err);
                logger_1.logger.warn(`Skill description enrichment failed; returning slash commands without descriptions`, LOG_CONTEXT, { error: String(err) });
            }
            return names.map((name) => {
                const lookupKey = name.startsWith('/') ? name.slice(1) : name;
                const description = skillDescriptions.get(lookupKey);
                return description ? { name, description } : { name };
            });
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error(`Error discovering slash commands for ${agentId}`, LOG_CONTEXT, {
                error: String(error),
            });
            return null;
        }
    }));
    // Get the persisted capability snapshot for a single agent in a given
    // environment (local or per-SSH-remote). Returns null when no snapshot
    // has been written yet - callers should fall back to detection.
    electron_1.ipcMain.handle('agents:getSnapshot', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getSnapshot'), async (agentId, sshRemoteId) => {
        return capability_snapshot_1.capabilitySnapshots.get(agentId, sshRemoteId) ?? null;
    }));
    // Auto-detected maestro-p binary path (bundled with the app). The renderer's
    // AgentConfigPanel shows this as helper text for the Batch Mode path override.
    // Returns null when no bundled script can be located - usually means the user
    // is running a dev build without `npm run build` having produced
    // `dist/cli/maestro-p.js`.
    electron_1.ipcMain.handle('agents:getMaestroPDetectedPath', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getMaestroPDetectedPath'), async () => {
        return (0, claude_usage_startup_1.getMaestroPBinPath)();
    }));
    // Whether `maestro-p` is on the PATH of an SSH remote. The AgentConfigPanel
    // uses this to disable the TUI token-source option (and default an
    // unconfigured remote agent to API) when the remote can't run it. Returns a
    // fresh cached result, otherwise probes the remote on demand. `null` means
    // the availability could not be determined (no such remote / unreachable).
    //
    // `force` bypasses the TTL cache and re-probes the remote immediately - wired
    // to the Refresh button next to the Claude Token Source selector, so a user
    // who just installed maestro-p on the remote can re-check without waiting out
    // the 5-minute cache window.
    electron_1.ipcMain.handle('agents:getRemoteMaestroPAvailable', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getRemoteMaestroPAvailable'), async (sshRemoteId, force) => {
        if (!sshRemoteId) {
            return null;
        }
        const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
        if (!sshConfig) {
            return null;
        }
        if (force) {
            return (await (0, probeRemoteMaestroP_1.probeRemoteMaestroP)(sshConfig)) ?? null;
        }
        return (await (0, probeRemoteMaestroP_1.ensureRemoteMaestroPProbed)(sshConfig)) ?? null;
    }));
    // Get every persisted snapshot - used by the renderer at startup to
    // hydrate the agents store before the first live detection completes.
    electron_1.ipcMain.handle('agents:getAllSnapshots', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getAllSnapshots'), async () => capability_snapshot_1.capabilitySnapshots.getAll()));
    // Re-probe a single agent: clear its snapshot, then run detection so a
    // fresh status emits via the snapshot-updated event channel. The
    // returned snapshot reflects the post-detection state.
    electron_1.ipcMain.handle('agents:reprobe', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('reprobe'), async (agentId, sshRemoteId) => {
        // `terminal` is internal - detection paths intentionally skip it,
        // so a probe call would leave the snapshot stuck at `probing` forever.
        if (agentId === 'terminal') {
            return null;
        }
        capability_snapshot_1.capabilitySnapshots.clear(agentId, sshRemoteId);
        if (sshRemoteId) {
            const sshConfig = getSshRemoteById(settingsStore, sshRemoteId);
            if (!sshConfig) {
                capability_snapshot_1.capabilitySnapshots.markFailed(agentId, `SSH remote not found: ${sshRemoteId}`, sshRemoteId);
                return capability_snapshot_1.capabilitySnapshots.get(agentId, sshRemoteId) ?? null;
            }
            capability_snapshot_1.capabilitySnapshots.markProbing(agentId, sshRemoteId);
            // `detectAgentsRemote` enumerates every agent on the remote in
            // one SSH round-trip per binary. Other agents' snapshots only
            // flip when their detected state actually changes (see
            // `markOk` + detector's change-suppression logic) so the
            // requested agent is the dominant signal.
            await detectAgentsRemote(sshConfig);
            return capability_snapshot_1.capabilitySnapshots.get(agentId, sshRemoteId) ?? null;
        }
        const agentDetector = (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector');
        capability_snapshot_1.capabilitySnapshots.markProbing(agentId);
        agentDetector.clearCache();
        agentDetector.clearModelCache(agentId);
        await agentDetector.detectAgents();
        return capability_snapshot_1.capabilitySnapshots.get(agentId) ?? null;
    }));
    // Snapshot mirror for the renderer: returns every RETAINED Claude plan usage
    // snapshot keyed by canonical CLAUDE_CONFIG_DIR - expired ones included, so a
    // panel row keeps its last known bars (the UI badges them stale) rather than
    // vanishing 24h after the account's last agent moved away. Decision paths
    // (mode selector, spawner) read the live map instead. The renderer's
    // claudeUsageStore lazily fetches via this handler on first read and re-fetches
    // whenever `process:claude-mode-resolved` arrives (the only signal that
    // `sampleUsage()` may have refreshed the on-disk map). A snapshot whose
    // config dir was deleted is forgotten here, or its row would outlive the
    // account by the whole retention period.
    electron_1.ipcMain.handle('agents:getClaudeUsageSnapshots', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getClaudeUsageSnapshots'), async () => {
        return (0, quotaAccountsStore_1.dropSnapshotsForMissingAccounts)((0, claudeUsageStore_1.getRetainedSnapshots)(), claudeUsageStore_1.forgetSnapshots);
    }));
    // Every Claude account this machine has: the `~/.claude-*` dirs on disk plus
    // the ones Maestro has actually sampled (`quotaAccountsStore`). The second
    // source is what keeps an account the discovery sweep cannot see - symlinked,
    // outside $HOME, or named like a backup - on the dashboard once its agents
    // move away. Remembered accounts whose dir is gone are forgotten here.
    electron_1.ipcMain.handle('agents:getClaudeUsageAccountKeys', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getClaudeUsageAccountKeys'), async () => {
        const configDirs = await (0, claude_usage_startup_1.discoverClaudeConfigDirs)();
        const keys = new Set(configDirs.map((configDir) => (0, claudeUsageStore_1.resolveConfigDirKey)({ CLAUDE_CONFIG_DIR: configDir })));
        for (const key of await (0, quotaAccountsStore_1.pruneMissingQuotaAccounts)('claude-code')) {
            keys.add(key);
        }
        return Array.from(keys);
    }));
    // Best-effort estimate of when a paused agent's provider limit window reopens,
    // used by auto-resume (Phase 3) to schedule its next probe. Claude reads its
    // cached usage snapshot; other providers return undefined (fixed-interval
    // fallback). Never throws - the renderer treats the result as advisory.
    electron_1.ipcMain.handle('agents:getLimitResetAt', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getLimitResetAt'), async (agentId, claudeConfigDir) => {
        return (0, limitResetEstimator_1.getLimitResetAt)(agentId, claudeConfigDir);
    }));
    // On-demand re-sampler. Delegates to the same `runStartupUsageSampling()`
    // the boot path calls, so the dashboard / settings refresh button takes the
    // exact same code path that populated the store on launch. Returns a count
    // of how many account snapshots are now in the store after sampling - the
    // renderer surfaces this in the optimistic spinner state.
    //
    // Reports `{ refreshed: 0 }` (rather than throwing) when a required dep is
    // missing on this boot path - keeps the renderer's optimistic refresh flow
    // from blowing up in dev/test contexts where the agents handler was wired
    // without the full main dependency set.
    electron_1.ipcMain.handle('claude:usage:refresh-all', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('refreshClaudeUsage'), async () => {
        const agentDetector = getAgentDetector();
        if (!agentDetector || !sessionsStore || !settingsStore) {
            logger_1.logger.warn('Skipping claude:usage:refresh-all - agents handler missing required deps', LOG_CONTEXT, {
                hasDetector: !!agentDetector,
                hasSessionsStore: !!sessionsStore,
                hasSettingsStore: !!settingsStore,
            });
            return { refreshed: 0 };
        }
        await (0, claude_usage_startup_1.runStartupUsageSampling)({
            sessionsStore,
            agentConfigsStore,
            settingsStore: settingsStore,
            agentDetector,
            mode: 'manual',
        });
        const refreshed = Object.keys((0, claudeUsageStore_1.getAllSnapshots)()).length;
        logger_1.logger.info(`Refreshed Claude usage snapshots`, LOG_CONTEXT, { refreshed });
        return { refreshed };
    }));
    // Snapshot mirror for the renderer: returns every RETAINED Codex quota usage
    // snapshot keyed by canonical CODEX_HOME (expired included, same reasoning as
    // the Claude mirror above, deleted homes forgotten the same way). The auth-sensitive auth.json read and ChatGPT
    // metadata request stay in the main process.
    electron_1.ipcMain.handle('agents:getCodexUsageSnapshots', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getCodexUsageSnapshots'), async () => {
        return (0, quotaAccountsStore_1.dropSnapshotsForMissingAccounts)((0, codexUsageStore_1.getRetainedCodexUsageSnapshots)(), codexUsageStore_1.forgetCodexUsageSnapshots);
    }));
    // READ primitive for Codex reset credits: the full per-credit list (ids,
    // titles, expiry) for one account. The count alone rides the usage snapshot,
    // so this is only called when a surface actually renders the list.
    electron_1.ipcMain.handle('agents:getCodexResetCredits', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getCodexResetCredits'), async (codexHome) => {
        return (0, codex_reset_credits_1.fetchCodexResetCredits)({ codexHome });
    }));
    // WRITE primitive: redeem one credit. Irreversible and finite, so it is only
    // ever reached from an explicit user click or an explicitly enabled
    // per-agent automation - never from a refresh, sweep, or retry default.
    // Re-samples afterwards so the bars the user is looking at reflect the reset
    // they just paid for rather than the pre-reset numbers.
    electron_1.ipcMain.handle('agents:consumeCodexResetCredit', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('consumeCodexResetCredit'), async (codexHome, creditId, idempotencyKey) => {
        const result = await (0, codex_reset_credits_1.consumeCodexResetCredit)({ codexHome, creditId, idempotencyKey });
        if (result.ok) {
            const agentDetector = getAgentDetector();
            if (agentDetector && sessionsStore) {
                // Best-effort: a stale bar after a successful reset is confusing but
                // not a failed redemption, so never let this turn a good spend into
                // a reported error.
                await (0, codex_usage_startup_1.runCodexUsageSampling)({
                    sessionsStore,
                    agentConfigsStore,
                    agentDetector,
                    afterResetHome: codexHome,
                }).catch((error) => {
                    logger_1.logger.warn('Post-reset Codex usage re-sample failed', LOG_CONTEXT, { error });
                });
            }
        }
        return result;
    }));
    // Discovered `~/.codex-*` homes plus the ones Maestro has sampled before, so
    // an account keeps its dashboard row after its last agent moves off it.
    electron_1.ipcMain.handle('agents:getCodexUsageAccountKeys', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getCodexUsageAccountKeys'), async () => {
        const codexHomes = await (0, codex_usage_startup_1.discoverCodexHomes)();
        const keys = new Set(codexHomes.map((codexHome) => (0, codexUsageStore_1.resolveCodexHomeKey)({ CODEX_HOME: codexHome })));
        for (const key of await (0, quotaAccountsStore_1.pruneMissingQuotaAccounts)('codex')) {
            keys.add(key);
        }
        return Array.from(keys);
    }));
    electron_1.ipcMain.handle('codex:usage:refresh-all', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('refreshCodexUsage'), async () => {
        const agentDetector = getAgentDetector();
        if (!agentDetector || !sessionsStore) {
            logger_1.logger.warn('Skipping codex:usage:refresh-all - agents handler missing required deps', LOG_CONTEXT, {
                hasDetector: !!agentDetector,
                hasSessionsStore: !!sessionsStore,
            });
            return { refreshed: 0 };
        }
        await (0, codex_usage_startup_1.runCodexUsageSampling)({
            sessionsStore,
            agentConfigsStore,
            agentDetector,
        });
        const refreshed = Object.keys((0, codexUsageStore_1.getAllCodexUsageSnapshots)()).length;
        logger_1.logger.info(`Refreshed Codex usage snapshots`, LOG_CONTEXT, { refreshed });
        return { refreshed };
    }));
}
