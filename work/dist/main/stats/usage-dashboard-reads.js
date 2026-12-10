"use strict";
/**
 * Usage Dashboard reads shared by the IPC handlers (the dashboard) and the
 * WebSocket bridge (`maestro-cli stats-*`).
 *
 * One implementation per figure: the dashboard and the CLI call the same
 * function here, so a number the user reads in a panel and the number an agent
 * reads from the CLI cannot disagree. Pure shaping lives in
 * `src/shared/usageDashboardReads.ts`; this module only gathers the rows.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getDelegationTotals = getDelegationTotals;
exports.getDelegationByDay = getDelegationByDay;
exports.getDelegationStats = getDelegationStats;
exports.isUsageDashboardCueEnabled = isUsageDashboardCueEnabled;
exports.getUsageDashboardCueStats = getUsageDashboardCueStats;
exports.getUsageActivityStats = getUsageActivityStats;
exports.getAgentCountStats = getAgentCountStats;
exports.readAgentDirectory = readAgentDirectory;
exports.getClaudePlanSnapshots = getClaudePlanSnapshots;
exports.getCodexPlanSnapshots = getCodexPlanSnapshots;
exports.claudePlanAccount = claudePlanAccount;
exports.codexPlanAccount = codexPlanAccount;
exports.getPlanUsageReport = getPlanUsageReport;
const singleton_1 = require("./singleton");
const utils_1 = require("./utils");
const cue_db_1 = require("../cue/cue-db");
const cue_stats_query_1 = require("../cue/stats/cue-stats-query");
const getters_1 = require("../stores/getters");
const claudeUsageStore_1 = require("../stores/claudeUsageStore");
const codexUsageStore_1 = require("../stores/codexUsageStore");
const quotaAccountsStore_1 = require("../stores/quotaAccountsStore");
const delegation_1 = require("../../shared/delegation");
const agentCountTimeline_1 = require("../../shared/agentCountTimeline");
const encoreFeatureDefaults_1 = require("../../shared/encoreFeatureDefaults");
const usageDashboardReads_1 = require("../../shared/usageDashboardReads");
// ============================================================================
// Delegation
// ============================================================================
/**
 * Interactive vs autonomous (Auto Run + Cue) split for the delegation
 * surfaces. This is the ONE place the two stats systems are joined: turn rows
 * live in the stats DB, Cue runs in the Cue DB, and neither knows the other
 * exists. Doing the merge here rather than in the renderer means the Overview
 * ratio card, the delegation score, the Activity trend chart, and
 * `maestro-cli stats-delegation` cannot disagree about what counts as
 * delegated.
 *
 * Ungated on purpose: Cue history is real work whether or not the Cue tab is
 * currently switched on, and `getCueRunTotals` already resolves to zero when
 * the Cue DB was never initialized.
 */
function getDelegationTotals(range = 'all') {
    const querySources = (0, singleton_1.getStatsDB)().getQuerySourceTotals(range);
    return {
        interactive: querySources.interactive,
        autoRun: querySources.autoRun,
        cue: (0, cue_db_1.getCueRunTotals)((0, utils_1.getTimeRangeStart)(range)),
    };
}
/**
 * The same split bucketed by local-time day, for the Activity trend chart.
 * Days with no activity in either system are omitted; the renderer zero-fills
 * so the axis stays calendar-true.
 */
function getDelegationByDay(range = 'all') {
    const byDate = new Map();
    const dayFor = (date) => {
        let day = byDate.get(date);
        if (!day) {
            day = {
                date,
                interactive: { count: 0, durationMs: 0 },
                autoRun: { count: 0, durationMs: 0 },
                cue: { count: 0, durationMs: 0 },
            };
            byDate.set(date, day);
        }
        return day;
    };
    for (const row of (0, singleton_1.getStatsDB)().getQuerySourceByDay(range)) {
        const day = dayFor(row.date);
        day.interactive = row.interactive;
        day.autoRun = row.autoRun;
    }
    for (const row of (0, cue_db_1.getCueRunTotalsByDay)((0, utils_1.getTimeRangeStart)(range))) {
        dayFor(row.date).cue = { count: row.count, durationMs: row.durationMs };
    }
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}
/** Totals, the delegated share, and the gap-filled trend in one payload. */
function getDelegationStats(range, now = Date.now()) {
    const totals = getDelegationTotals(range);
    const { window, byDay } = (0, usageDashboardReads_1.fillDelegationDays)(getDelegationByDay(range), range, now);
    return { range, window, totals, percent: (0, delegation_1.delegationPercent)(totals), byDay };
}
// ============================================================================
// Cue tab
// ============================================================================
/**
 * Whether the dashboard shows Cue data: BOTH `encoreFeatures.usageStats` and
 * `encoreFeatures.maestroCue` on (each defaults on unless the user turned it
 * off). Same rule as the Cue stats IPC handler.
 */
