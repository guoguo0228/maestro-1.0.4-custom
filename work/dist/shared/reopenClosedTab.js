"use strict";
/**
 * Wire shape for the `reopen_closed_tab` message - the CLI half of Reopen Closed
 * Tab (Cmd+Shift+T, the command palette entry).
 *
 * A round trip rather than a fire-and-forget send: the closed-tab history lives
 * only in the renderer's session store (it is never persisted), so only the
 * renderer can say what came back, or that there was nothing to reopen.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.NOTHING_TO_REOPEN_ERROR = void 0;
exports.normalizeReopenClosedTabResult = normalizeReopenClosedTabResult;
const REOPENED_TAB_TYPES = ['ai', 'file', 'browser', 'terminal'];
/** The error text for an agent with nothing in its closed-tab history. */
exports.NOTHING_TO_REOPEN_ERROR = 'No closed tab to reopen';
/**
 * Coerce whatever the renderer answered into a {@link ReopenClosedTabResult}.
 * Runs in the main process, which must never forward a half-formed success.
 */
function normalizeReopenClosedTabResult(raw) {
    if (!raw || typeof raw !== 'object') {
        return { success: false, error: 'Invalid reopen response' };
    }
    const candidate = raw;
    if (candidate.success !== true ||
        typeof candidate.tabId !== 'string' ||
        !REOPENED_TAB_TYPES.includes(candidate.tabType)) {
        return {
            success: false,
            error: typeof candidate.error === 'string' && candidate.error
                ? candidate.error
                : 'Reopen closed tab failed',
        };
    }
    return {
        success: true,
        tabId: candidate.tabId,
        tabType: candidate.tabType,
        wasDuplicate: candidate.wasDuplicate === true,
        background: candidate.background === true,
    };
}
