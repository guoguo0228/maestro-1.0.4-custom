"use strict";
/**
 * YAML loader façade for Maestro Cue configuration files.
 *
 * Public entrypoints stay here for compatibility while parsing/validation/watching
 * are implemented in responsibility-focused config modules.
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
exports.resolveCueConfigPath = void 0;
exports.loadCueConfigDetailed = loadCueConfigDetailed;
exports.loadCueConfig = loadCueConfig;
exports.watchCueYaml = watchCueYaml;
exports.validateCueConfig = validateCueConfig;
const yaml = __importStar(require("js-yaml"));
const cue_config_repository_1 = require("./config/cue-config-repository");
const cue_config_normalizer_1 = require("./config/cue-config-normalizer");
const cue_config_validator_1 = require("./config/cue-config-validator");
var cue_config_repository_2 = require("./config/cue-config-repository");
Object.defineProperty(exports, "resolveCueConfigPath", { enumerable: true, get: function () { return cue_config_repository_2.resolveCueConfigPath; } });
/**
 * Loads, validates, and materializes the Cue config for a project root.
 *
 * Returns a structured result so callers can distinguish "no config", a YAML
 * parse error, a schema-invalid config, and a valid config (with optional
 * non-fatal warnings such as unresolved prompt_file references).
 *
 * Prefer this over the legacy {@link loadCueConfig} when you need to surface
 * load failures to the user.
 */
function loadCueConfigDetailed(projectRoot) {
    const file = (0, cue_config_repository_1.readCueConfigFile)(projectRoot);
    if (!file) {
        return { ok: false, reason: 'missing', file: null };
    }
    let parsed;
    try {
        parsed = yaml.load(file.raw);
    }
    catch (err) {
        return {
            file,
            ok: false,
            reason: 'parse-error',
            message: err instanceof Error ? err.message : String(err),
        };
    }
    if (!parsed || typeof parsed !== 'object') {
        return {
            file,
            ok: false,
            reason: 'parse-error',
            message: 'Cue config root must be a YAML mapping',
        };
    }
    // Lenient partition: config-level errors (missing subscriptions array, bad
    // settings) are still fatal, but per-subscription errors only drop that one
    // subscription. A single malformed subscription must not block valid
    // pipelines belonging to other agents that share the same project root.
    const partitioned = (0, cue_config_validator_1.partitionValidSubscriptions)(parsed);
    if (partitioned.configErrors.length > 0) {
        return { ok: false, reason: 'invalid', errors: partitioned.configErrors, file };
    }
    const document = (0, cue_config_normalizer_1.parseCueConfigDocument)(file.raw, projectRoot);
    if (!document) {
        // Should be unreachable since the config-level shape passed, but guard defensively.
        return {
            file,
            ok: false,
            reason: 'parse-error',
            message: 'Cue config could not be normalized',
        };
    }
    // Map raw-YAML subscription indices (used by the validator) to their
    // position in document.subscriptions, which is the normalized array.
    // parseCueConfigDocument silently skips raw entries that aren't objects
    // (e.g. `- "string-not-an-object"`), so the two arrays' indices drift -
    // filtering the normalized array using raw-index errors would drop the
    // wrong subscriptions. Build a translation table from the raw array.
    const rawSubs = parsed.subscriptions;
    const rawToNormalized = new Map();
    let normIdx = 0;
    for (let i = 0; i < rawSubs.length; i++) {
        const entry = rawSubs[i];
        if (entry && typeof entry === 'object') {
            rawToNormalized.set(i, normIdx);
            normIdx++;
        }
    }
    const skippedNormalizedIndices = new Set();
    for (const entry of partitioned.subscriptionErrors) {
        const norm = rawToNormalized.get(entry.index);
        if (norm !== undefined)
            skippedNormalizedIndices.add(norm);
    }
    const filteredDocument = skippedNormalizedIndices.size === 0
        ? document
        : {
            ...document,
            subscriptions: document.subscriptions.filter((_, idx) => !skippedNormalizedIndices.has(idx)),
        };
    const materialized = (0, cue_config_normalizer_1.materializeCueConfig)(filteredDocument);
    // Surface skipped subscriptions as warnings so the user sees what was
    // excluded and can fix the YAML, but the rest of the config still loads.
    const warnings = [...materialized.warnings];
    for (const entry of partitioned.subscriptionErrors) {
        const detail = entry.errors.join('; ');
        warnings.push(`Skipped invalid subscription at index ${entry.index} - ${detail}`);
    }
    return { ok: true, config: materialized.config, warnings, file };
}
/**
 * Loads and parses a cue config file from the given project root.
 * Checks .maestro/cue.yaml first, then falls back to maestro-cue.yaml.
 * Returns null if neither file exists, or on parse / validation failure.
 *
 * Legacy entry point: prefer {@link loadCueConfigDetailed} when you need
 * to know *why* a config failed to load (parse error vs invalid vs missing)
 * or when you need to surface materialization warnings.
 */
function loadCueConfig(projectRoot) {
    const file = (0, cue_config_repository_1.readCueConfigFile)(projectRoot);
    if (!file) {
        return null;
    }
    const document = (0, cue_config_normalizer_1.parseCueConfigDocument)(file.raw, projectRoot);
    if (!document) {
        return null;
    }
    return (0, cue_config_normalizer_1.materializeCueConfig)(document).config;
}
/**
 * Watches a maestro-cue.yaml file for changes. Returns a cleanup function.
 * Calls onChange when the file is created, modified, or deleted.
 * Debounces by 1 second.
 */
function watchCueYaml(projectRoot, onChange, opts) {
    return (0, cue_config_repository_1.watchCueConfigFile)(projectRoot, onChange, opts);
}
/**
 * Validates a CueConfig-shaped object. Returns validation result with error messages.
 */
function validateCueConfig(config) {
    return (0, cue_config_validator_1.validateCueConfigDocument)(config);
}
// findAncestorCueConfigRoot{,s} were removed when Cue moved to the
// per-agent-cwd model. Each session now reads only its own cue.yaml at
// `<session.cwd>/.maestro/cue.yaml`; cross-agent pipelines are stitched at
// runtime via `agent_id` references in `source_session_ids` / `fan_out_ids`,
// not via parent-directory inheritance. Worktrees that previously inherited
// a parent's cue.yaml must now create their own. See `pipelinesToYamlByOwnerCwd`
// for the writer side of this contract.
