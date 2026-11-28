"use strict";
/**
 * Transcript parse tasks: read one session transcript from disk and derive the
 * numbers a stats cache stores for it.
 *
 * These are the bodies the worker pool runs (`transcript-parse-pool.ts`). They
 * live in their own module, apart from the IPC handlers and storage classes
 * that used to inline them, for one reason: a worker thread has no `electron`,
 * so nothing reachable from here may import it. Keep it that way - `import
 * type` is fine, a value import of anything that touches `electron`, the
 * logger, or Sentry breaks the worker at load.
 *
 * Each task READS ITS OWN FILE rather than being handed the content, and reads
 * it as a STREAM, one line at a time. A transcript can run to hundreds of MB.
 * Reading one whole held it as one string (two bytes a character once it has
 * any non-Latin-1 text), then a second copy as the line array. A worker thread
 * that cannot fit one allocation does not just stop: V8's out-of-memory handler
 * aborts the whole process, so a single large transcript took the app down
 * (MAESTRO-183, MAESTRO-184, MAESTRO-186). Every result is therefore a FOLD fed
 * line by line; the cost is bounded by the longest line, not by the file.
 * Errors propagate to the caller unchanged in kind (see the pool's rehydration),
 * so the `RangeError` / unreadable-file carve-outs at each call site still apply.
 *
 * `parseClaudeSessionInfo` keeps a content form for transcripts already in hand
 * (an SSH read). It runs the SAME fold, so the two paths cannot disagree.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.runTranscriptParseTask = runTranscriptParseTask;
exports.extractClaudeTextFromContent = extractClaudeTextFromContent;
exports.parseClaudeSessionInfo = parseClaudeSessionInfo;
const constants_1 = require("../constants");
const jsonl_stream_1 = require("../utils/jsonl-stream");
const claudeSessionUsage_1 = require("../../shared/claudeSessionUsage");
const codexTokenUsage_1 = require("../../shared/codexTokenUsage");
const claudeTranscriptMessages_1 = require("../../shared/claudeTranscriptMessages");
const modelPricing_1 = require("../../shared/modelPricing");
const modelUsage_1 = require("../../shared/modelUsage");
const tokenSpeed_1 = require("../../shared/tokenSpeed");
/** Run one task in the current thread. The worker calls this; so does the inline fallback. */
async function runTranscriptParseTask(task) {
    switch (task.kind) {
        case 'claude-usage-stats':
            return (await foldClaudeSessionFiles(task.filePath, claudeUsageStatsFold(task.sizeBytes)));
        case 'codex-usage-stats': {
            const fold = codexUsageStatsFold(task.sizeBytes);
            await (0, jsonl_stream_1.forEachJsonlLine)(task.filePath, fold.line);
            return fold.finish();
        }
        case 'claude-project-stats':
            return (await foldClaudeSessionFiles(task.filePath, claudeProjectStatsFold(task.sizeBytes)));
        case 'claude-session-info':
            return (await foldClaudeSessionFiles(task.filePath, claudeSessionInfoFold(task.sessionId, task.projectPath, {
                size: task.sizeBytes,
                mtimeMs: task.mtimeMs,
            })));
    }
}
/** Stream a session file and its subagent files through a fold. */
async function foldClaudeSessionFiles(sessionFilePath, fold) {
    await (0, jsonl_stream_1.forEachJsonlLine)(sessionFilePath, fold.parentLine);
    for (const subagentPath of await (0, claudeSessionUsage_1.listClaudeSubagentTranscriptPaths)(sessionFilePath)) {
        fold.beginSubagent();
        try {
            await (0, jsonl_stream_1.forEachJsonlLine)(subagentPath, fold.subagentLine);
        }
        catch (error) {
            // A subagent file that vanished between the listing and the read is
            // not an error, matching `iterateClaudeSubagentTranscripts`.
            if (!(0, claudeSessionUsage_1.isAbsentTranscriptError)(error))
                throw error;
        }
    }
    return fold.finish();
}
/** Run a fold over transcripts already in hand. Blank lines are skipped, as a stream skips them. */
function foldClaudeSessionContents(fold, parentContent, subagentContents) {
    for (const line of parentContent.split('\n'))
        if (line.trim())
            fold.parentLine(line);
    for (const content of subagentContents) {
        fold.beginSubagent();
        for (const line of content.split('\n'))
            if (line.trim())
                fold.subagentLine(line);
    }
    return fold.finish();
}
/**
 * Usage totals for one Claude transcript. Usage and cost include the session's
 * subagent transcripts; the message count is the session's own conversation.
 */
