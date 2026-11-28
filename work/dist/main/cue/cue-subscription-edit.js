"use strict";
/**
 * In-place edits to one subscription in an agent's `cue.yaml`.
 *
 * {@link patchSubscriptionInYaml} is the one read-mutate-write path for
 * changing a subscription that already exists: it keeps the file's leading
 * comment header, writes atomically, and never triggers a reload (the engine's
 * YAML watcher picks the change up). The Scheduled Tasks editor rides it, and
 * so does {@link setSubscriptionTurnSettings}, which is what
 * `maestro-cli cue model` and the Scheduled Tasks form both call to change a
 * subscription's model tier, exact model, or effort.
 *
 * No Electron imports: the CLI bundles this module and runs it with the desktop
 * app closed.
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
exports.patchSubscriptionInYaml = patchSubscriptionInYaml;
exports.setSubscriptionTurnSettings = setSubscriptionTurnSettings;
exports.findSubscriptionsByName = findSubscriptionsByName;
const fs = __importStar(require("fs"));
const yaml = __importStar(require("js-yaml"));
const turn_settings_1 = require("../../shared/cue/turn-settings");
const cue_yaml_loader_1 = require("./cue-yaml-loader");
const cue_yaml_write_1 = require("./cue-yaml-write");
function errText(err) {
    return err instanceof Error ? err.message : String(err);
}
/**
 * Load `cue.yaml`, hand the subscription named `name` to `mutate`, and write the
 * file back. `mutate` edits the raw record in place and returns the reason it
 * refused, or `null` to accept. A refusal writes nothing.
 */
async function patchSubscriptionInYaml(projectRoot, name, mutate) {
    const configPath = (0, cue_yaml_loader_1.resolveCueConfigPath)(projectRoot);
    if (!configPath)
        return { updated: false, reason: 'cue.yaml not found' };
    let raw;
    try {
        raw = await fs.promises.readFile(configPath, 'utf-8');
    }
    catch (err) {
        return { updated: false, reason: `read failed: ${errText(err)}` };
    }
    let parsed;
    try {
        parsed = yaml.load(raw);
    }
    catch (err) {
        return { updated: false, reason: `yaml parse failed: ${errText(err)}` };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { updated: false, reason: 'cue.yaml root is not a mapping' };
    }
    const root = parsed;
    const subs = root.subscriptions;
    if (!Array.isArray(subs))
        return { updated: false, reason: 'cue.yaml has no subscriptions list' };
    const target = subs.find((entry) => entry && typeof entry === 'object' && entry.name === name);
    if (!target)
        return { updated: false, reason: `subscription "${name}" not found` };
    const refusal = mutate(target);
    if (refusal !== null)
        return { updated: false, reason: refusal };
    const header = (0, cue_yaml_write_1.extractLeadingCommentBlock)(raw);
    const dumped = yaml.dump(root, { lineWidth: -1, noRefs: true, sortKeys: false });
    try {
        (0, cue_yaml_write_1.writeCueYamlAtomicSync)(configPath, header + dumped);
    }
    catch (err) {
        return { updated: false, reason: `write failed: ${errText(err)}` };
    }
    return { updated: true };
}
/**
 * Change one subscription's model tier, exact model, or effort. Works on any
 * subscription that runs an agent; `action: command` and `action: notify`
 * subscriptions are refused, matching the validator.
 */
async function setSubscriptionTurnSettings(projectRoot, name, patch) {
    return patchSubscriptionInYaml(projectRoot, name, (target) => (0, turn_settings_1.applyCueTurnSettingsPatch)(target, patch));
}
/**
 * Find every subscription named `name` across the given agents' cue.yaml files.
 *
 * Agents that share a project root share one cue.yaml, so each file is read
 * once: counting it per agent would report a single subscription as ambiguous.
 * Unreadable or invalid files become `warnings` rather than hiding the rest.
 */
function findSubscriptionsByName(agents, name) {
    const matches = [];
    const warnings = [];
    const seenRoots = new Set();
    for (const agent of agents) {
        if (seenRoots.has(agent.projectRoot))
            continue;
        seenRoots.add(agent.projectRoot);
        const result = (0, cue_yaml_loader_1.loadCueConfigDetailed)(agent.projectRoot);
        if (!result.ok) {
            if (result.reason === 'missing')
                continue;
            const detail = result.reason === 'parse-error' ? result.message : result.errors.join('; ');
            warnings.push(`failed to load cue.yaml for agent ${agent.name || agent.id}: ${detail}`);
            continue;
        }
        for (const subscription of result.config.subscriptions) {
            if (subscription.name !== name)
                continue;
            const runner = subscription.agent_id
                ? agents.find((candidate) => candidate.id === subscription.agent_id)
                : undefined;
            matches.push({
                agent: runner ?? agent,
                projectRoot: agent.projectRoot,
                subscription,
                turnSettings: (0, turn_settings_1.cueTurnSettingsOf)(subscription) ?? {},
            });
        }
    }
    return { matches, warnings };
}
