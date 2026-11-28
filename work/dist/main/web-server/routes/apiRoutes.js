"use strict";
/**
 * API Routes for Web Server
 *
 * This module contains all REST API route handlers extracted from web-server.ts.
 * Routes are under /$TOKEN/api/* and handle session data, theme, history, and commands.
 *
 * API Endpoints:
 * - GET /api/sessions - List all sessions with live info
 * - GET /api/session/:id - Get single session detail
 * - POST /api/session/:id/send - Send command to session
 * - GET /api/theme - Get current theme
 * - POST /api/session/:id/interrupt - Interrupt session
 * - GET /api/history - Get history entries
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ApiRoutes = void 0;
const logger_1 = require("../../utils/logger");
// Logger context for all API route logs
const LOG_CONTEXT = 'WebServer:API';
/**
 * API Routes Class
 *
 * Encapsulates all REST API route setup logic.
 * Uses dependency injection for callbacks to maintain separation from WebServer class.
 */
class ApiRoutes {
    constructor(securityToken, rateLimitConfig) {
        this.callbacks = {};
        this.securityToken = securityToken;
        this.rateLimitConfig = rateLimitConfig;
    }
    /**
     * Set the callbacks for API operations
     */
    setCallbacks(callbacks) {
        this.callbacks = callbacks;
    }
    /**
     * Update rate limit configuration
     */
    updateRateLimitConfig(config) {
        this.rateLimitConfig = config;
    }
    /**
     * Register all API routes on the Fastify server
     */
    registerRoutes(server) {
        const token = this.securityToken;
        // Get all sessions (not just "live" ones - security token protects access)
        server.get(`/${token}/api/sessions`, {
            config: {
                rateLimit: {
                    max: this.rateLimitConfig.max,
                    timeWindow: this.rateLimitConfig.timeWindow,
                },
            },
        }, async () => {
            const sessions = this.callbacks.getSessions ? this.callbacks.getSessions() : [];
            // Enrich all sessions with live info if available
            const sessionData = sessions.map((s) => {
                const liveInfo = this.callbacks.getLiveSessionInfo?.(s.id);
                return {
                    ...s,
                    agentSessionId: liveInfo?.agentSessionId || s.agentSessionId,
                    liveEnabledAt: liveInfo?.enabledAt,
                    isLive: this.callbacks.isSessionLive?.(s.id) || false,
                };
            });
            return {
                sessions: sessionData,
                count: sessionData.length,
                timestamp: Date.now(),
            };
        });
        // Session detail endpoint - works for any valid session (security token protects access)
        // Optional ?tabId= query param to fetch logs for a specific tab (avoids race conditions)
        server.get(`/${token}/api/session/:id`, {
            config: {
                rateLimit: {
                    max: this.rateLimitConfig.max,
                    timeWindow: this.rateLimitConfig.timeWindow,
                },
            },
        }, async (request, reply) => {
            const { id } = request.params;
            const { tabId } = request.query;
            if (!this.callbacks.getSessionDetail) {
                return reply.code(503).send({
                    error: 'Service Unavailable',
                    message: 'Session detail service not configured',
                    timestamp: Date.now(),
                });
            }
            const session = this.callbacks.getSessionDetail(id, tabId);
            if (!session) {
                return reply.code(404).send({
                    error: 'Not Found',
                    message: `Session with id '${id}' not found`,
                    timestamp: Date.now(),
                });
            }
            const liveInfo = this.callbacks.getLiveSessionInfo?.(id);
            return {
                session: {
                    ...session,
                    agentSessionId: liveInfo?.agentSessionId || session.agentSessionId,
                    liveEnabledAt: liveInfo?.enabledAt,
                    isLive: this.callbacks.isSessionLive?.(id) || false,
                },
                timestamp: Date.now(),
            };
        });
        // Send command to session - works for any valid session (security token protects access)
        server.post(`/${token}/api/session/:id/send`, {
            config: {
                rateLimit: {
                    max: this.rateLimitConfig.maxPost,
                    timeWindow: this.rateLimitConfig.timeWindow,
                },
            },
        }, async (request, reply) => {
            const { id } = request.params;
            const body = request.body;
            const command = body?.command;
            if (!command || typeof command !== 'string') {
                return reply.code(400).send({
                    error: 'Bad Request',
                    message: 'Command is required and must be a string',
                    timestamp: Date.now(),
                });
            }
            if (!this.callbacks.writeToSession) {
                return reply.code(503).send({
                    error: 'Service Unavailable',
                    message: 'Session write service not configured',
                    timestamp: Date.now(),
                });
            }
            const success = this.callbacks.writeToSession(id, command + '\n');
            if (!success) {
                return reply.code(500).send({
                    error: 'Internal Server Error',
                    message: 'Failed to send command to session',
                    timestamp: Date.now(),
                });
            }
            return {
                success: true,
                message: 'Command sent successfully',
                sessionId: id,
                timestamp: Date.now(),
            };
        });
        // Theme endpoint
        server.get(`/${token}/api/theme`, {
            config: {
                rateLimit: {
                    max: this.rateLimitConfig.max,
                    timeWindow: this.rateLimitConfig.timeWindow,
                },
            },
        }, async (_request, reply) => {
            if (!this.callbacks.getTheme) {
                return reply.code(503).send({
                    error: 'Service Unavailable',
                    message: 'Theme service not configured',
                    timestamp: Date.now(),
                });
            }
            const theme = this.callbacks.getTheme();
            if (!theme) {
                return reply.code(404).send({
                    error: 'Not Found',
                    message: 'No theme currently configured',
                    timestamp: Date.now(),
                });
            }
            return {
                theme,
                timestamp: Date.now(),
            };
        });
        // Interrupt session - works for any valid session (security token protects access)
        server.post(`/${token}/api/session/:id/interrupt`, {
            config: {
                rateLimit: {
                    max: this.rateLimitConfig.maxPost,
                    timeWindow: this.rateLimitConfig.timeWindow,
                },
            },
        }, async (request, reply) => {
            const { id } = request.params;
            if (!this.callbacks.interruptSession) {
                return reply.code(503).send({
                    error: 'Service Unavailable',
                    message: 'Session interrupt service not configured',
                    timestamp: Date.now(),
                });
            }
            try {
                // Forward to desktop's interrupt logic - handles state updates and broadcasts
                const success = await this.callbacks.interruptSession(id);
                if (!success) {
                    return reply.code(500).send({
                        error: 'Internal Server Error',
                        message: 'Failed to interrupt session',
                        timestamp: Date.now(),
                    });
                }
                return {
                    success: true,
                    message: 'Interrupt signal sent successfully',
                    sessionId: id,
                    timestamp: Date.now(),
                };
            }
            catch (error) {
                return reply.code(500).send({
                    error: 'Internal Server Error',
                    message: `Failed to interrupt session: ${error.message}`,
                    timestamp: Date.now(),
                });
            }
        });
        // History endpoint - returns history entries filtered by project/session
        server.get(`/${token}/api/history`, {
            config: {
                rateLimit: {
                    max: this.rateLimitConfig.max,
                    timeWindow: this.rateLimitConfig.timeWindow,
                },
            },
        }, async (request, reply) => {
            if (!this.callbacks.getHistory) {
                return reply.code(503).send({
                    error: 'Service Unavailable',
                    message: 'History service not configured',
                    timestamp: Date.now(),
                });
            }
            // Extract optional projectPath and sessionId from query params
            const { projectPath, sessionId } = request.query;
            try {
                const entries = await this.callbacks.getHistory(projectPath, sessionId);
                return {
                    entries,
                    count: entries.length,
                    timestamp: Date.now(),
                };
            }
            catch (error) {
                return reply.code(500).send({
                    error: 'Internal Server Error',
                    message: `Failed to fetch history: ${error.message}`,
                    timestamp: Date.now(),
                });
            }
        });
        logger_1.logger.debug('API routes registered', LOG_CONTEXT);
    }
}
exports.ApiRoutes = ApiRoutes;
