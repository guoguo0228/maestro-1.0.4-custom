"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.persistClaudeInteractiveMode = persistClaudeInteractiveMode;
const logger_1 = require("../../../utils/logger");
const safe_send_1 = require("../../../utils/safe-send");
const LOG_CONTEXT = '[ProcessManager]';
/**
 * Persist the resolved Claude headless-mode state back to the session record
 * and notify the renderer.
 */
function persistClaudeInteractiveMode(config, claudeContext, deps) {
    const { isClaudeCode, tokenSourceSessionId, claudeResolvedMode, claudeResolvedReason, resolvedConfigDirKey, } = claudeContext;
    // Persist the resolved Claude headless-mode state back to the session
    // record and notify the renderer. Fires when:
    //   - Adaptive Mode's auto-resolver ran (toggle on), OR
    //   - The user wired `Path` directly at maestro-p (resolved-interactive
    //     without the toggle), OR
    //   - We need to clear stale `mode === 'interactive'` from a prior
    //     turn (both `resolvedConfigDirKey` above branches resolve it,
    //     gate on `!== undefined`).
    // When none of those apply we leave `claudeInteractive` alone - the
    // popover hides itself anyway when `enableMaestroP` is false.
    if (!isClaudeCode || !resolvedConfigDirKey)
        return;
    try {
        const allSessions = deps.sessionsStore.get('sessions', []);
        let mutated = false;
        const nextSessions = allSessions.map((s) => {
            if (s?.id !== tokenSourceSessionId)
                return s;
            const current = s.claudeInteractive;
            if (current?.mode === claudeResolvedMode &&
                current?.modeReason === claudeResolvedReason &&
                current?.lastUsageSnapshotKey === resolvedConfigDirKey) {
                return s;
            }
            mutated = true;
            return {
                ...s,
                claudeInteractive: {
                    mode: claudeResolvedMode,
                    modeReason: claudeResolvedReason,
                    lastUsageSnapshotKey: resolvedConfigDirKey,
                },
            };
        });
        if (mutated) {
            deps.sessionsStore.set('sessions', nextSessions);
        }
    }
    catch (err) {
        logger_1.logger.warn('Failed to persist resolved Claude mode', LOG_CONTEXT, {
            sessionId: config.sessionId,
            error: err instanceof Error ? err.message : String(err),
        });
    }
    // Mirror to the renderer so the popover updates without a refetch.
    const claudeModePayload = {
        mode: claudeResolvedMode,
        reason: claudeResolvedReason,
        configDirKey: resolvedConfigDirKey,
    };
    if (deps.safeSend) {
        deps.safeSend('process:claude-mode-resolved', config.sessionId, claudeModePayload);
    }
    else {
        const mainWindow = deps.getMainWindow();
        if ((0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            mainWindow.webContents.send('process:claude-mode-resolved', config.sessionId, claudeModePayload);
        }
    }
}
