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
exports.readAgentRuns = readAgentRuns;
exports.writeAgentRuns = writeAgentRuns;
exports.upsertAgentRun = upsertAgentRun;
exports.getAgentRun = getAgentRun;
exports.findActiveRunBySession = findActiveRunBySession;
exports.listAgentRuns = listAgentRuns;
exports.appendAgentRunEvent = appendAgentRunEvent;
exports.readAgentRunEvents = readAgentRunEvents;
exports.rotateEventLogIfNeeded = rotateEventLogIfNeeded;
exports.readPianolaCampaigns = readPianolaCampaigns;
exports.readCampaigns = readCampaigns;
exports.writeCampaigns = writeCampaigns;
exports.upsertCampaign = upsertCampaign;
exports.getCampaign = getCampaign;
exports.listCampaigns = listCampaigns;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const agent_run_1 = require("../../shared/agent-run");
const campaign_1 = require("../../shared/campaign");
const lifecycle_1 = require("../../shared/agent-run/lifecycle");
const jsonUtils_1 = require("../../shared/jsonUtils");
const storage_1 = require("./storage");
const agent_run_lock_1 = require("./agent-run-lock");
const AGENT_RUNS_FILE = 'maestro-agent-runs.json';
const AGENT_RUNS_ARCHIVE_FILE = 'maestro-agent-runs.1.json';
const AGENT_RUN_EVENTS_FILE = 'maestro-agent-run-events.jsonl';
const AGENT_RUN_EVENTS_ARCHIVE_FILE = 'maestro-agent-run-events.1.jsonl';
const CAMPAIGNS_FILE = 'maestro-campaigns.json';
// Retention bound for the runs snapshot, mirroring the events-log bounds below.
//
// The runs file is rewritten IN FULL by every upsert and by every event append,
// and it had no bound at all: a heavy user reached 7,500 runs / 20MB, where a
// single write cost ~150ms (read 13ms, parse 41ms, re-serialize 51ms, plus the
// write) on the Electron main thread - the same thread that answers every IPC
// call. Capping the live file caps that per-write cost.
//
// Only TERMINAL runs are evictable; a queued/running/waiting/needs_review/fixing
// run still describes work in flight and is kept regardless of age or count.
// Evicted runs are moved to AGENT_RUNS_ARCHIVE_FILE, not deleted, and
// readAgentRuns() merges the archive back in - so nothing disappears from the
// dashboard, the hot write path just stops paying for the history.
const AGENT_RUNS_MAX_TERMINAL = 2000;
// The archive is bounded too, or it would simply become the unbounded file we
// just fixed. Together these retain ~2x the live cap before the oldest runs
// are finally dropped.
const AGENT_RUNS_ARCHIVE_MAX = 2000;
// Rotation bounds for the events JSONL. When either threshold is exceeded the
// current log is archived to AGENT_RUN_EVENTS_ARCHIVE_FILE and a fresh file is
// started. readAgentRunEvents only reads the current file; archived files are
// retained on disk for forensics but are not merged back in.
const AGENT_RUN_EVENTS_MAX_LINES = 5000;
const AGENT_RUN_EVENTS_MAX_BYTES = 5 * 1024 * 1024;
function getStorePath(filename) {
    return path.join((0, storage_1.getConfigDirectory)(), filename);
}
function ensureConfigDirectory() {
    const configDirectory = (0, storage_1.getConfigDirectory)();
    if (!fs.existsSync(configDirectory)) {
        fs.mkdirSync(configDirectory, { recursive: true });
    }
}
function atomicWriteJson(filename, value) {
    ensureConfigDirectory();
    const filePath = getStorePath(filename);
    const content = `${JSON.stringify(value, null, '\t')}\n`;
    // Guards against writing the literal "undefined" over a good file. Skips the
    // full round-trip parse on large payloads, where it cost more than the write
    // itself - see assertSerializedJsonIsSafe.
    (0, jsonUtils_1.assertSerializedJsonIsSafe)(content, filePath);
    const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tempPath, content, 'utf-8');
    fs.renameSync(tempPath, filePath);
}
function readJsonValue(filename) {
    try {
        const content = fs.readFileSync(getStorePath(filename), 'utf-8');
        return JSON.parse(content);
    }
    catch (error) {
        if (error.code === 'ENOENT' || error instanceof SyntaxError) {
            return undefined;
        }
        throw error;
    }
}
function readJsonValueForWrite(filename) {
    try {
        const content = fs.readFileSync(getStorePath(filename), 'utf-8');
        return JSON.parse(content);
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            return undefined;
        }
        throw error;
    }
}
function readSnapshotForWrite(filename, wrappedKey, validateEntry) {
    const parsed = readJsonValueForWrite(filename);
    if (parsed === undefined) {
        return { entries: [], validatedEntries: [] };
    }
    const rawEntries = Array.isArray(parsed)
        ? parsed
        : isRecord(parsed) && Array.isArray(parsed[wrappedKey])
            ? parsed[wrappedKey]
            : null;
    if (!rawEntries) {
        throw new Error(`Invalid ${wrappedKey} snapshot`);
    }
    const validatedEntries = rawEntries.map((entry) => {
        const validated = validateEntry(entry);
        if (!validated) {
            throw new Error(`Invalid ${wrappedKey} entry`);
        }
        return validated;
    });
    return { entries: rawEntries, validatedEntries };
}
function readSnapshot(filename, readWrapped, validateEntry) {
    const parsed = readJsonValue(filename);
    if (parsed === undefined) {
        return [];
    }
    if (Array.isArray(parsed)) {
        return parsed.flatMap((entry) => {
            const validated = validateEntry(entry);
            return validated ? [validated] : [];
        });
    }
    return readWrapped(parsed);
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function assertAgentRun(run) {
    const validated = (0, agent_run_1.validateAgentRunStrict)(run);
    if (!validated) {
        throw new Error('Invalid agent run');
    }
    return validated;
}
function assertAgentRunEvent(event) {
    const validated = (0, agent_run_1.validateAgentRunEventStrict)(event);
    if (!validated) {
        throw new Error('Invalid agent run event');
    }
    return validated;
}
function assertNativeCampaignId(campaign) {
    if (campaign.id.startsWith('pianola:')) {
        throw new Error('Pianola campaign ids are read-only adapter ids');
    }
}
function assertCampaign(campaign) {
    const validated = (0, campaign_1.validateCampaignStrict)(campaign);
    if (!validated) {
        throw new Error('Invalid campaign');
    }
    assertNativeCampaignId(validated);
    return validated;
}
function validateNativeCampaign(raw) {
    const campaign = (0, campaign_1.validateCampaign)(raw);
    if (!campaign || campaign.id.startsWith('pianola:'))
        return null;
    return campaign;
}
function validateNativeCampaignStrict(raw) {
    const campaign = (0, campaign_1.validateCampaignStrict)(raw);
    if (!campaign || campaign.id.startsWith('pianola:'))
        return null;
    return campaign;
}
function byUpdatedAtDescending(left, right) {
    return right.updatedAt - left.updatedAt;
}
function applyLimit(entries, limit) {
    if (limit === undefined || !Number.isFinite(limit)) {
        return entries;
    }
    return entries.slice(0, Math.max(0, Math.floor(limit)));
}
function applyWindow(entries, offset, limit) {
    const start = offset !== undefined && Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
    const windowed = start > 0 ? entries.slice(start) : entries;
    return applyLimit(windowed, limit);
}
function runMatchesCampaign(run, campaignId, campaignRunIds) {
    if (campaignRunIds.has(run.id) || run.source === campaignId) {
        return true;
    }
    return isRecord(run.metadata) && run.metadata.campaignId === campaignId;
}
/** True when a raw (unvalidated) runs entry is in a terminal status. */
function isTerminalRawRun(entry) {
    if (!isRecord(entry))
        return false;
    const status = entry.status;
    return (typeof status === 'string' &&
        lifecycle_1.TERMINAL_AGENT_RUN_STATUSES.includes(status));
}
/** `updatedAt` of a raw runs entry; 0 (i.e. oldest) when missing or malformed. */
function rawRunUpdatedAt(entry) {
    if (!isRecord(entry))
        return 0;
    const updatedAt = entry.updatedAt;
    return typeof updatedAt === 'number' && Number.isFinite(updatedAt) ? updatedAt : 0;
}
/**
 * Split a runs snapshot into the entries that stay in the live file and the
 * terminal entries that overflow AGENT_RUNS_MAX_TERMINAL and move to the
 * archive. Operates on the RAW entries so unknown forward-compatible fields
 * survive the round trip, exactly as the upsert path already preserves them.
 *
 * Original array order is preserved for the kept entries; only recency decides
 * which terminal entries are evicted.
 */
function partitionRunsForRetention(entries) {
    let terminalCount = 0;
    for (const entry of entries) {
        if (isTerminalRawRun(entry))
            terminalCount += 1;
    }
    if (terminalCount <= AGENT_RUNS_MAX_TERMINAL) {
        return { kept: entries, archived: [] };
    }
    const evictedIndices = new Set(entries
        .map((entry, index) => ({ entry, index }))
        .filter(({ entry }) => isTerminalRawRun(entry))
        .sort((left, right) => rawRunUpdatedAt(right.entry) - rawRunUpdatedAt(left.entry))
        .slice(AGENT_RUNS_MAX_TERMINAL)
        .map(({ index }) => index));
    const kept = [];
    const archived = [];
    entries.forEach((entry, index) => {
        (evictedIndices.has(index) ? archived : kept).push(entry);
    });
    return { kept, archived };
}
/** Raw entries currently in the runs archive, or [] when there is no archive. */
function readRunsArchiveEntries() {
    const parsed = readJsonValue(AGENT_RUNS_ARCHIVE_FILE);
    if (parsed === undefined)
        return [];
    if (Array.isArray(parsed))
        return parsed;
    return isRecord(parsed) && Array.isArray(parsed.runs) ? parsed.runs : [];
}
/** Raw run id, or undefined when the entry is malformed. */
function rawRunId(entry) {
    if (!isRecord(entry))
        return undefined;
    return typeof entry.id === 'string' ? entry.id : undefined;
}
/**
 * Fold newly evicted runs into the archive, newest first, capped at
 * AGENT_RUNS_ARCHIVE_MAX. Callers MUST hold the store lock.
 *
 * Deduped by id, keeping the newest `updatedAt`. A run CAN legitimately be
 * archived twice: evicted while terminal, reopened by an audited action (which
 * writes a fresh copy to the live file), then evicted again. Without this the
 * archive would hold both copies and readAgentRuns() would list the run twice,
 * because its live-wins dedupe only guards live-vs-archive collisions.
 */
function archiveEvictedRuns(evicted) {
    const newestById = new Map();
    const unidentified = [];
    for (const entry of [...evicted, ...readRunsArchiveEntries()]) {
        const id = rawRunId(entry);
        if (id === undefined) {
            unidentified.push(entry);
            continue;
        }
        const existing = newestById.get(id);
        if (existing === undefined || rawRunUpdatedAt(entry) > rawRunUpdatedAt(existing)) {
            newestById.set(id, entry);
        }
    }
    const merged = [...newestById.values(), ...unidentified]
        .sort((left, right) => rawRunUpdatedAt(right) - rawRunUpdatedAt(left))
        .slice(0, AGENT_RUNS_ARCHIVE_MAX);
    atomicWriteJson(AGENT_RUNS_ARCHIVE_FILE, { runs: merged });
}
/**
 * Persist a runs snapshot, evicting terminal overflow to the archive first.
 * Every write to AGENT_RUNS_FILE goes through here so the bound cannot be
 * bypassed by a new call site. Callers MUST hold the store lock.
 */
function writeRunsSnapshot(entries) {
    const { kept, archived } = partitionRunsForRetention(entries);
    if (archived.length > 0) {
        archiveEvictedRuns(archived);
    }
    atomicWriteJson(AGENT_RUNS_FILE, { runs: kept });
}
/**
 * Every run the store knows about: the live file plus the archive.
 *
 * Unlike readAgentRunEvents (which deliberately ignores its archive), runs ARE
 * merged back in, because this is what the runs dashboard lists - retention is
 * a write-cost optimization and must not silently shrink the user's history.
 * The write path reads the live file only, so the merge is never on a hot path.
 */
function readAgentRuns() {
    const live = readSnapshot(AGENT_RUNS_FILE, (raw) => (0, agent_run_1.validateAgentRunFile)(raw).runs, agent_run_1.validateAgentRun);
    const archived = readSnapshot(AGENT_RUNS_ARCHIVE_FILE, (raw) => (0, agent_run_1.validateAgentRunFile)(raw).runs, agent_run_1.validateAgentRun);
    if (archived.length === 0)
        return live;
    // The live file wins on id collision: an archived run that was later
    // reopened (failed -> running) has a fresher copy in the live file.
    const seen = new Set(live.map((run) => run.id));
    return [...live, ...archived.filter((run) => !seen.has(run.id))];
}
function writeAgentRuns(runs) {
    const validated = runs.map(assertAgentRun);
    (0, agent_run_lock_1.withStoreLock)(() => writeRunsSnapshot(validated));
}
function upsertAgentRun(run) {
    const validated = assertAgentRun(run);
    return (0, agent_run_lock_1.withStoreLock)(() => {
        const snapshot = readSnapshotForWrite(AGENT_RUNS_FILE, 'runs', agent_run_1.validateAgentRunStrict);
        const existingIndex = snapshot.validatedEntries.findIndex((entry) => entry.id === validated.id);
        const nextRuns = existingIndex === -1
            ? [...snapshot.entries, validated]
            : snapshot.entries.map((entry, index) => index === existingIndex ? { ...(isRecord(entry) ? entry : {}), ...validated } : entry);
        writeRunsSnapshot(nextRuns);
        return validated;
    });
}
function getAgentRun(runId) {
    return readAgentRuns().find((run) => run.id === runId);
}
const NON_TERMINAL_STATUSES = [
    'queued',
    'running',
    'waiting',
    'needs_review',
    'fixing',
];
function findActiveRunBySession(sessionId) {
    // Live file only: retention never evicts a non-terminal run, so an active
    // run is by definition not in the archive. Reading it here would be pure
    // waste on a lookup that runs whenever work is dispatched to an agent.
    return readSnapshot(AGENT_RUNS_FILE, (raw) => (0, agent_run_1.validateAgentRunFile)(raw).runs, agent_run_1.validateAgentRun).find((run) => run.sessionId === sessionId && NON_TERMINAL_STATUSES.includes(run.status));
}
function listAgentRuns(options = {}) {
    const campaign = options.campaignId
        ? readCampaigns().find((entry) => entry.id === options.campaignId)
        : undefined;
    const campaignRunIds = new Set([
        ...(campaign?.runIds ?? []),
        ...(campaign?.tasks.flatMap((task) => (task.runId ? [task.runId] : [])) ?? []),
    ]);
    const filteredRuns = readAgentRuns()
        .filter((run) => (options.status ? run.status === options.status : true))
        .filter((run) => options.campaignId ? runMatchesCampaign(run, options.campaignId, campaignRunIds) : true)
        .sort(byUpdatedAtDescending);
    return applyWindow(filteredRuns, options.offset, options.limit);
}
function appendAgentRunEvent(event) {
    const validated = assertAgentRunEvent(event);
    ensureConfigDirectory();
    return (0, agent_run_lock_1.withStoreLock)(() => {
        // Bound the events log before appending so the current file stays small.
        rotateEventLogIfNeeded();
        // Stamp a monotonic per-run sequence from the (post-rotation) current file.
        const nextSeq = readAgentRunEvents(validated.runId).reduce((max, existing) => Math.max(max, existing.seq ?? 0), 0) + 1;
        const stamped = { ...validated, seq: nextSeq };
        // Live file only, so an event for an already-archived run does not drag
        // the archive back into the write path. Archived runs are terminal by
        // construction, and a terminal run can only change through an audited
        // action, which goes via upsertAgentRun - so the only thing lost here is
        // an updatedAt bump on a run that is already finished. The event itself
        // is still appended to the log below either way.
        const snapshot = readSnapshotForWrite(AGENT_RUNS_FILE, 'runs', agent_run_1.validateAgentRunStrict);
        const existingIndex = snapshot.validatedEntries.findIndex((entry) => entry.id === stamped.runId);
        if (existingIndex !== -1) {
            const existingRun = snapshot.validatedEntries[existingIndex];
            const nextRuns = snapshot.entries.map((entry, index) => index === existingIndex
                ? {
                    ...(isRecord(entry) ? entry : {}),
                    ...existingRun,
                    updatedAt: stamped.timestamp,
                    ...(stamped.status ? { status: stamped.status } : {}),
                }
                : entry);
            writeRunsSnapshot(nextRuns);
        }
        fs.appendFileSync(getStorePath(AGENT_RUN_EVENTS_FILE), `${JSON.stringify(stamped)}\n`, 'utf-8');
        return stamped;
    });
}
function readAgentRunEvents(runId) {
    // Only the current file is read; rotated archives (AGENT_RUN_EVENTS_ARCHIVE_FILE)
    // exist purely to bound live-file growth and are intentionally not merged in.
    let lines;
    try {
        lines = fs.readFileSync(getStorePath(AGENT_RUN_EVENTS_FILE), 'utf-8').split(/\r?\n/);
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            return [];
        }
        throw error;
    }
    // Order by monotonic seq first (stable per run), timestamp as tiebreaker for
    // legacy events written before seq stamping existed.
    const ordered = (0, agent_run_1.validateAgentRunEvents)(lines).sort((left, right) => {
        const seqDelta = (left.seq ?? 0) - (right.seq ?? 0);
        return seqDelta !== 0 ? seqDelta : left.timestamp - right.timestamp;
    });
    // Dedupe by event id, keeping the first (lowest-ordered) occurrence.
    const seen = new Set();
    const deduped = [];
    for (const event of ordered) {
        if (seen.has(event.id))
            continue;
        seen.add(event.id);
        deduped.push(event);
    }
    return runId ? deduped.filter((event) => event.runId === runId) : deduped;
}
/**
 * Archive the current events JSONL and start a fresh one when it grows past the
 * line/byte bounds. Callers MUST hold the store lock (appendAgentRunEvent does).
 * Returns true when a rotation happened. Only the most recent archive is kept;
 * an older archive is overwritten.
 */
