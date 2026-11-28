"use strict";
/**
 * Transcript parse pool: runs `transcript-parse-tasks.ts` on worker threads so
 * reading session history never blocks the Electron main thread.
 *
 * Why it exists: every stats cache re-reads EVERY live transcript when its
 * derivation version is bumped, and parsing is synchronous `JSON.parse` over
 * files that run to hundreds of MB. On the main thread that is seconds per
 * file during which no IPC call is answered and the window shows Not
 * Responding - with gigabytes of history, the app looks dead. On a worker the
 * main thread only ever sees a small result object.
 *
 * Shape of the pool:
 *  - Workers start lazily, up to `transcriptParsePoolSize()`, and each has at
 *    most ONE task in flight (the work is CPU-bound; a second would only queue
 *    inside the worker and hide the backlog from us).
 *  - A worker idle for `TRANSCRIPT_PARSE_IDLE_SHUTDOWN_MS` is terminated, so a
 *    long-running app does not hold four V8 heaps for a dashboard opened once.
 *  - Workers are `unref`'d: they never keep the process alive at quit.
 *  - A worker that dies fails ONLY its own task, with a plain error the caller
 *    reports; its replacement is spawned on demand. The task is not retried on
 *    the main thread, since a file that killed a worker (out of memory) would
 *    take the main process down with it.
 *
 * Inline fallback: when the compiled worker script is absent (vitest runs the
 * `.ts` sources, where `__dirname` holds no `.js`) or a worker cannot be
 * constructed, tasks run on the calling thread exactly as they did before this
 * pool existed. That keeps every caller on one code path.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TRANSCRIPT_PARSE_IDLE_SHUTDOWN_MS = void 0;
exports.transcriptParsePoolSize = transcriptParsePoolSize;
exports.runTranscriptParse = runTranscriptParse;
exports.transcriptParsePoolMode = transcriptParsePoolMode;
exports.resetTranscriptParsePoolForTest = resetTranscriptParsePoolForTest;
const worker_threads_1 = require("worker_threads");
const fs_1 = __importDefault(require("fs"));
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const logger_1 = require("../utils/logger");
const transcript_parse_tasks_1 = require("./transcript-parse-tasks");
const transcript_parse_protocol_1 = require("./transcript-parse-protocol");
const LOG_CONTEXT = '[TranscriptParsePool]';
/**
 * Workers kept at most: one core is left for the main thread, and never more
 * than four, since each holds whole transcripts in memory. Read lazily, on the
 * first spawn, so the inline path never touches `os`.
 */
function transcriptParsePoolSize() {
    const cores = os_1.default.availableParallelism?.() ?? os_1.default.cpus().length;
    return Math.max(1, Math.min(4, cores - 1));
}
/** A worker with nothing to do for this long is terminated. */
exports.TRANSCRIPT_PARSE_IDLE_SHUTDOWN_MS = 30000;
const DEFAULT_WORKER_SCRIPT = path_1.default.join(__dirname, 'transcript-parse-worker.js');
let workerScript = DEFAULT_WORKER_SCRIPT;
let mode = 'unresolved';
let nextId = 1;
const queue = [];
const workers = [];
/** Parse one transcript off the main thread (or inline, see the module note). */
function runTranscriptParse(task) {
    if (resolveMode() === 'inline')
        return (0, transcript_parse_tasks_1.runTranscriptParseTask)(task);
    return new Promise((resolve, reject) => {
        queue.push({
            id: nextId++,
            task,
            resolve: resolve,
            reject,
        });
        pump();
    });
}
/** Whether tasks currently run on worker threads. For diagnostics and tests. */
function transcriptParsePoolMode() {
    return resolveMode();
}
function resolveMode() {
    if (mode === 'unresolved') {
        mode = fs_1.default.existsSync(workerScript) ? 'worker' : 'inline';
        if (mode === 'inline') {
            logger_1.logger.debug(`Worker script not found, parsing inline: ${workerScript}`, LOG_CONTEXT);
        }
    }
    return mode;
}
function pump() {
    while (queue.length > 0) {
        const target = workers.find((w) => w.inFlight === null) ?? spawnWorker();
        if (!target)
            return;
        dispatch(target, queue.shift());
    }
}
function dispatch(pooled, pending) {
    if (pooled.idleTimer) {
        clearTimeout(pooled.idleTimer);
        pooled.idleTimer = null;
    }
    pooled.inFlight = pending;
    const request = { id: pending.id, task: pending.task };
    pooled.worker.postMessage(request);
}
function spawnWorker() {
    if (mode !== 'worker' || workers.length >= transcriptParsePoolSize())
        return null;
    let worker;
    try {
        worker = new worker_threads_1.Worker(workerScript);
    }
    catch (error) {
        // Construction failing is a property of this build or platform, not of
        // one file, so stop trying and run everything inline from here on.
        logger_1.logger.warn('Could not start a transcript parse worker; parsing inline', LOG_CONTEXT, {
            error: String(error),
        });
        mode = 'inline';
        drainInline();
        return null;
    }
    worker.unref();
    const pooled = { worker, inFlight: null, idleTimer: null };
    workers.push(pooled);
    worker.on('message', (response) => {
        const pending = pooled.inFlight;
        if (!pending || pending.id !== response.id)
            return;
        pooled.inFlight = null;
        if (response.ok)
            pending.resolve(response.result);
        else
            pending.reject((0, transcript_parse_protocol_1.rehydrateParseError)(response.error));
        armIdleShutdown(pooled);
        pump();
    });
    const retire = (reason) => {
        const index = workers.indexOf(pooled);
        if (index === -1)
            return;
        workers.splice(index, 1);
        if (pooled.idleTimer)
            clearTimeout(pooled.idleTimer);
        const pending = pooled.inFlight;
        pooled.inFlight = null;
        pending?.reject(reason);
        pump();
    };
    worker.on('error', (error) => retire(error instanceof Error ? error : new Error(String(error))));
    worker.on('exit', (code) => {
        retire(new Error(`Transcript parse worker exited with code ${code}`));
    });
    return pooled;
}
function armIdleShutdown(pooled) {
    if (pooled.idleTimer)
        clearTimeout(pooled.idleTimer);
    pooled.idleTimer = setTimeout(() => {
        pooled.idleTimer = null;
        if (pooled.inFlight === null)
            void pooled.worker.terminate();
    }, exports.TRANSCRIPT_PARSE_IDLE_SHUTDOWN_MS);
    pooled.idleTimer.unref?.();
}
function drainInline() {
    while (queue.length > 0) {
        const pending = queue.shift();
        (0, transcript_parse_tasks_1.runTranscriptParseTask)(pending.task).then(pending.resolve, pending.reject);
    }
}
/** Test seam: point the pool at another worker script and forget all state. */
async function resetTranscriptParsePoolForTest(scriptPath) {
    queue.length = 0;
    const live = workers.splice(0, workers.length);
    await Promise.all(live.map((pooled) => {
        if (pooled.idleTimer)
            clearTimeout(pooled.idleTimer);
        return pooled.worker.terminate();
    }));
    workerScript = scriptPath ?? DEFAULT_WORKER_SCRIPT;
    mode = 'unresolved';
    nextId = 1;
}
