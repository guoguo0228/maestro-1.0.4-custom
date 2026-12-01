"use strict";
/**
 * Cue Database - lightweight SQLite persistence for Cue events and heartbeat.
 *
 * Uses the same `better-sqlite3` pattern as `src/main/stats/stats-db.ts`.
 * Stores event history (for the activity journal) and a single-row heartbeat
 * table used by the sleep/wake reconciler to detect missed intervals.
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CUE_EVENT_BUCKET_MS = exports.CUE_EVENT_WORTH_SHOWING_SQL = void 0;
exports.initCueDb = initCueDb;
exports.closeCueDb = closeCueDb;
exports.isCueDbReady = isCueDbReady;
exports.isCueDbCorruptionError = isCueDbCorruptionError;
exports.quarantineCorruptCueDb = quarantineCorruptCueDb;
exports.recordCueEvent = recordCueEvent;
exports.updateCueEventStatus = updateCueEventStatus;
exports.safeRecordCueEvent = safeRecordCueEvent;
exports.safeUpdateCueEventStatus = safeUpdateCueEventStatus;
exports.countCueEvents = countCueEvents;
exports.getCueEventsForHistory = getCueEventsForHistory;
exports.getCueEventGroupCounts = getCueEventGroupCounts;
exports.getCueRunTotals = getCueRunTotals;
exports.getCueRunTotalsByDay = getCueRunTotalsByDay;
exports.getCueEventBucketCounts = getCueEventBucketCounts;
exports.getCueEventHistoryStamp = getCueEventHistoryStamp;
exports.getRecentCueEvents = getRecentCueEvents;
exports.getCueEventsForStats = getCueEventsForStats;
exports.getHistoricalConductorCreditMs = getHistoricalConductorCreditMs;
exports.updateHeartbeat = updateHeartbeat;
exports.getLastHeartbeat = getLastHeartbeat;
exports.pruneCueEvents = pruneCueEvents;
exports.failOrphanedRunningEvents = failOrphanedRunningEvents;
exports.isGitHubItemSeen = isGitHubItemSeen;
exports.markGitHubItemSeen = markGitHubItemSeen;
exports.getGitHubItemState = getGitHubItemState;
exports.setGitHubItemRevision = setGitHubItemRevision;
exports.recordGitHubRetrigger = recordGitHubRetrigger;
exports.hasAnyGitHubSeen = hasAnyGitHubSeen;
exports.pruneGitHubSeen = pruneGitHubSeen;
exports.clearGitHubSeenForSubscription = clearGitHubSeenForSubscription;
exports.persistQueuedEvent = persistQueuedEvent;
exports.removeQueuedEvent = removeQueuedEvent;
exports.getQueuedEvents = getQueuedEvents;
exports.clearPersistedQueue = clearPersistedQueue;
exports.safePersistQueuedEvent = safePersistQueuedEvent;
exports.safeRemoveQueuedEvent = safeRemoveQueuedEvent;
exports.insertTelemetryEvent = insertTelemetryEvent;
exports.getTelemetryBatch = getTelemetryBatch;
exports.deleteTelemetryEvents = deleteTelemetryEvents;
exports.countTelemetryEvents = countTelemetryEvents;
exports.clearTelemetryOutbox = clearTelemetryOutbox;
exports.getSusFactorBlock = getSusFactorBlock;
exports.recordSusFactorBlock = recordSusFactorBlock;
exports.markSusFactorNotified = markSusFactorNotified;
exports.allowSusFactorBlock = allowSusFactorBlock;
exports.listSusFactorBlocks = listSusFactorBlocks;
exports.pruneSusFactorBlocks = pruneSusFactorBlocks;
const better_sqlite3_1 = __importDefault(require("better-sqlite3"));
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
const userDataDir_1 = require("../../shared/userDataDir");
const formatters_1 = require("../../shared/formatters");
const sentry_1 = require("../utils/sentry");
const LOG_CONTEXT = '[CueDB]';
// ============================================================================
// Schema
// ============================================================================
const CREATE_CUE_EVENTS_SQL = `
  CREATE TABLE IF NOT EXISTS cue_events (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    trigger_name TEXT NOT NULL,
    session_id TEXT NOT NULL,
    subscription_name TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    completed_at INTEGER,
    payload TEXT,
    pipeline_id TEXT,
    chain_root_id TEXT,
    parent_event_id TEXT,
    provider_session_id TEXT,
    error_message TEXT,
    exit_code INTEGER,
    output_excerpt TEXT,
    full_output TEXT
  )
`;
// Additive columns. These are nullable on purpose: existing callers that don't
// pass lineage / pipeline metadata (e.g. when usageStats is off) must continue
// to record events. `provider_session_id`, `error_message`, `exit_code`,
// `output_excerpt`, and `full_output` are written on run completion (NULL at
// record time, and for command/shell runs that carry no equivalent). Each entry
// carries its own column type (`exit_code` is INTEGER; the rest are TEXT) -
// same shape as the `cue_github_seen` additive set. The migration block in
// initCueDb() ALTERs existing databases to match the CREATE TABLE schema.
//
// `output_excerpt` is the short row body the activity log renders;
// `full_output` is the truncated stdout behind it. Both stay NULL for a run
// that produced no output, which is what makes
// `WHERE output_excerpt IS NOT NULL` the noise filter that lets History be
// served from this table instead of the per-agent JSONL files.
const CUE_EVENTS_ADDITIVE_COLUMNS = [
    { name: 'pipeline_id', type: 'TEXT' },
    { name: 'chain_root_id', type: 'TEXT' },
    { name: 'parent_event_id', type: 'TEXT' },
    { name: 'provider_session_id', type: 'TEXT' },
    { name: 'error_message', type: 'TEXT' },
    { name: 'exit_code', type: 'INTEGER' },
    { name: 'output_excerpt', type: 'TEXT' },
    { name: 'full_output', type: 'TEXT' },
];
const CREATE_CUE_EVENTS_INDEXES_SQL = `
  CREATE INDEX IF NOT EXISTS idx_cue_events_created ON cue_events(created_at);
  CREATE INDEX IF NOT EXISTS idx_cue_events_session ON cue_events(session_id);
  CREATE INDEX IF NOT EXISTS idx_cue_events_pipeline ON cue_events(pipeline_id);
  CREATE INDEX IF NOT EXISTS idx_cue_events_chain_root ON cue_events(chain_root_id)
`;
const CREATE_CUE_HEARTBEAT_SQL = `
  CREATE TABLE IF NOT EXISTS cue_heartbeat (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_seen INTEGER NOT NULL
  )
`;
const CREATE_CUE_GITHUB_SEEN_SQL = `
  CREATE TABLE IF NOT EXISTS cue_github_seen (
    subscription_id TEXT NOT NULL,
    item_key TEXT NOT NULL,
    seen_at INTEGER NOT NULL,
    last_revision TEXT,
    fire_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (subscription_id, item_key)
  )
`;
const CREATE_CUE_GITHUB_SEEN_INDEX_SQL = `
  CREATE INDEX IF NOT EXISTS idx_cue_github_seen_at ON cue_github_seen(seen_at)
`;
/**
 * Additive columns added to `cue_github_seen` to support per-item re-trigger
 * tracking. `last_revision` stores the GitHub `updatedAt` value at the last
 * fire (so the poller can detect new activity since then). `fire_count` counts
 * re-trigger fires only - the initial discovery fire is always allowed and
 * does NOT increment this counter. Migrated via ALTER TABLE on existing DBs
 * to keep schema in sync with CREATE TABLE.
 */
