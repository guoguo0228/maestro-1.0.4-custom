"use strict";
/**
 * @file crossAgentContext.ts
 * @description Pure heuristics for cross-agent @mentions (Phase 02).
 *
 * Decides *how much* of a source agent's transcript to forward to a target
 * agent. The default is the entire transcript; natural-language hints in the
 * user's message ("the last 5 messages", "this thread", "pull them in on this")
 * narrow the slice.
 *
 * Every export here is a pure function - no IO, no logger, no globals - so it
 * can be unit-tested in isolation and reused from any process.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CONSULT_SUMMARY_MAX_LENGTH = exports.CONSULT_SUBJECT_MAX_LENGTH = exports.DEFAULT_RECENT_TURNS = void 0;
exports.parseAgentMentions = parseAgentMentions;
exports.messageStartsWithAgentMention = messageStartsWithAgentMention;
exports.deriveConsultSubject = deriveConsultSubject;
exports.inferMentionTiming = inferMentionTiming;
exports.inferContextStrategy = inferContextStrategy;
exports.selectContextWindow = selectContextWindow;
const mentionPatterns_1 = require("./mentionPatterns");
const formatters_1 = require("./formatters");
// ============================================================================
// CONSTANTS
// ============================================================================
/** Default window for soft "recent" hints that don't name an explicit count. */
exports.DEFAULT_RECENT_TURNS = 5;
// ============================================================================
// MENTION PARSING
// ============================================================================
/**
 * Scan a raw message for `@name` agent/group mentions.
 *
 * Delegates the actual scanning + classification to {@link scanMentionSpans}
 * (shared/mentionPatterns), so the dispatch scanner, the `@` picker, and the
 * chip overlay all key off one definition.
 *
 * Rules (all enforced by the shared scanner):
 * - A bare-word body (`@review-bot`, `@Codex`) is an agent candidate, returned
 *   in input order with slice bounds. Case is preserved to match
 *   `normalizeMentionName` output; downstream matching folds to lowercase.
 * - Path-like bodies (`@src/x`, `@notes.md`) are files, not agents, and skipped -
 *   UNLESS the body names a known agent/group (see `knownMentionNames`), so an
 *   agent named with a dot or slash (`@RunMaestro.ai`) is still an agent mention.
 * - Mid-word (`foo@bar`) and `@`-run (`@@x`) candidates are skipped.
 *
 * @param knownMentionNames - lowercased set of mentionable agent/group names.
 *   Pass it so a file-shaped agent name resolves; omit it for pure-shape parsing.
 *   Whether a candidate resolves to a real agent is still decided by the send-path
 *   resolver, so an unknown `@word` here simply resolves to no target.
 */
function parseAgentMentions(input, knownMentionNames) {
    if (!input)
        return [];
    const mentions = [];
    for (const span of (0, mentionPatterns_1.scanMentionSpans)(input, knownMentionNames)) {
        // Files and non-bare-word bodies are not agent mentions.
        if (span.isFile || !span.isName)
            continue;
        mentions.push({
            token: span.value,
            mentionName: span.body,
            startIndex: span.start,
            endIndex: span.end,
        });
    }
    return mentions;
}
/**
 * True when the message LEADS with an agent/group mention - i.e. the first
 * non-whitespace token is a bare `@name` (not an `@path/file` mention).
 *
 * This is the gate for "route to remote agents only": a message that starts
 * with `@Backend ...` is addressed at the mentioned agent(s), so the source
 * agent should NOT also answer it. A message where the `@mention` appears later
 * (`hey @Backend, thoughts?`) still goes to the source agent too, and a leading
 * FILE mention (`@src/app.ts explain this`) is a question for the source agent
 * about that file, so it does not suppress the local send.
 *
 * Shape-only: whether the leading name resolves to a real agent is decided by
 * the caller (it pairs this with a non-empty resolved-target list). Pass
 * `knownMentionNames` so a leading file-shaped agent name (`@RunMaestro.ai fix
 * this`) is recognized as a leading agent mention and suppresses the local send.
 */
