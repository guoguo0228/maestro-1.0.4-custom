"use strict";
/**
 * Preload API for feedback submission
 *
 * Provides the window.maestro.feedback namespace for:
 * - Checking GitHub CLI auth status for feedback submission
 * - Submitting structured feedback to an active agent session
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createFeedbackApi = createFeedbackApi;
const electron_1 = require("electron");
/**
 * Creates the feedback API object for preload exposure
 */
function createFeedbackApi() {
    return {
        checkGhAuth: (options) => electron_1.ipcRenderer.invoke('feedback:check-gh-auth', { fresh: options?.fresh === true }),
        getGhLoginCommand: () => electron_1.ipcRenderer.invoke('feedback:gh-login-command'),
        submit: (payload) => electron_1.ipcRenderer.invoke('feedback:submit', {
            ...payload,
            attachments: payload.attachments ?? [],
        }),
        composePrompt: (feedbackText, attachments = []) => electron_1.ipcRenderer.invoke('feedback:compose-prompt', { feedbackText, attachments }),
        getConversationPrompt: () => electron_1.ipcRenderer.invoke('feedback:get-conversation-prompt'),
        submitConversation: (payload) => electron_1.ipcRenderer.invoke('feedback:submit-conversation', payload),
        searchIssues: (query) => electron_1.ipcRenderer.invoke('feedback:search-issues', { query }),
        subscribeIssue: (issueNumber, comment) => electron_1.ipcRenderer.invoke('feedback:subscribe-issue', { issueNumber, comment }),
        drafts: {
            list: () => electron_1.ipcRenderer.invoke('feedback:drafts:list'),
            save: (draft) => electron_1.ipcRenderer.invoke('feedback:drafts:save', draft),
            delete: (id) => electron_1.ipcRenderer.invoke('feedback:drafts:delete', { id }),
        },
        issues: {
            list: () => electron_1.ipcRenderer.invoke('feedback:issues:list'),
            delete: (issueNumber) => electron_1.ipcRenderer.invoke('feedback:issues:delete', { number: issueNumber }),
            refreshStates: () => electron_1.ipcRenderer.invoke('feedback:issues:refresh-states'),
        },
        listAccounts: () => electron_1.ipcRenderer.invoke('feedback:list-accounts'),
        rememberAccount: (key) => electron_1.ipcRenderer.invoke('feedback:remember-account', { key }),
    };
}