const CUE_GITHUB_SEEN_ADDITIVE_COLUMNS = [
    { name: 'last_revision', sql: 'ALTER TABLE cue_github_seen ADD COLUMN last_revision TEXT' },
    {
        name: 'fire_count',
        sql: 'ALTER TABLE cue_github_seen ADD COLUMN fire_count INTEGER NOT NULL DEFAULT 0',
    },
];
// Phase 12A - persisted queue table. Rows here survive engine shutdown / crash
// so the queue can be reconstructed on next start. Stores the full serialized
// event plus every param needed to redispatch via runManager.execute.
const CREATE_CUE_EVENT_QUEUE_SQL = `
  CREATE TABLE IF NOT EXISTS cue_event_queue (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    subscription_name TEXT NOT NULL,
    event_json TEXT NOT NULL,
    prompt TEXT NOT NULL,
    output_prompt TEXT,
    cli_output_json TEXT,
    action TEXT,
    command_json TEXT,
    chain_depth INTEGER DEFAULT 0,
    queued_at INTEGER NOT NULL,
    chain_root_id TEXT,
    parent_event_id TEXT,
    turn_settings_json TEXT
  )
`;
// Phase 01 additive columns on the persisted queue. Kept separate from the
// `cue_events` additive set because the two tables migrate independently:
// queue rows are transient (deleted on dispatch), so the migration only needs
// to keep schema in sync without backfilling values.
// `turn_settings_json` carries the subscription's tier / model / effort so a
// run restored after a crash spawns on the model it was queued with.
const CUE_EVENT_QUEUE_ADDITIVE_COLUMNS = [
    'chain_root_id',
    'parent_event_id',
    'turn_settings_json',
];
const CREATE_CUE_EVENT_QUEUE_INDEXES_SQL = `
  CREATE INDEX IF NOT EXISTS idx_cue_event_queue_session ON cue_event_queue(session_id);
  CREATE INDEX IF NOT EXISTS idx_cue_event_queue_queued ON cue_event_queue(queued_at)
`;
// Telemetry outbox - buffers telemetry events between flushes. Rows are
// inserted from the dispatch / run-completion hot paths, read in batches by
// the submitter, and deleted only after a successful POST to runmaestro.ai.
// Failed flushes leave rows in place so the next flush retries them. Bounded
// in practice by the outbox-threshold flush trigger.
const CREATE_CUE_TELEMETRY_OUTBOX_SQL = `
  CREATE TABLE IF NOT EXISTS cue_telemetry_outbox (
    id TEXT PRIMARY KEY,
    event_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )
`;
/**
 * Items blocked by the 0DIN SusFactor pre-flight check.
 *
 * Keyed by sha256 of the exact scored text, NOT by issue number: an edited
 * issue is different content and deserves a fresh verdict, while a re-poll of
 * unchanged content must not re-score (cost) or re-notify (spam). GitHub
 * polling revisits every open item on every cycle, so without this table the
 * user is toasted about the same malicious issue every few minutes.
 *
 * `event_json` stores the full CueEvent so an override can re-dispatch the
 * item directly instead of waiting for the poller to rediscover it.
 */
const CREATE_CUE_SUSFACTOR_BLOCKS_SQL = `
  CREATE TABLE IF NOT EXISTS cue_susfactor_blocks (
    content_hash TEXT PRIMARY KEY,
    subscription_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    subscription_name TEXT NOT NULL,
    event_type TEXT NOT NULL,
    item_ref TEXT NOT NULL,
    url TEXT,
    score REAL NOT NULL,
    threshold REAL NOT NULL,
    event_json TEXT NOT NULL,
    blocked_at INTEGER NOT NULL,
    notified INTEGER NOT NULL DEFAULT 0,
    allowed INTEGER NOT NULL DEFAULT 0,
    allowed_at INTEGER
  )
`;
const CREATE_CUE_SUSFACTOR_BLOCKS_INDEX_SQL = `
  CREATE INDEX IF NOT EXISTS idx_cue_susfactor_blocked_at ON cue_susfactor_blocks(blocked_at)
`;
const CREATE_CUE_TELEMETRY_OUTBOX_INDEX_SQL = `
  CREATE INDEX IF NOT EXISTS idx_cue_telemetry_outbox_created ON cue_telemetry_outbox(created_at)
`;
// ============================================================================
// Module State
// ============================================================================
let db = null;
let logFn = null;
function log(level, message) {
    if (logFn) {
        logFn(level, `${LOG_CONTEXT} ${message}`);
    }
}
// ============================================================================
// Lifecycle
// ============================================================================
/**
 * Initialize the Cue database. Must be called before any other operations.
 * Optionally accepts a logger callback for consistent logging with CueEngine.
 */
function initCueDb(onLog, dbPathOverride) {
    if (db)
        return;
    if (onLog)
        logFn = onLog;
    const dbPath = resolveCueDbPath(dbPathOverride);
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    const opened = new better_sqlite3_1.default(dbPath);
    try {
        prepareCueDb(opened, dbPath);
    }
    catch (err) {
        // A half-prepared handle must not stay live. Left in place, `isCueDbReady()`
        // reports true and every later caller (telemetry flush, GitHub poller) hits
        // the same broken file, and a retry of initCueDb() returns early on it.
        try {
            opened.close();
        }
        catch {
            // The handle is already unusable; the original error is the one to report.
        }
        throw err;
    }
    db = opened;
    log('info', `Cue database initialized at ${dbPath}`);
}
function resolveCueDbPath(dbPathOverride) {
    return dbPathOverride ?? path.join((0, userDataDir_1.resolveUserDataDir)(), 'cue.db');
}
function prepareCueDb(database, dbPath) {
    // Tighten permissions so only the current user can read/write the DB. On
    // NTFS/Windows POSIX modes are largely ignored (near no-op); on network
    // mounts without POSIX support chmod can throw EPERM/ENOTSUP. Either way
    // this is best-effort - log and continue rather than failing DB init.
    try {
        fs.chmodSync(dbPath, 0o600);
    }
    catch (err) {
        log('warn', `chmod 0o600 failed on ${dbPath}: ${err instanceof Error ? err.message : String(err)}`);
    }
    database.pragma('journal_mode = WAL');
    // Create tables
    database.prepare(CREATE_CUE_EVENTS_SQL).run();
    migrateCueEventsAdditiveColumns(database);
    for (const sql of CREATE_CUE_EVENTS_INDEXES_SQL.split(';').filter((s) => s.trim())) {
        database.prepare(sql).run();
    }
    database.prepare(CREATE_CUE_HEARTBEAT_SQL).run();
    database.prepare(CREATE_CUE_GITHUB_SEEN_SQL).run();
    migrateCueGitHubSeenAdditiveColumns(database);
    database.prepare(CREATE_CUE_GITHUB_SEEN_INDEX_SQL).run();
    database.prepare(CREATE_CUE_EVENT_QUEUE_SQL).run();
    migrateCueEventQueueAdditiveColumns(database);
    for (const sql of CREATE_CUE_EVENT_QUEUE_INDEXES_SQL.split(';').filter((s) => s.trim())) {
        database.prepare(sql).run();
    }
    database.prepare(CREATE_CUE_TELEMETRY_OUTBOX_SQL).run();
    database.prepare(CREATE_CUE_TELEMETRY_OUTBOX_INDEX_SQL).run();
    database.prepare(CREATE_CUE_SUSFACTOR_BLOCKS_SQL).run();
    database.prepare(CREATE_CUE_SUSFACTOR_BLOCKS_INDEX_SQL).run();
}
/**
 * Close the Cue database connection.
 */
