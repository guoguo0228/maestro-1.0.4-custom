"use strict";
/**
 * Model discovery for an agent, local or on an SSH remote.
 *
 * Lifted out of the `agents:*` IPC handlers so the desktop picker (over IPC)
 * and `maestro-cli models` (over the WebSocket bridge) run the same code.
 * `discoverAgentModels()` is the one entry point; a FORCED discovery also
 * broadcasts the fresh list on `MODELS_REFRESHED_CHANNEL`, which is what keeps
 * every picker already on screen in step with the Refresh button that ran it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SSH_MODEL_TIMEOUT_MS = void 0;
exports.discoverModelsRemote = discoverModelsRemote;
exports.setModelsRefreshedBroadcaster = setModelsRefreshedBroadcaster;
exports.discoverAgentModels = discoverAgentModels;
exports.discoverAntigravityModelCatalog = discoverAntigravityModelCatalog;
const definitions_1 = require("./definitions");
const antigravity_models_1 = require("./antigravity-models");
const opencode_config_1 = require("./opencode-config");
const logger_1 = require("../utils/logger");
const ssh_command_builder_1 = require("../utils/ssh-command-builder");
const stripAnsi_1 = require("../utils/stripAnsi");
const jsonUtils_1 = require("../../shared/jsonUtils");
const agentModelsRefresh_1 = require("../../shared/agentModelsRefresh");
const LOG_CONTEXT = '[AgentDetector]';
// Remote model discovery cache
const remoteModelCache = new Map();
const REMOTE_MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
exports.SSH_MODEL_TIMEOUT_MS = 10000;
let agyRemoteCatalogs;
/**
 * Read OpenCode config files from a remote SSH host and extract model IDs.
 *
 * Probes the same config paths OpenCode uses on POSIX systems:
 *   ~/.opencode/opencode.json, ~/.opencode.json, ~/.config/opencode/opencode.json
 *
 * Uses a single SSH command with a shell script that cats each file, avoiding
 * multiple round-trips. Returns unique model IDs in provider/model format.
 */
async function discoverModelsFromRemoteConfigs(sshRemote) {
    // Shell script that probes each config path and prints its content with delimiters.
    // We use a delimiter so we can split multiple config files from a single stdout.
    const configPaths = [
        '~/.opencode/opencode.json',
        '~/.opencode.json',
        '${XDG_CONFIG_HOME:-$HOME/.config}/opencode/opencode.json',
    ];
    // Build a script that cats each config file if it exists
    const catScript = configPaths
        .map((p) => `if [ -f ${p} ]; then echo "___OPENCODE_CONFIG_START___"; cat ${p}; echo "___OPENCODE_CONFIG_END___"; fi`)
        .join('; ');
    const remoteOptions = {
        command: 'sh',
        args: ['-c', catScript],
        env: sshRemote.remoteEnv,
    };
    try {
        const sshCommand = await (0, ssh_command_builder_1.buildSshCommand)(sshRemote, remoteOptions);
        const resultPromise = (0, ssh_command_builder_1.execSshCommand)(sshRemote, sshCommand);
        const timeoutPromise = new Promise((_, reject) => {
            setTimeout(() => reject(new Error('SSH config read timed out')), exports.SSH_MODEL_TIMEOUT_MS);
        });
        const result = await Promise.race([resultPromise, timeoutPromise]);
        if (result.exitCode !== 0 || !result.stdout.includes('___OPENCODE_CONFIG_START___')) {
            return [];
        }
        // Parse delimited config blocks from stdout
        const seen = new Set();
        const models = [];
        const blocks = result.stdout.split('___OPENCODE_CONFIG_START___').slice(1);
        for (const block of blocks) {
            const endIdx = block.indexOf('___OPENCODE_CONFIG_END___');
            const jsonStr = endIdx >= 0 ? block.slice(0, endIdx).trim() : block.trim();
            if (!jsonStr)
                continue;
            const config = (0, opencode_config_1.parseOpenCodeConfig)(jsonStr);
            if (!config)
                continue;
            for (const modelId of (0, opencode_config_1.extractModelsFromConfig)(config)) {
                if (!seen.has(modelId)) {
                    seen.add(modelId);
                    models.push(modelId);
                }
            }
        }
        if (models.length > 0) {
            logger_1.logger.info(`Extracted ${models.length} models from remote OpenCode configs on ${sshRemote.host}`, LOG_CONTEXT, { models });
        }
        return models;
    }
    catch (error) {
        if (error instanceof Error && error.message.includes('timed out')) {
            logger_1.logger.warn(`Timed out reading remote OpenCode configs on ${sshRemote.host}`, LOG_CONTEXT);
            return [];
        }
        // Non-fatal: config reading failure shouldn't block CLI-based discovery
        logger_1.logger.warn(`Failed to read remote OpenCode configs on ${sshRemote.host}`, LOG_CONTEXT, {
            error,
        });
        return [];
    }
}
/**
 * Discover available models for an agent on a remote SSH host.
 * Uses the agent's `models` subcommand over SSH, supplemented by models
 * from remote opencode.json config files for OpenCode agents.
 * Returns an empty array on timeout, non-zero exit, or unknown agent.
 * Throws on unexpected errors (e.g., SSH config issues, parsing bugs).
 */
