"use strict";
/**
 * Broadcast Service for Web Server
 *
 * This module contains all broadcast methods extracted from web-server.ts.
 * It handles outgoing messages to web clients including session state changes,
 * theme updates, tab changes, and Auto Run state.
 *
 * Broadcast Types:
 * - session_live/session_offline: Session live status changes
 * - session_state_change: Session state transitions (idle, busy, error, connecting)
 * - session_added/session_removed: Session lifecycle events
 * - sessions_list: Full sessions list (for initial sync or bulk updates)
 * - active_session_changed: Active session change in desktop
 * - tabs_changed: Tab array or active tab changes
 * - theme: Theme updates
 * - custom_commands: Custom AI commands updates
 * - autorun_state: Auto Run batch processing state
 * - autorun_docs_changed: Auto Run document list changes
 * - user_input: User input from desktop (for web client sync)
 * - session_output: Session output data
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.BroadcastService = void 0;
const crypto_1 = require("crypto");
const ws_1 = require("ws");
const logger_1 = require("../../utils/logger");
// Logger context for broadcast service logs
const LOG_CONTEXT = 'BroadcastService';
// Replay buffer bounds for resuming a dropped web-desktop socket. A gap that
// outruns the ring (a long sleep, a very busy agent) falls back to the page
// reload it replaced; raise both if that bites.
const REPLAY_MAX_FRAMES = 2000;
const REPLAY_MAX_BYTES = 8 * 1024 * 1024;
function frameReaches(scope, subscribedSessionId) {
    switch (scope.kind) {
        case 'all':
            return true;
        case 'session':
            return !subscribedSessionId || subscribedSessionId === scope.sessionId;
        case 'subscribers':
            return subscribedSessionId === scope.sessionId;
    }
}
/**
 * Broadcast Service Class
 *
 * Handles all outgoing WebSocket broadcasts to web clients.
 * Uses dependency injection for the web clients map to maintain separation from WebServer class.
 */