function closeCueDb() {
    if (db) {
        db.close();
        db = null;
        log('info', 'Cue database closed');
    }
}
/**
 * Check if the Cue database is initialized and ready.
 */
function isCueDbReady() {
    return db !== null;
}
/**
 * True when `err` is SQLite saying the file itself is damaged: `SQLITE_CORRUPT`
 * ("database disk image is malformed", plus its extended codes) or
 * `SQLITE_NOTADB` ("file is not a database"). better-sqlite3 puts the result
 * code on `SqliteError.code`.
 *
 * These do not heal on a retry or a restart: the same bytes fail the same way
 * on every boot. Lock contention (`SQLITE_BUSY`), a full disk or a permission
 * error are not corruption and stay out of this set.
 */
function isCueDbCorruptionError(err) {
    const code = err?.code;
    if (typeof code !== 'string')
        return false;
    return (code === 'SQLITE_NOTADB' || code === 'SQLITE_CORRUPT' || code.startsWith('SQLITE_CORRUPT_'));
}
/**
 * Move a damaged Cue database aside so the next initCueDb() starts clean.
 *
 * Closes the live handle first, then renames `cue.db` and its `-wal` / `-shm`
 * companions to `cue.corrupt-<stamp>.db[-wal|-shm]`. The WAL has to move with
 * the main file: SQLite would replay a stale WAL into the new database. Renamed,
 * not deleted, so the event history is still on disk for anyone who wants it.
 * The stamp keeps a second incident from overwriting the first.
 *
 * What a fresh database loses is recoverable by design: event history and the
 * heartbeat are bookkeeping, the GitHub pollers re-seed an empty seen table
 * without firing, and the telemetry outbox and persisted queue are best-effort.
 *
 * @returns the quarantined main-file path, or null when it could not be moved
 *   or a `-wal` / `-shm` beside it could be neither moved nor removed (the main
 *   file is then put back, because a fresh database would replay that WAL)
 */
function quarantineCorruptCueDb(dbPathOverride) {
    if (db) {
        try {
            db.close();
        }
        catch {
            // A corrupt handle may refuse to close cleanly; it is discarded either way.
        }
        db = null;
    }
    const dbPath = resolveCueDbPath(dbPathOverride);
    const quarantinedPath = unusedQuarantinePath(dbPath);
    try {
        fs.renameSync(dbPath, quarantinedPath);
    }
    catch (err) {
        log('error', `Could not move corrupt database ${dbPath} aside: ${errorMessage(err)}`);
        return null;
    }
    for (const suffix of CUE_DB_SIDECARS) {
        const sidecar = `${dbPath}${suffix}`;
        try {
            fs.renameSync(sidecar, `${quarantinedPath}${suffix}`);
            continue;
        }
        catch (err) {
            if (err.code === 'ENOENT')
                continue;
        }
        // A WAL left beside a fresh cue.db would be replayed into it, so remove it.
        try {
            fs.rmSync(sidecar, { force: true });
        }
        catch {
            // Checked below.
        }
        if (fs.existsSync(sidecar)) {
            // Starting fresh beside this file would defeat the quarantine. Put the
            // main file back so the next boot meets the same, honest failure.
            log('error', `Could not clear ${sidecar}; leaving the corrupt database in place`);
            try {
                fs.renameSync(quarantinedPath, dbPath);
            }
            catch (err) {
                log('error', `Could not restore ${dbPath}: ${errorMessage(err)}`);
            }
            return null;
        }
    }
    log('warn', `Corrupt database moved to ${path.basename(quarantinedPath)}; starting a new one`);
    return quarantinedPath;
}
const CUE_DB_SIDECARS = ['-wal', '-shm'];
function errorMessage(err) {
    return err instanceof Error ? err.message : String(err);
}
/**
 * `cue.corrupt-<stamp>.db`, plus `-2`, `-3`, ... when that name (or one of its
 * sidecars) is already taken. The stamp has whole-second resolution, so two
 * quarantines in one second would otherwise rename onto the earlier copy.
 */
function unusedQuarantinePath(dbPath) {
    const dir = path.dirname(dbPath);
    const stem = `${path.basename(dbPath, '.db')}.corrupt-${(0, formatters_1.fileTimestampSlug)()}`;
    const taken = (candidate) => fs.existsSync(candidate) || CUE_DB_SIDECARS.some((s) => fs.existsSync(`${candidate}${s}`));
    let candidate = path.join(dir, `${stem}.db`);
    for (let n = 2; taken(candidate); n++) {
        candidate = path.join(dir, `${stem}-${n}.db`);
    }
    return candidate;
}
// ============================================================================
// Internal accessor
// ============================================================================
function getDb() {
    if (!db)
        throw new Error('Cue database not initialized - call initCueDb() first');
    return db;
}
/**
 * Idempotent migration: ensures the `cue_events` table carries the Phase 01
 * additive columns (`pipeline_id`, `chain_root_id`, `parent_event_id`). Safe to
 * run on fresh databases (CREATE TABLE already added the columns, so nothing
 * is missing) and on existing databases where ALTER TABLE backfills only the
 * columns that aren't already present. Mirrors the conditional-ALTER pattern
 * used by `src/main/stats/migrations.ts`.
 */
function migrateCueEventsAdditiveColumns(database) {
    const existing = database.pragma('table_info(cue_events)');
    const existingNames = new Set(existing.map((row) => row.name));
    for (const column of CUE_EVENTS_ADDITIVE_COLUMNS) {
        if (!existingNames.has(column.name)) {
            database.prepare(`ALTER TABLE cue_events ADD COLUMN ${column.name} ${column.type}`).run();
        }
    }
}
/**
 * Idempotent migration: ensures the `cue_event_queue` table carries the Phase
 * 01 chain-lineage columns (`chain_root_id`, `parent_event_id`) so persisted
 * queue rows survive a crash with their lineage intact. Without this, recovery
 * would orphan resumed runs into fresh chain roots in stats. Mirrors the
 * conditional-ALTER pattern of `migrateCueEventsAdditiveColumns`.
 */
function migrateCueEventQueueAdditiveColumns(database) {
    const existing = database.pragma('table_info(cue_event_queue)');
    const existingNames = new Set(existing.map((row) => row.name));
    for (const column of CUE_EVENT_QUEUE_ADDITIVE_COLUMNS) {
        if (!existingNames.has(column)) {
            database.prepare(`ALTER TABLE cue_event_queue ADD COLUMN ${column} TEXT`).run();
        }
    }
}
/**
 * Idempotent migration: ensures the `cue_github_seen` table carries the
 * per-item re-trigger tracking columns (`last_revision`, `fire_count`).
 * Older databases predating the GitHub re-trigger feature only had
 * `(subscription_id, item_key, seen_at)`; this ALTER backfills the missing
 * columns. New columns default to NULL / 0 so legacy seeded items behave
 * exactly as before until they re-fire.
 */
