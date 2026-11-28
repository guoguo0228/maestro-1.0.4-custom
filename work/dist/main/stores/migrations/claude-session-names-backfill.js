"use strict";
/**
 * Claude Session Names Backfill
 *
 * One-shot repair for tab names the Claude origins store lost.
 *
 * `claude:registerSessionOrigin` runs on every turn and used to REPLACE the
 * session's record with the bare origin string, erasing the saved tab name.
 * Those sessions dropped out of the Tab Switcher's "All Named" list and lost
 * their title in the sessions browser, though history still carried the name
 * on every entry. This copies the newest recorded name back.
 *
 * Runs after the history manager initializes, since history is the source.
 * Idempotent via a marker in the settings store.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CLAUDE_SESSION_NAMES_BACKFILL_MARKER = void 0;
exports.migrateClaudeSessionNamesFromHistory = migrateClaudeSessionNamesFromHistory;
const logger_1 = require("../../utils/logger");
const claude_session_origins_1 = require("../../storage/claude-session-origins");
/** Settings key marking the one-time name backfill as done. */
exports.CLAUDE_SESSION_NAMES_BACKFILL_MARKER = 'migration_claudeSessionNamesBackfillV1';
async function migrateClaudeSessionNamesFromHistory(settingsStore, originsStore, historyManager) {
    if (settingsStore.get(exports.CLAUDE_SESSION_NAMES_BACKFILL_MARKER))
        return;
    const entries = [];
    for (const sessionId of await historyManager.listSessionsWithHistory()) {
        entries.push(...(await historyManager.getEntries(sessionId)));
    }
    const restored = (0, claude_session_origins_1.backfillClaudeSessionNames)(originsStore, entries);
    settingsStore.set(exports.CLAUDE_SESSION_NAMES_BACKFILL_MARKER, true);
    logger_1.logger.info(`Claude session names backfill complete - restored ${restored} name(s) from history`, 'Migration');
}