function messageStartsWithAgentMention(message, knownMentionNames) {
    if (!message)
        return false;
    // Offset of the first non-whitespace character.
    const leadingOffset = message.length - message.trimStart().length;
    const [first] = (0, mentionPatterns_1.scanMentionSpans)(message, knownMentionNames);
    return !!first && first.start === leadingOffset && first.isName && !first.isFile;
}
/**
 * Remove every `@mention` token from a message, leaving the surrounding text
 * (and any incidental whitespace) intact. Used so context-hint matching runs
 * against the user's prose, not the mention tokens.
 */
function stripMentions(message) {
    const mentions = parseAgentMentions(message);
    if (mentions.length === 0)
        return message;
    let result = '';
    let cursor = 0;
    for (const mention of mentions) {
        result += message.slice(cursor, mention.startIndex);
        cursor = mention.endIndex;
    }
    result += message.slice(cursor);
    return result;
}
/**
 * Longest consult subject used as a LABEL: the History attribution pill, which
 * is also the tab name a resume restores. Labels stay short.
 */
exports.CONSULT_SUBJECT_MAX_LENGTH = 60;
/**
 * Longest consult subject carried into the History summary line. That line is
 * clamped to three lines by CSS, so the data cap only bounds storage; cutting
 * it at the label length clipped the line with room to spare.
 */
exports.CONSULT_SUMMARY_MAX_LENGTH = 400;
/**
 * Derive a human-readable subject line from the user's consult message, for
 * the target's History entry + its consult attribution pill. Strips the
 * `@mention` tokens (so "@rc which branch?" becomes "which branch?"), collapses
 * whitespace, and truncates to `maxLen` at a word boundary with an ellipsis.
 * Returns '' when the message carries no prose beyond the mention - callers
 * fall back to the source agent's name so the entry is never left blank.
 */