function claudeUsageStatsFold(sizeBytes) {
    const messages = (0, claudeTranscriptMessages_1.createClaudeMessageCounter)();
    const usage = (0, modelPricing_1.createClaudeUsageAccumulator)();
    return {
        parentLine(line) {
            messages.addLine(line);
            usage.addLine(line);
        },
        beginSubagent() { },
        subagentLine: usage.addLine,
        finish() {
            const { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, costUsd } = usage.finish();
            return {
                messages: messages.count(),
                inputTokens,
                outputTokens,
                cacheReadTokens,
                cacheCreationTokens,
                cachedInputTokens: 0,
                sizeBytes,
                costUsd,
            };
        },
    };
}
/** Usage totals for one Codex transcript, fed one line at a time. */
function codexUsageStatsFold(sizeBytes) {
    let messageCount = 0;
    const tokenCounts = new codexTokenUsage_1.CodexTokenCounts();
    return {
        line(line) {
            try {
                const entry = JSON.parse(line);
                // Count messages from response_item entries
                if (entry.type === 'response_item' && entry.payload?.type === 'message') {
                    const role = entry.payload.role;
                    if (role === 'user' || role === 'assistant') {
                        messageCount++;
                    }
                }
                // Extract token usage from event_msg with token_count payload.
                // `total_token_usage` is cumulative, so it must never be summed - see
                // CodexTokenCounts.
                if (entry.type === 'event_msg' && entry.payload?.type === 'token_count') {
                    tokenCounts.addTokenCountEvent(entry.payload.info);
                }
            }
            catch {
                // Skip malformed lines
            }
        },
        finish() {
            return {
                messages: messageCount,
                inputTokens: tokenCounts.inputTokens,
                outputTokens: tokenCounts.outputTokens,
                cacheReadTokens: 0,
                cacheCreationTokens: 0,
                cachedInputTokens: tokenCounts.cachedTokens,
                sizeBytes,
            };
        },
    };
}
/** Per-project stats for one Claude transcript (the Agent Sessions browser totals). */
function claudeProjectStatsFold(sizeBytes) {
    const messages = (0, claudeTranscriptMessages_1.createClaudeMessageCounter)();
    // Per-model token + cost extraction (a session may mix models).
    const usage = (0, modelPricing_1.createClaudeUsageAccumulator)();
    let parentLines = 0;
    let oldestTimestamp = null;
    return {
        parentLine(line) {
            messages.addLine(line);
            usage.addLine(line);
            if (oldestTimestamp === null &&
                parentLines++ < constants_1.CLAUDE_SESSION_PARSE_LIMITS.OLDEST_TIMESTAMP_SCAN_LINES) {
                oldestTimestamp = readTimestamp(line);
            }
        },
        beginSubagent() { },
        subagentLine: usage.addLine,
        finish() {
            const { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, costUsd } = usage.finish();
            return {
                messages: messages.count(),
                costUsd,
                sizeBytes,
                tokens: inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens,
                tokenSplit: { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens },
                oldestTimestamp,
            };
        },
    };
}
/** A line's `timestamp`, or null when it has none or is not JSON. */
function readTimestamp(line) {
    try {
        const entry = JSON.parse(line);
        return entry.timestamp || null;
    }
    catch {
        return null; // Skip malformed lines
    }
}
/**
 * Extract semantic text from a Claude message's content.
 * Skips images, tool_use, and tool_result - only returns actual text content.
 */
function extractClaudeTextFromContent(content) {
    if (typeof content === 'string') {
        return content;
    }
    if (Array.isArray(content)) {
        const textParts = content
            .filter((part) => part.type === 'text')
            .map((part) => part.text || '')
            .filter((text) => text.trim());
        return textParts.join(' ');
    }
    return '';
}
/**
 * Session-list metadata for one Claude transcript (preview, usage, cost,
 * duration, token speed), from content already in hand. Throws on a transcript
 * it cannot make sense of; the storage layer decides how that is reported. A
 * local file goes through the worker pool, which streams the same fold.
 */
