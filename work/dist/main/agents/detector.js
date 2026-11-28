"use strict";
/**
 * Agent Detection and Configuration Manager
 *
 * Responsibilities:
 * - Detects installed agents via file system probing and PATH resolution
 * - Manages agent configuration and capability metadata
 * - Caches detection results for performance
 * - Discovers available models for agents that support model selection
 *
 * Model Discovery:
 * - Model lists are cached for 5 minutes (configurable) to balance freshness and performance
 * - Each agent implements its own model discovery command
 * - Cache can be manually cleared or bypassed with forceRefresh flag
 */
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
exports.AgentDetector = void 0;
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const execFile_1 = require("../utils/execFile");
const deepseek_harness_models_1 = require("./deepseek-harness-models");
const antigravity_models_1 = require("./antigravity-models");
const logger_1 = require("../utils/logger");
const fetchWithTimeout_1 = require("../utils/fetchWithTimeout");
const sentry_1 = require("../utils/sentry");
const capabilities_1 = require("./capabilities");
const path_prober_1 = require("./path-prober");
const definitions_1 = require("./definitions");
const claudeSpawnCore_1 = require("./claudeSpawnCore");
const opencode_config_1 = require("./opencode-config");
const platformDetection_1 = require("../../shared/platformDetection");
const jsonUtils_1 = require("../../shared/jsonUtils");
const capability_snapshot_1 = require("./capability-snapshot");
const omp_model_catalog_1 = require("./omp-model-catalog");
const agentEnvironment_1 = require("../../shared/agentEnvironment");
const LOG_CONTEXT = 'AgentDetector';
const MODELS_DEV_API_URL = 'https://models.dev/api.json';
const MODELS_DEV_FETCH_TIMEOUT_MS = 3000;
/** Read the user's configured Copilot CLI model from ~/.copilot/config.json (if present). */
function readCopilotConfiguredModel() {
    try {
        const configPath = path.join(os.homedir(), '.copilot', 'config.json');
        const configContent = fs.readFileSync(configPath, 'utf8');
        const config = JSON.parse(configContent);
        if (typeof config?.model === 'string' && config.model.length > 0) {
            return config.model;
        }
    }
    catch {
        // Config may not exist or be malformed - fall through to null.
    }
    return null;
}
/**
 * Fetch the list of Copilot CLI models from the models.dev catalog.
 * Returns null when the request fails or the schema doesn't match; callers
 * should fall back to the user-configured model in that case.
 */
async function fetchCopilotModelsFromApi() {
    try {
        const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(MODELS_DEV_API_URL, {}, MODELS_DEV_FETCH_TIMEOUT_MS);
        if (!response.ok) {
            return null;
        }
        const data = (await response.json());
        const copilotProvider = data?.['github-copilot'];
        const models = copilotProvider?.models;
        if (models && typeof models === 'object') {
            return Object.keys(models).sort();
        }
        return null;
    }
    catch (err) {
        logger_1.logger.warn('Failed to fetch models from models.dev for copilot-cli', LOG_CONTEXT, {
            error: String(err),
        });
        return null;
    }
}
// ============ Claude Code model discovery ============
/**
 * Tier aliases Claude Code always accepts, each resolving to the current model
 * in that tier. `[1m]` variants select the 1M extended context window and need
 * extra usage enabled at claude.ai/settings/usage; the CLI offers them for opus
 * and sonnet only.
 *
 * Not every model has an alias - limited-access models are reachable only by
 * their full ID - so this list is a floor, never the whole picture. The sources
 * below fill in the rest.
 */
const CLAUDE_MODEL_ALIASES = ['fable', 'sonnet', 'opus', 'haiku', 'opus[1m]', 'sonnet[1m]'];
/**
 * Model catalog the Claude Code CLI caches to render its own `/model` picker,
 * relative to the Claude config directory.
 */
const CLAUDE_CATALOG_SUBDIR = ['cache', 'model-catalog'];
/**
 * Surface key for Claude Code inside the catalog. The catalog also carries
 * `chat`, `cowork` and others, whose model lists differ.
 */
const CLAUDE_CATALOG_SURFACE = 'cc';
/** Tolerate a field that is a single object in one CLI build and an array in another. */
function asConfigList(value) {
    if (!value)
        return [];
    return Array.isArray(value) ? value : [value];
}
/**
 * The Claude Code state directory this machine's CLI actually writes to:
 * `$CLAUDE_CONFIG_DIR` when set, `~/.claude` otherwise.
 *
 * Maestro supports several Claude accounts at once by pointing agents at
 * different config dirs, so discovery that hardcoded `~/.claude` would offer
 * one account's models while the agent runs as another.
 *
 * `resolveConfigDirKeyFromEnv` is the canonical resolver - the spawner, the
 * usage sampler and the CLI all key off it - but a blank `CLAUDE_CONFIG_DIR`
 * survives its `??` and resolves to the process cwd, which is nobody's account.
 * `isBlankEnvValue` is the codebase's existing answer to set-but-empty, so a
 * blank value is folded back to unset before the resolver sees it.
 */