function deriveConsultSubject(userPrompt, maxLen = exports.CONSULT_SUBJECT_MAX_LENGTH) {
    const subject = stripMentions(userPrompt).replace(/\s+/g, ' ').trim();
    if (!subject)
        return '';
    return (0, formatters_1.truncateAtWordBoundary)(subject, maxLen);
}
/** Where a clause ends, for scoping the words around one mention. */
const CLAUSE_BREAK = /[.!?\n;]/;
/** Words that say a step comes after another one. */
const SEQUENCE_CUE = /\b(?:then|afterwards?|after (?:that|this|you(?:'re| are)? (?:done|finished)|you finish)|once (?:you(?:'re| are)|that(?:'s| is)|it(?:'s| is)) (?:done|finished)|when (?:you(?:'re| are)) (?:done|finished)|finally|at the end)\b/;
/** Phrases naming the source agent's OUTPUT as the thing to pass on. */
const RESULTS_CUE = /\b(?:what(?:ever)? (?:you|we) (?:find|found|learn|learned|learnt|discover|discovered|come up with|figure out|figured out|conclude|get|got)|the results?|(?:your|our|the) (?:findings|results|answer|summary|conclusions?|outcome|output|report)|what comes? back)\b/;
/**
 * A relay verb right before the mention, with its destination preposition:
 * "feed whatever we learn over to @X", "hand it off to @X". These verbs mean
 * "pass the result on" by themselves, so no other cue is needed.
 */
const STRONG_RELAY_BEFORE = /\b(?:feed|forward|relay|pass|hand|report|funnel|pipe|route)\b[^.!?\n;]{0,80}?\b(?:to|over to|along to|on to|off to|back to)\s*$/;
/**
 * Weaker relay verbs ("send it to @X", "share this with @X") also describe
 * handing over WORK, so they mean a hand-off only beside a results or
 * sequence cue somewhere in the message.
 */
const WEAK_RELAY_BEFORE = /\b(?:send|give|share|post|ship|deliver|email|message|dm)\b[^.!?\n;]{0,80}?\b(?:to|with|over to|along to|on to)\s*$/;
/** "let @X know", "keep @X posted", "loop @X in on what you find". */
const NOTIFY_BEFORE = /\b(?:let|keep|tell|notify|brief|update|inform|loop|ping)\s*$/;
const NOTIFY_AFTER = /^\s*(?:know\b|posted\b|updated\b|in the loop\b|informed\b|in on\b|on (?:what|the results?|your findings)\b|what (?:you|we)\b|about (?:it|this|that|the results?|what)\b)/;
/** "check with @X first", "ask @X before you start". */
const FIRST_AFTER = /^\W{0,3}(?:first\b|before (?:you|we|answering|starting|doing|replying|responding|writing|touching)\b)/;
/** "first ask @X, then ...". */
const FIRST_BEFORE = /\bfirst,?\s+(?:ask|check with|consult|run (?:it|this) by|get|see what|find out what)\s*$/;
/** "based on what @X says". */
const DEPENDS_BEFORE = /\b(?:based on|according to|depending on|guided by)(?: what)?\s*$/;
/** "once @X replies", "wait for @X". */
const AWAIT_BEFORE = /\b(?:wait for|wait on|after|once|when)\s*$/;
const AWAIT_AFTER = /^\W{0,3}(?:replies|answers|responds|weighs in|gets back|has answered|has replied|says|is done|comes back)\b/;
/** "ask @X about the schema, then write the migration". */
const CONSULT_VERB_BEFORE = /\b(?:ask|check with|consult|run (?:it|this) by|get|see what|find out what|hear what|confirm with)\s*$/;
/** The timing one mention asks for, judged from its own clause. */
function mentionTimingAt(lower, mention) {
    const clauseStart = lastIndexOfPattern(lower.slice(0, mention.startIndex), CLAUSE_BREAK) + 1;
    const afterSlice = lower.slice(mention.endIndex);
    const nextBreak = afterSlice.search(CLAUSE_BREAK);
    const before = lower.slice(clauseStart, mention.startIndex);
    const after = nextBreak < 0 ? afterSlice : afterSlice.slice(0, nextBreak);
    // The rest of the SENTENCE after the mention, so "ask @X about it, then
    // write the code" sees its `then` across the comma.
    const sentenceRest = afterSlice.split(/[.!?\n]/, 1)[0] ?? '';
    // Consult-first: the mentioned agent's answer is an INPUT to this turn.
    if (FIRST_AFTER.test(after) || FIRST_BEFORE.test(before) || DEPENDS_BEFORE.test(before)) {
        return 'consult-first';
    }
    if (AWAIT_BEFORE.test(before) && AWAIT_AFTER.test(after))
        return 'consult-first';
    if (CONSULT_VERB_BEFORE.test(before) && SEQUENCE_CUE.test(sentenceRest)) {
        return 'consult-first';
    }
    // Hand-off: this turn's answer is the mentioned agent's input.
    if (STRONG_RELAY_BEFORE.test(before))
        return 'handoff';
    if (NOTIFY_BEFORE.test(before) && NOTIFY_AFTER.test(after))
        return 'handoff';
    if (WEAK_RELAY_BEFORE.test(before) && (RESULTS_CUE.test(lower) || SEQUENCE_CUE.test(before))) {
        return 'handoff';
    }
    return 'parallel';
}
/** Index of the LAST match of `pattern` in `text`, or -1. */
function lastIndexOfPattern(text, pattern) {
    for (let i = text.length - 1; i >= 0; i--) {
        if (pattern.test(text[i]))
            return i;
    }
    return -1;
}
/**
 * Infer WHEN a message's mid-message mentions should run, from the user's own
 * wording. Deterministic and pure: the same message always routes the same
 * way, so the composer can show the decision before the user hits send.
 *
 * Each mention is judged from the words around it (its clause). When mentions
 * disagree, `consult-first` wins over `handoff`, which wins over `parallel`:
 * waiting for an answer that turns out not to be needed costs a little time,
 * while running before a needed answer arrives produces the wrong work. A
 * message carries ONE timing - "ask @A first, then send it to @B" consults
 * both agents first.
 *
 * @param knownMentionNames - see {@link parseAgentMentions}; pass it so a
 *   file-shaped agent name is still found.
 */
function inferMentionTiming(message, knownMentionNames) {
    const mentions = parseAgentMentions(message, knownMentionNames);
    if (mentions.length === 0)
        return 'parallel';
    const lower = message.toLowerCase();
    const timings = mentions.map((mention) => mentionTimingAt(lower, mention));
    if (timings.includes('consult-first'))
        return 'consult-first';
    if (timings.includes('handoff'))
        return 'handoff';
    return 'parallel';
}
// ============================================================================
// CONTEXT STRATEGY INFERENCE
// ============================================================================
/** Explicit count with a unit: "last 5 messages", "last 3 turns", "last 2 exchanges". */
const EXPLICIT_UNIT = /\blast\s+(\d+)\s+(messages?|turns?|exchanges?)\b/;
/** Unit-less share: "share the last 10" - defaults to messages. */
const SHARE_LAST = /\bshare\s+(?:the\s+)?last\s+(\d+)\b/;
/** Soft "recent" hints that imply a small trailing window. */
const SOFT_HINT = /most recent|this (?:matter|topic|thread)|recent (?:matter|topic|thread)|pull .* in on this/;
/**
 * Infer a context-window strategy from the user's message.
 *
 * Matching is case-insensitive and runs against the message with its `@`
 * mentions stripped out. Priority order (first hit wins):
 *   1. An explicit count with a unit -> recent-messages / recent-turns.
 *   1b. A unit-less "share the last N" -> recent-messages.
 *   2. A soft "recent" hint -> recent-turns of DEFAULT_RECENT_TURNS.
 *   3. Otherwise -> full transcript.
 *
 * An explicit count always wins over a soft hint because it is checked first.
 */
function inferContextStrategy(message) {
    const cleaned = stripMentions(message).toLowerCase();
    // Priority 1: explicit count with an explicit unit.
    const unitMatch = cleaned.match(EXPLICIT_UNIT);
    if (unitMatch) {
        const count = Number.parseInt(unitMatch[1], 10);
        if (count > 0) {
            // "message(s)" -> messages; "turn(s)" / "exchange(s)" -> turns.
            return unitMatch[2].startsWith('message')
                ? { kind: 'recent-messages', messages: count }
                : { kind: 'recent-turns', turns: count };
        }
    }
    // Priority 1b: "share (the) last N" with no unit -> messages.
    const shareMatch = cleaned.match(SHARE_LAST);
    if (shareMatch) {
        const count = Number.parseInt(shareMatch[1], 10);
        if (count > 0) {
            return { kind: 'recent-messages', messages: count };
        }
    }
    // Priority 2: soft "recent" hints -> a sensible default window of turns.
    if (SOFT_HINT.test(cleaned)) {
        return { kind: 'recent-turns', turns: exports.DEFAULT_RECENT_TURNS };
    }
    // Priority 3: everything else -> the full transcript.
    return { kind: 'full' };
}
// ============================================================================
// CONTEXT WINDOW SELECTION
// ============================================================================
/** Conversational entries are the ones we count against; the rest are context. */
function isConversational(entry) {
    return entry.source === 'user' || entry.source === 'ai';
}
/**
 * Tail-slice `logs` so the result contains the last `count` conversational
 * (user/ai) entries, keeping any tool/thinking/system entries that fall inside
 * that bounding range so the slice stays coherent. If there are fewer than
 * `count` conversational entries, the whole transcript is returned.
 */
function tailByConversationalCount(logs, count) {
    if (count <= 0)
        return [];
    let seen = 0;
    for (let i = logs.length - 1; i >= 0; i--) {
        if (isConversational(logs[i])) {
            seen++;
            if (seen === count)
                return logs.slice(i);
        }
    }
    // Fewer conversational entries than requested - forward everything.
    return logs.slice();
}
/**
 * Select the slice of `logs` to forward for the given strategy.
 *
 * - `full`            -> a shallow clone of every entry (never the input array
 *   reference, so callers can't mutate the source store through the result).
 * - `recent-messages` -> the last N user/ai entries plus any interleaved
 *   tool/thinking/system entries that fall inside that window.
 * - `recent-turns`    -> the last N user+assistant pairs, treated as 2*N
 *   conversational entries (turn ~= a user+assistant pair), same coherence rule.
 *
 * Generic over the entry type so a `LogEntry[]` in returns a `LogEntry[]` out.
 */
function selectContextWindow(logs, strategy) {
    switch (strategy.kind) {
        case 'full':
            return logs.slice();
        case 'recent-messages':
            return tailByConversationalCount(logs, strategy.messages);
        case 'recent-turns':
            return tailByConversationalCount(logs, strategy.turns * 2);
    }
}
