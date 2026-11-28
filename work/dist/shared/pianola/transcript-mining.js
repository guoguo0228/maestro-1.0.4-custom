"use strict";
/**
 * Pianola - transcript mining (PURE, runtime-agnostic).
 *
 * Reads the user's installed-CLI native transcripts and extracts a labeled
 * "decision corpus": every moment an agent stopped and waited on the user,
 * paired with how the user actually replied. This is the raw material Pianola
 * learns from to decide the way the user does (see v3 in the plan).
 *
 * This module is pure: line parsing, pairing, polarity, and aggregation. All
 * filesystem walking lives in the CLI command (`pianola learn`) so this stays
 * unit-testable with string fixtures and reusable across runtimes.
 *
 * Parsing reuses the existing pure brain: enrichWithAwaitingInput + classifyMessages.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.flattenContent = flattenContent;
exports.parseClaudeTranscriptLine = parseClaudeTranscriptLine;
exports.parseCodexTranscriptLine = parseCodexTranscriptLine;
exports.parseCodexCwd = parseCodexCwd;
exports.parseClaudeCwd = parseClaudeCwd;
exports.replyPolarity = replyPolarity;
exports.extractDecisionPairs = extractDecisionPairs;
exports.aggregateDecisionPairs = aggregateDecisionPairs;
const pianola_classifier_1 = require("./pianola-classifier");
const pianola_awaiting_detector_1 = require("./pianola-awaiting-detector");
/** Max characters kept for ask/reply excerpts in the corpus. */
const EXCERPT_LIMIT = 400;
/** How many messages of context to classify ending at the awaiting turn. */
const CLASSIFY_WINDOW = 5;
/**
 * Max bytes for a single JSONL transcript line we will parse. A pathologically
 * large line (e.g. a multi-megabyte tool dump serialized onto one line) is
 * skipped before any parse/regex-heavy classification runs, bounding CPU and
 * memory regardless of how hostile a local transcript is. We compare UTF-16
 * code-unit length, a lower bound on UTF-8 byte length, so a line over this many
 * code units is always over the byte cap and safe to drop.
 */
const MAX_MINED_LINE_BYTES = 256 * 1024;
/** Max chars of flattened message content handed to the classifier. */
const MAX_FLATTENED_MESSAGE_CHARS = 100000;
/** Cap flattened content so one huge message cannot dominate classification. */
function capFlattened(text) {
    return text.length > MAX_FLATTENED_MESSAGE_CHARS
        ? text.slice(0, MAX_FLATTENED_MESSAGE_CHARS)
        : text;
}
function truncate(text, limit = EXCERPT_LIMIT) {
    const trimmed = text.trim();
    if (trimmed.length <= limit)
        return trimmed;
    return `${trimmed.slice(0, limit)}...`;
}
/**
 * Flatten a transcript message's `content` into plain text. Content may be a
 * bare string (typed user text) or an array of blocks (Claude/Codex). Only text
 * is kept: tool-use and tool-result blocks contribute nothing, so a "user" turn
 * that is purely a tool result flattens to empty and is dropped as non-human.
 */
function flattenContent(content) {
    if (typeof content === 'string')
        return capFlattened(content);
    if (!Array.isArray(content))
        return '';
    const parts = [];
    for (const block of content) {
        if (typeof block === 'string') {
            parts.push(block);
            continue;
        }
        if (block && typeof block === 'object') {
            const text = block.text;
            if (typeof text === 'string' && text.length > 0)
                parts.push(text);
        }
    }
    return capFlattened(parts.join('\n').trim());
}
function safeParse(line) {
    // Skip pathologically large lines before any parse/regex work touches them.
    if (line.length > MAX_MINED_LINE_BYTES)
        return null;
    const trimmed = line.trim();
    if (!trimmed)
        return null;
    try {
        const parsed = JSON.parse(trimmed);
        return parsed && typeof parsed === 'object' ? parsed : null;
    }
    catch {
        return null;
    }
}
function asRole(value) {
    return value === 'user' || value === 'assistant' ? value : null;
}
/**
 * Parse one Claude Code transcript line into a normalized message, or null for
 * lines that are not a human/assistant conversation turn (headers, hook output,
 * sidechains, tool-result-only user turns).
 */
function parseClaudeTranscriptLine(line) {
    const obj = safeParse(line);
    if (!obj)
        return null;
    // Sub-agent sidechains are not the main conversation the user steered.
    if (obj.isSidechain === true)
        return null;
    const message = obj.message;
    if (!message || typeof message !== 'object')
        return null;
    const role = asRole(message.role);
    if (!role)
        return null;
    const content = flattenContent(message.content);
    // A user turn with no text is a tool-result echo, not a human reply.
    if (content.length === 0)
        return null;
    return {
        id: typeof obj.uuid === 'string' ? obj.uuid : `${role}-${String(obj.timestamp ?? '')}`,
        role,
        source: role,
        content,
        timestamp: typeof obj.timestamp === 'string' ? obj.timestamp : '',
    };
}
/**
 * Parse one Codex transcript line into a normalized message, or null for any
 * line that is not a conversation message (session_meta, turn metadata, custom
 * title, tool calls/outputs). Codex messages are `type: 'response_item'` with a
 * `payload` of `{ type: 'message', role, content: [{ type, text }] }`.
 */