function migrateCueGitHubSeenAdditiveColumns(database) {
    const existing = database.pragma('table_info(cue_github_seen)');
    const existingNames = new Set(existing.map((row) => row.name));
    for (const column of CUE_GITHUB_SEEN_ADDITIVE_COLUMNS) {
        if (!existingNames.has(column.name)) {
            database.prepare(column.sql).run();
        }
    }
}
// ============================================================================
// Event Journal
// ============================================================================
/**
 * Record a new Cue event in the journal.
 *
 * `pipelineId`, `chainRootId`, `parentEventId` are Phase 01 additive fields:
 * the dispatch path snapshots them at write time so per-pipeline and per-chain
 * stats queries don't have to recompute lineage from in-memory state that's
 * already been discarded. All three are optional and stored as NULL when
 * omitted (e.g. when the usageStats Encore flag is off).
 */
function recordCueEvent(event) {
    getDb()
        .prepare(`INSERT OR REPLACE INTO cue_events (id, type, trigger_name, session_id, subscription_name, status, created_at, payload, pipeline_id, chain_root_id, parent_event_id)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(event.id, event.type, event.triggerName, event.sessionId, event.subscriptionName, event.status, Date.now(), event.payload ?? null, event.pipelineId ?? null, event.chainRootId ?? null, event.parentEventId ?? null);
}
/**
 * Update the status (and completed_at) of a previously recorded event.
 *
 * When `providerSessionId` is provided (non-null/undefined), the run's parsed
 * provider session id is stamped on the row so stats can attribute token usage.
 * Omitting it leaves the column untouched - callers that don't have a session
 * id (command/shell runs, or status flips that aren't run completions) simply
 * don't pass it rather than clobbering a previously-written value with NULL.
 *
 * When `completion` is provided, `error_message`, `exit_code`,
 * `output_excerpt`, and `full_output` are written too (NULL is fine for a
 * success or a silent run - these are completion-time writes). Status flips
 * that aren't run completions (e.g. 'stopped') omit it and leave the columns
 * untouched. This is what lets the activity log explain WHY a dispatch failed
 * without a DB dig, and what lets History be served from this table instead of
 * the per-agent JSONL files.
 */
function updateCueEventStatus(id, status, providerSessionId, completion) {
    const columns = ['status = ?', 'completed_at = ?'];
    const values = [status, Date.now()];
    if (providerSessionId) {
        columns.push('provider_session_id = ?');
        values.push(providerSessionId);
    }
    if (completion) {
        columns.push('error_message = ?');
        values.push(completion.errorMessage ?? null);
        columns.push('exit_code = ?');
        values.push(completion.exitCode ?? null);
        // NULL, never '' - `WHERE output_excerpt IS NOT NULL` is the filter
        // that separates runs worth reading from heartbeat noise.
        columns.push('output_excerpt = ?');
        values.push(completion.outputExcerpt ?? null);
        columns.push('full_output = ?');
        values.push(completion.fullOutput ?? null);
    }
    values.push(id);
    getDb()
        .prepare(`UPDATE cue_events SET ${columns.join(', ')} WHERE id = ?`)
        .run(...values);
}
/**
 * Safe wrapper: records a Cue event; logs warn on failure instead of throwing.
 * Non-fatal - callers must not rely on successful persistence.
 */
function safeRecordCueEvent(event) {
    if (!db) {
        // Expected during shutdown or before init completes - log and skip Sentry.
        log('warn', `Dropping safeRecordCueEvent (id=${event.id}): Cue DB not initialized`);
        return;
    }
    try {
        recordCueEvent(event);
    }
    catch (err) {
        log('warn', `Failed to record Cue event (id=${event.id}): ${err instanceof Error ? err.message : String(err)}`);
        // Persist warns to Sentry too - DB write failures here are silent at
        // runtime (callers must remain non-fatal) but accumulate observability
        // gaps if not surfaced; keep returning without throwing.
        // Strip event.payload before reporting: for agent.completed runs it
        // contains the upstream agent's stdout (sourceOutput), which can carry
        // user content / secrets. Send only identifiers + size.
        const sanitizedEvent = {
            id: event.id,
            type: event.type,
            triggerName: event.triggerName,
            sessionId: event.sessionId,
            subscriptionName: event.subscriptionName,
            status: event.status,
            payloadSize: event.payload?.length ?? 0,
            payloadRedacted: event.payload != null,
        };
        (0, sentry_1.captureException)(err, { operation: 'safeRecordCueEvent', event: sanitizedEvent });
    }
}
/**
 * Safe wrapper: updates Cue event status; logs warn on failure instead of throwing.
 * Non-fatal - callers must not rely on successful persistence.
 */
function safeUpdateCueEventStatus(id, status, providerSessionId, completion) {
    if (!db) {
        // Expected during shutdown or before init completes - log and skip Sentry.
        log('warn', `Dropping safeUpdateCueEventStatus (id=${id}, status=${status}): Cue DB not initialized`);
        return;
    }
    try {
        updateCueEventStatus(id, status, providerSessionId, completion);
    }
    catch (err) {
        log('warn', `Failed to update Cue event status (id=${id}, status=${status}): ${err instanceof Error ? err.message : String(err)}`);
        (0, sentry_1.captureException)(err, { operation: 'safeUpdateCueEventStatus', id, status });
    }
}
/**
 * Count all Cue events in the journal - lifetime total used by the dashboard.
 * Returns 0 if the database isn't initialized yet so the UI can render the
 * stats row before the engine boots, instead of throwing.
 */
function countCueEvents() {
    if (!db)
        return 0;
    const row = db.prepare(`SELECT COUNT(*) AS c FROM cue_events`).get();
    return row?.c ?? 0;
}
/** Single mapping from the on-disk row to {@link CueEventRecord}. */
function rowToCueEventRecord(row) {
    return {
        id: row.id,
        type: row.type,
        triggerName: row.trigger_name,
        sessionId: row.session_id,
        subscriptionName: row.subscription_name,
        status: row.status,
        createdAt: row.created_at,
        completedAt: row.completed_at,
        payload: row.payload,
        pipelineId: row.pipeline_id,
        chainRootId: row.chain_root_id,
        parentEventId: row.parent_event_id,
        providerSessionId: row.provider_session_id,
        errorMessage: row.error_message,
        exitCode: row.exit_code,
        outputExcerpt: row.output_excerpt,
        fullOutput: row.full_output,
    };
}
/**
 * Whether a finished Cue run is worth a History row. A run earns one when
 * either is true:
 *
 * - It produced output - there is something to read.
 * - It did not complete cleanly (failed/timeout/stopped) - a silent failure is
 *   exactly the row worth keeping, precisely because it printed nothing.
 *
 * A silent success is a heartbeat with nothing to say: no `fullResponse`, a
 * summary that degrades to the bare trigger label, and a body that reads "This
 * run produced no captured output". Thousands of those per week are exactly
 * what buried real entries in the JSONL files.
 *
 * Exported so every reader of this table (History merge, activity-graph
 * buckets) filters on one predicate instead of three drifting copies.
 */
exports.CUE_EVENT_WORTH_SHOWING_SQL = `(output_excerpt IS NOT NULL OR status != 'completed')`;
/**
 * Cue runs for one agent inside a time window, filtered to the runs worth
 * surfacing in History (see {@link CUE_EVENT_WORTH_SHOWING_SQL}).
 *
 * `since` is inclusive, `until` exclusive. Newest first, matching the order
 * the history read path merges on.
 *
 * Returns `[]` when the DB isn't initialized - same tolerance as
 * `getRecentCueEvents`, because History is readable long before (and after)
 * the Cue engine's lifecycle has touched the database.
 */
function getCueEventsForHistory(options) {
    if (!db)
        return [];
    const clauses = [`session_id = ?`];
    const params = [options.sessionId];
    if (options.since !== undefined) {
        clauses.push(`created_at >= ?`);
        params.push(options.since);
    }
    if (options.until !== undefined) {
        clauses.push(`created_at < ?`);
        params.push(options.until);
    }
    clauses.push(exports.CUE_EVENT_WORTH_SHOWING_SQL);
    let sql = `SELECT * FROM cue_events WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC`;
    if (options.limit !== undefined) {
        sql += ` LIMIT ?`;
        params.push(options.limit);
    }
    const rows = db.prepare(sql).all(...params);
    return rows.map(rowToCueEventRecord);
}
/**
 * Per-trigger rollup of the Cue runs worth showing for one agent, for the
 * History panel's collapsed rows.
 *
 * Grouping happens here rather than in the renderer because a week of a chatty
 * pipeline is thousands of rows: `Pedsidian-Command-Bus` alone put 1,382 of
 * them in one History list. This returns one row per `(pipeline_id,
 * subscription_name)` pair instead, which is at most a handful.
 *
 * Grouping stops at the raw subscription name on purpose. Collapsing the
 * `-chain-N` / `-fanin` steps of one pipeline onto a single label is a
 * NAME-parsing rule that already has a canonical owner in
 * `parseSubscriptionName()` (shared/cue/cue-summary.ts); re-implementing its
 * regex in SQL would be a second copy free to drift. The caller folds these
 * rows the rest of the way - the fold is over a handful of rows, not thousands.
 *
 * The bare columns in the `SELECT *` are not arbitrary: SQLite guarantees that
 * when a query contains exactly one `min()`/`max()` aggregate, every bare
 * column takes its value from the row that produced that extreme. `MAX(created_at)`
 * is that aggregate, so `latest` is the newest run of the group - which is
 * where `output_excerpt` (the group's preview body) comes from.
 *
 * `since` is inclusive, `until` exclusive. Newest last-run first.
 */
function getCueEventGroupCounts(options) {
    if (!db)
        return [];
    const clauses = [`session_id = ?`];
    const params = [options.sessionId];
    if (options.since !== undefined) {
        clauses.push(`created_at >= ?`);
        params.push(options.since);
    }
    if (options.until !== undefined) {
        clauses.push(`created_at < ?`);
        params.push(options.until);
    }
    clauses.push(exports.CUE_EVENT_WORTH_SHOWING_SQL);
    const sql = `SELECT *,
			COUNT(*) AS run_count,
			MAX(created_at) AS last_run_at,
			SUM(status != 'completed') AS failure_count
		FROM cue_events
		WHERE ${clauses.join(' AND ')}
		GROUP BY pipeline_id, subscription_name
		ORDER BY last_run_at DESC`;
    const rows = db.prepare(sql).all(...params);
    return rows.map((row) => ({
        pipelineId: row.pipeline_id,
        subscriptionName: row.subscription_name,
        runCount: row.run_count,
        failureCount: row.failure_count,
        latest: rowToCueEventRecord(row),
    }));
}
/**
 * Cue's contribution to the delegation split: how many runs finished and how
 * much wall-clock time they took, over all retained history or since `sinceMs`.
 *
 * Only naturally-completed runs count, matching the crediting rule the engine
 * and `getHistoricalConductorCreditMs` already use. A failed or killed run has
 * a `completed_at` too, so including them would credit hours of hung processes
 * as delegated work - the dashboard's Cue duration total already does that, and
 * it is why that figure reads so much higher than the Conductor card's.
 *
 * Unlike the Conductor credit, durations are NOT floored to whole minutes: this
 * feeds a ratio against per-turn query durations, most of which are seconds, so
 * flooring would drop the short runs entirely and skew the ratio.
 *
 * Returns zeroes when the DB hasn't been initialized, the same tolerance as the
 * other read paths, so a delegation surface renders "no Cue history" instead of
 * throwing.
 */
function getCueRunTotals(sinceMs = 0) {
    if (!db)
        return { count: 0, durationMs: 0 };
    const row = db
        .prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(completed_at - created_at), 0) AS duration_ms
			 FROM cue_events
			 WHERE status = 'completed'
			   AND completed_at IS NOT NULL
			   AND completed_at >= created_at
			   AND created_at >= ?`)
        .get(sinceMs);
    return { count: row?.count ?? 0, durationMs: Math.max(0, row?.duration_ms ?? 0) };
}
/**
 * The same completed-run totals, bucketed by local-time day so the delegation
 * trend chart can lay Cue runs alongside the per-day query series.
 *
 * Bucketing is by `created_at` (when the run started), matching how the stats
 * DB buckets a query by its start time - a run that crosses midnight belongs to
 * the day it was triggered on.
 */
