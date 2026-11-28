"use strict";
/**
 * Self-destruct rewriter for `time.once` Cue subscriptions.
 *
 * Reads the project's canonical `cue.yaml`, removes the subscription with the
 * given name from the top-level `subscriptions` array, and writes the result
 * atomically. The engine's YAML file watcher picks up the change and reloads
 * the config naturally - callers should NOT trigger a reload themselves.
 *
 * Preserves the original file's leading comment block (the `# Pipeline: …`
 * header most cue.yaml files carry) so the rewrite doesn't strip pipeline
 * metadata that lives only in YAML comments.
 *
 * Returns a structured result so the completion path can log a clear reason
 * when a self-destruct fails (the YAML is gone, the sub is already absent,
 * etc.) without crashing the run.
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
exports.removeSubscriptionFromYaml = removeSubscriptionFromYaml;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const yaml = __importStar(require("js-yaml"));
const cue_yaml_loader_1 = require("./cue-yaml-loader");
const cue_yaml_write_1 = require("./cue-yaml-write");
async function removeSubscriptionFromYaml(projectRoot, subscriptionName) {
    const configPath = (0, cue_yaml_loader_1.resolveCueConfigPath)(projectRoot);
    if (!configPath) {
        return { removed: false, reason: 'cue.yaml not found' };
    }
    let raw;
    try {
        raw = await fs.promises.readFile(configPath, 'utf-8');
    }
    catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { removed: false, reason: `read failed: ${message}` };
    }
    let parsed;
    try {
        parsed = yaml.load(raw);
    }
    catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { removed: false, reason: `yaml parse failed: ${message}` };
    }
    if (!parsed || typeof parsed !== 'object') {
        return { removed: false, reason: 'cue.yaml root is not a mapping' };
    }
    const root = parsed;
    const subs = root.subscriptions;
    if (!Array.isArray(subs)) {
        return { removed: false, reason: 'subscriptions array missing' };
    }
    const filtered = subs.filter((entry) => !(entry &&
        typeof entry === 'object' &&
        entry.name === subscriptionName));
    if (filtered.length === subs.length) {
        return { removed: false, reason: `subscription "${subscriptionName}" not present` };
    }
    root.subscriptions = filtered;
    let dumped;
    try {
        dumped = yaml.dump(root, { lineWidth: -1, noRefs: true, sortKeys: false });
    }
    catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { removed: false, reason: `yaml dump failed: ${message}` };
    }
    const header = (0, cue_yaml_write_1.extractLeadingCommentBlock)(raw);
    const output = header + dumped;
    const tmpPath = configPath + '.tmp';
    try {
        await fs.promises.writeFile(tmpPath, output, 'utf-8');
        await fs.promises.rename(tmpPath, configPath);
    }
    catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // Best-effort cleanup of a half-written temp file.
        try {
            await fs.promises.unlink(tmpPath);
        }
        catch {
            // ignore - original file is still intact
        }
        return { removed: false, reason: `write failed: ${message}` };
    }
    console.log(`[CUE] self-destruct removed "${subscriptionName}" from ${path.relative(projectRoot, configPath)}`);
    return { removed: true };
}