function parseCodexTranscriptLine(line) {
    const obj = safeParse(line);
    if (!obj)
        return null;
    if (obj.type !== 'response_item')
        return null;
    const payload = obj.payload;
    if (!payload || typeof payload !== 'object' || payload.type !== 'message')
        return null;
    const role = asRole(payload.role);
    if (!role)
        return null;
    const content = flattenContent(payload.content);
    if (content.length === 0)
        return null;
    return {
        id: typeof obj.id === 'string' ? obj.id : `${role}-${String(obj.timestamp ?? '')}`,
        role,
        source: role,
        content,
        timestamp: typeof obj.timestamp === 'string' ? obj.timestamp : '',
    };
}
/** Read the originating project path (cwd) from a Codex session_meta line. */
function parseCodexCwd(line) {
    const obj = safeParse(line);
    if (!obj || obj.type !== 'session_meta')
        return undefined;
    const payload = obj.payload;
    return payload && typeof payload.cwd === 'string' ? payload.cwd : undefined;
}
/** Read the originating project path (cwd) from a Claude transcript line. */
function parseClaudeCwd(line) {
    const obj = safeParse(line);
    if (!obj)
        return undefined;
    return typeof obj.cwd === 'string' ? obj.cwd : undefined;
}
const AFFIRMATIVE_RE = /^(y|ye|yes|yep|yeah|yup|sure|ok|okay|k|go ahead|go for it|proceed|approve|approved|do it|sounds good|lgtm|looks good|confirm|confirmed|continue|please do|👍|✅)\b/i;
const NEGATIVE_RE = /^(n|no|nope|nah|don'?t|do not|stop|cancel|abort|reject|rejected|hold on|wait|never|skip|leave it|undo|revert)\b/i;
/** Coarse polarity of a user reply, used only as a hint for hard-rule mining. */
function replyPolarity(reply) {
    const head = reply.trim().slice(0, 40);
    if (!head)
        return 'other';
    if (AFFIRMATIVE_RE.test(head))
        return 'affirmative';
    if (NEGATIVE_RE.test(head))
        return 'negative';
    return 'other';
}
/**
 * Extract decision pairs from one transcript's normalized messages. For each
 * assistant turn followed by a user reply, classify a short window ending at
 * that turn; if it reads as a real ask (kind !== 'none'), pair it with the reply.
 *
 * The trigger is the classifier itself, not the strict structured awaiting-input
 * detector. classifyMessages uses the structured signal when present and falls
 * back to heuristics (question phrases, choice markers, trailing '?'), so this
 * captures prose-style asks the structured detector misses. That is the right
 * recall for mining: the LLM filters false positives downstream in Phase 2, and
 * the live watcher is untouched (it keeps its own conservative gating).
 */
function extractDecisionPairs(messages, meta) {
    const enriched = (0, pianola_awaiting_detector_1.enrichWithAwaitingInput)(messages);
    const pairs = [];
    for (let i = 0; i < enriched.length; i++) {
        const turn = enriched[i];
        if (turn.role !== 'assistant')
            continue;
        // Find the user's reply: the next non-empty user turn after the ask.
        let reply;
        for (let j = i + 1; j < enriched.length; j++) {
            if (enriched[j].role === 'user') {
                reply = enriched[j];
                break;
            }
        }
        if (!reply)
            continue;
        const window = enriched.slice(Math.max(0, i - (CLASSIFY_WINDOW - 1)), i + 1);
        const classification = (0, pianola_classifier_1.classifyMessages)(window);
        if (classification.kind === 'none')
            continue;
        pairs.push({
            agent: meta.agent,
            sessionId: meta.sessionId,
            projectPath: meta.projectPath,
            classification,
            ask: truncate(turn.content),
            reply: truncate(reply.content),
            polarity: replyPolarity(reply.content),
            askedAt: turn.timestamp,
            repliedAt: reply.timestamp,
        });
    }
    return pairs;
}
function emptyPolarityCounts() {
    return { affirmative: 0, negative: 0, other: 0 };
}
/** Roll a set of decision pairs up into risk counts and a risk x polarity cross-tab. */
function aggregateDecisionPairs(pairs) {
    const byRisk = {};
    const byPolarity = emptyPolarityCounts();
    const byRiskPolarity = {};
    for (const pair of pairs) {
        const risk = pair.classification.risk;
        byRisk[risk] = (byRisk[risk] ?? 0) + 1;
        byPolarity[pair.polarity] += 1;
        if (!byRiskPolarity[risk])
            byRiskPolarity[risk] = emptyPolarityCounts();
        byRiskPolarity[risk][pair.polarity] += 1;
    }
    return { total: pairs.length, byRisk, byPolarity, byRiskPolarity };
}
