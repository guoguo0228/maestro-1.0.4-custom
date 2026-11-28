"use strict";
/**
 * Copilot CLI usage extractor.
 *
 * Copilot CLI in batch mode (`-p --output-format json`) does NOT emit
 * `session.shutdown` events to stdout - it only writes them to
 * `~/.copilot/session-state/{sessionId}/events.jsonl` on disk. The
 * shutdown event is the ONLY place per-turn token counts and the
 * authoritative `currentTokens` (live context window usage) appear.
 *
 * This helper reads the events file post-exit (locally or via SSH) and
 * extracts the latest shutdown so we can populate participant context
 * gauges in group chats. Without it the gauge is permanently stuck at 0%.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.extractCopilotUsageFromDisk = extractCopilotUsageFromDisk;
const copilot_events_1 = require("../utils/copilot-events");
/**
 * Reads `events.jsonl` for the given Copilot agent session and returns
 * usage info derived from the LAST `session.shutdown` event.
 *
 * Returns null when the file is unreadable or the shutdown event is
 * missing - callers should treat null as "no update available" and leave
 * any prior usage value untouched.
 */
async function extractCopilotUsageFromDisk(agentSessionId, contextWindow, sshRemote) {
    if (!agentSessionId || !contextWindow || contextWindow <= 0) {
        return null;
    }
    const content = await (0, copilot_events_1.readCopilotEventsContent)(agentSessionId, sshRemote);
    if (!content)
        return null;
    const latest = findLastShutdown(content);
    if (!latest)
        return null;
    const currentTokens = latest.currentTokens;
    if (typeof currentTokens !== 'number' || currentTokens < 0) {
        return null;
    }
    const ratio = currentTokens / contextWindow;
    const contextUsage = Math.max(0, Math.min(100, Math.round(ratio * 100)));
    return { contextUsage, tokenCount: currentTokens };
}
/**
 * Find the most recent session.shutdown event by scanning lines.
 * The file is append-only and small enough (one shutdown per turn) that
 * a forward scan is simpler than reverse-parsing partial JSON.
 */
function findLastShutdown(content) {
    let latest = null;
    for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.includes('"session.shutdown"'))
            continue;
        try {
            const evt = JSON.parse(trimmed);
            if (evt.type === 'session.shutdown' && evt.data) {
                latest = evt.data;
            }
        }
        catch {
            // Malformed line - skip.
        }
    }
    return latest;
}
