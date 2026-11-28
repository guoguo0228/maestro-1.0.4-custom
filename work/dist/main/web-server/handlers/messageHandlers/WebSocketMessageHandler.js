"use strict";
/**
 * WebSocket Message Handlers for Web Server
 *
 * This module contains all WebSocket message handlers extracted from web-server.ts.
 * It handles incoming messages from web clients including commands, mode switching,
 * session/tab management, and health checks.
 *
 * Message Types Handled:
 * - ping: Health check, responds with pong
 * - subscribe: Subscribe to session updates
 * - send_command: Execute command in session (AI or terminal)
 * - switch_mode: Switch between AI and terminal mode
 * - select_session: Select/switch to a session in desktop
 * - get_sessions: Request updated sessions list
 * - select_tab: Select a tab within a session
 * - new_tab: Create a new tab within a session
 * - close_tab: Close a tab within a session
 * - rename_tab: Rename a tab within a session
 * - open_file_tab: Open a file in a preview tab
 * - open_document_graph: Render the Document Graph over a file set or directory
 * - refresh_file_tree: Refresh the file tree for a session
 * - get_file_tree: Read directory tree from filesystem for web file explorer
 * - get_settings: Fetch current web settings
 * - set_setting: Modify a single setting (allowlisted keys only)
 * - list_desktop_sessions: Enumerate open AI tabs across all agents (CLI: `session list`)
 * - get_session_history: Return tab conversation history with --since/--tail filters (CLI: `session show`)
 *
 * Auto Run message types (refresh_auto_run_docs, configure_auto_run, get_auto_run_docs,
 * get_auto_run_state, get_auto_run_document, save_auto_run_document, stop_auto_run, etc.)
 * are handled by ./autoRun.
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebSocketMessageHandler = void 0;
const electron_1 = require("electron");
const logger_1 = require("../../../utils/logger");
const sentry_1 = require("../../../utils/sentry");
const build_info_1 = require("../../../utils/build-info");
const shared_1 = require("./shared");
const commands_1 = require("./commands");
const sessions_1 = require("./sessions");
const fileTree_1 = require("./fileTree");
const notifications_1 = require("./notifications");
const cadenza_1 = require("./cadenza");
const movement_1 = require("./movement");
const profiling_1 = require("./profiling");
const sshReachability_1 = require("./sshReachability");
const liveMode_1 = require("./liveMode");
const feedback_1 = require("./feedback");
const marketplace_1 = require("./marketplace");
const plugins_1 = require("./plugins");
const models_1 = require("./models");
const autoRun_1 = require("./autoRun");
const snooze_1 = require("./snooze");
const autoRunSteering_1 = require("./autoRunSteering");
const diffReview_1 = require("./diffReview");
const promptLinks_1 = require("./promptLinks");
const windows_1 = require("./windows");
const tabs_1 = require("./tabs");
const settings_1 = require("./settings");
const terminal_1 = require("./terminal");
const git_1 = require("./git");
const groups_1 = require("./groups");
const groupChat_1 = require("./groupChat");
const contextOps_1 = require("./contextOps");
const cue_1 = require("./cue");
const queue_1 = require("./queue");
const playbooks_1 = require("./playbooks");
const stats_1 = require("./stats");
const usageDashboard_1 = require("./usageDashboard");
/**
 * WebSocket Message Handler Class
 *
 * Handles all incoming WebSocket messages from web clients.
 * Uses dependency injection for callbacks to maintain separation from WebServer class.
 */
