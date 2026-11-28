"use strict";
/**
 * CallbackRegistry - Manages callback functions for the WebServer
 *
 * Centralizes all callback storage and provides typed getter/setter methods.
 * This separates callback management from the core WebServer logic.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CallbackRegistry = void 0;
const logger_1 = require("../../utils/logger");
const LOG_CONTEXT = 'CallbackRegistry';
class CallbackRegistry {
    constructor() {
        this.callbacks = {
            getSessions: null,
            getSessionDetail: null,
            getTheme: null,
            getBionifyReadingMode: null,
            getCustomCommands: null,
            writeToSession: null,
            executeCommand: null,
            interruptSession: null,
            switchMode: null,
            selectSession: null,
            selectTab: null,
            newTab: null,
            closeTab: null,
            renameTab: null,
            starTab: null,
            reopenClosedTab: null,
            snoozeCommand: null,
            autoRunSteeringCommand: null,
            diffReviewCommand: null,
            windowCommand: null,
            reorderTab: null,
            toggleBookmark: null,
            openFileTab: null,
            openDocumentGraph: null,
            openModal: null,
            notificationInbox: null,
            refreshFileTree: null,
            openBrowserTab: null,
            closeBrowserTab: null,
            pickBrowserElement: null,
            openTerminalTab: null,
            writeTerminalTab: null,
            listTerminalTabs: null,
            readTerminalTab: null,
            newAITabWithPrompt: null,
            consultAgent: null,
            noteAgentDelegation: null,
            enqueueCommand: null,
            listQueue: null,
            removeQueueItem: null,
            refreshAutoRunDocs: null,
            configureAutoRun: null,
            launchGoalRun: null,
            setSessionAutoRunFolder: null,
            getHistory: null,
            getAutoRunDocs: null,
            getAutoRunDocContent: null,
            saveAutoRunDoc: null,
            stopAutoRun: null,
            resetAutoRunDocTasks: null,
            resumeAutoRunError: null,
            skipAutoRunDocument: null,
            abortAutoRunError: null,
            listPlaybooks: null,
            createPlaybook: null,
            updatePlaybook: null,
            deletePlaybook: null,
            getSettings: null,
            setSetting: null,
            getGroups: null,
            createGroup: null,
            renameGroup: null,
            updateGroup: null,
            deleteGroup: null,
            moveSessionToGroup: null,
            createSession: null,
            createWorktreeSession: null,
            deleteSession: null,
            renameSession: null,
            updateSessionCwd: null,
            updateSessionSsh: null,
            updateSessionConfig: null,
            getGitStatus: null,
            getGitDiff: null,
            getGitBranchesForSession: null,
            listWorktreesForSession: null,
            getGroupChats: null,
            startGroupChat: null,
            getGroupChatState: null,
            stopGroupChat: null,
            archiveGroupChat: null,
            addGroupChatParticipant: null,
            sendGroupChatMessage: null,
            mergeContext: null,
            transferContext: null,
            summarizeContext: null,
            createGist: null,
            getCueSubscriptions: null,
            toggleCueSubscription: null,
            getCueActivity: null,
            triggerCueSubscription: null,
            getAchievements: null,
            generateDirectorNotesSynopsis: null,
            notifyToast: null,
            cadenzaView: null,
            movementView: null,
            getMovementState: null,
            getMovementDesignerInspection: null,
            interactMovementDesigner: null,
            notifyCenterFlash: null,
            getDebugPackageDeps: null,
            getMarketplaceManifest: null,
            getMarketplaceDocument: null,
            getMarketplaceReadme: null,
            importMarketplacePlaybook: null,
            listDesktopSessions: null,
            getSessionHistory: null,
        };
    }
    // ============ Getter Methods ============
    getSessions() {
        return this.callbacks.getSessions?.() ?? [];
    }
    getSessionDetail(sessionId, tabId) {
        return this.callbacks.getSessionDetail?.(sessionId, tabId) ?? null;
    }
    getTheme() {
        return this.callbacks.getTheme?.() ?? null;
    }
    getBionifyReadingMode() {
        return this.callbacks.getBionifyReadingMode?.() ?? false;
    }
    getCustomCommands() {
        return this.callbacks.getCustomCommands?.() ?? [];
    }
    writeToSession(sessionId, data) {
        return this.callbacks.writeToSession?.(sessionId, data) ?? false;
    }
    async executeCommand(sessionId, command, inputMode, tabId, force, images, background) {
        if (!this.callbacks.executeCommand)
            return false;
        return this.callbacks.executeCommand(sessionId, command, inputMode, tabId, force, images, background);
    }
    async interruptSession(sessionId) {
        return this.callbacks.interruptSession?.(sessionId) ?? false;
    }
    async switchMode(sessionId, mode, background) {
        if (!this.callbacks.switchMode)
            return false;
        return this.callbacks.switchMode(sessionId, mode, background);
    }
    async selectSession(sessionId, tabId, focus) {
        if (!this.callbacks.selectSession)
            return false;
        return this.callbacks.selectSession(sessionId, tabId, focus);
    }
    async selectTab(sessionId, tabId) {
        if (!this.callbacks.selectTab)
            return false;
        return this.callbacks.selectTab(sessionId, tabId);
    }
    async newTab(sessionId, background) {
        if (!this.callbacks.newTab)
            return null;
        return this.callbacks.newTab(sessionId, background);
    }
    async closeTab(sessionId, tabId) {
        if (!this.callbacks.closeTab)
            return false;
        return this.callbacks.closeTab(sessionId, tabId);
    }
    async renameTab(sessionId, tabId, newName) {
        if (!this.callbacks.renameTab)
            return false;
        return this.callbacks.renameTab(sessionId, tabId, newName);
    }
    async starTab(sessionId, tabId, starred) {
        if (!this.callbacks.starTab)
            return false;
        return this.callbacks.starTab(sessionId, tabId, starred);
    }
    async reopenClosedTab(sessionId, background) {
        if (!this.callbacks.reopenClosedTab) {
            return { success: false, error: 'Reopen closed tab is not configured' };
        }
        return this.callbacks.reopenClosedTab(sessionId, background);
    }
    async snoozeCommand(request) {
        if (!this.callbacks.snoozeCommand) {
            return { success: false, error: 'Snooze is not configured' };
        }
        return this.callbacks.snoozeCommand(request);
    }
    async autoRunSteeringCommand(request) {
        if (!this.callbacks.autoRunSteeringCommand) {
            return { success: false, error: 'Auto Run steering is not configured' };
        }
        return this.callbacks.autoRunSteeringCommand(request);
    }
    async diffReviewCommand(request) {
        if (!this.callbacks.diffReviewCommand) {
            return { success: false, error: 'Diff review is not configured' };
        }
        return this.callbacks.diffReviewCommand(request);
    }
    async windowCommand(request) {
        if (!this.callbacks.windowCommand) {
            return { success: false, error: 'Window commands are not configured' };
        }
        return this.callbacks.windowCommand(request);
    }
    async reorderTab(sessionId, fromIndex, toIndex) {
        if (!this.callbacks.reorderTab)
            return false;
        return this.callbacks.reorderTab(sessionId, fromIndex, toIndex);
    }
    async toggleBookmark(sessionId) {
        if (!this.callbacks.toggleBookmark)
            return false;
        return this.callbacks.toggleBookmark(sessionId);
    }
    async openFileTab(sessionId, filePath, options) {
        if (!this.callbacks.openFileTab)
            return false;
        return this.callbacks.openFileTab(sessionId, filePath, options);
    }
    async openDocumentGraph(params) {
        if (!this.callbacks.openDocumentGraph)
            return false;
        return this.callbacks.openDocumentGraph(params);
    }
    /** Execute a history operation in the desktop renderer. */
    async notificationInbox(request) {
        return (this.callbacks.notificationInbox?.(request) ?? {
            success: false,
            error: 'Notification inbox unavailable',
        });
    }
    setNotificationInboxCallback(callback) {
        this.callbacks.notificationInbox = callback;
    }
    async openModal(params) {
        if (!this.callbacks.openModal)
            return false;
        return this.callbacks.openModal(params);
    }
    async refreshFileTree(sessionId) {
        if (!this.callbacks.refreshFileTree)
            return false;
        return this.callbacks.refreshFileTree(sessionId);
    }
    async openBrowserTab(sessionId, url, options) {
        if (!this.callbacks.openBrowserTab)
            return { success: false };
        return this.callbacks.openBrowserTab(sessionId, url, options);
    }
    async closeBrowserTab(tabId) {
        if (!this.callbacks.closeBrowserTab)
            return false;
        return this.callbacks.closeBrowserTab(tabId);
    }
    async pickBrowserElement(request) {
        if (!this.callbacks.pickBrowserElement) {
            return { success: false, error: 'Browser Design Mode not configured', screenshot: false };
        }
        return this.callbacks.pickBrowserElement(request);
    }
    async openTerminalTab(sessionId, config, options) {
        if (!this.callbacks.openTerminalTab)
            return { success: false };
        return this.callbacks.openTerminalTab(sessionId, config, options);
    }
    async writeTerminalTab(sessionId, payload) {
        if (!this.callbacks.writeTerminalTab) {
            return { success: false, error: 'Terminal writes not configured' };
        }
        return this.callbacks.writeTerminalTab(sessionId, payload);
    }
    async listTerminalTabs(sessionId) {
        if (!this.callbacks.listTerminalTabs)
            return [];
        return this.callbacks.listTerminalTabs(sessionId);
    }
    async readTerminalTab(sessionId, payload) {
        if (!this.callbacks.readTerminalTab) {
            return { success: false, error: 'Terminal reads not configured' };
        }
        return this.callbacks.readTerminalTab(sessionId, payload);
    }
    async newAITabWithPrompt(sessionId, prompt, background) {
        if (!this.callbacks.newAITabWithPrompt)
            return { success: false };
        return this.callbacks.newAITabWithPrompt(sessionId, prompt, background);
    }
    async consultAgent(params) {
        if (!this.callbacks.consultAgent) {
            return { success: false, error: 'Cross-agent consults are not configured' };
        }
        return this.callbacks.consultAgent(params);
    }
    noteAgentDelegation(notice) {
        if (!this.callbacks.noteAgentDelegation)
            return;
        this.callbacks.noteAgentDelegation(notice);
    }
    async enqueueCommand(sessionId, command, inputMode, tabId, images, background) {
        if (!this.callbacks.enqueueCommand)
            return { success: false, error: 'not configured' };
        return this.callbacks.enqueueCommand(sessionId, command, inputMode, tabId, images, background);
    }
    async listQueue(sessionId) {
        if (!this.callbacks.listQueue)
            return { success: false, queues: [], error: 'not configured' };
        return this.callbacks.listQueue(sessionId);
    }
    async removeQueueItem(sessionId, itemId) {
        if (!this.callbacks.removeQueueItem)
            return { success: false, removed: false, error: 'not configured' };
        return this.callbacks.removeQueueItem(sessionId, itemId);
    }
    async refreshAutoRunDocs(sessionId, background) {
        if (!this.callbacks.refreshAutoRunDocs)
            return false;
        return this.callbacks.refreshAutoRunDocs(sessionId, background);
    }
    async configureAutoRun(sessionId, config) {
        if (!this.callbacks.configureAutoRun)
            return { success: false, error: 'Not configured' };
        return this.callbacks.configureAutoRun(sessionId, config);
    }
    async launchGoalRun(sessionId, config) {
        if (!this.callbacks.launchGoalRun) {
            return { success: false, code: 'NOT_CONFIGURED', error: 'Not configured' };
        }
        return this.callbacks.launchGoalRun(sessionId, config);
    }
    async setSessionAutoRunFolder(sessionId, folderPath) {
        if (!this.callbacks.setSessionAutoRunFolder)
            return { success: false, error: 'Not configured' };
        return this.callbacks.setSessionAutoRunFolder(sessionId, folderPath);
    }
    getHistory(projectPath, sessionId) {
        return this.callbacks.getHistory?.(projectPath, sessionId) ?? [];
    }
    async getAutoRunDocs(sessionId) {
        if (!this.callbacks.getAutoRunDocs)
            return [];
        return this.callbacks.getAutoRunDocs(sessionId);
    }
    async getAutoRunDocContent(sessionId, filename) {
        if (!this.callbacks.getAutoRunDocContent)
            return '';
        return this.callbacks.getAutoRunDocContent(sessionId, filename);
    }
    async saveAutoRunDoc(sessionId, filename, content) {
        if (!this.callbacks.saveAutoRunDoc)
            return false;
        return this.callbacks.saveAutoRunDoc(sessionId, filename, content);
    }
    async stopAutoRun(sessionId) {
        if (!this.callbacks.stopAutoRun)
            return false;
        return this.callbacks.stopAutoRun(sessionId);
    }
    async resetAutoRunDocTasks(sessionId, filename) {
        if (!this.callbacks.resetAutoRunDocTasks)
            return false;
        return this.callbacks.resetAutoRunDocTasks(sessionId, filename);
    }
    async resumeAutoRunError(sessionId) {
        if (!this.callbacks.resumeAutoRunError)
            return false;
        return this.callbacks.resumeAutoRunError(sessionId);
    }
    async skipAutoRunDocument(sessionId) {
        if (!this.callbacks.skipAutoRunDocument)
            return false;
        return this.callbacks.skipAutoRunDocument(sessionId);
    }
    async abortAutoRunError(sessionId) {
        if (!this.callbacks.abortAutoRunError)
            return false;
        return this.callbacks.abortAutoRunError(sessionId);
    }
    async listPlaybooks(sessionId) {
        if (!this.callbacks.listPlaybooks)
            return [];
        return this.callbacks.listPlaybooks(sessionId);
    }
    async createPlaybook(sessionId, playbook) {
        if (!this.callbacks.createPlaybook)
            return null;
        return this.callbacks.createPlaybook(sessionId, playbook);
    }
    async updatePlaybook(sessionId, playbookId, updates) {
        if (!this.callbacks.updatePlaybook)
            return null;
        return this.callbacks.updatePlaybook(sessionId, playbookId, updates);
    }
    async deletePlaybook(sessionId, playbookId) {
        if (!this.callbacks.deletePlaybook)
            return false;
        return this.callbacks.deletePlaybook(sessionId, playbookId);
    }
    getSettings() {
        if (this.callbacks.getSettings) {
            return this.callbacks.getSettings();
        }
        return {
            theme: 'dracula',
            fontSize: 14,
            enterToSendAI: false,
            defaultSaveToHistory: true,
            defaultShowThinking: 'off',
            autoScroll: true,
            notificationsEnabled: true,
            audioFeedbackEnabled: false,
            colorBlindMode: 'none',
            conductorProfile: '',
            maxOutputLines: null,
            shortcuts: {},
        };
    }
    async setSetting(key, value) {
        if (!this.callbacks.setSetting)
            return false;
        return this.callbacks.setSetting(key, value);
    }
    getGroups() {
        return this.callbacks.getGroups?.() ?? [];
    }
    async createGroup(name, emoji, parentGroupId, appearance) {
        if (!this.callbacks.createGroup)
            return null;
        return this.callbacks.createGroup(name, emoji, parentGroupId, appearance);
    }
    async renameGroup(groupId, name) {
        if (!this.callbacks.renameGroup)
            return false;
        return this.callbacks.renameGroup(groupId, name);
    }
    async updateGroup(groupId, update) {
        if (!this.callbacks.updateGroup)
            return false;
        return this.callbacks.updateGroup(groupId, update);
    }
    async deleteGroup(groupId) {
        if (!this.callbacks.deleteGroup)
            return false;
        return this.callbacks.deleteGroup(groupId);
    }
    async moveSessionToGroup(sessionId, groupId) {
        if (!this.callbacks.moveSessionToGroup)
            return false;
        return this.callbacks.moveSessionToGroup(sessionId, groupId);
    }
    async createSession(name, toolType, cwd, groupId, config, background) {
        if (!this.callbacks.createSession)
            return null;
        return this.callbacks.createSession(name, toolType, cwd, groupId, config, background);
    }
    async createWorktreeSession(parentSessionId, config, background) {
        if (!this.callbacks.createWorktreeSession)
            return { success: false, error: 'Not configured' };
        return this.callbacks.createWorktreeSession(parentSessionId, config, background);
    }
    async deleteSession(sessionId) {
        if (!this.callbacks.deleteSession)
            return false;
        return this.callbacks.deleteSession(sessionId);
    }
    async renameSession(sessionId, newName) {
        if (!this.callbacks.renameSession)
            return false;
        return this.callbacks.renameSession(sessionId, newName);
    }
    async updateSessionCwd(sessionId, newCwd) {
        if (!this.callbacks.updateSessionCwd) {
            return { success: false, error: 'Session cwd updates not configured' };
        }
        return this.callbacks.updateSessionCwd(sessionId, newCwd);
    }
    async updateSessionSsh(sessionId, sshPatch) {
        if (!this.callbacks.updateSessionSsh) {
            return { success: false, error: 'Session SSH updates not configured' };
        }
        return this.callbacks.updateSessionSsh(sessionId, sshPatch);
    }
    async updateSessionConfig(sessionId, configPatch) {
        if (!this.callbacks.updateSessionConfig) {
            return { success: false, error: 'Session config updates not configured' };
        }
        return this.callbacks.updateSessionConfig(sessionId, configPatch);
    }
    async getGitStatus(sessionId) {
        if (!this.callbacks.getGitStatus)
            return { branch: '', files: [], ahead: 0, behind: 0 };
        return this.callbacks.getGitStatus(sessionId);
    }
    async getGitDiff(sessionId, filePath) {
        if (!this.callbacks.getGitDiff)
            return { diff: '', files: [] };
        return this.callbacks.getGitDiff(sessionId, filePath);
    }
    async getGitBranchesForSession(sessionId) {
        if (!this.callbacks.getGitBranchesForSession)
            return { branches: [] };
        return this.callbacks.getGitBranchesForSession(sessionId);
    }
    async listWorktreesForSession(sessionId) {
        if (!this.callbacks.listWorktreesForSession)
            return { worktrees: [] };
        return this.callbacks.listWorktreesForSession(sessionId);
    }
    async getGroupChats() {
        if (!this.callbacks.getGroupChats)
            return [];
        return this.callbacks.getGroupChats();
    }
    async startGroupChat(topic, participantIds, options) {
        if (!this.callbacks.startGroupChat)
            return null;
        return this.callbacks.startGroupChat(topic, participantIds, options);
    }
    async getGroupChatState(chatId) {
        if (!this.callbacks.getGroupChatState)
            return null;
        return this.callbacks.getGroupChatState(chatId);
    }
    async stopGroupChat(chatId) {
        if (!this.callbacks.stopGroupChat)
            return false;
        return this.callbacks.stopGroupChat(chatId);
    }
    async archiveGroupChat(chatId, archived) {
        if (!this.callbacks.archiveGroupChat)
            return false;
        return this.callbacks.archiveGroupChat(chatId, archived);
    }
    async addGroupChatParticipant(chatId, agentId) {
        if (!this.callbacks.addGroupChatParticipant) {
            return { success: false, error: 'Group chat not configured' };
        }
        return this.callbacks.addGroupChatParticipant(chatId, agentId);
    }
    async sendGroupChatMessage(chatId, message) {
        if (!this.callbacks.sendGroupChatMessage)
            return false;
        return this.callbacks.sendGroupChatMessage(chatId, message);
    }
    async mergeContext(sourceSessionId, targetSessionId) {
        if (!this.callbacks.mergeContext)
            return false;
        return this.callbacks.mergeContext(sourceSessionId, targetSessionId);
    }
    async transferContext(sourceSessionId, targetSessionId) {
        if (!this.callbacks.transferContext)
            return false;
        return this.callbacks.transferContext(sourceSessionId, targetSessionId);
    }
    async summarizeContext(sessionId) {
        if (!this.callbacks.summarizeContext)
            return false;
        return this.callbacks.summarizeContext(sessionId);
    }
    async createGist(sessionId, description, isPublic, agentSessionId) {
        if (!this.callbacks.createGist) {
            return { success: false, error: 'Gist creation not configured' };
        }
        return this.callbacks.createGist(sessionId, description, isPublic, agentSessionId);
    }
    async getCueSubscriptions(sessionId) {
        if (!this.callbacks.getCueSubscriptions)
            return [];
        return this.callbacks.getCueSubscriptions(sessionId);
    }
    async toggleCueSubscription(subscriptionId, enabled) {
        if (!this.callbacks.toggleCueSubscription)
            return false;
        return this.callbacks.toggleCueSubscription(subscriptionId, enabled);
    }
    async getCueActivity(sessionId, limit) {
        if (!this.callbacks.getCueActivity)
            return [];
        return this.callbacks.getCueActivity(sessionId, limit);
    }
    async triggerCueSubscription(subscriptionName, prompt, sourceAgentId) {
        if (!this.callbacks.triggerCueSubscription)
            return false;
        return this.callbacks.triggerCueSubscription(subscriptionName, prompt, sourceAgentId);
    }
    async getAchievements() {
        if (!this.callbacks.getAchievements)
            return [];
        return this.callbacks.getAchievements();
    }
    async generateDirectorNotesSynopsis(lookbackDays, provider) {
        if (!this.callbacks.generateDirectorNotesSynopsis) {
            return { success: false, synopsis: '', error: "Director's Notes synopsis not available" };
        }
        return this.callbacks.generateDirectorNotesSynopsis(lookbackDays, provider);
    }
    async notifyToast(params) {
        if (!this.callbacks.notifyToast)
            return false;
        return this.callbacks.notifyToast(params);
    }
    async cadenzaView(params) {
        if (!this.callbacks.cadenzaView)
            return false;
        return this.callbacks.cadenzaView(params);
    }
    async movementView(params) {
        if (!this.callbacks.movementView)
            return false;
        return this.callbacks.movementView(params);
    }
    async getMovementState() {
        if (!this.callbacks.getMovementState)
            return null;
        return this.callbacks.getMovementState();
    }
    async getMovementDesignerInspection(id) {
        if (!this.callbacks.getMovementDesignerInspection)
            return null;
        return this.callbacks.getMovementDesignerInspection(id);
    }
    async interactMovementDesigner(id, action) {
        if (!this.callbacks.interactMovementDesigner) {
            return {
                ok: false,
                action: action.kind,
                selector: action.selector,
                message: 'Movement designer interaction is not configured',
            };
        }
        return this.callbacks.interactMovementDesigner(id, action);
    }
    async notifyCenterFlash(params) {
        if (!this.callbacks.notifyCenterFlash)
            return false;
        return this.callbacks.notifyCenterFlash(params);
    }
    getDebugPackageDeps() {
        return this.callbacks.getDebugPackageDeps?.() ?? null;
    }
    async getMarketplaceManifest(options) {
        if (!this.callbacks.getMarketplaceManifest)
            return null;
        return this.callbacks.getMarketplaceManifest(options);
    }
    async getMarketplaceDocument(playbookPath, filename) {
        if (!this.callbacks.getMarketplaceDocument)
            return null;
        return this.callbacks.getMarketplaceDocument(playbookPath, filename);
    }
    async getMarketplaceReadme(playbookPath) {
        if (!this.callbacks.getMarketplaceReadme)
            return null;
        return this.callbacks.getMarketplaceReadme(playbookPath);
    }
    async importMarketplacePlaybook(sessionId, playbookId, targetFolderName) {
        if (!this.callbacks.importMarketplacePlaybook) {
            return { success: false, error: 'Marketplace import not configured' };
        }
        return this.callbacks.importMarketplacePlaybook(sessionId, playbookId, targetFolderName);
    }
    listDesktopSessions() {
        return this.callbacks.listDesktopSessions?.() ?? [];
    }
    getSessionHistory(tabId, options) {
        return this.callbacks.getSessionHistory?.(tabId, options) ?? null;
    }
    // ============ Setter Methods ============
    setGetSessionsCallback(callback) {
        this.callbacks.getSessions = callback;
    }
    setGetSessionDetailCallback(callback) {
        this.callbacks.getSessionDetail = callback;
    }
    setGetThemeCallback(callback) {
        this.callbacks.getTheme = callback;
    }
    setGetBionifyReadingModeCallback(callback) {
        this.callbacks.getBionifyReadingMode = callback;
    }
    setGetCustomCommandsCallback(callback) {
        this.callbacks.getCustomCommands = callback;
    }
    setWriteToSessionCallback(callback) {
        this.callbacks.writeToSession = callback;
    }
    setExecuteCommandCallback(callback) {
        this.callbacks.executeCommand = callback;
    }
    setInterruptSessionCallback(callback) {
        this.callbacks.interruptSession = callback;
    }
    setSwitchModeCallback(callback) {
        logger_1.logger.info('[CallbackRegistry] setSwitchModeCallback called', LOG_CONTEXT);
        this.callbacks.switchMode = callback;
    }
    setSelectSessionCallback(callback) {
        logger_1.logger.info('[CallbackRegistry] setSelectSessionCallback called', LOG_CONTEXT);
        this.callbacks.selectSession = callback;
    }
    setSelectTabCallback(callback) {
        logger_1.logger.info('[CallbackRegistry] setSelectTabCallback called', LOG_CONTEXT);
        this.callbacks.selectTab = callback;
    }
    setNewTabCallback(callback) {
        logger_1.logger.info('[CallbackRegistry] setNewTabCallback called', LOG_CONTEXT);
        this.callbacks.newTab = callback;
    }
    setCloseTabCallback(callback) {
        logger_1.logger.info('[CallbackRegistry] setCloseTabCallback called', LOG_CONTEXT);
        this.callbacks.closeTab = callback;
    }
    setRenameTabCallback(callback) {
        logger_1.logger.info('[CallbackRegistry] setRenameTabCallback called', LOG_CONTEXT);
        this.callbacks.renameTab = callback;
    }
    setStarTabCallback(callback) {
        this.callbacks.starTab = callback;
    }
    setReopenClosedTabCallback(callback) {
        this.callbacks.reopenClosedTab = callback;
    }
    setSnoozeCommandCallback(callback) {
        this.callbacks.snoozeCommand = callback;
    }
    setAutoRunSteeringCommandCallback(callback) {
        this.callbacks.autoRunSteeringCommand = callback;
    }
    setDiffReviewCommandCallback(callback) {
        this.callbacks.diffReviewCommand = callback;
    }
    setWindowCommandCallback(callback) {
        this.callbacks.windowCommand = callback;
    }
    setReorderTabCallback(callback) {
        this.callbacks.reorderTab = callback;
    }
    setToggleBookmarkCallback(callback) {
        this.callbacks.toggleBookmark = callback;
    }
    setOpenFileTabCallback(callback) {
        this.callbacks.openFileTab = callback;
    }
    setOpenDocumentGraphCallback(callback) {
        this.callbacks.openDocumentGraph = callback;
    }
    setOpenModalCallback(callback) {
        this.callbacks.openModal = callback;
    }
    setRefreshFileTreeCallback(callback) {
        this.callbacks.refreshFileTree = callback;
    }
    setOpenBrowserTabCallback(callback) {
        this.callbacks.openBrowserTab = callback;
    }
    setCloseBrowserTabCallback(callback) {
        this.callbacks.closeBrowserTab = callback;
    }
    setPickBrowserElementCallback(callback) {
        this.callbacks.pickBrowserElement = callback;
    }
    setWriteTerminalTabCallback(callback) {
        this.callbacks.writeTerminalTab = callback;
    }
    setListTerminalTabsCallback(callback) {
        this.callbacks.listTerminalTabs = callback;
    }
    setReadTerminalTabCallback(callback) {
        this.callbacks.readTerminalTab = callback;
    }
    setOpenTerminalTabCallback(callback) {
        this.callbacks.openTerminalTab = callback;
    }
    setNewAITabWithPromptCallback(callback) {
        this.callbacks.newAITabWithPrompt = callback;
    }
    setConsultAgentCallback(callback) {
        this.callbacks.consultAgent = callback;
    }
    setNoteAgentDelegationCallback(callback) {
        this.callbacks.noteAgentDelegation = callback;
    }
    setEnqueueCommandCallback(callback) {
        this.callbacks.enqueueCommand = callback;
    }
    setListQueueCallback(callback) {
        this.callbacks.listQueue = callback;
    }
    setRemoveQueueItemCallback(callback) {
        this.callbacks.removeQueueItem = callback;
    }
    setRefreshAutoRunDocsCallback(callback) {
        this.callbacks.refreshAutoRunDocs = callback;
    }
    setConfigureAutoRunCallback(callback) {
        this.callbacks.configureAutoRun = callback;
    }
    setLaunchGoalRunCallback(callback) {
        this.callbacks.launchGoalRun = callback;
    }
    setSessionAutoRunFolderCallback(callback) {
        this.callbacks.setSessionAutoRunFolder = callback;
    }
    setGetHistoryCallback(callback) {
        this.callbacks.getHistory = callback;
    }
    setGetAutoRunDocsCallback(callback) {
        this.callbacks.getAutoRunDocs = callback;
    }
    setGetAutoRunDocContentCallback(callback) {
        this.callbacks.getAutoRunDocContent = callback;
    }
    setSaveAutoRunDocCallback(callback) {
        this.callbacks.saveAutoRunDoc = callback;
    }
    setStopAutoRunCallback(callback) {
        this.callbacks.stopAutoRun = callback;
    }
    setResetAutoRunDocTasksCallback(callback) {
        this.callbacks.resetAutoRunDocTasks = callback;
    }
    setResumeAutoRunErrorCallback(callback) {
        this.callbacks.resumeAutoRunError = callback;
    }
    setSkipAutoRunDocumentCallback(callback) {
        this.callbacks.skipAutoRunDocument = callback;
    }
    setAbortAutoRunErrorCallback(callback) {
        this.callbacks.abortAutoRunError = callback;
    }
    setListPlaybooksCallback(callback) {
        this.callbacks.listPlaybooks = callback;
    }
    setCreatePlaybookCallback(callback) {
        this.callbacks.createPlaybook = callback;
    }
    setUpdatePlaybookCallback(callback) {
        this.callbacks.updatePlaybook = callback;
    }
    setDeletePlaybookCallback(callback) {
        this.callbacks.deletePlaybook = callback;
    }
    setGetSettingsCallback(callback) {
        this.callbacks.getSettings = callback;
    }
    setSetSettingCallback(callback) {
        this.callbacks.setSetting = callback;
    }
    setGetGroupsCallback(callback) {
        this.callbacks.getGroups = callback;
    }
    setCreateGroupCallback(callback) {
        this.callbacks.createGroup = callback;
    }
    setRenameGroupCallback(callback) {
        this.callbacks.renameGroup = callback;
    }
    setUpdateGroupCallback(callback) {
        this.callbacks.updateGroup = callback;
    }
    setDeleteGroupCallback(callback) {
        this.callbacks.deleteGroup = callback;
    }
    setMoveSessionToGroupCallback(callback) {
        this.callbacks.moveSessionToGroup = callback;
    }
    setCreateSessionCallback(callback) {
        this.callbacks.createSession = callback;
    }
    setCreateWorktreeSessionCallback(callback) {
        this.callbacks.createWorktreeSession = callback;
    }
    setDeleteSessionCallback(callback) {
        this.callbacks.deleteSession = callback;
    }
    setRenameSessionCallback(callback) {
        this.callbacks.renameSession = callback;
    }
    setUpdateSessionCwdCallback(callback) {
        this.callbacks.updateSessionCwd = callback;
    }
    setUpdateSessionSshCallback(callback) {
        this.callbacks.updateSessionSsh = callback;
    }
    setUpdateSessionConfigCallback(callback) {
        this.callbacks.updateSessionConfig = callback;
    }
    setGetGitStatusCallback(callback) {
        this.callbacks.getGitStatus = callback;
    }
    setGetGitDiffCallback(callback) {
        this.callbacks.getGitDiff = callback;
    }
    setGetGitBranchesForSessionCallback(callback) {
        this.callbacks.getGitBranchesForSession = callback;
    }
    setListWorktreesForSessionCallback(callback) {
        this.callbacks.listWorktreesForSession = callback;
    }
    setGetGroupChatsCallback(callback) {
        this.callbacks.getGroupChats = callback;
    }
    setStartGroupChatCallback(callback) {
        this.callbacks.startGroupChat = callback;
    }
    setGetGroupChatStateCallback(callback) {
        this.callbacks.getGroupChatState = callback;
    }
    setStopGroupChatCallback(callback) {
        this.callbacks.stopGroupChat = callback;
    }
    setArchiveGroupChatCallback(callback) {
        this.callbacks.archiveGroupChat = callback;
    }
    setAddGroupChatParticipantCallback(callback) {
        this.callbacks.addGroupChatParticipant = callback;
    }
    setSendGroupChatMessageCallback(callback) {
        this.callbacks.sendGroupChatMessage = callback;
    }
    setMergeContextCallback(callback) {
        this.callbacks.mergeContext = callback;
    }
    setTransferContextCallback(callback) {
        this.callbacks.transferContext = callback;
    }
    setSummarizeContextCallback(callback) {
        this.callbacks.summarizeContext = callback;
    }
    setCreateGistCallback(callback) {
        this.callbacks.createGist = callback;
    }
    setGetCueSubscriptionsCallback(callback) {
        this.callbacks.getCueSubscriptions = callback;
    }
    setToggleCueSubscriptionCallback(callback) {
        this.callbacks.toggleCueSubscription = callback;
    }
    setGetCueActivityCallback(callback) {
        this.callbacks.getCueActivity = callback;
    }
    setTriggerCueSubscriptionCallback(callback) {
        this.callbacks.triggerCueSubscription = callback;
    }
    setGetAchievementsCallback(callback) {
        this.callbacks.getAchievements = callback;
    }
    setGenerateDirectorNotesSynopsisCallback(callback) {
        this.callbacks.generateDirectorNotesSynopsis = callback;
    }
    setNotifyToastCallback(callback) {
        this.callbacks.notifyToast = callback;
    }
    setCadenzaViewCallback(callback) {
        this.callbacks.cadenzaView = callback;
    }
    setMovementViewCallback(callback) {
        this.callbacks.movementView = callback;
    }
    setGetMovementStateCallback(callback) {
        this.callbacks.getMovementState = callback;
    }
    setGetMovementDesignerInspectionCallback(callback) {
        this.callbacks.getMovementDesignerInspection = callback;
    }
    setInteractMovementDesignerCallback(callback) {
        this.callbacks.interactMovementDesigner = callback;
    }
    setNotifyCenterFlashCallback(callback) {
        this.callbacks.notifyCenterFlash = callback;
    }
    setGetDebugPackageDepsCallback(callback) {
        this.callbacks.getDebugPackageDeps = callback;
    }
    setGetMarketplaceManifestCallback(callback) {
        this.callbacks.getMarketplaceManifest = callback;
    }
    setGetMarketplaceDocumentCallback(callback) {
        this.callbacks.getMarketplaceDocument = callback;
    }
    setGetMarketplaceReadmeCallback(callback) {
        this.callbacks.getMarketplaceReadme = callback;
    }
    setImportMarketplacePlaybookCallback(callback) {
        this.callbacks.importMarketplacePlaybook = callback;
    }
    setListDesktopSessionsCallback(callback) {
        this.callbacks.listDesktopSessions = callback;
    }
    setGetSessionHistoryCallback(callback) {
        this.callbacks.getSessionHistory = callback;
    }
    // ============ Check Methods ============
    hasCallback(name) {
        return this.callbacks[name] !== null;
    }
}
exports.CallbackRegistry = CallbackRegistry;