function getCueRunTotalsByDay(sinceMs = 0) {
    if (!db)
        return [];
    const rows = db
        .prepare(`SELECT date(created_at / 1000, 'unixepoch', 'localtime') AS date,
			        COUNT(*) AS count,
			        COALESCE(SUM(completed_at - created_at), 0) AS duration_ms
			 FROM cue_events
			 WHERE status = 'completed'
			   AND completed_at IS NOT NULL
			   AND completed_at >= created_at
			   AND created_at >= ?
			 GROUP BY date(created_at / 1000, 'unixepoch', 'localtime')
			 ORDER BY date ASC`)
        .all(sinceMs);
    return rows.map((row) => ({
        date: row.date,
        count: row.count,
        durationMs: Math.max(0, row.duration_ms),
    }));
}
/**
 * Bucket width the activity-graph counts are grouped to in SQL.
 *
 * One minute is finer than the graph's finest bucket by a wide margin (the
 * tightest lookback is 24 hours over 24 buckets, i.e. one hour a bar), so
 * grouping here is lossless for every window the renderer can ask for while
 * collapsing a busy agent's thousands of daily runs into a few hundred rows.
 */
exports.CUE_EVENT_BUCKET_MS = 60000;
/**
 * Per-minute counts of the Cue runs worth showing inside a time window. Feeds
 * the activity graph's CUE series.
 *
 * This exists instead of counting {@link getCueEventsForHistory} rows because
 * the graph needs numbers, not text: a bar chart over a year of history would
 * otherwise drag every run's `full_output` through memory to increment a
 * counter.
 *
 * `sessionId` scopes to one agent (the History panel's graph); omit it for the
 * whole fleet, which is what Director's Notes draws - one GROUP BY beats one
 * query per agent.
 *
 * `since` is inclusive, `until` exclusive. Ordered oldest first.
 */