class WebSocketMessageHandler {
    constructor() {
        this.callbacks = {};
    }
    /**
     * Set the callbacks for message handling
     */
    setCallbacks(callbacks) {
        this.callbacks = { ...this.callbacks, ...callbacks };
    }
    /**
     * Helper to send a JSON message to a client with timestamp
     */
    send(client, data) {
        client.socket.send(JSON.stringify({ ...data, timestamp: Date.now() }));
    }
    /**
     * Helper to send an error message to a client
     */
    sendError(client, message, extra) {
        this.send(client, { type: 'error', message, ...extra });
    }
    /**
     * Report a handler exception to Sentry and send an error response. Use in
     * `.catch(...)` blocks where we'd otherwise silently swallow the cause -
     * lets us keep the user-facing message tight while preserving production
     * diagnostics.
     */
    reportHandlerError(client, error, handler, extra, userMessagePrefix) {
        const err = error instanceof Error ? error : new Error(String(error));
        (0, sentry_1.captureException)(err, { extra: { area: 'web-server', handler, ...extra } });
        this.sendError(client, `${userMessagePrefix}: ${err.message}`);
    }
    /**
     * Bundles callbacks and the response-sending helpers for domain handler
     * modules extracted out of this class (e.g. `./autoRun`).
     */
    get ctx() {
        return {
            callbacks: this.callbacks,
            send: this.send.bind(this),
            sendError: this.sendError.bind(this),
            reportHandlerError: this.reportHandlerError.bind(this),
        };
    }
    /**
     * Handle incoming WebSocket message from a web client
     *
     * @param client - The web client connection info
     * @param message - The parsed message from the client
     */
    handleMessage(client, message) {
        // Log all incoming messages for debugging
        logger_1.logger.info(`[Web] handleWebClientMessage: type=${message.type}, clientId=${client.id}`, shared_1.LOG_CONTEXT);
        switch (message.type) {
            case 'ping':
                this.handlePing(client);
                break;
            case 'subscribe':
                this.handleSubscribe(client, message);
                break;
            case 'send_command':
                (0, commands_1.handleSendCommand)(this.ctx, client, message);
                break;
            case 'cross_agent_ask':
                (0, commands_1.handleCrossAgentAsk)(this.ctx, client, message);
                break;
            case 'switch_mode':
                (0, commands_1.handleSwitchMode)(this.ctx, client, message);
                break;
            case 'select_session':
                (0, commands_1.handleSelectSession)(this.ctx, client, message);
                break;
            case 'get_sessions':
                (0, sessions_1.handleGetSessions)(this.ctx, client);
                break;
            case 'get_app_info':
                this.handleGetAppInfo(client, message);
                break;
            case 'select_tab':
                (0, tabs_1.handleSelectTab)(this.ctx, client, message);
                break;
            case 'new_tab':
                (0, tabs_1.handleNewTab)(this.ctx, client, message);
                break;
            case 'close_tab':
                (0, tabs_1.handleCloseTab)(this.ctx, client, message);
                break;
            case 'rename_tab':
                (0, tabs_1.handleRenameTab)(this.ctx, client, message);
                break;
            case 'star_tab':
                (0, tabs_1.handleStarTab)(this.ctx, client, message);
                break;
            case 'reopen_closed_tab':
                (0, tabs_1.handleReopenClosedTab)(this.ctx, client, message);
                break;
            case 'snooze_command':
                (0, snooze_1.handleSnoozeCommand)(this.ctx, client, message);
                break;
            case 'auto_run_steering_command':
                (0, autoRunSteering_1.handleAutoRunSteeringCommand)(this.ctx, client, message);
                break;
            case 'diff_review_command':
                (0, diffReview_1.handleDiffReviewCommand)(this.ctx, client, message);
                break;
            case 'prompt_link_command':
                void (0, promptLinks_1.handlePromptLinkCommand)(this.ctx, client, message);
                break;
            case 'window_command':
                (0, windows_1.handleWindowCommand)(this.ctx, client, message);
                break;
            case 'reorder_tab':
                (0, tabs_1.handleReorderTab)(this.ctx, client, message);
                break;
            case 'toggle_bookmark':
                (0, tabs_1.handleToggleBookmark)(this.ctx, client, message);
                break;
            case 'open_file_tab':
                (0, tabs_1.handleOpenFileTab)(this.ctx, client, message);
                break;
            case 'open_document_graph':
                (0, tabs_1.handleOpenDocumentGraph)(this.ctx, client, message);
                break;
            case 'write_terminal_tab':
                void (0, tabs_1.handleWriteTerminalTab)(this.ctx, client, message);
                break;
            case 'list_terminal_tabs':
                void (0, tabs_1.handleListTerminalTabs)(this.ctx, client, message);
                break;
            case 'read_terminal_tab':
                void (0, tabs_1.handleReadTerminalTab)(this.ctx, client, message);
                break;
            case 'open_modal':
                (0, tabs_1.handleOpenModal)(this.ctx, client, message);
                break;
            case 'open_browser_tab':
                (0, tabs_1.handleOpenBrowserTab)(this.ctx, client, message);
                break;
            case 'close_browser_tab':
                (0, tabs_1.handleCloseBrowserTab)(this.ctx, client, message);
                break;
            case 'pick_browser_element':
                (0, tabs_1.handlePickBrowserElement)(this.ctx, client, message);
                break;
            case 'open_terminal_tab':
                (0, tabs_1.handleOpenTerminalTab)(this.ctx, client, message);
                break;
            case 'new_ai_tab_with_prompt':
                (0, tabs_1.handleNewAITabWithPrompt)(this.ctx, client, message);
                break;
            case 'enqueue_command':
                (0, queue_1.handleEnqueueCommand)(this.ctx, client, message);
                break;
            case 'list_queue':
                (0, queue_1.handleListQueue)(this.ctx, client, message);
                break;
            case 'remove_queue_item':
                (0, queue_1.handleRemoveQueueItem)(this.ctx, client, message);
                break;
            case 'refresh_file_tree':
                (0, fileTree_1.handleRefreshFileTree)(this.ctx, client, message);
                break;
            case 'get_file_tree':
                (0, fileTree_1.handleGetFileTree)(this.ctx, client, message);
                break;
            case 'refresh_auto_run_docs':
                (0, autoRun_1.handleRefreshAutoRunDocs)(this.ctx, client, message);
                break;
            case 'configure_auto_run':
                (0, autoRun_1.handleConfigureAutoRun)(this.ctx, client, message);
                break;
            case 'launch_goal_run':
                (0, autoRun_1.handleLaunchGoalRun)(this.ctx, client, message);
                break;
            case 'create_worktree_session':
                (0, sessions_1.handleCreateWorktreeSession)(this.ctx, client, message);
                break;
            case 'set_auto_run_folder':
                (0, autoRun_1.handleSetAutoRunFolder)(this.ctx, client, message);
                break;
            case 'get_auto_run_docs':
                (0, autoRun_1.handleGetAutoRunDocs)(this.ctx, client, message);
                break;
            case 'get_auto_run_state':
                (0, autoRun_1.handleGetAutoRunState)(this.ctx, client, message);
                break;
            case 'get_auto_run_document':
                (0, autoRun_1.handleGetAutoRunDocument)(this.ctx, client, message);
                break;
            case 'save_auto_run_document':
                (0, autoRun_1.handleSaveAutoRunDocument)(this.ctx, client, message);
                break;
            case 'stop_auto_run':
                (0, autoRun_1.handleStopAutoRun)(this.ctx, client, message);
                break;
            case 'reset_auto_run_doc_tasks':
                (0, autoRun_1.handleResetAutoRunDocTasks)(this.ctx, client, message);
                break;
            case 'resume_auto_run_error':
                (0, autoRun_1.handleResumeAutoRunError)(this.ctx, client, message);
                break;
            case 'skip_auto_run_document':
                (0, autoRun_1.handleSkipAutoRunDocument)(this.ctx, client, message);
                break;
            case 'abort_auto_run_error':
                (0, autoRun_1.handleAbortAutoRunError)(this.ctx, client, message);
                break;
            case 'list_playbooks':
                (0, playbooks_1.handleListPlaybooks)(this.ctx, client, message);
                break;
            case 'create_playbook':
                (0, playbooks_1.handleCreatePlaybook)(this.ctx, client, message);
                break;
            case 'update_playbook':
                (0, playbooks_1.handleUpdatePlaybook)(this.ctx, client, message);
                break;
            case 'delete_playbook':
                (0, playbooks_1.handleDeletePlaybook)(this.ctx, client, message);
                break;
            case 'get_settings':
                (0, settings_1.handleGetSettings)(this.ctx, client, message);
                break;
            case 'set_setting':
                (0, settings_1.handleSetSetting)(this.ctx, client, message);
                break;
            case 'create_session':
                (0, sessions_1.handleCreateSession)(this.ctx, client, message);
                break;
            case 'delete_session':
                (0, sessions_1.handleDeleteSession)(this.ctx, client, message);
                break;
            case 'rename_session':
                (0, sessions_1.handleRenameSession)(this.ctx, client, message);
                break;
            case 'update_session_cwd':
                (0, sessions_1.handleUpdateSessionCwd)(this.ctx, client, message);
                break;
            case 'update_session_ssh':
                (0, sessions_1.handleUpdateSessionSsh)(this.ctx, client, message);
                break;
            case 'update_session_config':
                (0, sessions_1.handleUpdateSessionConfig)(this.ctx, client, message);
                break;
            case 'get_groups':
                (0, groups_1.handleGetGroups)(this.ctx, client, message);
                break;
            case 'create_group':
                (0, groups_1.handleCreateGroup)(this.ctx, client, message);
                break;
            case 'rename_group':
                (0, groups_1.handleRenameGroup)(this.ctx, client, message);
                break;
            case 'update_group':
                (0, groups_1.handleUpdateGroup)(this.ctx, client, message);
                break;
            case 'delete_group':
                (0, groups_1.handleDeleteGroup)(this.ctx, client, message);
                break;
            case 'move_session_to_group':
                (0, groups_1.handleMoveSessionToGroup)(this.ctx, client, message);
                break;
            case 'get_git_status':
                (0, git_1.handleGetGitStatus)(this.ctx, client, message);
                break;
            case 'get_git_diff':
                (0, git_1.handleGetGitDiff)(this.ctx, client, message);
                break;
            case 'get_git_branches':
                (0, git_1.handleGetGitBranches)(this.ctx, client, message);
                break;
            case 'list_worktrees':
                (0, git_1.handleListWorktrees)(this.ctx, client, message);
                break;
            case 'get_group_chats':
                (0, groupChat_1.handleGetGroupChats)(this.ctx, client, message);
                break;
            case 'start_group_chat':
                (0, groupChat_1.handleStartGroupChat)(this.ctx, client, message);
                break;
            case 'get_group_chat_state':
                (0, groupChat_1.handleGetGroupChatState)(this.ctx, client, message);
                break;
            case 'send_group_chat_message':
                (0, groupChat_1.handleSendGroupChatMessage)(this.ctx, client, message);
                break;
            case 'stop_group_chat':
                (0, groupChat_1.handleStopGroupChat)(this.ctx, client, message);
                break;
            case 'archive_group_chat':
                (0, groupChat_1.handleArchiveGroupChat)(this.ctx, client, message);
                break;
            case 'add_group_chat_participant':
                (0, groupChat_1.handleAddGroupChatParticipant)(this.ctx, client, message);
                break;
            case 'merge_context':
                (0, contextOps_1.handleMergeContext)(this.ctx, client, message);
                break;
            case 'transfer_context':
                (0, contextOps_1.handleTransferContext)(this.ctx, client, message);
                break;
            case 'summarize_context':
                (0, contextOps_1.handleSummarizeContext)(this.ctx, client, message);
                break;
            case 'create_gist':
                (0, contextOps_1.handleCreateGist)(this.ctx, client, message);
                break;
            case 'get_cue_subscriptions':
                (0, cue_1.handleGetCueSubscriptions)(this.ctx, client, message);
                break;
            case 'toggle_cue_subscription':
                (0, cue_1.handleToggleCueSubscription)(this.ctx, client, message);
                break;
            case 'get_cue_activity':
                (0, cue_1.handleGetCueActivity)(this.ctx, client, message);
                break;
            case 'trigger_cue_subscription':
                (0, cue_1.handleTriggerCueSubscription)(this.ctx, client, message);
                break;
            case 'cue_pipeline_list':
                (0, cue_1.handleCuePipelineList)(this.ctx, client, message);
                break;
            case 'cue_pipeline_get':
                (0, cue_1.handleCuePipelineGet)(this.ctx, client, message);
                break;
            case 'cue_pipeline_set':
                (0, cue_1.handleCuePipelineSet)(this.ctx, client, message);
                break;
            case 'cue_pipeline_remove':
                (0, cue_1.handleCuePipelineRemove)(this.ctx, client, message);
                break;
            case 'get_achievements':
                (0, stats_1.handleGetAchievements)(this.ctx, client, message);
                break;
            case 'get_stats_aggregation':
                (0, stats_1.handleGetStatsAggregation)(this.ctx, client, message);
                break;
            case 'get_token_usage':
                (0, stats_1.handleGetTokenUsage)(this.ctx, client, message);
                break;
            case 'get_stats_indexing':
                (0, stats_1.handleGetStatsIndexing)(this.ctx, client, message);
                break;
            case 'stats_query':
                (0, stats_1.handleStatsQuery)(this.ctx, client, message);
                break;
            case 'get_delegation_stats':
                (0, usageDashboard_1.handleGetDelegationStats)(this.ctx, client, message);
                break;
            case 'get_cue_stats':
                (0, usageDashboard_1.handleGetCueStats)(this.ctx, client, message);
                break;
            case 'get_plan_usage':
                (0, usageDashboard_1.handleGetPlanUsage)(this.ctx, client, message);
                break;
            case 'get_agent_count_stats':
                (0, usageDashboard_1.handleGetAgentCountStats)(this.ctx, client, message);
                break;
            case 'get_activity_stats':
                (0, usageDashboard_1.handleGetActivityStats)(this.ctx, client, message);
                break;
            case 'stats_export':
                (0, usageDashboard_1.handleStatsExport)(this.ctx, client, message);
                break;
            case 'generate_director_notes_synopsis':
                (0, stats_1.handleGenerateDirectorNotesSynopsis)(this.ctx, client, message);
                break;
            case 'terminal_write':
                (0, terminal_1.handleTerminalWrite)(this.ctx, client, message);
                break;
            case 'terminal_resize':
                (0, terminal_1.handleTerminalResize)(this.ctx, client, message);
                break;
            case 'notification_inbox':
                void (0, notifications_1.handleNotificationInbox)(this.ctx, client, message);
                break;
            case 'notify_toast':
                (0, notifications_1.handleNotifyToast)(this.ctx, client, message);
                break;
            case 'movement':
                (0, movement_1.handleMovement)(this.ctx, client, message);
                break;
            case 'get_movement_state':
                (0, movement_1.handleGetMovementState)(this.ctx, client, message);
                break;
            case 'get_movement_designer_inspection':
                (0, movement_1.handleGetMovementDesignerInspection)(this.ctx, client, message);
                break;
            case 'interact_movement_designer':
                (0, movement_1.handleInteractMovementDesigner)(this.ctx, client, message);
                break;
            case 'cadenza':
                (0, cadenza_1.handleCadenza)(this.ctx, client, message);
                break;
            case 'notify_center_flash':
                (0, notifications_1.handleNotifyCenterFlash)(this.ctx, client, message);
                break;
            case 'profiling_start':
                void (0, profiling_1.handleProfilingStart)(this.ctx, client, message);
                break;
            case 'profiling_stop':
                void (0, profiling_1.handleProfilingStop)(this.ctx, client, message);
                break;
            case 'profiling_status':
                (0, profiling_1.handleProfilingStatus)(this.ctx, client, message);
                break;
            case 'ssh_reachability_status':
                (0, sshReachability_1.handleSshReachabilityStatus)(this.ctx, client, message);
                break;
            case 'ssh_reachability_check':
                void (0, sshReachability_1.handleSshReachabilityCheck)(this.ctx, client, message);
                break;
            case 'live_status':
                void (0, liveMode_1.handleLiveStatus)(this.ctx, client, message);
                break;
            case 'live_start':
                (0, liveMode_1.handleLiveStart)(this.ctx, client, message);
                break;
            case 'live_stop':
                (0, liveMode_1.handleLiveStop)(this.ctx, client, message);
                break;
            case 'live_tunnel_start':
                void (0, liveMode_1.handleLiveTunnelStart)(this.ctx, client, message);
                break;
            case 'live_tunnel_stop':
                void (0, liveMode_1.handleLiveTunnelStop)(this.ctx, client, message);
                break;
            case 'support_package_create':
                void (0, feedback_1.handleSupportPackageCreate)(this.ctx, client, message);
                break;
            case 'feedback_check_auth':
                void (0, feedback_1.handleFeedbackCheckAuth)(this.ctx, client, message);
                break;
            case 'feedback_search':
                void (0, feedback_1.handleFeedbackSearch)(this.ctx, client, message);
                break;
            case 'feedback_gh_login_command':
                void (0, feedback_1.handleFeedbackGhLoginCommand)(this.ctx, client, message);
                break;
            case 'feedback_submit':
                void (0, feedback_1.handleFeedbackSubmit)(this.ctx, client, message);
                break;
            case 'feedback_subscribe':
                void (0, feedback_1.handleFeedbackSubscribe)(this.ctx, client, message);
                break;
            case 'feedback_accounts':
                void (0, feedback_1.handleFeedbackAccounts)(this.ctx, client, message);
                break;
            case 'feedback_diagnose':
                void (0, feedback_1.handleFeedbackDiagnose)(this.ctx, client, message);
                break;
            case 'list_agent_models':
                void (0, models_1.handleListAgentModels)(this.ctx, client, message);
                break;
            case 'marketplace_get_manifest':
                (0, marketplace_1.handleMarketplaceGetManifest)(this.ctx, client, message);
                break;
            case 'marketplace_get_document':
                (0, marketplace_1.handleMarketplaceGetDocument)(this.ctx, client, message);
                break;
            case 'marketplace_get_readme':
                (0, marketplace_1.handleMarketplaceGetReadme)(this.ctx, client, message);
                break;
            case 'marketplace_import_playbook':
                (0, marketplace_1.handleMarketplaceImportPlaybook)(this.ctx, client, message);
                break;
            case 'list_desktop_sessions':
                (0, sessions_1.handleListDesktopSessions)(this.ctx, client, message);
                break;
            case 'plugins_list_tools':
                (0, plugins_1.handlePluginsListTools)(this.ctx, client, message);
                break;
            case 'plugins_call_tool':
                void (0, plugins_1.handlePluginsCallTool)(this.ctx, client, message);
                break;
            case 'get_session_history':
                (0, sessions_1.handleGetSessionHistory)(this.ctx, client, message);
                break;
            case 'bridge.invoke':
                void this.handleBridgeInvoke(client, message);
                break;
            default:
                this.handleUnknown(client, message);
        }
    }
    /**
     * Generic IPC bridge - dispatch a bridge.invoke message to the matching
     * ipcMain handler and return the result/error as a bridge.response. This
     * backs the web-desktop bundle, the default browser interface.
     */
    async handleBridgeInvoke(client, message) {
        const { handleBridgeInvoke } = await Promise.resolve().then(() => __importStar(require('../bridgeHandlers')));
        await handleBridgeInvoke(client, message, (c, payload) => c.socket.send(JSON.stringify(payload)));
    }
    /**
     * Handle ping message - respond with pong
     */
    handlePing(client) {
        this.send(client, { type: 'pong' });
    }
    /**
     * Handle subscribe message - update client's session subscription
     */
    handleSubscribe(client, message) {
        if (message.sessionId) {
            client.subscribedSessionId = message.sessionId;
        }
        this.send(client, {
            type: 'subscribed',
            sessionId: message.sessionId,
            requestId: message.requestId,
        });
    }
    /**
     * Handle get_sessions message - request updated sessions list
     */
    /**
     * Handle get_app_info message - report the running desktop app's version and the
     * git commit hash it was built from (for `maestro-cli version`). commitHash is ''
     * when the build couldn't determine it (see utils/build-info.ts).
     */
    handleGetAppInfo(client, message) {
        this.send(client, {
            type: 'app_info',
            requestId: message.requestId,
            version: electron_1.app.getVersion(),
            commitHash: (0, build_info_1.getCommitHash)(),
            platform: process.platform,
        });
    }
    /**
     * Handle unknown message types - echo back for debugging
     */
    handleUnknown(client, message) {
        logger_1.logger.debug(`Unknown message type: ${message.type}`, shared_1.LOG_CONTEXT);
        this.send(client, { type: 'echo', originalType: message.type, data: message });
    }
}
exports.WebSocketMessageHandler = WebSocketMessageHandler;
