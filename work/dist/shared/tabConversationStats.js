"use strict";
/**
 * @file tabConversationStats.ts
 * @description Conversation-level counts and wall-clock span for one AI tab.
 *
 * The HTML export has always printed these figures at the top of the document.
 * They are just as useful without exporting, so the numbers live here and every
 * surface reads them from the same place: the Context Details popover in the
 * main panel header, `generateTabExportHtml()`, and `maestro-cli list-sessions`
 * can never disagree about how big a conversation is or how long it ran.
 *
 * Lives in `shared/` rather than `renderer/utils/` because the CLI is one of
 * those callers, and the CLI's tsconfig has no DOM lib: importing the renderer
 * type barrel from there drags in modules that reference `window`.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CONVERSATION_LOG_SOURCES = void 0;
exports.computeTabConversationStats = computeTabConversationStats;
exports.formatConversationDuration = formatConversationDuration;
const formatters_1 = require("./formatters");
/**
 * Log sources that count as part of the conversation.
 *
 * Everything the transcript renders as a block, which is why tool calls and
 * thinking are in: the export draws one message card per entry, so its
 * "Messages" figure is this list's length. A new `LogEntry['source']` that the
 * transcript renders has to be added HERE, not in each caller's own literal
 * array - the point of this list is that there is only one of it.
 */
exports.CONVERSATION_LOG_SOURCES = new Set([
    'user',
    'ai',
    'stdout',
    'error',
    'stderr',
    'system',
    'thinking',
    'tool',
]);
/**
 * Count a tab's conversation and measure how long it has been running.
 *
 * The duration is a span, not working time: an agent left open overnight
 * reports the night. That is the figure the export has always shown.
 */
function computeTabConversationStats(logs) {
    const relevantLogs = (logs ?? []).filter((log) => exports.CONVERSATION_LOG_SOURCES.has(log.source));
    return {
        logs: relevantLogs,
        totalMessages: relevantLogs.length,
        userMessages: relevantLogs.filter((l) => l.source === 'user').length,
        aiMessages: relevantLogs.filter((l) => l.source === 'ai' || l.source === 'stdout').length,
        durationMs: relevantLogs.length < 2
            ? 0
            : relevantLogs[relevantLogs.length - 1].timestamp - relevantLogs[0].timestamp,
    };
}
/** Render a conversation span the way the export does, including the zero case. */
function formatConversationDuration(durationMs) {
    return durationMs > 0 ? (0, formatters_1.formatDurationCompact)(durationMs) : '0m';
}