async function remoteAntigravityCatalog(remote, force) {
    agyRemoteCatalogs ??= new antigravity_models_1.AntigravityCatalogCache(REMOTE_MODEL_CACHE_TTL_MS);
    return agyRemoteCatalogs.read(remote.id, async () => {
        const command = await (0, ssh_command_builder_1.buildSshCommand)(remote, { command: 'agy', args: ['models'], env: remote.remoteEnv });
        let timer;
        try {
            const result = await Promise.race([(0, ssh_command_builder_1.execSshCommand)(remote, command),
                new Promise(resolve => { timer = setTimeout(() => resolve(null), exports.SSH_MODEL_TIMEOUT_MS); })]);
            return result?.exitCode === 0 ? result.stdout : '';
        } finally { clearTimeout(timer); }
    }, force);
}

async function discoverAntigravityModelCatalog(deps, forceRefresh = false, sshRemoteId) {
    let catalog;
    if (sshRemoteId) {
        const remote = deps.getSshRemote(sshRemoteId);
        if (!remote) throw new Error('SSH remote not found: ' + sshRemoteId);
        catalog = await remoteAntigravityCatalog(remote, forceRefresh);
    } else {
        catalog = await deps.getAgentDetector().discoverAntigravityModelCatalog(forceRefresh);
    }
    if (forceRefresh && broadcaster) {
        try { broadcaster(agentModelsRefresh_1.MODELS_REFRESHED_CHANNEL, {agentId: 'antigravity', sshRemoteId: sshRemoteId ?? null, models: catalog.models}); }
        catch { logger_1.logger.warn('Could not broadcast refreshed Antigravity models', LOG_CONTEXT); }
    }
    return catalog;
}