class BroadcastService {
    constructor() {
        this.getWebClients = null;
        this.previousAutoRunStates = new Map();
        // Bridge resume. Every frame that reaches a web-desktop client carries a
        // monotonically increasing `seq`, and the most recent frames are kept so a
        // client whose socket dropped can pick up exactly where it left off instead
        // of reloading the page. Mobile browsers suspend the socket on every app
        // switch and screen lock, so without this every return to the tab was a
        // full reload, even when nothing had happened in between. `bridgeEpoch` is
        // minted per server instance: a client that last spoke to a different run
        // cannot be resumed, because that run's counter means nothing here.
        this.bridgeEpoch = (0, crypto_1.randomUUID)();
        this.bridgeSeq = 0;
        this.replayFrames = [];
        this.replayBytes = 0;
    }
    /**
     * Set the callback for getting web clients
     */
    setGetWebClientsCallback(callback) {
        this.getWebClients = callback;
    }
    /**
     * Serialize a frame for the wire, stamping it with the next `seq` and
     * recording it for {@link resumeBridgeClient}.
     */
    stampForBridge(message, scope) {
        const seq = ++this.bridgeSeq;
        const data = JSON.stringify({ ...message, seq });
        const frame = { seq, data, bytes: Buffer.byteLength(data), scope };
        this.replayFrames.push(frame);
        this.replayBytes += frame.bytes;
        while (this.replayFrames.length > REPLAY_MAX_FRAMES || this.replayBytes > REPLAY_MAX_BYTES) {
            const dropped = this.replayFrames.shift();
            if (!dropped)
                break;
            this.replayBytes -= dropped.bytes;
        }
        return frame;
    }
    /** Send a stamped frame to every open client its scope reaches. */
    deliver(frame) {
        if (!this.getWebClients)
            return;
        for (const client of this.getWebClients().values()) {
            if (client.socket.readyState === ws_1.WebSocket.OPEN &&
                frameReaches(frame.scope, client.subscribedSessionId)) {
                client.socket.send(frame.data);
            }
        }
    }
    /**
     * Frames a reconnecting web-desktop client has not seen yet, oldest first,
     * narrowed to the ones its subscription would have received live. `null`
     * means it cannot be resumed - it last spoke to a different server run, or
     * the gap outran the replay buffer - and must reload to resync.
     */
    resumeBridgeClient(epoch, lastSeq, subscribedSessionId) {
        if (epoch !== this.bridgeEpoch ||
            !Number.isInteger(lastSeq) ||
            lastSeq < 0 ||
            lastSeq > this.bridgeSeq) {
            return null;
        }
        if (lastSeq === this.bridgeSeq)
            return [];
        const oldest = this.replayFrames[0]?.seq;
        if (oldest === undefined || oldest > lastSeq + 1)
            return null;
        return this.replayFrames
            .filter((frame) => frame.seq > lastSeq && frameReaches(frame.scope, subscribedSessionId))
            .map((frame) => frame.data);
    }
    /**
     * The counter as it stands right now. Sent in the `connected` frame so a
     * fresh client starts its `lastSeq` here: nothing broadcast before it
     * connected is a frame it missed, and without this baseline a socket that
     * dropped before the first broadcast reconnected with `since=0`, which
     * either replayed history from before the tab opened or forced a reload
     * once seq 1 had been evicted.
     */
    getBridgeSeq() {
        return this.bridgeSeq;
    }
    /**
     * Broadcast a message to all connected web clients
     */
    broadcastToAll(message) {
        if (!this.getWebClients)
            return;
        this.deliver(this.stampForBridge(message, { kind: 'all' }));
    }
    /**
     * Broadcast a message to clients subscribed to a specific session
     */
    broadcastToSession(sessionId, message) {
        if (!this.getWebClients)
            return;
        this.deliver(this.stampForBridge(message, { kind: 'session', sessionId }));
    }
    /**
     * Broadcast a notification event to all connected web clients
     */
    broadcastNotificationEvent(event) {
        this.broadcastToAll({
            type: 'notification_event',
            ...event,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast a session state change to all connected web clients
     * Called when any session's state changes (idle, busy, error, connecting)
     */
    broadcastSessionStateChange(sessionId, state, additionalData) {
        this.broadcastToAll({
            type: 'session_state_change',
            sessionId,
            state,
            ...additionalData,
            timestamp: Date.now(),
        });
        // Trigger notification events on state transitions
        if (state === 'idle') {
            this.broadcastNotificationEvent({
                eventType: 'agent_complete',
                sessionId,
                sessionName: additionalData?.name ?? sessionId,
                message: 'Agent finished processing',
                severity: 'info',
            });
        }
        else if (state === 'error') {
            this.broadcastNotificationEvent({
                eventType: 'agent_error',
                sessionId,
                sessionName: additionalData?.name ?? sessionId,
                message: 'Agent encountered an error',
                severity: 'error',
            });
        }
    }
    /**
     * Broadcast when a session is added
     */
    broadcastSessionAdded(session) {
        this.broadcastToAll({
            type: 'session_added',
            session,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast when a session is removed
     */
    broadcastSessionRemoved(sessionId) {
        this.broadcastToAll({
            type: 'session_removed',
            sessionId,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast the full sessions list to all connected web clients
     * Used for initial sync or bulk updates
     */
    broadcastSessionsList(sessions) {
        this.broadcastToAll({
            type: 'sessions_list',
            sessions,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast active session change to all connected web clients
     * Called when the user switches sessions in the desktop app
     */
    broadcastActiveSessionChange(sessionId) {
        this.broadcastToAll({
            type: 'active_session_changed',
            sessionId,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast tab inventory to all connected web clients.
     * `activeTabChanged` is true only for an explicit desktop selection, not for
     * lifecycle replacements such as closing the active tab.
     */
    broadcastTabsChange(sessionId, aiTabs, activeTabId, activeTabChanged = false) {
        this.broadcastToAll({
            type: 'tabs_changed',
            sessionId,
            aiTabs,
            activeTabId,
            activeTabChanged,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast theme change to all connected web clients
     * Called when the user changes the theme in the desktop app
     */
    broadcastThemeChange(theme) {
        this.broadcastToAll({
            type: 'theme',
            theme,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast Bionify reading-mode changes to all connected web clients
     * Called when the user toggles the global reading-mode setting in the desktop app
     */
    broadcastBionifyReadingModeChange(enabled) {
        this.broadcastToAll({
            type: 'bionify_reading_mode',
            enabled,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast custom commands update to all connected web clients
     * Called when the user modifies custom AI commands in the desktop app
     */
    broadcastCustomCommands(commands) {
        this.broadcastToAll({
            type: 'custom_commands',
            commands,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast settings change to all connected web clients
     * Called when a setting is modified (from web or desktop)
     */
    broadcastSettingsChanged(settings) {
        this.broadcastToAll({
            type: 'settings_changed',
            settings,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast groups change to all connected web clients
     * Called when groups are created, renamed, deleted, or sessions are moved
     */
    broadcastGroupsChanged(groups) {
        this.broadcastToAll({
            type: 'groups_changed',
            groups,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast AutoRun state to all connected web clients
     * Called when batch processing starts, progresses, or stops
     */
    broadcastAutoRunState(sessionId, state) {
        logger_1.logger.info(`[AutoRun Broadcast] sessionId=${sessionId}, isRunning=${state?.isRunning}, tasks=${state?.completedTasks}/${state?.totalTasks}`, LOG_CONTEXT);
        this.broadcastToAll({
            type: 'autorun_state',
            sessionId,
            state,
            timestamp: Date.now(),
        });
        // Detect transitions for notification events
        const previous = this.previousAutoRunStates.get(sessionId);
        if (state) {
            // Detect autorun_complete: running → not running
            if (previous?.running && !state.isRunning) {
                this.broadcastNotificationEvent({
                    eventType: 'autorun_complete',
                    sessionId,
                    sessionName: sessionId,
                    message: `Auto Run finished (${state.completedTasks}/${state.totalTasks} tasks)`,
                    severity: 'info',
                });
            }
            // Detect autorun_task_complete: completedTasks increased
            if (previous && state.completedTasks > previous.completedTasks) {
                this.broadcastNotificationEvent({
                    eventType: 'autorun_task_complete',
                    sessionId,
                    sessionName: sessionId,
                    message: `Task ${state.completedTasks}/${state.totalTasks} completed`,
                    severity: 'info',
                });
            }
            // Update previous state
            this.previousAutoRunStates.set(sessionId, {
                running: state.isRunning,
                completedTasks: state.completedTasks,
            });
        }
        else {
            // State cleared - remove tracking
            this.previousAutoRunStates.delete(sessionId);
        }
    }
    /**
     * Broadcast Auto Run documents changed to all connected web clients
     * Called when Auto Run documents are added, removed, or modified
     */
    broadcastAutoRunDocsChanged(sessionId, documents) {
        this.broadcastToAll({
            type: 'autorun_docs_changed',
            sessionId,
            documents,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast user input to web clients subscribed to a session
     * Called when a command is sent from the desktop app so web clients stay in sync
     */
    broadcastUserInput(sessionId, command, inputMode) {
        this.broadcastToSession(sessionId, {
            type: 'user_input',
            sessionId,
            command,
            inputMode,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast session live status change
     * Called when a session is marked as live (visible in web interface)
     */
    broadcastSessionLive(sessionId, agentSessionId) {
        this.broadcastToAll({
            type: 'session_live',
            sessionId,
            agentSessionId,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast session offline status change
     * Called when a session is marked as offline (no longer visible in web interface)
     */
    broadcastSessionOffline(sessionId) {
        this.broadcastToAll({
            type: 'session_offline',
            sessionId,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast a group chat message to all connected web clients
     */
    broadcastGroupChatMessage(chatId, message) {
        this.broadcastToAll({
            type: 'group_chat_message',
            chatId,
            message,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast a group chat state change to all connected web clients
     */
    broadcastGroupChatStateChange(chatId, state) {
        this.broadcastToAll({
            type: 'group_chat_state_change',
            chatId,
            ...state,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast context operation progress to all connected web clients
     */
    broadcastContextOperationProgress(sessionId, operation, progress) {
        this.broadcastToAll({
            type: 'context_operation_progress',
            sessionId,
            operation,
            progress,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast context operation completion to all connected web clients
     */
    broadcastContextOperationComplete(sessionId, operation, success) {
        this.broadcastToAll({
            type: 'context_operation_complete',
            sessionId,
            operation,
            success,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast a Cue activity event to all connected web clients
     */
    broadcastCueActivity(entry) {
        this.broadcastToAll({
            type: 'cue_activity_event',
            entry,
            timestamp: Date.now(),
        });
    }
    /**
     * Broadcast a tool execution event for the thinking stream
     */
    broadcastToolEvent(sessionId, tabId, toolLog) {
        // Only send tool events to clients explicitly subscribed to this session.
        // Unlike broadcastToSession, this excludes unsubscribed clients (e.g., dashboard/overview)
        // to avoid unnecessary fan-out of high-volume, potentially sensitive tool data.
        // Stamped like every other frame, so a tool event lost to a dropped socket
        // is replayed on resume instead of silently vanishing from the stream.
        if (!this.getWebClients)
            return;
        this.deliver(this.stampForBridge({ type: 'tool_event', sessionId, tabId, toolLog, timestamp: Date.now() }, { kind: 'subscribers', sessionId }));
    }
    /**
     * Broadcast Cue subscriptions changed to all connected web clients
     */
    broadcastCueSubscriptionsChanged(subscriptions) {
        this.broadcastToAll({
            type: 'cue_subscriptions_changed',
            subscriptions,
            timestamp: Date.now(),
        });
    }
}
exports.BroadcastService = BroadcastService;