function resolveClaudeConfigDir() {
    return (0, claudeSpawnCore_1.resolveConfigDirKeyFromEnv)(hasExplicitClaudeConfigDir() ? process.env : {});
}
/** Whether `CLAUDE_CONFIG_DIR` is set to something that actually names a directory. */
function hasExplicitClaudeConfigDir() {
    const value = process.env.CLAUDE_CONFIG_DIR;
    return typeof value === 'string' && !(0, agentEnvironment_1.isBlankEnvValue)(value);
}
/**
 * Where the CLI keeps `.claude.json`.
 *
 * By default it sits *beside* `~/.claude`, not inside it. With
 * `CLAUDE_CONFIG_DIR` set, the CLI writes it inside that directory instead.
 */
function resolveClaudeConfigJsonPath() {
    return hasExplicitClaudeConfigDir()
        ? path.join(resolveClaudeConfigDir(), '.claude.json')
        : path.join(os.homedir(), '.claude.json');
}
/** Model IDs the `cc` surface offers, from whichever catalog shape this file is in. */
function readCatalogSurfaceModelIds(file) {
    const configs = [
        ...asConfigList(file.document?.surfaces?.[CLAUDE_CATALOG_SURFACE]?.model_selector_config),
        ...(file.catalog?.surface === CLAUDE_CATALOG_SURFACE ? asConfigList(file.catalog.config) : []),
    ];
    const ids = [];
    for (const config of configs) {
        for (const model of config?.models ?? []) {
            if (typeof model?.id === 'string' && model.id && !ids.includes(model.id)) {
                ids.push(model.id);
            }
        }
    }
    return ids;
}
/**
 * Model IDs from the CLI's cached model catalog.
 *
 * This is the list Claude Code's own `/model` picker renders. Anthropic
 * publishes the catalog and the CLI refreshes it on its own schedule, so new
 * models reach the dropdown without a Maestro release.
 *
 * Every `.json` in the directory is a candidate: the file naming has already
 * changed once (`published-<hash>.json` -> `<uuid>-<hash>-cc.json`) between two
 * patch releases, so the name is not a contract. Only `published-floor.json` is
 * reliably an index rather than a catalog. Files belonging to another surface
 * are discarded by the surface check, not by their name.
 *
 * Returns an empty list when the cache is missing or unreadable - it is written
 * lazily, so a fresh install legitimately has none.
 */
function readClaudeCatalogModelIds() {
    const dir = path.join(resolveClaudeConfigDir(), ...CLAUDE_CATALOG_SUBDIR);
    let entries;
    try {
        entries = fs
            .readdirSync(dir)
            .filter((name) => name.endsWith('.json') && name !== 'published-floor.json');
    }
    catch {
        logger_1.logger.debug('No Claude model catalog cache for model discovery', LOG_CONTEXT);
        return [];
    }
    const ids = [];
    for (const entry of entries) {
        try {
            const catalog = (0, jsonUtils_1.parseJsonWithBom)(fs.readFileSync(path.join(dir, entry), 'utf8'));
            for (const id of readCatalogSurfaceModelIds(catalog)) {
                if (!ids.includes(id)) {
                    ids.push(id);
                }
            }
        }
        catch {
            // A half-written or superseded catalog file should not cost us the others.
            logger_1.logger.debug(`Could not read Claude model catalog ${entry}`, LOG_CONTEXT);
        }
    }
    return ids;
}
/**
 * Model IDs this user has actually run, across every project.
 *
 * Read from `.claude.json`, where the CLI records per-project usage as
 * `projects.<cwd>.lastModelUsage`. This is what surfaces a model the published
 * catalog does not list - preview and limited-access models - once it has been
 * used at least once.
 */
function readClaudeUsedModelIds() {
    const ids = [];
    try {
        const config = (0, jsonUtils_1.parseJsonWithBom)(fs.readFileSync(resolveClaudeConfigJsonPath(), 'utf8'));
        for (const project of Object.values(config.projects ?? {})) {
            for (const modelId of Object.keys(project?.lastModelUsage ?? {})) {
                if (modelId && !ids.includes(modelId)) {
                    ids.push(modelId);
                }
            }
        }
    }
    catch {
        // Absent on a fresh install, and unreadable is not worth failing over.
        logger_1.logger.debug('Could not read .claude.json for model discovery', LOG_CONTEXT);
    }
    return ids;
}
/**
 * Model IDs from the legacy `stats-cache.json`.
 *
 * Current Claude Code does not write this file here any more - the path moved
 * under the CLI's XDG state directory - which is why it had stopped
 * contributing anything. Machines that ran an older build still have it, and on
 * those it is the only record of what they used, so it stays as a third
 * fail-soft source. Absent is the ordinary case and costs one failed read.
 */