function parseClaudeSessionInfo(content, sessionId, projectPath, stats, subagentContents = []) {
    return foldClaudeSessionContents(claudeSessionInfoFold(sessionId, projectPath, stats), content, subagentContents);
}
function claudeSessionInfoFold(sessionId, projectPath, stats) {
    const messages = (0, claudeTranscriptMessages_1.createClaudeMessageCounter)();
    // Per-model token + cost extraction (a session may mix models).
    const usage = (0, modelPricing_1.createClaudeUsageAccumulator)();
    // Timed per transcript: a subagent's first call must not be timed from the
    // parent's last line, so each transcript gets its own sampler.
    const speed = new tokenSpeed_1.TokenSpeedBucketer();
    let sampler = (0, tokenSpeed_1.createClaudeSpeedSampler)((sample) => speed.add(sample));
    let parentLines = 0;
    let firstAssistantMessage = '';
    let firstUserMessage = '';
    let firstUserTimestamp;
    // The session's last few lines, for its end time. A ring of raw lines: only
    // the tail is ever parsed, so a long transcript is not parsed twice.
    const tail = [];
    return {
        parentLine(line) {
            messages.addLine(line);
            usage.addLine(line);
            sampler.addLine(line);
            // Extract first meaningful message content. Prefer the first assistant
            // response as preview (more meaningful than system context); fall back
            // to the first user message if no assistant response exists.
            if (!firstAssistantMessage &&
                parentLines < constants_1.CLAUDE_SESSION_PARSE_LIMITS.FIRST_MESSAGE_SCAN_LINES) {
                try {
                    const entry = JSON.parse(line);
                    // Capture first user message as fallback
                    if (!firstUserMessage && entry.type === 'user' && entry.message?.content) {
                        const textContent = extractClaudeTextFromContent(entry.message.content);
                        if (textContent.trim()) {
                            firstUserMessage = textContent;
                            firstUserTimestamp = entry.timestamp;
                        }
                    }
                    // Capture first assistant message as preferred preview
                    if (entry.type === 'assistant' && entry.message?.content) {
                        const textContent = extractClaudeTextFromContent(entry.message.content);
                        if (textContent.trim())
                            firstAssistantMessage = textContent;
                    }
                }
                catch {
                    // Skip malformed lines
                }
            }
            parentLines++;
            tail.push(line);
            if (tail.length > constants_1.CLAUDE_SESSION_PARSE_LIMITS.LAST_TIMESTAMP_SCAN_LINES)
                tail.shift();
        },
        beginSubagent() {
            sampler.finish();
            sampler = (0, tokenSpeed_1.createClaudeSpeedSampler)((sample) => speed.add(sample));
        },
        subagentLine(line) {
            usage.addLine(line);
            sampler.addLine(line);
        },
        finish() {
            sampler.finish();
            const timestamp = firstUserTimestamp || new Date(stats.mtimeMs).toISOString();
            // Use assistant response as preview if available, otherwise fall back to user message
            const previewMessage = firstAssistantMessage || firstUserMessage;
            // Extract last timestamp for duration
            let lastTimestamp = timestamp;
            for (let i = tail.length - 1; i >= 0; i--) {
                const found = readTimestamp(tail[i]);
                if (found) {
                    lastTimestamp = found;
                    break;
                }
            }
            const startTime = new Date(timestamp).getTime();
            const endTime = new Date(lastTimestamp).getTime();
            const durationSeconds = Math.max(0, Math.floor((endTime - startTime) / 1000));
            const { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, costUsd, byModel } = usage.finish();
            return {
                sessionId,
                projectPath,
                timestamp,
                modifiedAt: new Date(stats.mtimeMs).toISOString(),
                firstMessage: previewMessage.slice(0, constants_1.CLAUDE_SESSION_PARSE_LIMITS.FIRST_MESSAGE_PREVIEW_LENGTH),
                messageCount: messages.count(),
                sizeBytes: stats.size,
                costUsd,
                inputTokens,
                outputTokens,
                cacheReadTokens,
                cacheCreationTokens,
                byModel: (0, modelUsage_1.claudeModelUsage)(byModel),
                speed: speed.result(),
                durationSeconds,
            };
        },
    };
}
