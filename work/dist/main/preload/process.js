"use strict";
/**
 * Preload API for process management
 *
 * Provides the window.maestro.process namespace for:
 * - Spawning and managing agent/terminal processes
 * - Writing to processes
 * - Handling process events (data, exit, errors)
 * - Remote command execution from web interface
 * - SSH remote execution support
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createProcessApi = createProcessApi;
const core_1 = require("./process/core");
const commandRemote_1 = require("./process/commandRemote");
const tabRemote_1 = require("./process/tabRemote");
const notificationRemote_1 = require("./process/notificationRemote");
const cadenzaMovementRemote_1 = require("./process/cadenzaMovementRemote");
const browserTabRemote_1 = require("./process/browserTabRemote");
const queueRemote_1 = require("./process/queueRemote");
const gistRemote_1 = require("./process/gistRemote");
const cueRemote_1 = require("./process/cueRemote");
const autoRunConfigRemote_1 = require("./process/autoRunConfigRemote");
const autoRunControlRemote_1 = require("./process/autoRunControlRemote");
const diffReviewRemote_1 = require("./process/diffReviewRemote");
const playbookRemote_1 = require("./process/playbookRemote");
const sessionCrudRemote_1 = require("./process/sessionCrudRemote");
const groupCrudRemote_1 = require("./process/groupCrudRemote");
const gitRemote_1 = require("./process/gitRemote");
const groupChatRemote_1 = require("./process/groupChatRemote");
const contextOpsRemote_1 = require("./process/contextOpsRemote");
const settingsRemote_1 = require("./process/settingsRemote");
/**
 * Creates the process API object for preload exposure
 */
function createProcessApi() {
    return {
        ...(0, core_1.createProcessCoreApi)(),
        ...(0, commandRemote_1.createCommandRemoteApi)(),
        ...(0, tabRemote_1.createTabRemoteApi)(),
        ...(0, notificationRemote_1.createNotificationRemoteApi)(),
        ...(0, cadenzaMovementRemote_1.createCadenzaMovementRemoteApi)(),
        ...(0, browserTabRemote_1.createBrowserTabRemoteApi)(),
        ...(0, queueRemote_1.createQueueRemoteApi)(),
        ...(0, autoRunConfigRemote_1.createAutoRunConfigRemoteApi)(),
        ...(0, sessionCrudRemote_1.createSessionCrudRemoteApi)(),
        ...(0, autoRunControlRemote_1.createAutoRunControlRemoteApi)(),
        ...(0, diffReviewRemote_1.createDiffReviewRemoteApi)(),
        ...(0, playbookRemote_1.createPlaybookRemoteApi)(),
        ...(0, settingsRemote_1.createSettingsRemoteApi)(),
        ...(0, groupCrudRemote_1.createGroupCrudRemoteApi)(),
        ...(0, gitRemote_1.createGitRemoteApi)(),
        ...(0, groupChatRemote_1.createGroupChatRemoteApi)(),
        ...(0, contextOpsRemote_1.createContextOpsRemoteApi)(),
        ...(0, gistRemote_1.createGistRemoteApi)(),
        ...(0, cueRemote_1.createCueRemoteApi)(),
    };
}