function rotateEventLogIfNeeded() {
    const filePath = getStorePath(AGENT_RUN_EVENTS_FILE);
    let content;
    try {
        content = fs.readFileSync(filePath, 'utf-8');
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            return false;
        }
        throw error;
    }
    const byteLength = Buffer.byteLength(content, 'utf-8');
    let lineCount = 0;
    for (let index = 0; index < content.length; index += 1) {
        if (content.charCodeAt(index) === 10)
            lineCount += 1;
    }
    if (lineCount < AGENT_RUN_EVENTS_MAX_LINES && byteLength < AGENT_RUN_EVENTS_MAX_BYTES) {
        return false;
    }
    const archivePath = getStorePath(AGENT_RUN_EVENTS_ARCHIVE_FILE);
    if (fs.existsSync(archivePath)) {
        fs.rmSync(archivePath);
    }
    fs.renameSync(filePath, archivePath);
    return true;
}
function readPianolaCampaigns() {
    return (0, agent_run_1.pianolaPlansToCampaigns)(readJsonValue(agent_run_1.PIANOLA_PLANS_FILE));
}
function readCampaigns() {
    const nativeCampaigns = readSnapshot(CAMPAIGNS_FILE, (raw) => (0, campaign_1.validateCampaignFile)(raw).campaigns.filter((campaign) => !campaign.id.startsWith('pianola:')), validateNativeCampaign);
    const nativeIds = new Set(nativeCampaigns.map((campaign) => campaign.id));
    const pianolaCampaigns = readPianolaCampaigns().filter((campaign) => !nativeIds.has(campaign.id));
    return [...nativeCampaigns, ...pianolaCampaigns];
}
function writeCampaigns(campaigns) {
    const validated = campaigns.map(assertCampaign);
    (0, agent_run_lock_1.withStoreLock)(() => atomicWriteJson(CAMPAIGNS_FILE, { campaigns: validated }));
}
function upsertCampaign(campaign) {
    const validated = assertCampaign(campaign);
    return (0, agent_run_lock_1.withStoreLock)(() => {
        const snapshot = readSnapshotForWrite(CAMPAIGNS_FILE, 'campaigns', validateNativeCampaignStrict);
        const existingIndex = snapshot.validatedEntries.findIndex((entry) => entry.id === validated.id);
        const nextCampaigns = existingIndex === -1
            ? [...snapshot.entries, validated]
            : snapshot.entries.map((entry, index) => index === existingIndex ? { ...(isRecord(entry) ? entry : {}), ...validated } : entry);
        atomicWriteJson(CAMPAIGNS_FILE, { campaigns: nextCampaigns });
        return validated;
    });
}
function getCampaign(campaignId) {
    return readCampaigns().find((campaign) => campaign.id === campaignId);
}
function listCampaigns(options = {}) {
    const filteredCampaigns = readCampaigns()
        .filter((campaign) => (options.status ? campaign.status === options.status : true))
        .sort(byUpdatedAtDescending);
    return applyLimit(filteredCampaigns, options.limit);
}
