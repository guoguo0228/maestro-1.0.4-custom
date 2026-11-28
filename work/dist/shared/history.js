"use strict";
/**
 * Shared history utilities for per-session storage
 *
 * This module provides common constants and types used by both the main process
 * (HistoryManager) and CLI (storage.ts) for per-session history storage.
 *
 * STORAGE FORMAT: per-session JSONL (`<sessionId>.jsonl`), one entry per line,
 * in append order (oldest first). The legacy format was a single JSON object
 * with an `entries` array, newest-first; `parseHistoryFileData` still reads it
 * so old files keep working until they are migrated on first touch.
 *
 * JSONL is not a cosmetic change. The old envelope closed with `]}`, so every
 * new entry meant re-serializing the WHOLE file - 56 MB per entry at a 50,000
 * cap, which is how a heartbeat-heavy agent produced gigabytes of writes a day.
 * Worse, a torn write destroyed the entire file, and the recovery paths then
 * silently discarded thousands of accumulated entries. With JSONL an append is
 * ~1 KB, and a torn write costs exactly ONE line, which the reader skips.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.HISTORY_LEGACY_JSON_EXT = exports.HISTORY_JSONL_EXT = exports.ORPHANED_SESSION_ID = exports.MAX_ENTRIES_PER_SESSION = exports.HISTORY_VERSION = exports.ALL_HISTORY_ENTRY_TYPES = void 0;
exports.isHistoryEntryType = isHistoryEntryType;
exports.visibleHistoryEntryTypes = visibleHistoryEntryTypes;
exports.normalizeHistoryEntryType = normalizeHistoryEntryType;
exports.normalizeHistoryEntries = normalizeHistoryEntries;
exports.resolveHistoryEntryLimit = resolveHistoryEntryLimit;
exports.sanitizeSessionId = sanitizeSessionId;
exports.paginateEntries = paginateEntries;
exports.sortEntriesByTimestamp = sortEntriesByTimestamp;
exports.serializeHistoryEntryLine = serializeHistoryEntryLine;
exports.parseHistoryJsonl = parseHistoryJsonl;
exports.trimHistoryEntriesToLimit = trimHistoryEntriesToLimit;
/**
 * Every history entry type, in the order filter UIs display them.
 *
 * This is the ONE list. Filter toggles, persistence validators, IPC payload
 * guards, and the CLI's `--filter` validation all iterate it rather than
 * re-declaring `['USER', 'AUTO', ...]` locally, so adding a member can't leave
 * a surface silently dropping entries it doesn't recognize.
 */
exports.ALL_HISTORY_ENTRY_TYPES = [
    'USER',
    'AGENT',
    'AUTO',
    'CUE',
];
/** Type guard: is `value` a known history entry type? */
function isHistoryEntryType(value) {
    return typeof value === 'string' && exports.ALL_HISTORY_ENTRY_TYPES.includes(value);
}
/**
 * The entry types a history view should offer as filters. `CUE` only exists as
 * a concept when the Cue Encore Feature is on, so it's dropped otherwise.
 */
function visibleHistoryEntryTypes(maestroCueEnabled) {
    return exports.ALL_HISTORY_ENTRY_TYPES.filter((t) => maestroCueEnabled || t !== 'CUE');
}
/**
 * Resolve an entry's effective type, re-mapping legacy cross-agent consults.
 *
 * Consults (cross-agent `@mention` proxied messages) were originally written
 * with `type: 'AUTO'` because no better member existed, which made them render
 * as Auto Run tasks and inflated every Auto Run count. They are now written as
 * `AGENT`; this coerces the entries already on disk so no history file has to be
 * rewritten.
 *
 * `sourceAgentName` is the discriminator: it is set ONLY by the consult writer
 * (`recordConsultHistory`), so an `AUTO` entry carrying one is unambiguously a
 * consult. Applied at both read chokepoints - `HistoryManager.getEntries` (app)
 * and `readSessionHistory` (CLI) - so every consumer sees the corrected type.
 */
function normalizeHistoryEntryType(entry) {
    if (entry.type === 'AUTO' && entry.sourceAgentName)
        return 'AGENT';
    return entry.type;
}
/**
 * Apply {@link normalizeHistoryEntryType} across a freshly-read entry list.
 * Returns the SAME array when nothing needed re-mapping so the common path
 * allocates nothing.
 */
function normalizeHistoryEntries(entries) {
    let changed = false;
    const next = entries.map((entry) => {
        const type = normalizeHistoryEntryType(entry);
        if (type === entry.type)
            return entry;
        changed = true;
        return { ...entry, type };
    });
    return changed ? next : entries;
}
/**
 * Current history file format version. Increment when making breaking changes
 * to HistoryFileData structure.
 */
