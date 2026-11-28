"use strict";
/**
 * WebSocket Route for Web Server
 *
 * This module contains the WebSocket route setup extracted from web-server.ts.
 * Handles WebSocket connections, initial state sync, and message delegation.
 *
 * Route: /$TOKEN/ws
 *
 * Connection Flow:
 * 1. Client connects with optional ?sessionId= query param
 * 2. Server sends 'connected' message with client ID
 * 3. Server sends 'sessions_list' with all sessions (enriched with live info)
 * 4. Server sends 'theme' with current theme
 * 5. Server sends 'custom_commands' with available commands
 * 6. Client can send messages which are delegated to WebSocketMessageHandler
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.WsRoute = void 0;
const logger_1 = require("../../utils/logger");
const webLogin_1 = require("../../../shared/webLogin");
const web_login_policy_1 = require("../auth/web-login-policy");
// Logger context for all WebSocket route logs
const LOG_CONTEXT = 'WebServer:WS';
/** RFC 6455 close code for a connection refused on policy grounds. */
const WS_CLOSE_POLICY_VIOLATION = 1008;
/**
 * WebSocket Route Class
 *
 * Encapsulates WebSocket route setup and connection handling.
 * Delegates message handling to WebSocketMessageHandler via callbacks.
 */
class WsRoute {
    constructor(securityToken) {
        this.callbacks = {};
        this.clientIdCounter = 0;
        this.securityToken = securityToken;
    }
    /**
     * Set the callbacks for WebSocket operations
     */
    setCallbacks(callbacks) {
        this.callbacks = callbacks;
    }
    /**
     * Register the WebSocket route on the Fastify server
     */
    registerRoute(server) {
        const token = this.securityToken;
        server.get(`/${token}/ws`, { websocket: true }, (socket, request) => {
            // Origin first, before Web Login: a refused page must not even learn
            // whether a login is required.
            if (this.callbacks.isOriginAllowed?.(request.headers.origin, request.headers.host) !== true) {
                logger_1.logger.warn(`Refused WebSocket from origin ${String(request.headers.origin)}`, LOG_CONTEXT);
                socket.close(WS_CLOSE_POLICY_VIOLATION, 'Origin not allowed');
                return;
            }
            const clientId = `web-client-${++this.clientIdCounter}`;
            // The Web Login gate. The bridge is the whole app, so this is the
            // enforcement point that matters most - a socket minted here can invoke
            // every registered ipcMain handler. Closed BEFORE `onClientConnect`, so
            // an unauthorized socket never enters `webClients` and can never be
            // broadcast to. The dedicated close code is what tells the shim to go to
            // the login page instead of reconnecting forever against a wall.
            //
            // maestro-cli is authorized by the per-boot secret in its upgrade
            // headers, never by arriving over loopback: the tunnel arrives that
            // way too.
            const auth = (0, web_login_policy_1.resolveWebRequestAuth)(request);
            if (!(0, web_login_policy_1.isWebRequestAuthorized)(auth)) {
                logger_1.logger.warn(`Refused unauthenticated WebSocket upgrade (${clientId})`, LOG_CONTEXT);
                socket.close(webLogin_1.WEB_LOGIN_WS_CLOSE_CODE, 'Login required');
                return;
            }
            // Extract sessionId from query string if provided (for session-specific subscriptions)
            const url = new URL(request.url || '', `http://${request.headers.host || 'localhost'}`);
            const sessionId = url.searchParams.get('sessionId') || undefined;
            // A web-desktop client reconnecting after a dropped socket says where it
            // left off. If every frame since then is still buffered it is replayed
            // right after `connected` and the page carries on; otherwise `resumed`
            // is false and the client reloads to resync from scratch. The replay is
            // narrowed by the subscription in THIS URL: a resuming client's
            // subscription is whatever it reconnects with, so a client that changes
            // it mid-session (`subscribe` / `select_session`) must carry the current
            // one in its reconnect URL. The web-desktop bundle never sends either
            // and reconnects as the dashboard client it connected as.
            const sinceParam = url.searchParams.get('since');
            const epochParam = url.searchParams.get('epoch');
            const replay = sinceParam !== null && epochParam !== null
                ? (this.callbacks.resumeBridgeClient?.(epochParam, Number(sinceParam), sessionId) ?? null)
                : null;
            const client = {
                socket,
                id: clientId,
                connectedAt: Date.now(),
                subscribedSessionId: sessionId,
                // Resolved once, here: the cookie is only on the upgrade request, so
                // there is no later point at which a frame can say who sent it.
                ...(auth.user ? { user: auth.user, sessionId: auth.sessionId } : {}),
                // Same moment, same reason: only the upgrade carries the CLI secret.
                ...(auth.cli ? { cli: true } : {}),
            };
            // Notify parent about connection
            this.callbacks.onClientConnect?.(client);
            logger_1.logger.info(`Client connected: ${clientId} (session: ${sessionId || 'dashboard'})`, LOG_CONTEXT);
            // Send connection confirmation
            socket.send(JSON.stringify({
                type: 'connected',
                clientId,
                message: 'Connected to Maestro Web Interface',
                subscribedSessionId: sessionId,
                bridgeEpoch: this.callbacks.getBridgeEpoch?.(),
                bridgeSeq: this.callbacks.getBridgeSeq?.(),
                resumed: replay !== null,
                timestamp: Date.now(),
            }));
            if (replay) {
                logger_1.logger.info(`Resumed ${clientId} with ${replay.length} replayed frame(s)`, LOG_CONTEXT);
                for (const frame of replay)
                    socket.send(frame);
            }
            // Send initial sessions list (all sessions, not just "live" ones)
            if (this.callbacks.getSessions) {
                const allSessions = this.callbacks.getSessions();
                const sessionsWithLiveInfo = allSessions.map((s) => {
                    const liveInfo = this.callbacks.getLiveSessionInfo?.(s.id);
                    return {
                        ...s,
                        agentSessionId: liveInfo?.agentSessionId || s.agentSessionId,
                        liveEnabledAt: liveInfo?.enabledAt,
                        isLive: this.callbacks.isSessionLive?.(s.id) || false,
                    };
                });
                socket.send(JSON.stringify({
                    type: 'sessions_list',
                    sessions: sessionsWithLiveInfo,
                    timestamp: Date.now(),
                }));
            }
            // Send current theme
            if (this.callbacks.getTheme) {
                const theme = this.callbacks.getTheme();
                if (theme) {
                    socket.send(JSON.stringify({
                        type: 'theme',
                        theme,
                        timestamp: Date.now(),
                    }));
                }
            }
            // Send current global Bionify reading-mode setting
            if (this.callbacks.getBionifyReadingMode) {
                socket.send(JSON.stringify({
                    type: 'bionify_reading_mode',
                    enabled: this.callbacks.getBionifyReadingMode(),
                    timestamp: Date.now(),
                }));
            }
            // Send custom AI commands
            if (this.callbacks.getCustomCommands) {
                const customCommands = this.callbacks.getCustomCommands();
                socket.send(JSON.stringify({
                    type: 'custom_commands',
                    commands: customCommands,
                    timestamp: Date.now(),
                }));
            }
            // Send current AutoRun states for all sessions
            if (this.callbacks.getAutoRunStates) {
                const autoRunStates = this.callbacks.getAutoRunStates();
                logger_1.logger.info(`Sending initial AutoRun states to new client: ${autoRunStates.size} active sessions`, LOG_CONTEXT);
                autoRunStates.forEach((state, sid) => {
                    if (state.isRunning) {
                        logger_1.logger.info(`Sending initial AutoRun state for session ${sid}: tasks=${state.completedTasks}/${state.totalTasks}`, LOG_CONTEXT);
                        socket.send(JSON.stringify({
                            type: 'autorun_state',
                            sessionId: sid,
                            state,
                            timestamp: Date.now(),
                        }));
                    }
                });
            }
            // Handle incoming messages
            socket.on('message', (message) => {
                try {
                    const data = JSON.parse(message.toString());
                    this.callbacks.handleMessage?.(clientId, data);
                }
                catch {
                    socket.send(JSON.stringify({
                        type: 'error',
                        message: 'Invalid message format',
                    }));
                }
            });
            // Handle disconnection
            socket.on('close', () => {
                this.callbacks.onClientDisconnect?.(clientId);
                logger_1.logger.info(`Client disconnected: ${clientId}`, LOG_CONTEXT);
            });
            // Handle errors
            socket.on('error', (error) => {
                logger_1.logger.error(`Client error (${clientId})`, LOG_CONTEXT, error);
                this.callbacks.onClientError?.(clientId, error);
            });
        });
        logger_1.logger.debug('WebSocket route registered', LOG_CONTEXT);
    }
}
exports.WsRoute = WsRoute;