function readClaudeStatsCacheModelIds() {
    const ids = [];
    try {
        const stats = (0, jsonUtils_1.parseJsonWithBom)(fs.readFileSync(path.join(resolveClaudeConfigDir(), 'stats-cache.json'), 'utf8'));
        for (const modelId of Object.keys(stats.modelUsage ?? {})) {
            if (modelId && !ids.includes(modelId)) {
                ids.push(modelId);
            }
        }
    }
    catch {
        // Expected on any machine that never ran a CLI build that wrote it here.
        logger_1.logger.debug('Could not read Claude stats-cache.json for model discovery', LOG_CONTEXT);
    }
    return ids;
}
// ============ Agent Detector Class ============
/** Default cache TTL: 5 minutes (model lists don't change frequently) */
const DEFAULT_MODEL_CACHE_TTL_MS = 5 * 60 * 1000;
class AgentDetector {
    /**
     * Create an AgentDetector instance
     * @param modelCacheTtlMs - Model cache TTL in milliseconds (default: 5 minutes)
     */
    constructor(modelCacheTtlMs = DEFAULT_MODEL_CACHE_TTL_MS) {
        this.cachedAgents = null;
        this.detectionInProgress = null;
        this.customPaths = {};
        // Cache for model discovery results: agentId -> { models, timestamp }
        this.modelCache = new Map();
        // Cache for config option discovery: "agentId:optionKey" -> { options, timestamp }
        this.configOptionCache = new Map();
        this.modelCacheTtlMs = modelCacheTtlMs;
    }
    /**
     * Set custom paths for agents (from user configuration)
     */
    setCustomPaths(paths) {
        this.customPaths = paths;
        // Clear cache when custom paths change
        this.cachedAgents = null;
    }
    /**
     * Get the current custom paths
     */
    getCustomPaths() {
        return { ...this.customPaths };
    }
    /**
     * Detect which agents are available on the system
     * Uses promise deduplication to prevent parallel detection when multiple calls arrive simultaneously
     */
    async detectAgents() {
        if (this.cachedAgents) {
            return this.cachedAgents;
        }
        // If detection is already in progress, return the same promise to avoid parallel runs
        if (this.detectionInProgress) {
            return this.detectionInProgress;
        }
        // Start detection and track the promise
        this.detectionInProgress = this.doDetectAgents();
        try {
            return await this.detectionInProgress;
        }
        finally {
            this.detectionInProgress = null;
        }
    }
    /**
     * Internal method that performs the actual agent detection
     */
    async doDetectAgents() {
        const agents = [];
        const expandedEnv = (0, path_prober_1.getExpandedEnv)();
        logger_1.logger.info(`Agent detection starting. PATH: ${expandedEnv.PATH}`, LOG_CONTEXT);
        for (const agentDef of definitions_1.AGENT_DEFINITIONS) {
            const customPath = this.customPaths[agentDef.id];
            let detection;
            let resolvedCustomPath;
            // If user has specified a custom path, check that first
            if (customPath) {
                detection = await (0, path_prober_1.checkCustomPath)(customPath);
                if (detection.exists) {
                    resolvedCustomPath = detection.path || customPath;
                    logger_1.logger.info(`Agent "${agentDef.name}" found at custom path: ${detection.path}`, LOG_CONTEXT);
                }
                else {
                    logger_1.logger.warn(`Agent "${agentDef.name}" custom path not valid: ${customPath}`, LOG_CONTEXT);
                    // Fall back to PATH detection
                    detection = await (0, path_prober_1.checkBinaryExists)(agentDef.binaryName);
                    if (detection.exists) {
                        logger_1.logger.info(`Agent "${agentDef.name}" found in PATH at: ${detection.path}`, LOG_CONTEXT);
                    }
                }
            }
            else {
                detection = await (0, path_prober_1.checkBinaryExists)(agentDef.binaryName);
                if (detection.exists) {
                    logger_1.logger.info(`Agent "${agentDef.name}" found at: ${detection.path}`, LOG_CONTEXT);
                }
                else if (agentDef.binaryName !== 'bash') {
                    // Don't log bash as missing since it's always present, log others as warnings
                    logger_1.logger.warn(`Agent "${agentDef.name}" (binary: ${agentDef.binaryName}) not found. ` +
                        `Searched in PATH: ${expandedEnv.PATH}`, LOG_CONTEXT);
                }
            }
            // Enumerate every detected installation so the renderer can offer a
            // chooser when multiple valid binaries exist (e.g. nvm-managed codex
            // alongside a wrapper like codex-multi-auth-codex). Bash is on every
            // system and not user-selectable, so we skip the extra probe for it.
            let allPaths;
            if (detection.exists && agentDef.binaryName !== 'bash') {
                try {
                    const found = await (0, path_prober_1.findAllBinaryPaths)(agentDef.binaryName);
                    // Always include the active path (custom or detected) so the
                    // chooser reflects what is currently in use, even if it isn't
                    // one of the auto-probed locations. Compared by canonical path, not
                    // raw string, so a symlink alias (or a Windows casing difference)
                    // that resolves to an entry already in `found` doesn't show up as a
                    // second, phantom install.
                    const active = detection.path;
                    let isActiveAlreadyFound = false;
                    if (active) {
                        const normalize = async (p) => {
                            const resolved = await fs.promises.realpath(p).catch(() => p);
                            return (0, platformDetection_1.isWindows)() ? resolved.toLowerCase() : resolved;
                        };
                        const activeKey = await normalize(active);
                        const foundKeys = await Promise.all(found.map(normalize));
                        isActiveAlreadyFound = foundKeys.includes(activeKey);
                    }
                    const merged = active && !isActiveAlreadyFound ? [active, ...found] : found;
                    if (merged.length > 1) {
                        allPaths = merged;
                    }
                }
                catch (err) {
                    // Non-fatal: chooser is just a nice-to-have, single-path mode still works.
                    logger_1.logger.debug(`findAllBinaryPaths failed for ${agentDef.binaryName}`, LOG_CONTEXT, {
                        err,
                    });
                }
            }
            agents.push({
                ...agentDef,
                available: detection.exists,
                path: detection.path,
                customPath: resolvedCustomPath,
                allPaths,
                capabilities: (0, capabilities_1.getAgentCapabilities)(agentDef.id),
            });
            // Mirror detection into the capability snapshot store so the
            // renderer has a persisted readiness pill for every agent. Skip
            // the internal `terminal` agent - it isn't user-facing.
            //
            // Each agent is only written when its observed state actually
            // changed (status differs, or the detected path differs). This
            // keeps full-detection runs (incl. reprobe-driven ones) from
            // firing `snapshot-updated` broadcasts for every unchanged agent.
            if (agentDef.id !== 'terminal') {
                const existing = capability_snapshot_1.capabilitySnapshots.get(agentDef.id);
                if (detection.exists) {
                    // Preserve any reactive auth_required state set by a recent
                    // spawn failure - detection alone shouldn't clear it. The
                    // next successful spawn (or explicit re-probe) flips it back.
                    if (existing?.status === 'auth_required') {
                        // no-op: leave reactive state intact
                    }
                    else if (existing?.status !== 'ok' || existing.path !== detection.path) {
                        capability_snapshot_1.capabilitySnapshots.markOk(agentDef.id, { path: detection.path });
                    }
                }
                else if (existing?.status !== 'not_installed') {
                    capability_snapshot_1.capabilitySnapshots.markNotInstalled(agentDef.id);
                }
            }
            // Warm the default-identity omp context-window catalog the moment omp
            // is detected, so a user's first prompt already has the real per-turn
            // window resolved instead of losing a cold-start race against the
            // spawn-time prime cap. Non-blocking: the catalog's own TTL/dedupe
            // guards against repeated primes, and custom-path/env sessions still
            // prime their own identity at spawn time.
            if (agentDef.id === 'omp' && detection.exists && detection.path) {
                // Prime with the same env-construction the spawn path uses
                // (expanded PATH + the binary's own dir first) so a bun-based
                // `omp` at ~/.bun/bin resolves its co-located runtime here too.
                // getExpandedEnv() alone omits ~/.bun/bin, so the eager warm-up
                // would lose the very cold-start race it exists to win.
                (0, omp_model_catalog_1.primeOmpModelCatalog)(detection.path, (0, omp_model_catalog_1.buildOmpPrimeEnv)(detection.path), (0, omp_model_catalog_1.computeOmpCatalogKey)(detection.path, undefined));
            }
        }
        const availableAgents = agents.filter((a) => a.available);
        // On Windows, log detailed path info to help debug shell execution issues
        if ((0, platformDetection_1.isWindows)()) {
            logger_1.logger.info(`Agent detection complete (Windows)`, LOG_CONTEXT, {
                platform: process.platform,
                agents: availableAgents.map((a) => ({
                    id: a.id,
                    name: a.name,
                    path: a.path,
                    pathExtension: a.path ? path.extname(a.path) : 'none',
                    // .exe = direct execution, .cmd = requires shell
                    willUseShell: a.path
                        ? a.path.toLowerCase().endsWith('.cmd') ||
                            a.path.toLowerCase().endsWith('.bat') ||
                            !path.extname(a.path)
                        : true,
                })),
            });
        }
        else {
            logger_1.logger.info(`Agent detection complete. Available: ${availableAgents.map((a) => a.name).join(', ') || 'none'}`, LOG_CONTEXT);
        }
        this.cachedAgents = agents;
        return agents;
    }
    /**
     * Get a specific agent by ID
     */
    async getAgent(agentId) {
        const agents = await this.detectAgents();
        return agents.find((a) => a.id === agentId) || null;
    }
    /**
     * Clear the cache (useful if PATH changes)
     */
    clearCache() {
        this.cachedAgents = null;
    }
    /**
     * Clear the model cache for a specific agent or all agents
     */
    clearModelCache(agentId) {
        if (agentId) {
            this.modelCache.delete(agentId);
            // Also clear config option caches for this agent
            for (const key of this.configOptionCache.keys()) {
                if (key.startsWith(`${agentId}:`)) {
                    this.configOptionCache.delete(key);
                }
            }
        }
        else {
            this.modelCache.clear();
            this.configOptionCache.clear();
        }
    }
    /**
     * Discover available models for an agent that supports model selection.
     * Returns cached results if available and not expired.
     *
     * @param agentId - The agent identifier (e.g., 'opencode')
     * @param forceRefresh - If true, bypass cache and fetch fresh model list
     * @returns Array of model names, or empty array if agent doesn't support model discovery
     */
    async discoverModels(agentId, forceRefresh = false) {
        const agent = await this.getAgent(agentId);
        if (!agent || !agent.available) {
            logger_1.logger.warn(`Cannot discover models: agent ${agentId} not available`, LOG_CONTEXT);
            return [];
        }
        // Check if agent supports model selection
        if (!agent.capabilities.supportsModelSelection) {
            logger_1.logger.debug(`Agent ${agentId} does not support model selection`, LOG_CONTEXT);
            return [];
        }
        // Check cache unless force refresh
        if (!forceRefresh) {
            const cached = this.modelCache.get(agentId);
            if (cached && Date.now() - cached.timestamp < this.modelCacheTtlMs) {
                logger_1.logger.debug(`Returning cached models for ${agentId}`, LOG_CONTEXT);
                return cached.models;
            }
        }
        // Run agent-specific model discovery command
        const models = await this.runModelDiscovery(agentId, agent);
        if ((agentId === 'antigravity' || agentId === 'deepseek-harness') && models.length === 0) {
            return this.modelCache.get(agentId)?.models ?? [];
        }
        // A transient `omp models --json` failure returns an empty list. Don't cache
        // that, or the picker stays empty for the whole TTL even after the CLI
        // recovers; let the next call retry. (omp always has a non-empty catalog.)
        if (agentId === 'omp' && models.length === 0) {
            return models;
        }
        // Cache the results
        this.modelCache.set(agentId, { models, timestamp: Date.now() });
        return models;
    }
    /**
     * Run the agent-specific model discovery command.
     * Each agent may have a different way to list available models.
     *
     * This method catches all exceptions to ensure graceful degradation
     * when model discovery fails for any reason.
     */
    async runModelDiscovery(agentId, agent) {
        const env = (0, path_prober_1.getExpandedEnv)();
        const command = agent.path || agent.command;
        try {
            // Agent-specific model discovery commands
            switch (agentId) {
                case 'deepseek-harness': {
                    const rows = await (0, deepseek_harness_models_1.queryDshCatalog)(command, env);
                    const timestamp = Date.now();
                    for (const row of rows) {
                        const options = ['', ...row.efforts];
                        this.configOptionCache.set('deepseek-harness:effort:' + row.id, { options, timestamp });
                        if (row.isDefault)
                            this.configOptionCache.set('deepseek-harness:effort', { options, timestamp });
                    }
                    return rows.map(r => r.id);
                }
                case 'antigravity': {
                    const result = await (0, execFile_1.execFileNoThrow)(command, ['models'], undefined, { env, timeout: 30000 });
                    return result.exitCode === 0 ? (0, antigravity_models_1.parseAntigravityModels)(result.stdout) : [];
                }
                case 'claude-code': {
                    // Claude Code: no CLI listing command, so the list is assembled from
                    // whatever the CLI itself leaves on disk. Every source is optional and
                    // fails soft; the aliases alone are always a usable list.
                    //
                    // All three on-disk sources are read from the config dir this machine's
                    // CLI actually writes to (`$CLAUDE_CONFIG_DIR`, else `~/.claude`), so a
                    // multi-account setup is offered its own account's models.
                    //
                    // Ordering is deliberate: aliases first (short and the common case),
                    // then full IDs, so the top of the dropdown stays stable.
                    const models = [...CLAUDE_MODEL_ALIASES];
                    const add = (modelId) => {
                        if (typeof modelId === 'string' && modelId && !models.includes(modelId)) {
                            models.push(modelId);
                        }
                    };
                    // 1. The CLI's own model catalog - the same list its `/model` picker
                    //    renders. Anthropic publishes it, the CLI caches it, so new models
                    //    appear here without a Maestro release.
                    for (const modelId of readClaudeCatalogModelIds()) {
                        add(modelId);
                    }
                    // 2. Models this user has actually run. Covers anything the published
                    //    catalog does not carry (limited-access and preview models), which
                    //    the catalog alone would never surface.
                    for (const modelId of readClaudeUsedModelIds()) {
                        add(modelId);
                    }
                    // 3. The legacy stats cache. Current CLI builds no longer write it
                    //    here, so it contributes nothing on an up-to-date machine - but
                    //    one that ran an older build keeps its history this way.
                    for (const modelId of readClaudeStatsCacheModelIds()) {
                        add(modelId);
                    }
                    logger_1.logger.info(`Discovered ${models.length} models for ${agentId}`, LOG_CONTEXT, { models });
                    return models;
                }
                case 'codex': {
                    // Codex: read ~/.codex/models_cache.json maintained by the Codex CLI.
                    // Contains the full list of available models with metadata.
                    try {
                        const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
                        const cachePath = path.join(codexHome, 'models_cache.json');
                        const cacheContent = fs.readFileSync(cachePath, 'utf8');
                        const cache = (0, jsonUtils_1.parseJsonWithBom)(cacheContent);
                        if (Array.isArray(cache.models)) {
                            const models = cache.models
                                .filter((m) => typeof m.slug === 'string' && m.visibility !== 'hide')
                                .map((m) => m.slug);
                            logger_1.logger.info(`Discovered ${models.length} models for ${agentId} from models_cache.json`, LOG_CONTEXT, { models });
                            return models;
                        }
                    }
                    catch {
                        logger_1.logger.debug('Could not read Codex models_cache.json for model discovery', LOG_CONTEXT);
                    }
                    return [];
                }
                case 'opencode': {
                    // OpenCode: merge models from two sources:
                    // 1. `opencode models` CLI command (runtime-available models)
                    // 2. opencode.json config files (provider-defined models that may
                    //    not appear in `opencode models` output, e.g. cloud providers)
                    const seen = new Set();
                    const models = [];
                    // Source 1: CLI discovery
                    const result = await (0, execFile_1.execFileNoThrow)(command, ['models'], undefined, env);
                    if (result.exitCode === 0) {
                        const cliModels = result.stdout
                            .split('\n')
                            .map((line) => line.trim())
                            .filter((line) => line.length > 0);
                        for (const m of cliModels) {
                            if (!seen.has(m)) {
                                seen.add(m);
                                models.push(m);
                            }
                        }
                    }
                    else {
                        logger_1.logger.warn(`CLI model discovery failed for ${agentId}: exit code ${result.exitCode}`, LOG_CONTEXT, { stderr: result.stderr });
                    }
                    // Source 2: opencode.json config files
                    const configModels = await (0, opencode_config_1.discoverModelsFromLocalConfigs)();
                    for (const m of configModels) {
                        if (!seen.has(m)) {
                            seen.add(m);
                            models.push(m);
                        }
                    }
                    logger_1.logger.info(`Discovered ${models.length} models for ${agentId}`, LOG_CONTEXT, {
                        models,
                    });
                    return models;
                }
                case 'copilot-cli': {
                    // Copilot CLI: fetch available models from models.dev API (github-copilot
                    // provider) and merge with the user's configured model from
                    // ~/.copilot/config.json. Falls back to just the configured model if the
                    // API is unavailable.
                    const userModel = readCopilotConfiguredModel();
                    const apiModels = await fetchCopilotModelsFromApi();
                    if (apiModels !== null) {
                        const models = [...apiModels];
                        if (userModel && !models.includes(userModel)) {
                            models.unshift(userModel);
                        }
                        logger_1.logger.info(`Discovered ${models.length} models for ${agentId} from models.dev`, LOG_CONTEXT);
                        return models;
                    }
                    return userModel ? [userModel] : [];
                }
                case 'omp': {
                    // Oh My Pi: `omp models --json` returns { models: [{ id, selector, ... }] }
                    // across every configured provider. Prefer the provider-qualified `selector`
                    // (e.g. anthropic/claude-opus-4-8), which is unambiguous for --model.
                    // Use the same env as the two prime sites (detection warm-up and spawn):
                    // `buildOmpPrimeEnv` expands the PATH with `~/.bun/bin` and prepends the
                    // binary's own directory so a co-located runtime resolves. Running this
                    // discovery with the shared `getExpandedEnv()` result instead would let
                    // it fail (or resolve differently) where the primes succeed, and it feeds
                    // `setOmpModelCatalog` below, so the catalogs must stay in lockstep.
                    const result = await (0, execFile_1.execFileNoThrow)(command, ['models', '--json'], undefined, (0, omp_model_catalog_1.buildOmpPrimeEnv)(command));
                    if (result.exitCode !== 0) {
                        logger_1.logger.warn(`CLI model discovery failed for ${agentId}: exit code ${result.exitCode}`, LOG_CONTEXT, { stderr: result.stderr });
                        return [];
                    }
                    let parsed;
                    try {
                        parsed = (0, jsonUtils_1.parseJsonWithBom)(result.stdout);
                    }
                    catch (parseError) {
                        (0, sentry_1.captureException)(parseError, {
                            operation: 'agent:modelDiscovery',
                            agentId,
                        });
                        logger_1.logger.warn('Failed to parse omp models --json output', LOG_CONTEXT, {
                            error: parseError,
                        });
                        return [];
                    }
                    // Feed the context-window catalog off the same call, so the usage path
                    // can resolve a model's real window without a second fetch. Key it to
                    // the default identity (this binary, no env overrides) so it warms
                    // only same-config sessions; custom-path/env sessions prime their own.
                    (0, omp_model_catalog_1.setOmpModelCatalog)(parsed.models ?? [], (0, omp_model_catalog_1.computeOmpCatalogKey)(command, undefined));
                    const seen = new Set();
                    const models = [];
                    for (const entry of parsed.models ?? []) {
                        const modelId = entry.selector || entry.id;
                        if (modelId && !seen.has(modelId)) {
                            seen.add(modelId);
                            models.push(modelId);
                        }
                    }
                    logger_1.logger.info(`Discovered ${models.length} models for ${agentId}`, LOG_CONTEXT);
                    return models;
                }
                case 'grok': {
                    // Grok: read models_cache.json under GROK_HOME (default ~/.grok).
                    // Unlike Codex's `models` array, Grok's `models` is an object map
                    // keyed by model ID, each entry wrapping an `info` object that
                    // carries a `hidden` flag.
                    try {
                        const grokHome = process.env.GROK_HOME?.trim() || path.join(os.homedir(), '.grok');
                        const cachePath = path.join(grokHome, 'models_cache.json');
                        const cacheContent = fs.readFileSync(cachePath, 'utf8');
                        const cache = (0, jsonUtils_1.parseJsonWithBom)(cacheContent);
                        if (cache.models && typeof cache.models === 'object') {
                            const models = Object.entries(cache.models)
                                .filter(([, entry]) => entry?.info?.hidden !== true)
                                .map(([id, entry]) => entry?.info?.id || id);
                            if (models.length > 0) {
                                logger_1.logger.info(`Discovered ${models.length} models for ${agentId} from models_cache.json`, LOG_CONTEXT, { models });
                                return models;
                            }
                        }
                    }
                    catch {
                        logger_1.logger.debug('Could not read Grok models_cache.json for model discovery', LOG_CONTEXT);
                    }
                    // Fallback: parse `grok models` output. Model lines are bulleted, e.g.
                    //   * grok-4.5 (default)
                    //   - grok-composer-2.5-fast
                    const result = await (0, execFile_1.execFileNoThrow)(command, ['models'], undefined, env);
                    if (result.exitCode === 0) {
                        const models = [];
                        for (const line of result.stdout.split('\n')) {
                            const match = line.match(/^\s*[*-]\s+(\S+)/);
                            if (match && !models.includes(match[1])) {
                                models.push(match[1]);
                            }
                        }
                        if (models.length > 0) {
                            logger_1.logger.info(`Discovered ${models.length} models for ${agentId} from \`grok models\``, LOG_CONTEXT, { models });
                            return models;
                        }
                    }
                    else {
                        logger_1.logger.warn(`CLI model discovery failed for ${agentId}: exit code ${result.exitCode}`, LOG_CONTEXT, { stderr: result.stderr });
                    }
                    return [];
                }
                default:
                    // For agents without model discovery implemented, return empty array
                    logger_1.logger.debug(`No model discovery implemented for ${agentId}`, LOG_CONTEXT);
                    return [];
            }
        }
        catch (error) {
            logger_1.logger.error(`Model discovery threw exception for ${agentId}`, LOG_CONTEXT, { error });
            (0, sentry_1.captureException)(error, { operation: 'agent:modelDiscovery', agentId });
            return [];
        }
    }
    /**
     * Discover available values for a dynamic select config option.
     * Returns an array of option values, or empty array if discovery is not supported.
     *
     * @param agentId - Agent identifier
     * @param optionKey - The config option key (e.g., 'effort', 'reasoningEffort')
     * @param forceRefresh - If true, bypass cache
     */
    async discoverConfigOptions(agentId, optionKey, forceRefresh = false) {
        const agent = await this.getAgent(agentId);
        if (!agent || !agent.available) {
            return [];
        }
        // Check cache
        const cacheKey = `${agentId}:${optionKey}`;
        if (!forceRefresh) {
            const cached = this.configOptionCache.get(cacheKey);
            if (cached && Date.now() - cached.timestamp < this.modelCacheTtlMs) {
                return cached.options;
            }
        }
        if (agentId === 'deepseek-harness') {
            if (optionKey !== 'effort' && !optionKey.startsWith('effort:'))
                return [];
            await this.discoverModels(agentId, forceRefresh);
            return this.configOptionCache.get(cacheKey)?.options ?? [''];
        }
        const options = await this.runConfigOptionDiscovery(agentId, optionKey);
        this.configOptionCache.set(cacheKey, { options, timestamp: Date.now() });
        return options;
    }
    /**
     * Run agent-specific discovery for a config option's available values.
     */
    async runConfigOptionDiscovery(agentId, optionKey) {
        try {
            switch (agentId) {
                case 'antigravity': {
                    if (optionKey !== 'effort')
                        break;
                    const agent = await this.getAgent(agentId);
                    if (!agent)
                        break;
                    const help = await (0, execFile_1.execFileNoThrow)(agent.path || agent.command, ['--help'], undefined, {
                        env: (0, path_prober_1.getExpandedEnv)(), timeout: 5000,
                    });
                    const match = (help.stdout + '\n' + help.stderr).match(/^\s*--effort\s+[^\r\n]*?\(([a-z]+(?:\|[a-z]+)+)\)/m);
                    if (match)
                        return ['', ...new Set(match[1].split('|'))];
                    break;
                }
                case 'claude-code': {
                    if (optionKey === 'effort') {
                        const command = (await this.getAgent(agentId))?.path ||
                            (await this.getAgent(agentId))?.command ||
                            'claude';
                        const env = (0, path_prober_1.getExpandedEnv)();
                        // Primary: parse --help output. Older CLI builds list the levels
                        // inline, e.g. `--effort <level>  Effort level ... (low, medium, high, max)`.
                        const help = await (0, execFile_1.execFileNoThrow)(command, ['--help'], undefined, env);
                        if (help.exitCode === 0) {
                            const match = help.stdout.match(/--effort\s+<\w+>\s+.*?\(([^)]+)\)/);
                            if (match) {
                                const levels = match[1]
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter((s) => s.length > 0);
                                logger_1.logger.info(`Discovered ${levels.length} effort levels for ${agentId} from --help`, LOG_CONTEXT, { levels });
                                return ['', ...levels]; // Empty string = use default
                            }
                        }
                        // Fallback: newer CLI builds dropped the parenthetical from --help but
                        // still validate the flag. Probe with an invalid value and read back the
                        // valid set the CLI names. Two known phrasings, depending on the build:
                        //   - commander rejection (non-zero exit):
                        //     `error: option '--effort <level>' argument 'x' is invalid. It must be one of: low, medium, high, xhigh, max`
                        //   - soft warning (exit 0, still runs --version):
                        //     `Warning: Unknown --effort value 'x' - ignoring it and using the default effort. Valid values: low, medium, high, xhigh, max.`
                        const probe = await (0, execFile_1.execFileNoThrow)(command, ['--effort', '__maestro_probe__', '--version'], undefined, env);
                        const probeOutput = `${probe.stderr}\n${probe.stdout}`;
                        const probeMatch = probeOutput.match(/--effort\b[^\n]*?(?:must be one of|valid values):\s*([^\n]+)/i);
                        if (probeMatch) {
                            const levels = probeMatch[1]
                                .split(',')
                                .map((s) => s.trim().replace(/[.\s]+$/, ''))
                                .filter((s) => s.length > 0);
                            if (levels.length > 0) {
                                logger_1.logger.info(`Discovered ${levels.length} effort levels for ${agentId} from validation probe`, LOG_CONTEXT, { levels });
                                return ['', ...levels]; // Empty string = use default
                            }
                        }
                        logger_1.logger.debug('Could not discover effort levels for Claude Code; using static fallback', LOG_CONTEXT);
                        // Fall through to the static-options fallback below rather than
                        // returning [] - that keeps the effort pill/dropdown populated even
                        // when the CLI reworded its --help/validation output yet again.
                        break;
                    }
                    break;
                }
                case 'codex': {
                    if (optionKey === 'reasoningEffort') {
                        // Codex: read reasoning levels from ~/.codex/models_cache.json
                        try {
                            const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
                            const cachePath = path.join(codexHome, 'models_cache.json');
                            const cacheContent = fs.readFileSync(cachePath, 'utf8');
                            const cache = (0, jsonUtils_1.parseJsonWithBom)(cacheContent);
                            if (Array.isArray(cache.models)) {
                                // Collect union of all reasoning levels across visible models
                                const levelSet = new Set();
                                for (const model of cache.models) {
                                    if (model.visibility === 'hide')
                                        continue;
                                    for (const rl of model.supported_reasoning_levels || []) {
                                        if (rl.effort)
                                            levelSet.add(rl.effort);
                                    }
                                }
                                const levels = Array.from(levelSet);
                                // Sort by severity: minimal < low < medium < high < xhigh
                                const order = ['minimal', 'low', 'medium', 'high', 'xhigh'];
                                levels.sort((a, b) => (order.indexOf(a) === -1 ? 99 : order.indexOf(a)) -
                                    (order.indexOf(b) === -1 ? 99 : order.indexOf(b)));
                                logger_1.logger.info(`Discovered ${levels.length} reasoning levels for ${agentId} from models_cache.json`, LOG_CONTEXT, { levels });
                                return ['', ...levels]; // Empty string = use default
                            }
                        }
                        catch {
                            // Fresh Codex installs may not have populated the cache yet.
                            logger_1.logger.debug('Could not read Codex models_cache.json for config option discovery', LOG_CONTEXT);
                        }
                    }
                    break;
                }
                case 'grok': {
                    if (optionKey === 'model') {
                        // Reuse model discovery (~/.grok/models_cache.json with a
                        // `grok models` CLI fallback). Empty string = use grok's default
                        // model. When discovery returns nothing (fresh install, CLI
                        // unavailable), fall through to the static options below.
                        const models = await this.discoverModels(agentId);
                        if (models.length > 0) {
                            return ['', ...models];
                        }
                    }
                    break;
                }
            }
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.debug(`Config option discovery failed for ${agentId}:${optionKey}`, LOG_CONTEXT, {
                error,
            });
        }
        // Fallback: return the static options declared on the agent's select config option.
        // This handles agents whose options are hardcoded in the definition (e.g. Copilot-CLI,
        // Factory Droid reasoning effort) rather than discovered at runtime.
        const definition = definitions_1.AGENT_DEFINITIONS.find((d) => d.id === agentId);
        const option = definition?.configOptions?.find((o) => o.key === optionKey);
        if (option && option.type === 'select' && option.options && option.options.length > 0) {
            return option.options;
        }
        return [];
    }
}
exports.AgentDetector = AgentDetector;
