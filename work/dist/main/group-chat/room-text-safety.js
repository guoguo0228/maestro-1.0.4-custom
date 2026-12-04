"use strict";
/**
 * Room-text safety helpers for Group Chat.
 *
 * Persisted system notices become part of the chat log, which is later fed
 * back to the moderator/participants as prompt history. Diagnostic text can
 * contain strings that look like routing directives (`@Agent`, `!autorun`,
 * `/command`). Those must stay readable for the user but must never be
 * executable by a later turn. A zero-width space after the sigil keeps the
 * rendered text identical while breaking the routing regexes.
 *
 * This module is intentionally dependency-light (no electron, no storage) so
 * Layer 2 can unit-test it outside the desktop app.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.neutralizeRoomText = neutralizeRoomText;
exports.sanitizeNoticeContent = sanitizeNoticeContent;
exports.isDiagnosticNotice = isDiagnosticNotice;
exports.sanitizeRoomHistoryForPrompt = sanitizeRoomHistoryForPrompt;
exports.truncateNoticeText = truncateNoticeText;

const { sanitizeDiagnosticText } = require("../process-manager/utils/stderrSummary");

const ZERO_WIDTH_SPACE = "\u200B";
const MAX_NOTICE_CHARS = 1200;

/**
 * Insert a zero-width space after routing sigils. Idempotent: an existing
 * zero-width space is removed first, so repeated calls do not pile them up.
 */
function neutralizeRoomText(text) {
    if (typeof text !== "string" || !text)
        return "";
    return text
        .split(ZERO_WIDTH_SPACE).join("")
        .replace(/@/g, "@" + ZERO_WIDTH_SPACE)
        .replace(/!(?=[A-Za-z])/g, "!" + ZERO_WIDTH_SPACE)
        .replace(/(^|\s)\/(?=[A-Za-z][A-Za-z0-9_-]*(?:\s|$))/g, "$1/" + ZERO_WIDTH_SPACE);
}

/** Truncate by Unicode code points without splitting a surrogate pair. */
function truncateNoticeText(text, maxChars = MAX_NOTICE_CHARS) {
    if (typeof text !== "string" || !text)
        return "";
    const chars = Array.from(text);
    if (chars.length <= maxChars)
        return text;
    return chars.slice(0, Math.max(0, maxChars - 1)).join("") + "…";
}

/**
 * Sanitize one system notice before it is persisted or broadcast.
 * - strips ANSI/control characters, redacts credentials and home paths;
 * - neutralizes routing sigils so the notice cannot re-trigger delegation;
 * - keeps the notice on one line and caps its length.
 */
function sanitizeNoticeContent(text, options = {}) {
    if (typeof text !== "string" || !text)
        return "";
    const maxChars = Number.isInteger(options.maxChars) && options.maxChars > 0
        ? options.maxChars
        : MAX_NOTICE_CHARS;
    const cleaned = sanitizeDiagnosticText(text, {
        ...options,
        neutralizeDirectives: false,
    })
        .replace(/\r\n?/g, "\n")
        .replace(/\s*\n\s*/g, " ")
        .replace(/[ \t]+/g, " ")
        .trim();
    return truncateNoticeText(neutralizeRoomText(cleaned), maxChars);
}

/**
 * A persisted diagnostic/status notice.
 *
 * `postRoomNotice` is the only writer of `notice:` messageIds. Normal room
 * announcements (join/leave, "waiting for X") are written by announceToChat
 * without a messageId. The messageId survives a disk reload, so this is stable
 * both live and after the renderer re-reads chat.log.
 */
function isDiagnosticNotice(message) {
    return Boolean(message &&
        message.from === "system" &&
        typeof message.messageId === "string" &&
        message.messageId.startsWith("notice:"));
}

/**
 * Return the chat-log messages that are safe to embed in a later prompt.
 *
 * Diagnostic notices are dropped entirely, not escaped: their body contains
 * raw provider text (stderr/canary/credentials) that must not reach a model
 * prompt. User, moderator and participant lines are left untouched so
 * legitimate @mentions and !autorun requests keep working.
 */
function sanitizeRoomHistoryForPrompt(messages) {
    if (!Array.isArray(messages))
        return [];
    return messages
        .filter((message) => !isDiagnosticNotice(message))
        .map((message) => {
            if (!message || message.from !== "system")
                return message;
            const content = neutralizeRoomText(String(message.content ?? ""));
            return content === message.content ? message : { ...message, content };
        });
}