function getCueEventBucketCounts(options) {
    if (!db)
        return [];
    const clauses = [];
    const params = [];
    if (options.sessionId !== undefined) {
        clauses.push(`session_id = ?`);
        params.push(options.sessionId);
    }
    if (options.since !== undefined) {
        clauses.push(`created_at >= ?`);
        params.push(options.since);
    }
    if (options.until !== undefined) {
        clauses.push(`created_at < ?`);
        params.push(options.until);
    }
    clauses.push(exports.CUE_EVENT_WORTH_SHOWING_SQL);
    const sql = `SELECT CAST(created_at / ${exports.CUE_EVENT_BUCKET_MS} AS INTEGER) * ${exports.CUE_EVENT_BUCKET_MS} AS bucket_start,
			COUNT(*) AS run_count
		FROM cue_events
		WHERE ${clauses.join(' AND ')}
		GROUP BY bucket_start
		ORDER BY bucket_start ASC`;
    const rows = db.prepare(sql).all(...params);
    return rows.map((row) => ({ bucketStart: row.bucket_start, count: row.run_count }));
}
function getCueEventHistoryStamp(sessionId) {
    if (!db)
        return { count: 0, maxCreatedAt: 0, maxCompletedAt: 0 };
    const scope = sessionId !== undefined ? `session_id = ? AND ` : '';
    const params = sessionId !== undefined ? [sessionId] : [];
    const row = db
        .prepare(`SELECT COUNT(*) AS run_count,
				COALESCE(MAX(created_at), 0) AS max_created,
				COALESCE(MAX(completed_at), 0) AS max_completed
			FROM cue_events
			WHERE ${scope}${exports.CUE_EVENT_WORTH_SHOWING_SQL}`)
        .get(...params);
    return {
        count: row?.run_count ?? 0,
        maxCreatedAt: row?.max_created ?? 0,
        maxCompletedAt: row?.max_completed ?? 0,
    };
}
/**
 * Retrieve recent Cue events created after a given timestamp.
 *
 * Returns `[]` if the DB hasn't been initialized yet. Mirrors the tolerance of
 * `countCueEvents`: read paths can be hit from IPC (stats UI, activity panel)
 * before/after the engine's start/stop lifecycle has touched the DB, e.g. when
 * boot-time `initCueDb()` failed but the user's encore flags are still on. The
 * UI renders empty results instead of crashing.
 */
function getRecentCueEvents(since, limit) {
    if (!db)
        return [];
    const sql = limit
        ? `SELECT * FROM cue_events WHERE created_at >= ? ORDER BY created_at DESC LIMIT ?`
        : `SELECT * FROM cue_events WHERE created_at >= ? ORDER BY created_at DESC`;
    const rows = (limit ? db.prepare(sql).all(since, limit) : db.prepare(sql).all(since));
    return rows.map(rowToCueEventRecord);
}
/**
 * Cue runs created at or after `since`, newest first, with only the columns
 * the stats aggregation needs. `orphanedMessage` is the error message the
 * engine-start sweep stamps on runs it settled; rows carrying it come back
 * flagged `orphaned`.
 *
 * Returns `[]` when the DB is not initialized, like {@link getRecentCueEvents}.
 */
function getCueEventsForStats(since, orphanedMessage) {
    if (!db)
        return [];
    const rows = db
        .prepare(`SELECT id, type, session_id, subscription_name, status, created_at, completed_at,
			        pipeline_id, chain_root_id, parent_event_id, provider_session_id,
			        CASE WHEN error_message = ? THEN 1 ELSE 0 END AS orphaned
			 FROM cue_events
			 WHERE created_at >= ?
			 ORDER BY created_at DESC`)
        .all(orphanedMessage, since);
    return rows.map((row) => ({
        id: row.id,
        type: row.type,
        sessionId: row.session_id,
        subscriptionName: row.subscription_name,
        status: row.status,
        createdAt: row.created_at,
        completedAt: row.completed_at,
        pipelineId: row.pipeline_id,
        chainRootId: row.chain_root_id,
        parentEventId: row.parent_event_id,
        providerSessionId: row.provider_session_id,
        orphaned: row.orphaned === 1,
    }));
}
/**
 * Total Conductor time that Cue runs recorded in this database would have
 * credited, using the engine's live crediting rule (see cue-engine.ts): only
 * naturally-completed runs count, and each is floored to whole minutes.
 *
 * Used once, by the renderer's `cueTimeMs` backfill, to attribute the Cue share
 * of Conductor time that accrued before the split was tracked separately. Two
 * known imprecisions, both accepted because this is a one-shot estimate of an
 * already-spent total rather than a live counter:
 *
 *   - Under-counts: `cue_events` is pruned on a retention window, so anything
 *     older than the retained history is simply gone.
 *   - Over-counts slightly: command nodes are excluded from live credit via the
 *     in-memory event payload's `actionKind`, which is not persisted on the row,
 *     so shell-only runs can't be filtered back out here.
 *
 * Returns 0 when the DB hasn't been initialized (same tolerance as the other
 * read paths) so a failed backfill degrades to "no historical credit".
 */
function getHistoricalConductorCreditMs() {
    if (!db)
        return 0;
    const row = db
        .prepare(`SELECT COALESCE(SUM((completed_at - created_at) / 60000), 0) AS whole_minutes
			 FROM cue_events
			 WHERE status = 'completed'
			   AND completed_at IS NOT NULL
			   AND completed_at >= created_at`)
        .get();
    // Integer division in SQL already floors each run to whole minutes; scale the
    // summed minutes back to ms here rather than summing ms and flooring once,
    // which would credit sub-minute runs the live path drops.
    return Math.max(0, Math.floor(row?.whole_minutes ?? 0)) * 60000;
}
// ============================================================================
// Heartbeat
// ============================================================================
/**
 * Write the current timestamp as the heartbeat. Uses an upsert on the
 * single-row heartbeat table (id = 1).
 */
function updateHeartbeat() {
    getDb()
        .prepare(`INSERT OR REPLACE INTO cue_heartbeat (id, last_seen) VALUES (1, ?)`)
        .run(Date.now());
}
/**
 * Read the last-seen heartbeat timestamp, or null if none exists.
 */
function getLastHeartbeat() {
    const row = getDb().prepare(`SELECT last_seen FROM cue_heartbeat WHERE id = 1`).get();
    return row?.last_seen ?? null;
}
// ============================================================================
// Housekeeping
// ============================================================================
/**
 * Delete events older than the specified age in milliseconds.
 */
function pruneCueEvents(olderThanMs) {
    const cutoff = Date.now() - olderThanMs;
    const result = getDb().prepare(`DELETE FROM cue_events WHERE created_at < ?`).run(cutoff);
    if (result.changes > 0) {
        log('info', `Pruned ${result.changes} old Cue event(s)`);
    }
}
/**
 * Settle every run a previous engine left `running`. Only called at engine
 * start, and the single-instance desktop app is the only process that runs a
 * Cue engine over this data directory, so no live engine can own one of these
 * rows: its engine was killed (SIGKILL, crash, power loss) before the run
 * finished. Left alone, the row reads as in progress
 * forever. The run's own process may have outlived the engine and finished,
 * but nothing recorded how, so `failed` with an explanation is the honest
 * status. Returns how many rows were settled.
 */
