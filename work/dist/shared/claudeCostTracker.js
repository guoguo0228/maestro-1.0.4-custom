"use strict";
/**
 * Claude Code's cost tracker, and this turn's share of it.
 *
 * A `claude -p` result reports two kinds of number, and they mean different
 * things (measured against claude 2.1.296 over three turns of one session):
 *
 *  - `usage` is THIS turn's: the same per-turn figures on every turn.
 *  - `modelUsage` and `total_cost_usd` are the SESSION's: claude restores its
 *    tracker on `--resume` and reports the running total. Three turns costing
 *    0.117, 0.098 and 0.020 reported 0.117, 0.215 and 0.235.
 *
 * Maestro records one row per turn, so it added those running totals turn
 * after turn: a session's recorded cost grew with the SQUARE of its turn count
 * (one Maestro tab recorded $48.86 for three turns that cost $27.55). The
 * TUI that maestro-p drives keeps the same tracker, so both token sources
 * over-counted the same way.
 *
 * The tracker is written to the session transcript as a `cost-state` row each
 * time claude exits, and the last such row is exactly what the next resume
 * restores. So the total as of the start of a turn is the last `cost-state`
 * row in the transcript before the turn spawned, and this turn's spend is the
 * reported total minus that baseline.
 *
 * No Electron imports: the desktop parser, the CLI spawner, and maestro-p all
 * use this module.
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
exports.withContextWindow = withContextWindow;
exports.parseCostStateRow = parseCostStateRow;
exports.claudeTranscriptPath = claudeTranscriptPath;
exports.claudeConfigDirFor = claudeConfigDirFor;
exports.readLastClaudeCostState = readLastClaudeCostState;
exports.readClaudeTurnBaseline = readClaudeTurnBaseline;
exports.claudeTurnCost = claudeTurnCost;
exports.costStateFromResult = costStateFromResult;
exports.addToCostState = addToCostState;
exports.rememberClaudeSessionCost = rememberClaudeSessionCost;
exports.rememberedClaudeSessionCost = rememberedClaudeSessionCost;
exports.clearRememberedClaudeSessionCosts = clearRememberedClaudeSessionCosts;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const agentConstants_1 = require("./agentConstants");
const modelPricing_1 = require("./modelPricing");
const pathUtils_1 = require("./pathUtils");
/** The additive counters of a {@link ClaudeModelCost}; everything else is descriptive. */
const ADDITIVE_FIELDS = [
    'inputTokens',
    'outputTokens',
    'cacheReadInputTokens',
    'cacheCreationInputTokens',
    'webSearchRequests',
    'costUSD',
    'thinkingTokens',
];
/** Reported totals are float sums; a difference smaller than this is rounding. */
const COST_EPSILON = 1e-9;
function num(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
/**
 * Add the context window a model id implies. `claude -p` reports a window per
 * model, but the tracker the TUI writes does not, and the only window the id
 * itself proves is the `[1m]` extended one. Anything else is left unset rather
 * than guessed: a wrong window is worse than none, because the caller then
 * trusts it over its own configured value.
 */
function withContextWindow(model, entry) {
    const window = (0, agentConstants_1.getModelContextWindowOverride)(model);
    return window === null ? entry : { ...entry, contextWindow: window };
}
/** The tracker carried by a transcript row, or null when the row is not a `cost-state` row. */
function parseCostStateRow(entry) {
    if (!entry || typeof entry !== 'object')
        return null;
    const row = entry;
    if (row.type !== 'cost-state')
        return null;
    const modelUsage = {};
    const raw = row.modelUsage;
    if (raw && typeof raw === 'object') {
        for (const [model, value] of Object.entries(raw)) {
            if (!value || typeof value !== 'object')
                continue;
            const stats = value;
            const entry = {
                inputTokens: num(stats.inputTokens),
                outputTokens: num(stats.outputTokens),
                cacheReadInputTokens: num(stats.cacheReadInputTokens),
                cacheCreationInputTokens: num(stats.cacheCreationInputTokens),
                webSearchRequests: num(stats.webSearchRequests),
                costUSD: num(stats.costUSD),
            };
            if (typeof stats.thinkingTokens === 'number')
                entry.thinkingTokens = stats.thinkingTokens;
            modelUsage[model] = withContextWindow(model, entry);
        }
    }
    return { totalCostUSD: num(row.totalCostUSD), modelUsage };
}
/** Where claude keeps the transcript of `sessionId` for a project rooted at `cwd`. */
function claudeTranscriptPath(configDir, cwd, sessionId) {
    return path.join(configDir, 'projects', (0, pathUtils_1.encodeClaudeProjectPath)(cwd), `${sessionId}.jsonl`);
}
/** The config dir a claude process with this environment reads and writes. */
function claudeConfigDirFor(env, homeDir) {
    const configured = env.CLAUDE_CONFIG_DIR;
    return configured && configured.trim() ? configured : path.join(homeDir, '.claude');
}
// The last cost-state row sits within the final few rows of a transcript at the
// start of a turn: claude writes it on exit, followed only by small bookkeeping
// rows. A turn that was killed writes none, so the previous row can sit behind
// that turn's rows; reading backwards in chunks finds it without loading the
// whole file in the usual case.
const TAIL_CHUNK_BYTES = 256 * 1024;
// Past this, give up and report the baseline as unknown. Bounds the synchronous
// read on the thread that spawns the turn.
const MAX_SCAN_BYTES = 16 * 1024 * 1024;
/**
 * The tracker as of the last `cost-state` row in a transcript.
 *
 * Three answers, kept apart because they lead to different handling:
 *  - a {@link ClaudeCostState}: the session's total so far;
 *  - `null`: the transcript was read and holds no tracker, so nothing will be
 *    restored and the next report is this turn's alone;
 *  - `undefined`: the transcript could not be read (missing, on another host,
 *    or the row lies further back than {@link MAX_SCAN_BYTES}). Unknown.
 */
function readLastClaudeCostState(transcriptPath) {
    let fd;
    try {
        fd = fs.openSync(transcriptPath, 'r');
    }
    catch {
        return undefined;
    }
    try {
        const size = fs.fstatSync(fd).size;
        let end = size;
        let carry = '';
        while (end > 0) {
            if (size - end >= MAX_SCAN_BYTES)
                return undefined;
            const start = Math.max(0, end - TAIL_CHUNK_BYTES);
            const buffer = Buffer.alloc(end - start);
            fs.readSync(fd, buffer, 0, buffer.length, start);
            const text = buffer.toString('utf-8') + carry;
            const lines = text.split('\n');
            // The first piece may be the tail of a line that started in the
            // previous chunk; keep it for the next pass unless this is the start.
            carry = start > 0 ? (lines.shift() ?? '') : '';
            for (let i = lines.length - 1; i >= 0; i -= 1) {
                const line = lines[i];
                if (!line.includes('"cost-state"'))
                    continue;
                try {
                    const state = parseCostStateRow(JSON.parse(line));
                    if (state)
                        return state;
                }
                catch {
                    // A torn row; keep looking further up.
                }
            }
            end = start;
        }
        if (carry.includes('"cost-state"')) {
            try {
                const state = parseCostStateRow(JSON.parse(carry));
                if (state)
                    return state;
            }
            catch {
                // Not a whole row.
            }
        }
        return null;
    }
    catch {
        return undefined;
    }
    finally {
        fs.closeSync(fd);
    }
}
/**
 * The session's tracker as a turn spawns, from its transcript. A remote turn's
 * transcript is on the other host, so its baseline is unknown (`undefined`).
 */
function readClaudeTurnBaseline(input) {
    if (input.remote)
        return undefined;
    return readLastClaudeCostState(claudeTranscriptPath(claudeConfigDirFor(input.env, input.homeDir), input.cwd, input.resumeSessionId));
}
function asModelUsage(raw) {
    if (!raw || typeof raw !== 'object')
        return undefined;
    return raw;
}
/**
 * Whether `reported` can be a running total that started from `baseline`.
 * A running total never shrinks, so any counter below the baseline means the
 * report is not one (a claude that does not restore its tracker, or a
 * maestro-p estimate), and subtracting would destroy it.
 */
function continuesBaseline(reported, reportedTotal, baseline) {
    if (reportedTotal + COST_EPSILON < baseline.totalCostUSD)
        return false;
    for (const [model, before] of Object.entries(baseline.modelUsage)) {
        const now = reported?.[model];
        if (!now)
            return false;
        for (const field of ADDITIVE_FIELDS) {
            if (num(now[field]) + COST_EPSILON < num(before[field]))
                return false;
        }
    }
    return true;
}
/** `reported` minus `baseline`, per model. Models this turn did not touch are dropped. */
function subtractModelUsage(reported, baseline) {
    const turn = {};
    for (const [model, now] of Object.entries(reported)) {
        const before = baseline.modelUsage[model];
        const entry = { ...now };
        let touched = false;
        for (const field of ADDITIVE_FIELDS) {
            if (!(field in now))
                continue;
            const delta = Math.max(0, num(now[field]) - num(before?.[field]));
            entry[field] = delta;
            if (delta > COST_EPSILON)
                touched = true;
        }
        // A model used only in earlier turns stays in the session's map with the
        // same counts. Reporting it would hand its context window to this turn.
        if (touched)
            turn[model] = entry;
    }
    return turn;
}
/**
 * The main model of a turn when the caller did not see it: the one the
 * session spent most on, which is where the per-turn `usage` belongs.
 */
function dominantModel(reported) {
    let best;
    let bestCost = -1;
    for (const [model, entry] of Object.entries(reported ?? {})) {
        if (num(entry.costUSD) > bestCost) {
            bestCost = num(entry.costUSD);
            best = model;
        }
    }
    return best;
}
/**
 * Price this turn from its per-turn `usage` when the session's earlier total
 * is unknown. Covers the main model only (subagent and side-call spend is in
 * the session totals, which cannot be split without the baseline), so it reads
 * low rather than repeating the whole session's cost on this turn.
 */
function estimateFromTurnUsage(result, reported, turnModel) {
    const usage = (result.usage ?? {});
    const model = turnModel ?? dominantModel(reported);
    const tokens = {
        inputTokens: num(usage.input_tokens),
        outputTokens: num(usage.output_tokens),
        cacheReadTokens: num(usage.cache_read_input_tokens),
        cacheCreationTokens: num(usage.cache_creation_input_tokens),
    };
    const costUSD = (0, modelPricing_1.calculateModelCost)(tokens, model);
    if (!model)
        return { totalCostUsd: costUSD, estimated: true };
    const entry = {
        inputTokens: tokens.inputTokens,
        outputTokens: tokens.outputTokens,
        cacheReadInputTokens: tokens.cacheReadTokens,
        cacheCreationInputTokens: tokens.cacheCreationTokens,
        webSearchRequests: 0,
        costUSD,
    };
    const window = num(reported?.[model]?.contextWindow);
    if (window > 0)
        entry.contextWindow = window;
    return {
        modelUsage: { [model]: withContextWindow(model, entry) },
        totalCostUsd: costUSD,
        estimated: true,
    };
}
/**
 * This turn's spend from a result envelope.
 *
 * @param baseline The session's tracker as of the start of the turn:
 *   a state to subtract, `null` when the session had none (a fresh session, or
 *   a transcript with no tracker), or `undefined` when it is unknown.
 * @param turnModel The model this turn's main thread ran on, when the caller
 *   saw it. Used only to price the estimate.
 */
function claudeTurnCost(result, baseline, turnModel) {
    const reported = asModelUsage(result.modelUsage);
    const reportedTotal = num(result.total_cost_usd);
    if (baseline === null)
        return { modelUsage: reported, totalCostUsd: reportedTotal };
    if (baseline === undefined)
        return estimateFromTurnUsage(result, reported, turnModel);
    if (!continuesBaseline(reported, reportedTotal, baseline)) {
        return { modelUsage: reported, totalCostUsd: reportedTotal };
    }
    return {
        modelUsage: reported ? subtractModelUsage(reported, baseline) : undefined,
        totalCostUsd: Math.max(0, reportedTotal - baseline.totalCostUSD),
    };
}
/** The tracker a result envelope reports, for use as the next turn's baseline. */
function costStateFromResult(result) {
    const reported = asModelUsage(result.modelUsage);
    if (!reported && result.total_cost_usd === undefined)
        return null;
    return parseCostStateRow({
        type: 'cost-state',
        totalCostUSD: result.total_cost_usd,
        modelUsage: reported,
    });
}
/**
 * Add one turn's spend onto a session's tracker. maestro-p uses it to report a
 * running total, as `claude -p` does, when claude wrote no `cost-state` row
 * and only this turn's spend is known.
 */
function addToCostState(baseline, turn) {
    const modelUsage = { ...(baseline?.modelUsage ?? {}) };
    for (const [model, entry] of Object.entries(turn)) {
        const before = modelUsage[model];
        const sum = { ...(before ?? {}), ...entry };
        for (const field of ADDITIVE_FIELDS) {
            if (!(field in entry) && !(before && field in before))
                continue;
            sum[field] = num(before?.[field]) + num(entry[field]);
        }
        modelUsage[model] = sum;
    }
    const turnCost = Object.values(turn).reduce((total, entry) => total + num(entry.costUSD), 0);
    return { totalCostUSD: (baseline?.totalCostUSD ?? 0) + turnCost, modelUsage };
}
// ── what this app has already seen ───────────────────────────────────────────
// The last tracker each session reported in this run. A remote session's
// transcript sits on another host, so after its first turn this is the only
// baseline there is. Bounded: oldest sessions are dropped first.
const MAX_REMEMBERED_SESSIONS = 500;
const lastReportedBySession = new Map();
/** Remember the tracker a session's result reported. */
function rememberClaudeSessionCost(sessionId, state) {
    lastReportedBySession.delete(sessionId);
    lastReportedBySession.set(sessionId, state);
    if (lastReportedBySession.size > MAX_REMEMBERED_SESSIONS) {
        const oldest = lastReportedBySession.keys().next().value;
        if (oldest !== undefined)
            lastReportedBySession.delete(oldest);
    }
}
/** The tracker a session last reported in this run, if any. */
function rememberedClaudeSessionCost(sessionId) {
    return lastReportedBySession.get(sessionId);
}
/** For tests: forget every remembered session. */
function clearRememberedClaudeSessionCosts() {
    lastReportedBySession.clear();
}