function isUsageDashboardCueEnabled(settingsStore) {
    const ef = (0, encoreFeatureDefaults_1.resolveEncoreFeatures)(settingsStore.get('encoreFeatures'));
    return ef.usageStats && ef.maestroCue;
}
/**
 * The Cue tab's statistics for a range, or null when Cue stats are off. The
 * dashboard's IPC handler additionally passes a `subscriptionName -> pipeline`
 * map from the live Cue engine; callers that have one pass it through.
 */
async function getUsageDashboardCueStats(range, settingsStore, options = {}) {
    if (!isUsageDashboardCueEnabled(settingsStore))
        return null;
    return (0, cue_stats_query_1.getCueStatsAggregation)(range, options);
}
// ============================================================================
// Activity: Auto Run, wizard, resilience, shortcuts
// ============================================================================
/** Daily counts and totals for the Auto Run, wizard, resilience and shortcut panels. */
function getUsageActivityStats(range, now = Date.now()) {
    const db = (0, singleton_1.getStatsDB)();
    return (0, usageDashboardReads_1.buildUsageActivityStats)({
        range,
        autoRunSessions: db.getAutoRunSessions(range),
        wizardRuns: db.getWizardRuns(range),
        resilienceEvents: db.getResilienceEvents(range),
        shortcutUsageByDay: db.getShortcutUsageByDay(range),
        shortcutTotal: db.getShortcutUsageTotal(range),
        shortcutUsageByShortcut: db.getShortcutUsageByShortcut(range),
        autoRunTurnsByHour: db.getAutoRunTurnsByHour(range),
        now,
    });
}
// ============================================================================
// Agents Over Time
// ============================================================================
/** The agents main persists for the Left Bar, as the agent-count timeline reads them. */
function readLiveAgents() {
    const sessions = (0, getters_1.getSessionsStore)().get('sessions', []);
    return sessions
        .filter((s) => typeof s.id === 'string' && typeof s.toolType === 'string')
        .map((s) => ({
        id: s.id,
        toolType: s.toolType,
        createdAt: typeof s.createdAt === 'number' ? s.createdAt : undefined,
    }));
}
/**
 * Daily agent count for a range, built by the same shared module the Agent
 * Overview chart uses, from the live agent list plus every `session_lifecycle`
 * row (the only record of a deleted agent).
 */
function getAgentCountStats(range, now = Date.now()) {
    const liveAgents = readLiveAgents();
    const spans = (0, agentCountTimeline_1.buildAgentLifespans)(liveAgents, (0, singleton_1.getStatsDB)().getSessionLifecycleEvents('all'));
    const timeline = (0, agentCountTimeline_1.buildAgentCountTimeline)(spans, range, now);
    return {
        range,
        liveAgents: liveAgents.filter((agent) => agent.toolType !== 'terminal').length,
        ...timeline,
    };
}
/** Live agents and groups, for labelling rows that carry only an agent id. */
function readAgentDirectory() {
    const sessions = (0, getters_1.getSessionsStore)().get('sessions', []);
    // Hand-edited or legacy store files can hold partial rows, so read defensively.
    const groups = (0, getters_1.getGroupsStore)().get('groups', []);
    return {
        agents: sessions
            .filter((s) => typeof s.id === 'string')
            .map((s) => ({
            id: s.id,
            name: typeof s.name === 'string' ? s.name : '',
            toolType: typeof s.toolType === 'string' ? s.toolType : '',
            groupId: typeof s.groupId === 'string' ? s.groupId : undefined,
        })),
        groups: groups
            .filter((g) => typeof g.id === 'string')
            .map((g) => ({ id: g.id, name: typeof g.name === 'string' ? g.name : '' })),
    };
}
// ============================================================================
// Plan usage (Anthropic Usage / OpenAI Usage tabs)
// ============================================================================
/**
 * Every retained Claude plan snapshot keyed by canonical `CLAUDE_CONFIG_DIR`,
 * expired ones included so a row keeps its last known bars (the tab badges them
 * stale). A snapshot whose config dir was deleted is forgotten here.
 */
