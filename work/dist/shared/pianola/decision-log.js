"use strict";
/**
 * Pianola decision-log file helpers - NODE ONLY (imports `fs`).
 *
 * Intentionally NOT imported by the renderer: only the CLI store and the
 * main-process store use it, so it never enters the renderer bundle. It exists to
 * keep the concurrency-sensitive append + compaction glue in ONE place instead of
 * duplicated across the two stores.
 *
 * Multi-writer safety: several supervised `pianola watch` processes append the
 * SAME decisions file. A single-line append is atomic, so appends never corrupt
 * each other. Compaction is the dangerous op - a naive read -> trim -> rename can
 * clobber a record another process appended in the window. This module makes
 * compaction safe by (1) serializing compactors with a best-effort cross-process
 * lock file (atomic stale reclaim), (2) re-reading the live file, folding in any
 * appended delta and re-trimming so BOTH caps still hold, and (3) renaming ONLY
 * when the live file still exactly equals what was merged - otherwise it aborts and
 * a later append retries (fail-safe: defer rather than clobber). The sole remaining
 * loss window is the rename syscall itself; the complete multi-writer fix is
 * per-writer segment files (tracked follow-up). Any I/O error leaves the log as-is.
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
exports.appendDecisionLine = appendDecisionLine;
exports.compactDecisionLog = compactDecisionLog;
const fs = __importStar(require("fs"));
const storage_1 = require("./storage");
/** A held lock older than this is treated as abandoned (a crashed compactor). */
const LOCK_STALE_MS = 30000;
/** Conservative lower bound on a serialized decision-record line (the id, two
 * timestamps, and the classification + decision objects are always larger). Lets
 * the record-cap gate skip the line count when the file is too small to possibly
 * exceed maxRecords, keeping the hot append path read-free for small logs. */
const MIN_DECISION_RECORD_BYTES = 50;
/**
 * Append one already-newline-terminated JSONL line to the log. A single record
 * over PIANOLA_DECISION_RECORD_MAX_BYTES is DROPPED (not appended): most fields
 * are bounded upstream, but `decision.answer` and a dispatch `error` are not, so
 * this guarantees one hostile/oversized record can never blow the file byte
 * budget on its own. The dropped record is a pathological outlier - a legitimate
 * decision serializes to a few hundred bytes, far under the cap.
 */
function appendDecisionLine(filePath, line) {
    if (Buffer.byteLength(line, 'utf-8') > storage_1.PIANOLA_DECISION_RECORD_MAX_BYTES)
        return;
    fs.appendFileSync(filePath, line, 'utf-8');
}
/** Take the compaction lock. Returns a unique owner token on success (passed back
 * to releaseLock), or null when another process holds it. */