exports.HISTORY_VERSION = 1;
/**
 * Default maximum number of history entries stored per session.
 * Used as fallback when maxLogBuffer setting is not available.
 * The actual limit is controlled by the maxLogBuffer user setting.
 *
 * This is also the `maxLogBuffer` default itself: the renderer store and the
 * settings metadata both read it, so the value a fresh install shows in
 * Settings is the value every writer falls back to.
 */
exports.MAX_ENTRIES_PER_SESSION = 10000;
/**
 * Session ID used for history entries that don't have an associated session.
 * These entries are stored in a special "_orphaned.json" file.
 */
exports.ORPHANED_SESSION_ID = '_orphaned';
/**
 * Resolve the per-session entry cap from a raw `maxLogBuffer` setting value.
 *
 * Every writer (main process, Cue, CLI) MUST run the setting through this so a
 * single writer can't quietly trim a file the others are allowed to grow: the
 * trim is destructive, so the smallest cap in play wins on disk. A busy Auto
 * Run agent hit exactly this - its Cue writes used the built-in fallback (then
 * 5,000) and truncated a history the user had raised to 25,000, leaving only
 * the last few days visible.
 *
 * @param value - Raw setting value (may be undefined, a string, or garbage)
 * @returns A positive integer cap, or MAX_ENTRIES_PER_SESSION when unusable
 */
function resolveHistoryEntryLimit(value) {
    const parsed = typeof value === 'string' ? Number(value) : value;
    if (typeof parsed !== 'number' || !Number.isFinite(parsed) || parsed < 1) {
        return exports.MAX_ENTRIES_PER_SESSION;
    }
    return Math.floor(parsed);
}
/**
 * Default pagination values.
 * @internal Used internally by paginateEntries; consumers should pass
 * their own PaginationOptions if different values are needed.
 */
const DEFAULT_PAGINATION = {
    limit: 100,
    offset: 0,
};
/**
 * Sanitize a session ID for safe filesystem usage.
 * Replaces any characters that are not alphanumeric, underscore, or hyphen with underscore.
 * @param sessionId - The raw session ID to sanitize
 * @returns A filesystem-safe session ID
 */
function sanitizeSessionId(sessionId) {
    return sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
}
/**
 * Apply pagination to an array of entries.
 * @param entries - The full array of entries to paginate
 * @param options - Optional pagination parameters (limit, offset)
 * @returns A PaginatedResult containing the sliced entries and metadata
 */
function paginateEntries(entries, options) {
    const limit = options?.limit ?? DEFAULT_PAGINATION.limit;
    const offset = options?.offset ?? DEFAULT_PAGINATION.offset;
    const paginatedEntries = entries.slice(offset, offset + limit);
    return {
        entries: paginatedEntries,
        total: entries.length,
        limit,
        offset,
        hasMore: offset + limit < entries.length,
    };
}
/**
 * Sort entries by timestamp (most recent first).
 * Returns a new array, does not mutate the original.
 * @param entries - The entries to sort
 * @returns A new array with entries sorted by descending timestamp
 */
function sortEntriesByTimestamp(entries) {
    return [...entries].sort((a, b) => b.timestamp - a.timestamp);
}
// ─── JSONL storage format ───────────────────────────────────────────────────
/** Extension for the current (append-only) per-session history format. */
exports.HISTORY_JSONL_EXT = '.jsonl';
/** Extension for the legacy single-object-per-session format. */
exports.HISTORY_LEGACY_JSON_EXT = '.json';
/**
 * Serialize one entry as a single JSONL line (trailing newline included).
 *
 * Newlines inside string values are escaped by `JSON.stringify`, so one entry
 * is always exactly one physical line. That invariant is what lets the reader
 * recover from a torn write by dropping a single line.
 */
function serializeHistoryEntryLine(entry) {
    return `${JSON.stringify(entry)}\n`;
}
/**
 * Parse a JSONL history file, skipping unparseable lines rather than failing
 * the whole read.
 *
 * This is the core durability property of the format: under the old
 * single-object format, one bad byte made `JSON.parse` throw and the caller
 * discarded EVERY entry in the file. Here a bad line costs one entry.
 */
function parseHistoryJsonl(raw) {
    const entries = [];
    let malformedLines = 0;
    for (const line of raw.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed)
            continue;
        try {
            const parsed = JSON.parse(trimmed);
            // A line that parses but isn't an entry-shaped object is corruption
            // too - counting it keeps the malformed tally honest.
            if (parsed && typeof parsed === 'object' && typeof parsed.id === 'string') {
                entries.push(parsed);
            }
            else {
                malformedLines++;
            }
        }
        catch {
            malformedLines++;
        }
    }
    return { entries, malformedLines };
}
/**
 * Keep only the newest `limit` entries from a file-order (oldest-first) array.
 * Used by rotation; returns the input untouched when it already fits.
 */
function trimHistoryEntriesToLimit(entries, limit) {
    if (limit < 1 || entries.length <= limit)
        return entries;
    return entries.slice(entries.length - limit);
}