function getClaudePlanSnapshots() {
    return (0, quotaAccountsStore_1.dropSnapshotsForMissingAccounts)((0, claudeUsageStore_1.getRetainedSnapshots)(), claudeUsageStore_1.forgetSnapshots);
}
/** The Codex equivalent of {@link getClaudePlanSnapshots}, keyed by canonical `CODEX_HOME`. */
function getCodexPlanSnapshots() {
    return (0, quotaAccountsStore_1.dropSnapshotsForMissingAccounts)((0, codexUsageStore_1.getRetainedCodexUsageSnapshots)(), codexUsageStore_1.forgetCodexUsageSnapshots);
}
function isStale(sampledAt, ttlMs, now) {
    const ms = Date.parse(sampledAt);
    return !Number.isFinite(ms) || now - ms > ttlMs;
}
function claudePlanAccount(snapshot, now) {
    const windows = [];
    if (snapshot.session)
        windows.push({ name: 'Session window', ...snapshot.session });
    windows.push({ name: 'Week (all models)', ...snapshot.weekAllModels });
    windows.push({
        name: `Week (${snapshot.weekSonnetOnly.label ?? 'Sonnet only'})`,
        percent: snapshot.weekSonnetOnly.percent,
        resetsAt: snapshot.weekSonnetOnly.resetsAt,
    });
    return {
        provider: 'claude-code',
        accountKey: snapshot.configDirKey,
        email: snapshot.accountEmail,
        organization: snapshot.organizationName,
        authState: snapshot.authState,
        sampledAt: snapshot.sampledAt,
        stale: isStale(snapshot.sampledAt, claudeUsageStore_1.SNAPSHOT_TTL_MS, now),
        windows,
    };
}
function codexPlanAccount(snapshot, now) {
    const windows = [];
    if (snapshot.session) {
        windows.push({
            name: 'Session',
            percent: snapshot.session.percent,
            resetsAt: snapshot.session.resetsAt,
        });
    }
    if (snapshot.weekly) {
        windows.push({
            name: 'Weekly',
            percent: snapshot.weekly.percent,
            resetsAt: snapshot.weekly.resetsAt,
        });
    }
    for (const limit of snapshot.additionalLimits ?? []) {
        windows.push({ name: limit.name, percent: limit.percent, resetsAt: limit.resetsAt });
    }
    return {
        provider: 'codex',
        accountKey: snapshot.codexHomeKey,
        email: snapshot.email,
        plan: snapshot.planType,
        authState: snapshot.authState,
        sampledAt: snapshot.sampledAt,
        stale: isStale(snapshot.sampledAt, codexUsageStore_1.CODEX_USAGE_SNAPSHOT_TTL_MS, now),
        windows,
        resetCreditsAvailable: snapshot.resetCredits?.available,
        error: snapshot.error,
    };
}
/**
 * The cached plan usage both quota tabs draw, one row per account. Reads the
 * snapshots main already holds; it never re-samples (that is the tabs' Refresh,
 * a separate write).
 */
async function getPlanUsageReport(now = Date.now()) {
    const [claude, codex] = await Promise.all([getClaudePlanSnapshots(), getCodexPlanSnapshots()]);
    const byKey = (a, b) => a.accountKey.localeCompare(b.accountKey);
    return {
        claude: Object.values(claude)
            .map((s) => claudePlanAccount(s, now))
            .sort(byKey),
        codex: Object.values(codex)
            .map((s) => codexPlanAccount(s, now))
            .sort(byKey),
    };
}

// The CLI's top-level "usage" is the cost of the command itself. Subscription
// balances live under command.data.groups and are fractions remaining.
function parseAntigravityGroups(reply) {
    const groups = reply?.command?.data?.groups;
    if (!Array.isArray(groups)) throw new Error('format');
    return groups.map(group => {
        if (!group || typeof group.name !== 'string' || !Array.isArray(group.buckets)) throw new Error('format');
        return {
            name: group.name,
            buckets: group.buckets.map(bucket => {
                if (!bucket || typeof bucket !== 'object') throw new Error('format');
                const remaining = bucket.remaining_fraction;
                const reset = typeof bucket.reset_time === 'string' ? Date.parse(bucket.reset_time) : NaN;
                return {
                    name: typeof bucket.name === 'string' ? bucket.name : '',
                    window: typeof bucket.window === 'string' ? bucket.window : '',
                    remaining: Number.isFinite(remaining) && remaining >= 0 && remaining <= 1 ? remaining : null,
                    resetAt: Number.isFinite(reset) && reset > 0 ? reset : null,
                };
            }),
        };
    });
}

function antigravityError(text) {
    if (/unauthenticated|not (?:logged|signed) in|login required|authentication required|please (?:run .*login|log in|sign in)|no (?:valid )?credentials|\b401\b/i.test(text)) return 'login';
    if (/unknown command|unrecognized (?:command|option)|unknown flag/i.test(text)) return 'unsupported';
    return 'unavailable';
}

let lastQuota = { groups: [], sampledAt: null, error: null };
let quotaAttemptAt = 0;
let pendingQuota = null;
let quotaConfigPath;
let notifyQuota = () => {};

