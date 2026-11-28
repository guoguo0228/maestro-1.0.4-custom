"use strict";
/**
 * Worker thread entry for the transcript parse pool. Runs one task at a time;
 * the pool never sends a second request before the first is answered.
 *
 * Nothing here, or reachable from here, may import `electron` - see the note at
 * the top of `transcript-parse-tasks.ts`.
 */
Object.defineProperty(exports, "__esModule", { value: true });
const worker_threads_1 = require("worker_threads");
const transcript_parse_tasks_1 = require("./transcript-parse-tasks");
const transcript_parse_protocol_1 = require("./transcript-parse-protocol");
const port = worker_threads_1.parentPort;
if (!port) {
    throw new Error('transcript-parse-worker must be started as a worker thread');
}
port.on('message', (request) => {
    (0, transcript_parse_tasks_1.runTranscriptParseTask)(request.task).then((result) => {
        const response = { id: request.id, ok: true, result };
        port.postMessage(response);
    }, (error) => {
        const response = {
            id: request.id,
            ok: false,
            error: (0, transcript_parse_protocol_1.serializeParseError)(error),
        };
        port.postMessage(response);
    });
});
