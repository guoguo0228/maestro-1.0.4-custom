"use strict";
// src/main/opencode-server/event-translator.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpencodeEventTranslator = void 0;
const EMPTY = { lines: [], idle: false, errored: false };
/**
 * Translate a single OpenCode server session's SSE events into CLI JSONL lines.
 *
 * One instance per spawned prompt. Construct it with the OpenCode session id so
 * events belonging to other sessions/projects on the shared server are ignored.
 */
class OpencodeEventTranslator {
    constructor(sessionId) {
        this.sessionId = sessionId;
        /** Text part ids already flushed as a completed `text` line (dedup guard). */
        this.emittedTextPartIds = new Set();
        /** Latest cumulative text seen per text part id, for end-of-turn flushing. */
        this.pendingText = new Map();
    }
    /**
     * Feed one SDK event. Returns the JSONL line(s) to forward plus idle/error
     * signals. Events for other sessions return an empty result.
     */
    handle(event) {
        switch (event.type) {
            case 'message.part.updated':
                return this.handlePart(event.properties.part);
            case 'session.idle':
                if (event.properties.sessionID !== this.sessionId)
                    return EMPTY;
                return { lines: this.flushPendingText(), idle: true, errored: false };
            case 'session.error': {
                // Only end this turn on an error explicitly scoped to our session. The
                // SDK marks `session.error.sessionID` optional, and session-less errors
                // (init/provider failures with no owning session) are broadcast to every
                // subscriber on the shared server. Treating those as ours would abort
                // unrelated concurrent turns, so we require an exact id match and drop
                // the rest. (Trade-off: a truly global fatal error won't force-end this
                // turn; it ends on the normal session.idle instead.)
                if (event.properties.sessionID !== this.sessionId)
                    return EMPTY;
                const line = this.buildErrorLine(event.properties.error);
                return { lines: line ? [line] : [], idle: false, errored: true };
            }
            default:
                return EMPTY;
        }
    }
    /** Flush any streamed-but-not-completed text blocks (called on idle). */
    flushPendingText() {
        const lines = [];
        for (const [partId, text] of this.pendingText) {
            if (this.emittedTextPartIds.has(partId))
                continue;
            this.emittedTextPartIds.add(partId);
            lines.push(this.buildTextLine(text));
        }
        this.pendingText.clear();
        return lines;
    }
    handlePart(part) {
        if (part.sessionID !== this.sessionId)
            return EMPTY;
        switch (part.type) {
            case 'step-start':
                return {
                    lines: [this.buildLine('step_start', { type: 'step-start' })],
                    idle: false,
                    errored: false,
                };
            case 'text': {
                // SDK emits `message.part.updated` repeatedly as text streams in, each
                // carrying the cumulative text. The CLI emits one complete `text`
                // message per block. Emit only when the block is complete (time.end set),
                // exactly once; otherwise buffer for an end-of-turn flush.
                const complete = part.time?.end !== undefined;
                if (!complete) {
                    this.pendingText.set(part.id, part.text);
                    return EMPTY;
                }
                if (this.emittedTextPartIds.has(part.id))
                    return EMPTY;
                this.emittedTextPartIds.add(part.id);
                this.pendingText.delete(part.id);
                return { lines: [this.buildTextLine(part.text, part.time)], idle: false, errored: false };
            }
            case 'tool': {
                // The renderer merges running/completed/error updates by callID, so
                // forwarding every non-pending state transition gives live tool status
                // without duplicate log entries. Pending carries no useful detail yet.
                if (part.state.status === 'pending')
                    return EMPTY;
                return {
                    lines: [
                        this.buildLine('tool_use', {
                            type: 'tool',
                            tool: part.tool,
                            callID: part.callID,
                            state: part.state,
                        }),
                    ],
                    idle: false,
                    errored: false,
                };
            }
            case 'step-finish':
                return {
                    lines: [
                        this.buildLine('step_finish', {
                            type: 'step-finish',
                            reason: part.reason,
                            cost: part.cost,
                            tokens: part.tokens,
                        }),
                    ],
                    idle: false,
                    errored: false,
                };
            // reasoning/file/snapshot/patch/agent/retry/compaction/subtask parts have
            // no CLI-JSONL equivalent the existing parser consumes; skip for parity.
            default:
                return EMPTY;
        }
    }
    /** Build a CLI JSONL message line: `{ type, sessionID, part }`. */
    buildLine(type, part) {
        return JSON.stringify({ type, sessionID: this.sessionId, part });
    }
    buildTextLine(text, time) {
        return this.buildLine('text', { type: 'text', text, ...(time ? { time } : {}) });
    }
    /**
     * Build a CLI `error` line. The SDK error objects (`ApiError`, `UnknownError`,
     * `ProviderAuthError`, ...) already expose `{ name, data: { message } }`, which
     * is exactly the shape `OpenCodeOutputParser.detectErrorFromParsed` reads.
     */
    buildErrorLine(error) {
        if (!error) {
            // A session error with no payload still needs to surface as an error so the
            // turn doesn't silently succeed. Emit a minimal recognizable error object.
            return JSON.stringify({
                type: 'error',
                sessionID: this.sessionId,
                error: { name: 'UnknownError', data: { message: 'OpenCode session error' } },
            });
        }
        return JSON.stringify({ type: 'error', sessionID: this.sessionId, error });
    }
}
exports.OpencodeEventTranslator = OpencodeEventTranslator;