async function queryAntigravity(configPath) {
    const prober = require('../agents/path-prober');
    const binary = configPath ? await prober.checkCustomPath(configPath) : await prober.checkBinaryExists('agy');
    if (!binary.exists || !binary.path) throw new Error('missing');
    const exec = require('node:util').promisify(require('node:child_process').execFile);
    let stdout;
    try {
        ({stdout} = await exec(binary.path, ['usage', '--json'], {
            shell: false, windowsHide: true, timeout: 25000, maxBuffer: 1024 * 1024, encoding: 'utf8',
        }));
    } catch (err) {
        if (err.killed || err.code === 'ETIMEDOUT') throw new Error('timeout');
        if (err.code === 'ENOENT') throw new Error('missing');
        throw new Error(antigravityError(String(err.stderr || '') + ' ' + String(err.stdout || '')));
    }
    let reply;
    try { reply = JSON.parse(stdout.replace(/^\uFEFF/, '').trim()); }
    catch { throw new Error('format'); }
    if (!Array.isArray(reply?.command?.data?.groups) && typeof reply?.response === 'string') {
        const code = antigravityError(reply.response);
        if (code !== 'unavailable') throw new Error(code);
    }
    return parseAntigravityGroups(reply);
}

// Store only confirmed, displayable quota fields in this Maestro profile.
const quotaRetentionMs = 24 * 60 * 60 * 1000;
let quotaDisk;
function quotaStore() {
    if (!quotaDisk) {
        const Store = require('electron-store');
        quotaDisk = new Store({cwd:require('electron').app.getPath('userData'),name:'antigravity-usage-snapshot'});
    }
    return quotaDisk;
}
function readPreviousQuota(configPath) {
    try {
        const saved = quotaStore().get('last');
        if (!saved || saved.configPath !== configPath || !Number.isFinite(saved.sampledAt) ||
            saved.sampledAt > Date.now() || Date.now()-saved.sampledAt > quotaRetentionMs ||
            !Array.isArray(saved.groups)) return null;
        const groups = saved.groups.map(group => {
            if (typeof group.name !== 'string' || !Array.isArray(group.buckets)) throw Error();
            return {name:group.name,buckets:group.buckets.map(bucket => {
                const {name,window,remaining,resetAt} = bucket;
                if (typeof name !== 'string' || typeof window !== 'string' ||
                    !(remaining === null || Number.isFinite(remaining) && remaining >= 0 && remaining <= 1) ||
                    !(resetAt === null || Number.isFinite(resetAt) && resetAt > 0 && resetAt <= 8.64e15)) throw Error();
                return {name,window,remaining,resetAt};
            })};
        });
        return {groups, sampledAt:saved.sampledAt, error:null};
    } catch { return null; }
}
function storePreviousQuota(configPath, snapshot) {
    try {
        if (snapshot) quotaStore().set('last', {configPath, groups:snapshot.groups, sampledAt:snapshot.sampledAt});
        else quotaStore().delete('last');
    } catch { /* An unavailable cache must never prevent a live read. */ }
}
function getAntigravityQuota(mode = false) {
    const configPath = require('../stores/getters').getAgentConfigsStore().get('configs', {}).antigravity?.customPath || '';
    const empty = {groups:[], sampledAt:null, error:null};
    if (configPath !== quotaConfigPath) {
        quotaConfigPath = configPath;
        quotaAttemptAt = 0;
        pendingQuota = null;
        lastQuota = readPreviousQuota(configPath) || empty;
    }
    if (lastQuota.sampledAt && Date.now()-lastQuota.sampledAt > quotaRetentionMs) lastQuota = empty;
    if (mode === 'sidebar-cache') return Promise.resolve(lastQuota);
    if (mode === 'cached') return Promise.resolve(lastQuota.sampledAt ? {...lastQuota, previous:!quotaAttemptAt} : null);
    const manual = mode === true;
    if (!pendingQuota && (manual || Date.now()-quotaAttemptAt >= 15000)) {
        const request = queryAntigravity(configPath)
            .then(groups => ({groups, sampledAt:Date.now(), error:null}))
            .catch(err => {
                const known = ['login','missing','unsupported','format','timeout'];
                return {...(err.message === 'login' ? empty : lastQuota), error:known.includes(err.message) ? err.message : 'unavailable'};
            })
            .then(result => {
                if (pendingQuota !== request) return lastQuota;
                if (!result.error) storePreviousQuota(configPath,result);
                else if (result.error === 'login') storePreviousQuota(configPath,null);
                lastQuota = result;
                quotaAttemptAt = Date.now();
                pendingQuota = null;
                notifyQuota(result);
                return result;
            });
        pendingQuota = request;
    }
    if (pendingQuota && (manual || !lastQuota.sampledAt)) return pendingQuota;
    return Promise.resolve(pendingQuota ? {...lastQuota,refreshing:true} : lastQuota);
}
exports.getAntigravityQuota = getAntigravityQuota;
exports.setAntigravityQuotaNotifier = fn => { notifyQuota = fn; };