async function discoverModelsRemote(agentId, sshRemote, forceRefresh) {
    if (agentId === 'antigravity') return (await remoteAntigravityCatalog(sshRemote, forceRefresh)).models;
    const cacheKey = `${agentId}:${sshRemote.id}`;
    // Check cache unless force refresh
    if (!forceRefresh) {
        const cached = remoteModelCache.get(cacheKey);
        if (cached && Date.now() - cached.timestamp < REMOTE_MODEL_CACHE_TTL_MS) {
            logger_1.logger.info(`Using cached remote models for ${agentId} on ${sshRemote.host}`, LOG_CONTEXT);
            return cached.models;
        }
    }
    // Look up the agent's binary name
    const agentDef = definitions_1.AGENT_DEFINITIONS.find((a) => a.id === agentId);
    if (!agentDef) {
        logger_1.logger.warn(`Unknown agent for remote model discovery: ${agentId}`, LOG_CONTEXT);
        return [];
    }
    const remoteOptions = {
        command: agentDef.binaryName,
        args: agentId === 'omp' ? ['models', '--json'] : ['models'],
        env: sshRemote.remoteEnv,
    };
    try {
        const sshCommand = await (0, ssh_command_builder_1.buildSshCommand)(sshRemote, remoteOptions);
        logger_1.logger.info(`Discovering models for "${agentDef.name}" on remote ${sshRemote.host}`, LOG_CONTEXT);
        // Execute with timeout matching detectAgentsRemote pattern
        const resultPromise = (0, ssh_command_builder_1.execSshCommand)(sshRemote, sshCommand);
        const timeoutPromise = new Promise((_, reject) => {
            setTimeout(() => reject(new Error(`SSH model discovery timed out after ${exports.SSH_MODEL_TIMEOUT_MS / 1000}s`)), exports.SSH_MODEL_TIMEOUT_MS);
        });
        const result = await Promise.race([resultPromise, timeoutPromise]);
        if (result.exitCode !== 0) {
            logger_1.logger.warn(`Remote model discovery for "${agentDef.name}" exited with code ${result.exitCode}`, LOG_CONTEXT, { stderr: result.stderr });
            return [];
        }
        const seen = new Set();
        const models = [];
        const sanitizedStdout = (0, stripAnsi_1.stripAnsi)(result.stdout);
        if (agentId === 'omp') {
            // `omp models` prints a human table; the machine-readable form is
            // `omp models --json` -> { models: [{ selector, id, ... }] }. Use the
            // provider-qualified selector, mirroring the local discovery path so the
            // remote picker is not filled with table headings/box rows.
            try {
                const parsed = (0, jsonUtils_1.parseJsonWithBom)(sanitizedStdout);
                for (const entry of parsed.models ?? []) {
                    const modelId = entry.selector || entry.id;
                    if (modelId && !seen.has(modelId)) {
                        seen.add(modelId);
                        models.push(modelId);
                    }
                }
            }
            catch (parseError) {
                logger_1.logger.warn('Failed to parse remote omp models --json output', LOG_CONTEXT, {
                    error: parseError,
                });
            }
        }
        else {
            // Source 1: CLI-discovered models (one per line)
            const cliModels = sanitizedStdout
                .split('\n')
                .map((l) => l.trim())
                .filter((l) => l.length > 0);
            for (const m of cliModels) {
                if (!seen.has(m)) {
                    seen.add(m);
                    models.push(m);
                }
            }
        }
        // Source 2: Remote opencode.json config files (OpenCode only)
        if (agentId === 'opencode') {
            const configModels = await discoverModelsFromRemoteConfigs(sshRemote);
            for (const m of configModels) {
                if (!seen.has(m)) {
                    seen.add(m);
                    models.push(m);
                }
            }
        }
        logger_1.logger.info(`Discovered ${models.length} models for "${agentDef.name}" on remote ${sshRemote.host}`, LOG_CONTEXT);
        // Cache the result
        remoteModelCache.set(cacheKey, { models, timestamp: Date.now() });
        return models;
    }
    catch (error) {
        // Timeout is an expected SSH failure - return empty gracefully
        if (error instanceof Error && error.message.includes('SSH model discovery timed out')) {
            logger_1.logger.warn(`Timed out discovering models for "${agentDef.name}" on ${sshRemote.host}`, LOG_CONTEXT);
            return [];
        }
        // Unexpected errors should propagate to withIpcErrorLogging / Sentry
        throw error;
    }
}
let broadcaster;
/**
 * Install the transport for the refreshed-models broadcast, normally the app's
 * `safeSend` (every window plus web-desktop clients). Before it is set, a
 * forced discovery still returns its list; nothing else hears about it.
 */
function setModelsRefreshedBroadcaster(next) {
    broadcaster = next;
}
/**
 * Discover the models an agent offers. Throws when the SSH remote does not
 * exist or the agent detector is not ready, since an empty list there would
 * read as "this agent has no models" rather than as the failure it is.
 */
async function discoverAgentModels(deps, { agentId, forceRefresh = false, sshRemoteId }) {
    logger_1.logger.info(`Discovering models for agent: ${agentId}`, LOG_CONTEXT, {
        forceRefresh,
        sshRemoteId,
    });
    let models;
    if (sshRemoteId) {
        const sshConfig = deps.getSshRemote(sshRemoteId);
        if (!sshConfig) {
            throw new Error(`SSH remote not found: ${sshRemoteId}`);
        }
        models = await discoverModelsRemote(agentId, sshConfig, forceRefresh);
    }
    else {
        const agentDetector = deps.getAgentDetector();
        if (!agentDetector) {
            throw new Error('Agent detector not available');
        }
        models = await agentDetector.discoverModels(agentId, forceRefresh);
    }
    if (forceRefresh && broadcaster) {
        try {
            broadcaster(agentModelsRefresh_1.MODELS_REFRESHED_CHANNEL, {
                agentId,
                sshRemoteId: sshRemoteId ?? null,
                models,
            });
        }
        catch (error) {
            // A window tearing down must not turn a good discovery into a failure.
            logger_1.logger.debug('Failed to broadcast refreshed models', LOG_CONTEXT, { error: String(error) });
        }
    }
    return models;
}