function failOrphanedRunningEvents(message) {
    const result = getDb()
        .prepare(`UPDATE cue_events SET status = 'failed', completed_at = ?, error_message = COALESCE(error_message, ?) WHERE status = 'running'`)
        .run(Date.now(), message);
    return result.changes;
}
// ============================================================================
// GitHub Seen Tracking
// ============================================================================
/**
 * Check if a GitHub item has been seen for a given subscription.
 */
function isGitHubItemSeen(subscriptionId, itemKey) {
    if (!db)
        return true;
    const row = getDb()
        .prepare(`SELECT 1 FROM cue_github_seen WHERE subscription_id = ? AND item_key = ?`)
        .get(subscriptionId, itemKey);
    return row !== undefined;
}
/**
 * Mark a GitHub item as seen for a given subscription.
 *
 * `lastRevision` (optional) stores the item's `updatedAt` at the time it was
 * first seen so the re-trigger detector has a reference point on the very next
 * poll. Callers that don't track revisions (legacy code paths) can omit it.
 */
function markGitHubItemSeen(subscriptionId, itemKey, lastRevision) {
    if (!db) {
        log('warn', `Dropping markGitHubItemSeen (subscriptionId=${subscriptionId}, itemKey=${itemKey}): Cue DB not initialized`);
        return;
    }
    getDb()
        .prepare(`INSERT OR IGNORE INTO cue_github_seen (subscription_id, item_key, seen_at, last_revision, fire_count)
			 VALUES (?, ?, ?, ?, 0)`)
        .run(subscriptionId, itemKey, Date.now(), lastRevision ?? null);
}
/**
 * Read the tracked revision + re-trigger count for a specific item, or null
 * if the item has never been seen. Used by the poller to decide whether new
 * activity warrants a re-fire and whether the cap has been reached.
 */
function getGitHubItemState(subscriptionId, itemKey) {
    if (!db)
        return null;
    const row = getDb()
        .prepare(`SELECT last_revision, fire_count FROM cue_github_seen WHERE subscription_id = ? AND item_key = ?`)
        .get(subscriptionId, itemKey);
    if (!row)
        return null;
    return {
        lastRevision: row.last_revision,
        fireCount: row.fire_count ?? 0,
    };
}
/**
 * Upsert an item's tracked revision WITHOUT touching `fire_count`, refreshing
 * `seen_at` so the row survives the 30-day prune while its subscription is
 * still live.
 *
 * Used by the `github.label` poller, which tracks one watermark row per
 * subscription (the highest GitHub issue-event id already processed) rather
 * than one row per PR/issue. `markGitHubItemSeen` cannot do this: it is
 * INSERT OR IGNORE, so it silently no-ops once the watermark row exists.
 */
function setGitHubItemRevision(subscriptionId, itemKey, revision) {
    if (!db) {
        log('warn', `Dropping setGitHubItemRevision (subscriptionId=${subscriptionId}, itemKey=${itemKey}): Cue DB not initialized`);
        return;
    }
    getDb()
        .prepare(`INSERT INTO cue_github_seen (subscription_id, item_key, seen_at, last_revision, fire_count)
			 VALUES (?, ?, ?, ?, 0)
			 ON CONFLICT(subscription_id, item_key)
			 DO UPDATE SET last_revision = excluded.last_revision, seen_at = excluded.seen_at`)
        .run(subscriptionId, itemKey, Date.now(), revision);
}
/**
 * Record a re-trigger fire: bump `fire_count` and update `last_revision` so
 * subsequent polls only fire on activity newer than this point. Caller is
 * responsible for the cap check - this helper always advances state.
 */
function recordGitHubRetrigger(subscriptionId, itemKey, newRevision) {
    if (!db) {
        log('warn', `Dropping recordGitHubRetrigger (subscriptionId=${subscriptionId}, itemKey=${itemKey}): Cue DB not initialized`);
        return;
    }
    getDb()
        .prepare(`UPDATE cue_github_seen
			 SET fire_count = fire_count + 1, last_revision = ?, seen_at = ?
			 WHERE subscription_id = ? AND item_key = ?`)
        .run(newRevision, Date.now(), subscriptionId, itemKey);
}
/**
 * Check if any GitHub items have been seen for a subscription.
 * Used for first-run seeding detection.
 */
function hasAnyGitHubSeen(subscriptionId) {
    if (!db)
        return true;
    const row = getDb()
        .prepare(`SELECT 1 FROM cue_github_seen WHERE subscription_id = ? LIMIT 1`)
        .get(subscriptionId);
    return row !== undefined;
}
/**
 * Delete GitHub seen records older than the specified age in milliseconds.
 */
function pruneGitHubSeen(olderThanMs) {
    if (!db)
        return;
    const cutoff = Date.now() - olderThanMs;
    const result = getDb().prepare(`DELETE FROM cue_github_seen WHERE seen_at < ?`).run(cutoff);
    if (result.changes > 0) {
        log('info', `Pruned ${result.changes} old GitHub seen record(s)`);
    }
}
/**
 * Delete all GitHub seen records for a subscription.
 */
function clearGitHubSeenForSubscription(subscriptionId) {
    getDb().prepare(`DELETE FROM cue_github_seen WHERE subscription_id = ?`).run(subscriptionId);
}
/** Persist a queued event. Throws on DB failure - use safePersistQueuedEvent for
 *  non-fatal semantics in the run-manager hot path. */