function acquireLock(lockPath) {
    const token = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}`;
    try {
        // `wx` fails if the lock already exists - that is the mutual exclusion.
        fs.writeFileSync(lockPath, token, { flag: 'wx' });
        return token;
    }
    catch {
        // Lock exists. Reclaim ONLY if stale, and atomically: rename the stale lock
        // away (only one racer's rename can succeed; the rest get ENOENT), then create
        // a fresh lock with `wx`. This avoids the rm+wx race where one process could
        // delete another's just-created lock.
        try {
            const stat = fs.statSync(lockPath);
            if (Date.now() - stat.mtimeMs <= LOCK_STALE_MS)
                return null; // held, not stale
        }
        catch {
            return null; // vanished between the failed create and the stat; retry later
        }
        const claim = `${lockPath}.${token}.claim`;
        try {
            fs.renameSync(lockPath, claim); // atomic winner-take-all over the stale lock
        }
        catch {
            return null; // another process reclaimed it first (or it vanished)
        }
        try {
            fs.rmSync(claim, { force: true });
        }
        catch {
            // Best-effort cleanup of the renamed stale lock.
        }
        try {
            fs.writeFileSync(lockPath, token, { flag: 'wx' });
            return token;
        }
        catch {
            return null; // someone created a fresh lock between our rename and create
        }
    }
}
/** Release a lock we own. Verifies the owner token first so we never delete a lock
 * a different process reclaimed after ours went stale. */
function releaseLock(lockPath, token) {
    try {
        if (fs.readFileSync(lockPath, 'utf-8') === token) {
            fs.rmSync(lockPath, { force: true });
        }
    }
    catch {
        // Missing/unreadable: nothing to release.
    }
}
function removeTemp(tmpPath) {
    try {
        fs.rmSync(tmpPath, { force: true });
    }
    catch {
        // Best-effort.
    }
}
/** Count non-empty JSONL lines (records) in `content`. */
function countRecords(content) {
    let count = 0;
    let start = 0;
    for (let i = 0; i < content.length; i += 1) {
        if (content.charCodeAt(i) === 10 /* \n */) {
            if (content.slice(start, i).trim().length > 0)
                count += 1;
            start = i + 1;
        }
    }
    if (content.slice(start).trim().length > 0)
        count += 1;
    return count;
}
/**
 * Compact `filePath` to at most `maxRecords` recent lines AND under `maxBytes`.
 *
 * Trigger gates honor BOTH caps. The byte cap is a pure stat. The record cap needs
 * a line count, but a record line is always >= MIN_DECISION_RECORD_BYTES, so below
 * `maxRecords * MIN_DECISION_RECORD_BYTES` the count cannot exceed the cap and we
 * skip the read - keeping the hot append path read-free for small logs.
 *
 * Safe under concurrent appenders (see module doc): re-read + fold delta + re-trim,
 * then rename ONLY when the live file still exactly equals what we merged. Best-
 * effort: on any error or an unreconcilable concurrent change the log is left as-is
 * rather than risking dropped records.
 */
function compactDecisionLog(filePath, maxRecords, maxBytes) {
    let size;
    try {
        size = fs.statSync(filePath).size;
    }
    catch {
        return;
    }
    // Gate on BOTH caps. Byte cap: pure stat. Record cap: only read+count in the
    // band where the count could exceed maxRecords; below that neither cap can be
    // exceeded, so skip cheaply and keep the append path read-free.
    if (size <= maxBytes) {
        if (size < maxRecords * MIN_DECISION_RECORD_BYTES)
            return;
        let probe;
        try {
            probe = fs.readFileSync(filePath, 'utf-8');
        }
        catch {
            return;
        }
        if (countRecords(probe) <= maxRecords)
            return;
    }
    const lockPath = `${filePath}.lock`;
    const lockToken = acquireLock(lockPath);
    if (lockToken === null)
        return; // another process is compacting
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    try {
        let content;
        try {
            content = fs.readFileSync(filePath, 'utf-8');
        }
        catch {
            return;
        }
        const trimmed = (0, storage_1.trimJsonlToFit)(content, maxRecords, maxBytes);
        if (trimmed === content)
            return;
        // Merge-before-rename: re-read the live file. If appenders added lines since
        // our snapshot, fold the delta in and RE-TRIM so the result still honors both
        // caps (a naive append could otherwise leave the renamed file over a cap).
        const fresh = fs.readFileSync(filePath, 'utf-8');
        let finalContent;
        if (fresh === content) {
            finalContent = trimmed;
        }
        else if (fresh.startsWith(content) && fresh.length > content.length) {
            finalContent = (0, storage_1.trimJsonlToFit)(trimmed + fresh.slice(content.length), maxRecords, maxBytes);
        }
        else {
            // Diverged (another compactor, or a truncation): abort rather than risk
            // dropping records.
            return;
        }
        fs.writeFileSync(tmpPath, finalContent, 'utf-8');
        // Final guard: only replace the live file if it STILL exactly equals what we
        // merged. If another process appended after our `fresh` read, abort and let a
        // later append re-trigger compaction - we never rename over un-merged records.
        let live;
        try {
            live = fs.readFileSync(filePath, 'utf-8');
        }
        catch {
            removeTemp(tmpPath);
            return;
        }
        if (live !== fresh) {
            removeTemp(tmpPath);
            return;
        }
        fs.renameSync(tmpPath, filePath);
    }
    catch {
        removeTemp(tmpPath);
    }
    finally {
        releaseLock(lockPath, lockToken);
    }
}
