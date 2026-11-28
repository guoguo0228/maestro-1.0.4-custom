"use strict";
/**
 * LiveSessionManager - Manages live session tracking for the web interface
 *
 * Handles:
 * - Tracking which sessions are marked as "live" (visible in web interface)
 * - AutoRun state management for batch processing
 * - Providing session info for connected web clients
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.LiveSessionManager = void 0;
const logger_1 = require("../../utils/logger");
const LOG_CONTEXT = 'LiveSessionManager';
class LiveSessionManager {
    constructor() {
        // Live sessions - only these appear in the web interface
        this.liveSessions = new Map();
        // AutoRun states per session - tracks which sessions have active batch processing
        this.autoRunStates = new Map();
        // Broadcast callbacks (set by WebServer)
        this.broadcastCallbacks = null;
    }
    /**
     * Set the broadcast callbacks for notifying clients of changes
     */
    setBroadcastCallbacks(callbacks) {
        this.broadcastCallbacks = callbacks;
    }
    /**
     * Mark a session as live (visible in web interface)
     */
    setSessionLive(sessionId, agentSessionId) {
        this.liveSessions.set(sessionId, {
            sessionId,
            agentSessionId,
            enabledAt: Date.now(),
        });
        logger_1.logger.info(`Session ${sessionId} marked as live (total: ${this.liveSessions.size})`, LOG_CONTEXT);
        // Broadcast to all connected clients
        this.broadcastCallbacks?.broadcastSessionLive(sessionId, agentSessionId);
    }
    /**
     * Mark a session as offline (no longer visible in web interface)
     */
    setSessionOffline(sessionId) {
        const wasLive = this.liveSessions.delete(sessionId);
        if (wasLive) {
            logger_1.logger.info(`Session ${sessionId} marked as offline (remaining: ${this.liveSessions.size})`, LOG_CONTEXT);
            // Clean up any associated AutoRun state to prevent memory leaks
            if (this.autoRunStates.has(sessionId)) {
                this.autoRunStates.delete(sessionId);
                logger_1.logger.debug(`Cleaned up AutoRun state for offline session ${sessionId}`, LOG_CONTEXT);
            }
            // Broadcast to all connected clients
            this.broadcastCallbacks?.broadcastSessionOffline(sessionId);
        }
    }
    /**
     * Check if a session is currently live
     */
    isSessionLive(sessionId) {
        return this.liveSessions.has(sessionId);
    }
    /**
     * Get live session info for a specific session
     */
    getLiveSessionInfo(sessionId) {
        return this.liveSessions.get(sessionId);
    }
    /**
     * Get all live session IDs
     */
    getLiveSessions() {
        return Array.from(this.liveSessions.values());
    }
    /**
     * Get all live session IDs as an iterable
     */
    getLiveSessionIds() {
        return this.liveSessions.keys();
    }
    /**
     * Get the count of live sessions
     */
    getLiveSessionCount() {
        return this.liveSessions.size;
    }
    // ============ AutoRun State Management ============
    /**
     * Update AutoRun state for a session
     * Also stores state locally so new clients can receive it on connect
     */
    setAutoRunState(sessionId, state) {
        // Store state locally for new clients connecting later
        if (state && state.isRunning) {
            this.autoRunStates.set(sessionId, state);
            logger_1.logger.info(`AutoRun state stored for session ${sessionId}: tasks=${state.completedTasks}/${state.totalTasks} (total stored: ${this.autoRunStates.size})`, LOG_CONTEXT);
        }
        else {
            const wasStored = this.autoRunStates.has(sessionId);
            this.autoRunStates.delete(sessionId);
            if (wasStored) {
                logger_1.logger.info(`AutoRun state removed for session ${sessionId} (total stored: ${this.autoRunStates.size})`, LOG_CONTEXT);
            }
        }
        // Broadcast to all connected clients
        this.broadcastCallbacks?.broadcastAutoRunState(sessionId, state);
    }
    /**
     * Get AutoRun state for a specific session
     */
    getAutoRunState(sessionId) {
        return this.autoRunStates.get(sessionId);
    }
    /**
     * Get all AutoRun states (for new client connections)
     */
    getAutoRunStates() {
        return this.autoRunStates;
    }
    /**
     * Clear all state (called during server shutdown)
     */
    clearAll() {
        // Mark all live sessions as offline
        for (const sessionId of this.liveSessions.keys()) {
            this.setSessionOffline(sessionId);
        }
        // Clear any remaining autoRunStates as a safety measure
        if (this.autoRunStates.size > 0) {
            logger_1.logger.debug(`Clearing ${this.autoRunStates.size} remaining AutoRun states on cleanup`, LOG_CONTEXT);
            this.autoRunStates.clear();
        }
    }
}
exports.LiveSessionManager = LiveSessionManager;
