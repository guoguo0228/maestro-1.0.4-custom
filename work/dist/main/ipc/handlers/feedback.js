"use strict";
/**
 * Feedback IPC Handlers
 *
 * Thin IPC wrappers over the feedback service in `src/main/feedback`, which
 * owns the logic so `maestro-cli feedback` (over the WS bridge) files the
 * identical issue the desktop modal does.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerFeedbackHandlers = registerFeedbackHandlers;
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const ipcHandler_1 = require("../../utils/ipcHandler");
const feedback_1 = require("../../feedback");
const accounts_1 = require("../../feedback/accounts");
const LOG_CONTEXT = '[Feedback]';
/**
 * Helper to create handler options with consistent context
 */
const handlerOpts = (operation, extra) => ({
    context: LOG_CONTEXT,
    operation,
    ...extra,
});
/**
 * Register feedback IPC handlers.
 */
function registerFeedbackHandlers(deps) {
    logger_1.logger.info('Registering feedback IPC handlers', LOG_CONTEXT);
    electron_1.ipcMain.handle('feedback:check-gh-auth', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('check-gh-auth'), (payload) => (0, feedback_1.checkFeedbackGhAuth)({ fresh: payload?.fresh === true })));
    electron_1.ipcMain.handle('feedback:gh-login-command', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('gh-login-command'), () => (0, feedback_1.getFeedbackGhLoginCommand)()));
    electron_1.ipcMain.handle('feedback:search-issues', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('search-issues'), (payload) => (0, feedback_1.searchFeedbackIssues)(payload)));
    electron_1.ipcMain.handle('feedback:subscribe-issue', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('subscribe-issue'), (payload) => (0, feedback_1.subscribeFeedbackIssue)(payload)));
    electron_1.ipcMain.handle('feedback:submit', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('submit'), feedback_1.submitFeedback));
    electron_1.ipcMain.handle('feedback:get-conversation-prompt', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('get-conversation-prompt'), () => (0, feedback_1.buildFeedbackConversationPrompt)(deps.getMaestroCliManager?.())));
    electron_1.ipcMain.handle('feedback:submit-conversation', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('submit-conversation'), (payload) => (0, feedback_1.submitFeedbackConversation)(payload, deps.debugPackageDeps)));
    electron_1.ipcMain.handle('feedback:list-accounts', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('list-accounts'), () => (0, accounts_1.listFeedbackAccounts)(() => deps.debugPackageDeps?.getAgentDetector() ?? null)));
    electron_1.ipcMain.handle('feedback:remember-account', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('remember-account'), async (payload) => (0, accounts_1.rememberFeedbackAccount)(payload?.key ?? null)));
    electron_1.ipcMain.handle('feedback:compose-prompt', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('compose-prompt'), feedback_1.composeFeedbackPromptFromText));
    // Persisted, resumable feedback drafts. Listed most-recently-updated first
    // so the renderer can treat drafts[0] as the "most recent" draft.
    electron_1.ipcMain.handle('feedback:drafts:list', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('drafts-list'), () => (0, feedback_1.listFeedbackDrafts)()));
    electron_1.ipcMain.handle('feedback:drafts:save', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('drafts-save'), (draft) => (0, feedback_1.saveFeedbackDraft)(draft)));
    electron_1.ipcMain.handle('feedback:drafts:delete', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('drafts-delete'), async (payload) => {
        await (0, feedback_1.deleteFeedbackDraft)(typeof payload?.id === 'string' ? payload.id : '');
        return {};
    }));
    // Submitted-issue history, most-recent-first.
    electron_1.ipcMain.handle('feedback:issues:list', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('issues-list'), () => (0, feedback_1.listSubmittedIssues)()));
    // Delete one history record locally (does not touch GitHub).
    electron_1.ipcMain.handle('feedback:issues:delete', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('issues-delete'), async (payload) => {
        await (0, feedback_1.deleteSubmittedIssue)(typeof payload?.number === 'number' ? payload.number : NaN);
        return {};
    }));
    electron_1.ipcMain.handle('feedback:issues:refresh-states', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('issues-refresh-states'), () => (0, feedback_1.refreshSubmittedIssueStates)()));
}
