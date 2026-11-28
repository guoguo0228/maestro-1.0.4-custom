"use strict";
/**
 * Atomic JSON file I/O + per-key write serialization.
 *
 * Two failure modes plague the app's many per-entity JSON stores (history,
 * group-chat metadata, ...), both stemming from concurrent writers racing on a
 * single file with a plain `fs.writeFile`:
 *
 *  1. Partial / concatenated reads. `writeFile` truncates then streams bytes,
 *     so a reader (or a second writer's read-modify-write) that lands mid-write
 *     sees a truncated or `}{`-concatenated file. Parsing fails, and the
 *     caller's recovery path typically discards the file - silently destroying
 *     the accumulated data.
 *  2. Lost updates. Two read-modify-write callers read the same base, each
 *     appends its own entry, and the later writer clobbers the earlier one.
 *
 * `atomicWriteJson` fixes (1): write to a temp file, then `rename` over the
 * target. rename() is atomic on POSIX and effectively atomic on NTFS, so every
 * reader sees either the whole old file or the whole new file - never a partial
 * one. This holds across processes too, which matters because both the desktop
 * app and `maestro-cli` write the same history files.
 *
 * `createKeyedWriteQueue` fixes (2) within a process: it serializes every
 * mutation for a given key (e.g. a session id) so read-modify-write sequences
 * never interleave. Its implementation lives in `src/shared/keyedWriteQueue.ts`
 * (the renderer serializes work too and cannot import `fs/promises`) and is
 * re-exported below, so this stays the import site every main-process caller
 * already uses.
 *
 * This is the canonical home for the pattern that previously lived inline in
 * `group-chat-storage.ts`.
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
exports.createKeyedWriteQueue = void 0;
exports.atomicWriteJson = atomicWriteJson;
exports.atomicWriteFile = atomicWriteFile;
const fs = __importStar(require("fs/promises"));
const jsonUtils_1 = require("../../shared/jsonUtils");
let tempSequence = 0;
/**
 * A temp path no other write can be using: unique per process (pid) and per
 * call (sequence), so two writers aimed at the same target never share one.
 *
 * A fixed `${filePath}.tmp` is NOT safe for concurrent writers. Two callers
 * both write the same temp file, the first `rename` moves it into place, and
 * the second `rename` finds nothing to move and throws ENOENT. That is what
 * the history JSONL migration did in the field (MAESTRO-15K): two overlapping
 * `getAllEntriesPaginated` calls each migrated every legacy session at once.
 * The second process matters too: `maestro-cli` writes the same files. Same
 * naming as `tempPathFor` in `stores/deferred-writes.ts`.
 */
function uniqueTempPath(filePath) {
    return `${filePath}.${process.pid}.${++tempSequence}.tmp`;
}
/**
 * Atomically write JSON to `filePath` via a temp file + rename. Prevents
 * partial/corrupt reads if the process crashes or another reader/writer lands
 * mid-write. Retries the rename on EPERM/EBUSY (transient Windows file locks
 * from OneDrive/antivirus).
 *
 * Safety gate: `assertSerializedJsonIsSafe` validates the payload BEFORE the
 * temp file is created, so a `JSON.stringify` that produces `undefined` (e.g.
 * passing `undefined`) can never be renamed over an existing good file. We
 * refuse the write instead of destroying data.
 */
async function atomicWriteJson(filePath, data) {
    const serialized = JSON.stringify(data, null, 2);
    (0, jsonUtils_1.assertSerializedJsonIsSafe)(serialized, filePath);
    await atomicWriteFile(filePath, serialized);
}
/**
 * Atomically write arbitrary string contents to `filePath` via a temp file +
 * rename, with the same EPERM/EBUSY retry behavior as atomicWriteJson. Use for
 * non-JSON payloads (TOML, comment-preserving JSON) where the caller has already
 * produced the exact bytes to persist. A crash mid-write leaves the original
 * file intact instead of truncating it.
 *
 * Also the write path for line-oriented stores (JSONL history), where the payload
 * is many independent records rather than one document. Callers own validation:
 * unlike `atomicWriteJson` there is no parse-back gate, because the content is not
 * a single parseable value. Never hand this an empty string when the target holds
 * data you care about.
 */
async function atomicWriteFile(filePath, contents, options) {
    const tmp = uniqueTempPath(filePath);
    try {
        await fs.writeFile(tmp, contents, options?.mode !== undefined ? { encoding: 'utf-8', mode: options.mode } : 'utf-8');
        const maxRetries = 3;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            try {
                await fs.rename(tmp, filePath);
                return;
            }
            catch (err) {
                const code = err.code;
                if ((code === 'EPERM' || code === 'EBUSY') && attempt < maxRetries) {
                    await new Promise((resolve) => setTimeout(resolve, 100 * Math.pow(2, attempt)));
                    continue;
                }
                throw err;
            }
        }
    }
    catch (err) {
        // A unique name is never reused, so a temp file left behind by a failed
        // write would sit there forever. Best effort: the original error is the
        // one worth reporting.
        await fs.unlink(tmp).catch(() => { });
        throw err;
    }
}
var keyedWriteQueue_1 = require("../../shared/keyedWriteQueue");
Object.defineProperty(exports, "createKeyedWriteQueue", { enumerable: true, get: function () { return keyedWriteQueue_1.createKeyedWriteQueue; } });
