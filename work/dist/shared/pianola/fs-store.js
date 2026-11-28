"use strict";
/**
 * Shared Pianola filesystem store - NODE ONLY (imports `fs`).
 *
 * Intentionally NOT imported by the renderer: only the main-process store
 * (`main/pianola/pianola-store-main.ts`) and the CLI store
 * (`cli/services/pianola-store.ts`) use it, so it never enters the renderer
 * bundle (same convention as `decision-log.ts`).
 *
 * The two stores were ~95% duplicated and had already drifted (tab vs 2-space
 * indent, trailing-newline). This single source keeps their read / validate /
 * atomic-write / compaction behavior identical; the only per-store differences -
 * the data directory and the JSON formatting - are injected.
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
exports.createPianolaFsStore = createPianolaFsStore;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const storage_1 = require("./storage");
const decision_log_1 = require("./decision-log");
function createPianolaFsStore(config) {
    const { resolveDir, indent, trailingNewline } = config;
    const filePath = (name) => path.join(resolveDir(), name);
    /** Atomically persist a JSON value (temp file + rename) so a reader never sees a partial file. */
    function writeJsonAtomic(name, value) {
        const dir = resolveDir();
        if (!fs.existsSync(dir))
            fs.mkdirSync(dir, { recursive: true });
        const target = path.join(dir, name);
        const tmp = `${target}.tmp`;
        const body = JSON.stringify(value, null, indent);
        fs.writeFileSync(tmp, trailingNewline ? `${body}\n` : body, 'utf-8');
        fs.renameSync(tmp, target);
    }
    /** Read + JSON.parse a file; `fallback()` covers a missing file AND unparseable JSON. */
    function readFileOr(name, fallback, parse) {
        let content;
        try {
            content = fs.readFileSync(filePath(name), 'utf-8');
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return fallback();
            throw error;
        }
        try {
            return parse(JSON.parse(content));
        }
        catch {
            return fallback();
        }
    }
    function readRulesResult() {
        let content;
        try {
            content = fs.readFileSync(filePath(storage_1.PIANOLA_RULES_FILENAME), 'utf-8');
        }
        catch (error) {
            if (error.code === 'ENOENT') {
                return { rules: [], malformed: false };
            }
            throw error;
        }
        let parsed;
        try {
            parsed = JSON.parse(content);
        }
        catch {
            return { rules: [], malformed: true };
        }
        const raw = Array.isArray(parsed)
            ? parsed
            : (parsed?.rules ?? []);
        return { rules: (0, storage_1.validatePianolaRules)(raw), malformed: false };
    }
    function readDecisions(limit) {
        let content;
        try {
            content = fs.readFileSync(filePath(storage_1.PIANOLA_DECISIONS_FILENAME), 'utf-8');
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return [];
            throw error;
        }
        // Records sharing an id (intent + outcome) are folded, latest winning.
        const byId = new Map();
        for (const line of content.split('\n')) {
            const trimmed = line.trim();
            if (!trimmed)
                continue;
            let parsed;
            try {
                parsed = JSON.parse(trimmed);
            }
            catch {
                continue;
            }
            const record = (0, storage_1.validatePianolaDecisionRecord)(parsed);
            if (record)
                byId.set(record.id, record);
        }
        const records = [...byId.values()];
        if (limit !== undefined && limit >= 0 && records.length > limit) {
            return records.slice(records.length - limit);
        }
        return records;
    }
    function appendDecision(record) {
        const dir = resolveDir();
        if (!fs.existsSync(dir))
            fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, storage_1.PIANOLA_DECISIONS_FILENAME);
        (0, decision_log_1.appendDecisionLine)(file, `${JSON.stringify(record)}\n`);
        (0, decision_log_1.compactDecisionLog)(file, storage_1.PIANOLA_DECISIONS_MAX_RECORDS, storage_1.PIANOLA_DECISIONS_COMPACT_BYTES);
    }
    function readPlans() {
        return readFileOr(storage_1.PIANOLA_PLANS_FILENAME, () => [], (parsed) => (0, storage_1.validatePianolaPlansFile)(parsed).plans);
    }
    function writePlans(plans) {
        const validated = (0, storage_1.validatePianolaPlansFile)({ plans }).plans;
        writeJsonAtomic(storage_1.PIANOLA_PLANS_FILENAME, { plans: validated });
        return validated;
    }
    function getPlan(planId) {
        return readPlans().find((p) => p.id === planId) ?? null;
    }
    function upsertPlan(plan) {
        const current = readPlans();
        const index = current.findIndex((p) => p.id === plan.id);
        const next = index >= 0 ? current.map((p, i) => (i === index ? plan : p)) : [...current, plan];
        return writePlans(next);
    }
    function readSuggestions() {
        return readFileOr(storage_1.PIANOLA_SUGGESTIONS_FILENAME, () => (0, storage_1.validatePianolaSuggestionsFile)(undefined), (parsed) => (0, storage_1.validatePianolaSuggestionsFile)(parsed));
    }
    function writeSuggestions(file) {
        const validated = (0, storage_1.validatePianolaSuggestionsFile)(file);
        writeJsonAtomic(storage_1.PIANOLA_SUGGESTIONS_FILENAME, validated);
        return validated;
    }
    function readProfiles() {
        return readFileOr(storage_1.PIANOLA_PROFILES_FILENAME, () => ({ projects: {} }), (parsed) => (0, storage_1.validatePianolaProfiles)(parsed));
    }
    function writeProfiles(profiles) {
        const validated = (0, storage_1.validatePianolaProfiles)(profiles);
        writeJsonAtomic(storage_1.PIANOLA_PROFILES_FILENAME, validated);
        return validated;
    }
    function getProfile(projectPath) {
        return (0, storage_1.resolveProfile)(readProfiles(), projectPath);
    }
    function setProfile(entry, projectPath) {
        const current = readProfiles();
        const next = { global: current.global, projects: { ...current.projects } };
        if (projectPath)
            next.projects[projectPath] = entry;
        else
            next.global = entry;
        return writeProfiles(next);
    }
    function supervisorFilePath() {
        return filePath(storage_1.PIANOLA_SUPERVISOR_FILENAME);
    }
    function readSupervisorTargets() {
        return readFileOr(storage_1.PIANOLA_SUPERVISOR_FILENAME, () => [], (parsed) => (0, storage_1.validatePianolaSupervisorFile)(parsed).targets);
    }
    function writeSupervisorTargets(targets) {
        const validated = (0, storage_1.validatePianolaSupervisorFile)({ targets }).targets;
        writeJsonAtomic(storage_1.PIANOLA_SUPERVISOR_FILENAME, { targets: validated });
        return validated;
    }
    function upsertSupervisorTarget(target) {
        const current = readSupervisorTargets();
        const index = current.findIndex((t) => t.id === target.id);
        const next = index >= 0 ? current.map((t, i) => (i === index ? target : t)) : [...current, target];
        return writeSupervisorTargets(next);
    }
    function removeSupervisorTarget(id) {
        const current = readSupervisorTargets();
        const next = current.filter((t) => t.id !== id);
        return writeSupervisorTargets(next);
    }
    return {
        readRulesResult,
        readRules: () => readRulesResult().rules,
        writeRules(rules) {
            const validated = (0, storage_1.validatePianolaRules)(rules);
            writeJsonAtomic(storage_1.PIANOLA_RULES_FILENAME, validated);
            return validated;
        },
        appendDecision,
        readDecisions,
        readPlans,
        writePlans,
        getPlan,
        upsertPlan,
        readSuggestions,
        writeSuggestions,
        readProfiles,
        writeProfiles,
        getProfile,
        setProfile,
        readSupervisorTargets,
        writeSupervisorTargets,
        upsertSupervisorTarget,
        removeSupervisorTarget,
        supervisorFilePath,
    };
}
