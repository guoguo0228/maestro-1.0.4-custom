"use strict";
/**
 * OpenCode Configuration Utilities
 *
 * Shared helpers for resolving OpenCode config file paths, extracting models
 * from provider definitions, and reading slash commands. Used by both local
 * discovery (AgentDetector) and SSH remote discovery (agents IPC handlers).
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
exports.getOpenCodeConfigPaths = getOpenCodeConfigPaths;
exports.getOpenCodeCommandDirs = getOpenCodeCommandDirs;
exports.parseOpenCodeConfig = parseOpenCodeConfig;
exports.extractModelsFromConfig = extractModelsFromConfig;
exports.discoverModelsFromLocalConfigs = discoverModelsFromLocalConfigs;
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const platformDetection_1 = require("../../shared/platformDetection");
const logger_1 = require("../utils/logger");
const LOG_CONTEXT = 'OpenCodeConfig';
// ────────────────────────────────────────────────────
// Config path resolution
// ────────────────────────────────────────────────────
/**
 * Resolve the ordered list of opencode.json config file paths to probe.
 *
 * Follows OpenCode's own resolution logic:
 *   1. OPENCODE_CONFIG env var (explicit override)
 *   2. Project-local  <cwd>/opencode.json
 *   3. Platform-specific global paths
 *
 * @param cwd  Current working directory (for project-local config)
 * @param env  Optional environment overrides (defaults to process.env)
 */
function getOpenCodeConfigPaths(cwd, env) {
    const effectiveEnv = env ?? process.env;
    const home = os.homedir();
    const opencodeHome = path.join(home, '.opencode');
    const globalConfigBase = effectiveEnv.XDG_CONFIG_HOME || path.join(home, '.config');
    const paths = [];
    if (effectiveEnv.OPENCODE_CONFIG) {
        paths.push(effectiveEnv.OPENCODE_CONFIG);
    }
    const projectLocal = cwd ? path.join(cwd, 'opencode.json') : null;
    if ((0, platformDetection_1.isWindows)()) {
        const localAppData = effectiveEnv.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
        if (projectLocal)
            paths.push(projectLocal);
        paths.push(path.join(localAppData, 'opencode', 'opencode.json'), path.join(home, '.opencode.json'), path.join(opencodeHome, 'opencode.json'));
    }
    else {
        if (projectLocal)
            paths.push(projectLocal);
        paths.push(path.join(opencodeHome, 'opencode.json'), path.join(home, '.opencode.json'), path.join(globalConfigBase, 'opencode', 'opencode.json'));
    }
    return paths;
}
/**
 * Resolve the ordered list of OpenCode slash-command directories to probe.
 *
 * @param cwd  Current working directory (for project-local commands)
 */
function getOpenCodeCommandDirs(cwd) {
    const home = os.homedir();
    const opencodeHome = path.join(home, '.opencode');
    const globalConfigBase = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
    const dirs = [];
    if (cwd)
        dirs.push(path.join(cwd, '.opencode', 'commands'));
    dirs.push(path.join(opencodeHome, 'commands'));
    if ((0, platformDetection_1.isWindows)()) {
        const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
        dirs.push(path.join(localAppData, 'opencode', 'commands'));
    }
    else {
        dirs.push(path.join(globalConfigBase, 'opencode', 'commands'));
    }
    return dirs;
}
// ────────────────────────────────────────────────────
// Config file parsing
// ────────────────────────────────────────────────────
/**
 * Parse an opencode.json string and return its content as a typed object.
 * Returns `null` on invalid JSON.
 */
function parseOpenCodeConfig(content) {
    try {
        return JSON.parse(content);
    }
    catch {
        return null;
    }
}
// ────────────────────────────────────────────────────
// Model extraction
// ────────────────────────────────────────────────────
/**
 * Extract model IDs from a parsed OpenCode config.
 *
 * Models are derived from `provider.<provider_id>.models.<model_id>` entries
 * and returned in `provider/model` format (e.g. `ollama/gpt-oss:latest`).
 *
 * If a top-level `model` field is set, it's included as well.
 */
function extractModelsFromConfig(config) {
    const models = [];
    // Top-level model override
    if (typeof config.model === 'string' && config.model.trim()) {
        models.push(config.model.trim());
    }
    // Provider-defined models
    if (config.provider && typeof config.provider === 'object') {
        for (const [providerId, providerDef] of Object.entries(config.provider)) {
            if (!providerDef?.models || typeof providerDef.models !== 'object')
                continue;
            for (const modelId of Object.keys(providerDef.models)) {
                const fullId = `${providerId}/${modelId}`;
                if (!models.includes(fullId)) {
                    models.push(fullId);
                }
            }
        }
    }
    return models;
}
// ────────────────────────────────────────────────────
// Local filesystem helpers
// ────────────────────────────────────────────────────
/**
 * Read and extract models from all local opencode.json config files.
 *
 * Probes each path from {@link getOpenCodeConfigPaths} in order, collecting
 * unique model IDs across all configs. Duplicate model IDs are skipped.
 *
 * @param cwd  Current working directory (for project-local config)
 */
async function discoverModelsFromLocalConfigs(cwd) {
    const configPaths = getOpenCodeConfigPaths(cwd);
    const seen = new Set();
    const models = [];
    for (const configPath of configPaths) {
        let content;
        try {
            content = await fs.promises.readFile(configPath, 'utf-8');
        }
        catch (error) {
            if (error?.code === 'ENOENT') {
                logger_1.logger.debug(`OpenCode config not found: ${configPath}`, LOG_CONTEXT);
                continue;
            }
            throw error;
        }
        const config = parseOpenCodeConfig(content);
        if (!config) {
            logger_1.logger.warn(`OpenCode config has invalid JSON, skipping: ${configPath}`, LOG_CONTEXT);
            continue;
        }
        const extracted = extractModelsFromConfig(config);
        for (const modelId of extracted) {
            if (!seen.has(modelId)) {
                seen.add(modelId);
                models.push(modelId);
            }
        }
        if (extracted.length > 0) {
            logger_1.logger.debug(`Extracted ${extracted.length} models from ${configPath}`, LOG_CONTEXT, {
                models: extracted,
            });
        }
    }
    return models;
}