function persistQueuedEvent(record) {
    getDb()
        .prepare(`INSERT OR REPLACE INTO cue_event_queue
			 (id, session_id, subscription_name, event_json, prompt, output_prompt,
			  cli_output_json, action, command_json, chain_depth, queued_at,
			  chain_root_id, parent_event_id, turn_settings_json)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(record.id, record.sessionId, record.subscriptionName, record.eventJson, record.prompt, record.outputPrompt, record.cliOutputJson, record.action, record.commandJson, record.chainDepth, record.queuedAt, record.chainRootId, record.parentEventId, record.turnSettingsJson ?? null);
}
/** Remove a persisted queued event by id. Missing rows are a no-op (matches
 *  the in-memory queue's tolerance for races between persist and drain). */
function removeQueuedEvent(id) {
    getDb().prepare(`DELETE FROM cue_event_queue WHERE id = ?`).run(id);
}
/** Fetch persisted queue entries. Scoped to a session if provided, or the full
 *  queue across all sessions when called without arguments. Rows are returned
 *  ordered by `queued_at ASC` so restore preserves FIFO semantics. */
function getQueuedEvents(sessionId) {
    const rows = (sessionId
        ? getDb()
            .prepare(`SELECT * FROM cue_event_queue WHERE session_id = ? ORDER BY queued_at ASC`)
            .all(sessionId)
        : getDb().prepare(`SELECT * FROM cue_event_queue ORDER BY queued_at ASC`).all());
    return rows.map((row) => ({
        id: row.id,
        sessionId: row.session_id,
        subscriptionName: row.subscription_name,
        eventJson: row.event_json,
        prompt: row.prompt,
        outputPrompt: row.output_prompt,
        cliOutputJson: row.cli_output_json,
        action: row.action,
        commandJson: row.command_json,
        chainDepth: row.chain_depth,
        queuedAt: row.queued_at,
        chainRootId: row.chain_root_id,
        parentEventId: row.parent_event_id,
        turnSettingsJson: row.turn_settings_json ?? null,
    }));
}
/** Clear persisted queue for a session, or the entire persisted queue when
 *  called without arguments. Used by stopAll/reset to drop every trace of the
 *  in-memory queue from disk. */
function clearPersistedQueue(sessionId) {
    if (sessionId) {
        getDb().prepare(`DELETE FROM cue_event_queue WHERE session_id = ?`).run(sessionId);
    }
    else {
        getDb().prepare(`DELETE FROM cue_event_queue`).run();
    }
}
/** Safe wrapper: persist a queued event; logs warn and reports to Sentry on
 *  failure instead of throwing. The in-memory queue is unaffected by a failed
 *  persist - the only loss surface is app crash before a successful persist. */
function safePersistQueuedEvent(record) {
    try {
        persistQueuedEvent(record);
    }
    catch (err) {
        log('warn', `Failed to persist queued event (id=${record.id}): ${err instanceof Error ? err.message : String(err)}`);
        // Strip prompt + payload before reporting - they may carry user content.
        const sanitized = {
            id: record.id,
            sessionId: record.sessionId,
            subscriptionName: record.subscriptionName,
            action: record.action,
            chainDepth: record.chainDepth,
            promptLen: record.prompt.length,
            outputPromptLen: record.outputPrompt?.length ?? 0,
            eventJsonLen: record.eventJson.length,
        };
        (0, sentry_1.captureException)(err, { operation: 'safePersistQueuedEvent', record: sanitized });
    }
}
/** Safe wrapper: remove a persisted queued event by id; non-throwing. */
function safeRemoveQueuedEvent(id) {
    try {
        removeQueuedEvent(id);
    }
    catch (err) {
        log('warn', `Failed to remove queued event (id=${id}): ${err instanceof Error ? err.message : String(err)}`);
        (0, sentry_1.captureException)(err, { operation: 'safeRemoveQueuedEvent', id });
    }
}
/**
 * Insert a telemetry event into the outbox. Failures are non-fatal - the
 * dispatch / run-completion hot paths must never throw because of telemetry.
 * A dropped row means at most one missed event in the next batch.
 */
function insertTelemetryEvent(id, eventJson) {
    if (!db)
        return;
    try {
        db.prepare(`INSERT OR REPLACE INTO cue_telemetry_outbox (id, event_json, created_at) VALUES (?, ?, ?)`).run(id, eventJson, Date.now());
    }
    catch (err) {
        log('warn', `Failed to insert telemetry event (id=${id}): ${err instanceof Error ? err.message : String(err)}`);
    }
}
/**
 * Read up to `limit` outbox rows ordered by `created_at` (oldest first) so the
 * submitter sends events in the order they were captured.
 */
function getTelemetryBatch(limit) {
    if (!db)
        return [];
    const rows = db
        .prepare(`SELECT id, event_json, created_at FROM cue_telemetry_outbox ORDER BY created_at ASC LIMIT ?`)
        .all(limit);
    return rows.map((row) => ({
        id: row.id,
        eventJson: row.event_json,
        createdAt: row.created_at,
    }));
}
/**
 * Delete outbox rows by id after a successful submission. Missing rows are a
 * no-op (a concurrent flush could have removed them already).
 */
function deleteTelemetryEvents(ids) {
    if (!db || ids.length === 0)
        return;
    const placeholders = ids.map(() => '?').join(',');
    db.prepare(`DELETE FROM cue_telemetry_outbox WHERE id IN (${placeholders})`).run(...ids);
}
/** Count rows in the outbox. Used by the threshold-flush guard. */
function countTelemetryEvents() {
    if (!db)
        return 0;
    const row = db.prepare(`SELECT COUNT(*) AS c FROM cue_telemetry_outbox`).get();
    return row?.c ?? 0;
}
/** Truncate the outbox. Used by tests and the kill-switch reset path. */
function clearTelemetryOutbox() {
    if (!db)
        return;
    db.prepare(`DELETE FROM cue_telemetry_outbox`).run();
}
function toSusFactorBlock(row) {
    return {
        contentHash: row.content_hash,
        subscriptionId: row.subscription_id,
        sessionId: row.session_id,
        subscriptionName: row.subscription_name,
        eventType: row.event_type,
        itemRef: row.item_ref,
        url: row.url,
        score: row.score,
        threshold: row.threshold,
        eventJson: row.event_json,
        blockedAt: row.blocked_at,
        notified: row.notified === 1,
        allowed: row.allowed === 1,
        allowedAt: row.allowed_at,
    };
}
/**
 * Look up a prior verdict for this exact content. A hit means the item was
 * already scored and blocked, so the poller skips both the API call and the
 * notification - unless `allowed` is set, in which case the user overrode it.
 */
function getSusFactorBlock(contentHash) {
    if (!db)
        return null;
    const row = getDb()
        .prepare(`SELECT * FROM cue_susfactor_blocks WHERE content_hash = ?`)
        .get(contentHash);
    return row ? toSusFactorBlock(row) : null;
}
/**
 * Persist a block. `INSERT OR IGNORE` so a concurrent re-poll cannot clobber
 * the `notified` / `allowed` flags on an existing row.
 */
function recordSusFactorBlock(block) {
    if (!db) {
        log('warn', `Dropping recordSusFactorBlock (${block.itemRef}): Cue DB not initialized - the item is still blocked, but it will be re-scored on the next poll`);
        return;
    }
    getDb()
        .prepare(`INSERT OR IGNORE INTO cue_susfactor_blocks
			 (content_hash, subscription_id, session_id, subscription_name, event_type, item_ref, url,
			  score, threshold, event_json, blocked_at, notified, allowed, allowed_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL)`)
        .run(block.contentHash, block.subscriptionId, block.sessionId, block.subscriptionName, block.eventType, block.itemRef, block.url, block.score, block.threshold, block.eventJson, block.blockedAt);
}
/** Mark that the user has been told about this block, so we never re-toast it. */
function markSusFactorNotified(contentHash) {
    if (!db)
        return;
    getDb()
        .prepare(`UPDATE cue_susfactor_blocks SET notified = 1 WHERE content_hash = ?`)
        .run(contentHash);
}
/**
 * Override a block. Returns the row so the caller can re-dispatch the stored
 * event, or null when the hash is unknown. Idempotent.
 */
function allowSusFactorBlock(contentHash) {
    if (!db)
        return null;
    const existing = getSusFactorBlock(contentHash);
    if (!existing)
        return null;
    getDb()
        .prepare(`UPDATE cue_susfactor_blocks SET allowed = 1, allowed_at = ? WHERE content_hash = ?`)
        .run(Date.now(), contentHash);
    return { ...existing, allowed: true, allowedAt: Date.now() };
}
/** Most recent blocks first - backs the review/override surface. */
function listSusFactorBlocks(limit = 50) {
    if (!db)
        return [];
    const rows = getDb()
        .prepare(`SELECT * FROM cue_susfactor_blocks ORDER BY blocked_at DESC LIMIT ?`)
        .all(limit);
    return rows.map(toSusFactorBlock);
}
function pruneSusFactorBlocks(olderThanMs) {
    if (!db)
        return;
    getDb()
        .prepare(`DELETE FROM cue_susfactor_blocks WHERE blocked_at < ?`)
        .run(Date.now() - olderThanMs);
}
