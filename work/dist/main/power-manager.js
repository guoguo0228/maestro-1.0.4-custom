"use strict";
/**
 * Power Manager - System Sleep Prevention
 *
 * Manages system sleep prevention using Electron's powerSaveBlocker API.
 * Uses reference counting to handle multiple concurrent activities (busy sessions, Auto Run).
 *
 * Platform Support:
 * - macOS: Full support via IOPMAssertionCreateWithName (like `caffeinate`)
 * - Windows: Full support via SetThreadExecutionState
 * - Linux: Varies by desktop environment, uses D-Bus or X11
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.powerManager = void 0;
const electron_1 = require("electron");
const logger_1 = require("./utils/logger");
const sentry_1 = require("./utils/sentry");
const CONTEXT = 'PowerManager';
/**
 * Electron resolves competing blockers by precedence, not by recency:
 * "prevent-display-sleep has higher precedence over prevent-app-suspension.
 * Only the highest precedence type takes effect."
 *
 * A single process therefore gets one effective blocker, so we track a type per
 * reason and hold a blocker at the strongest type currently requested.
 */
const BLOCKER_PRECEDENCE = {
    'prevent-app-suspension': 0,
    'prevent-display-sleep': 1,
};
/**
 * Centralized power management for Maestro.
 *
 * Sleep prevention is only active when:
 * 1. The user has enabled the feature (setEnabled(true))
 * 2. There are active reasons to block sleep (busy sessions, Auto Run)
 *
 * Reasons follow a naming convention:
 * - "session:{sessionId}" - AI session is busy
 * - "autorun:{identifier}" - Auto Run is active
 * - "cue:run:{runId}" - Cue run is executing
 * - "groupchat:{groupChatId}" - Group chat round is in flight
 *
 * All of the above are background work and default to `prevent-app-suspension`.
 * Pass `prevent-display-sleep` explicitly, and only when the display itself is
 * the point.
 */
class PowerManager {
    constructor() {
        /** ID of the active powerSaveBlocker, or null if not blocking */
        this.blockerId = null;
        /** Active reasons for blocking sleep, each with the type it asked for */
        this.activeReasons = new Map();
        /** The type the active blocker was started with, or null when not blocking */
        this.activeType = null;
        /** Observers of the reason set (crash-report context reads it; see onReasonsChanged) */
        this.reasonListeners = new Set();
        /** User preference - whether sleep prevention feature is enabled */
        this.enabled = false;
        /**
         * User preference - lift every reason to `prevent-display-sleep` instead of
         * the `prevent-app-suspension` default. Off by default: it is the setting
         * that stops the screen saver, the screen lock, and macOS maintenance.
         */
        this.keepDisplayAwake = false;
        // Log platform support information on init
        const platform = process.platform;
        if (platform === 'linux') {
            logger_1.logger.warn('Sleep prevention on Linux varies by desktop environment. Works on GNOME, KDE, XFCE. May not work on minimal WMs.', CONTEXT);
        }
        logger_1.logger.debug(`PowerManager initialized on platform: ${platform}`, CONTEXT);
    }
    /**
     * Enable or disable the sleep prevention feature.
     * When disabled, any active blockers are stopped.
     * When enabled, blocking starts if there are active reasons.
     */
    setEnabled(enabled) {
        const wasEnabled = this.enabled;
        this.enabled = enabled;
        logger_1.logger.info(`Sleep prevention ${enabled ? 'enabled' : 'disabled'}`, CONTEXT);
        if (wasEnabled !== enabled) {
            this.syncBlocker();
        }
    }
    /**
     * Check if sleep prevention is enabled.
     */
    isEnabled() {
        return this.enabled;
    }
    /**
     * Opt every block reason up to `prevent-display-sleep`, so the screen stays
     * lit (and on macOS the screen saver, the screen lock, and idle logout never
     * arrive) for as long as work is in flight.
     *
     * This is a deliberate override of the per-reason type. Background work asks
     * for `prevent-app-suspension` because it does not need the panel lit, and
     * that is the right default; a user who wants to watch an agent run says so
     * here once rather than at every call site.
     */
    setKeepDisplayAwake(keepAwake) {
        if (this.keepDisplayAwake === keepAwake)
            return;
        this.keepDisplayAwake = keepAwake;
        logger_1.logger.info(`Keep display awake ${keepAwake ? 'enabled' : 'disabled'}`, CONTEXT);
        this.syncBlocker();
    }
    /**
     * Check whether block reasons are lifted to `prevent-display-sleep`.
     */
    isKeepingDisplayAwake() {
        return this.keepDisplayAwake;
    }
    /**
     * Add a reason to prevent sleep.
     *
     * @param reason - Identifier for why we're blocking (e.g., "session:abc123")
     * @param type - What to prevent. Defaults to `prevent-app-suspension`, which
     *   keeps the system awake while still letting the display sleep. Only pass
     *   `prevent-display-sleep` when a human is meant to be watching the screen.
     */
    addBlockReason(reason, type = 'prevent-app-suspension') {
        if (this.activeReasons.get(reason) === type) {
            logger_1.logger.debug(`Block reason already active: ${reason} (${type})`, CONTEXT);
            return;
        }
        const isNewReason = !this.activeReasons.has(reason);
        this.activeReasons.set(reason, type);
        logger_1.logger.debug(`Added block reason: ${reason} (${type}, total: ${this.activeReasons.size})`, CONTEXT);
        this.syncBlocker();
        if (isNewReason)
            this.notifyReasonsChanged();
    }
    /**
     * Remove a reason for blocking sleep.
     * If no reasons remain, stops blocking.
     *
     * @param reason - Identifier to remove
     */
    removeBlockReason(reason) {
        if (!this.activeReasons.has(reason)) {
            logger_1.logger.debug(`Block reason not found: ${reason}`, CONTEXT);
            return;
        }
        this.activeReasons.delete(reason);
        logger_1.logger.debug(`Removed block reason: ${reason} (remaining: ${this.activeReasons.size})`, CONTEXT);
        this.syncBlocker();
        this.notifyReasonsChanged();
    }
    /**
     * Clear all reasons and stop blocking.
     * Useful for cleanup on app shutdown.
     */
    clearAllReasons() {
        const count = this.activeReasons.size;
        this.activeReasons.clear();
        logger_1.logger.info(`Cleared all ${count} block reasons`, CONTEXT);
        this.syncBlocker();
        if (count > 0)
            this.notifyReasonsChanged();
    }
    /**
     * Observe the set of active reasons. The listener runs whenever a reason is
     * added or removed, regardless of whether sleep prevention is enabled, which
     * makes the reasons the main process's live record of background work (Auto
     * Run, busy agents, Cue runs, group chats). Returns an unsubscribe function.
     */
    onReasonsChanged(listener) {
        this.reasonListeners.add(listener);
        return () => {
            this.reasonListeners.delete(listener);
        };
    }
    /** Tell observers about the current reason set. A throwing observer cannot break sleep blocking. */
    notifyReasonsChanged() {
        if (this.reasonListeners.size === 0)
            return;
        const reasons = Array.from(this.activeReasons.keys());
        for (const listener of this.reasonListeners) {
            try {
                listener(reasons);
            }
            catch (error) {
                logger_1.logger.warn('Power reason listener threw', CONTEXT, { error: String(error) });
            }
        }
    }
    /**
     * Get current power management status.
     */
    getStatus() {
        return {
            enabled: this.enabled,
            blocking: this.blockerId !== null,
            reasons: Array.from(this.activeReasons.keys()),
            blockerType: this.activeType,
            keepDisplayAwake: this.keepDisplayAwake,
            platform: process.platform,
        };
    }
    /**
     * The strongest blocker type any active reason is asking for, or null when
     * there are no reasons. Electron only honours the highest-precedence type, so
     * this is the one type the process can actually hold.
     *
     * `keepDisplayAwake` raises the floor rather than adding a reason of its own,
     * so it can never hold a blocker on an idle app: with nothing to block for,
     * the answer stays null and the machine sleeps normally.
     */
    requiredType() {
        let required = null;
        for (const type of this.activeReasons.values()) {
            if (required === null || BLOCKER_PRECEDENCE[type] > BLOCKER_PRECEDENCE[required]) {
                required = type;
            }
        }
        if (required !== null && this.keepDisplayAwake)
            return 'prevent-display-sleep';
        return required;
    }
    /**
     * Reconcile the live blocker with what the current reasons require.
     *
     * Single entry point for every state change, so adding a reason, removing one,
     * or toggling the feature all converge on the same logic. A change of required
     * type restarts the blocker, because Electron blockers are immutable once
     * started.
     */
    syncBlocker() {
        const required = this.enabled ? this.requiredType() : null;
        if (required === this.activeType)
            return;
        if (this.blockerId !== null) {
            this.stopBlocking();
        }
        if (required !== null) {
            this.startBlocking(required);
        }
    }
    /**
     * Start the power save blocker at the given type.
     */
    startBlocking(type) {
        if (this.blockerId !== null) {
            logger_1.logger.debug('Already blocking, skipping start', CONTEXT);
            return;
        }
        try {
            this.blockerId = electron_1.powerSaveBlocker.start(type);
            this.activeType = type;
            logger_1.logger.info(`Started power save blocker (id: ${this.blockerId}, type: ${type})`, CONTEXT, {
                reasons: Array.from(this.activeReasons.keys()),
                platform: process.platform,
            });
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('Failed to start power save blocker', CONTEXT, error);
            this.blockerId = null;
            this.activeType = null;
        }
    }
    /**
     * Stop the power save blocker.
     */
    stopBlocking() {
        if (this.blockerId === null) {
            logger_1.logger.debug('Not blocking, skipping stop', CONTEXT);
            return;
        }
        try {
            // Verify the blocker is still active before stopping
            if (electron_1.powerSaveBlocker.isStarted(this.blockerId)) {
                electron_1.powerSaveBlocker.stop(this.blockerId);
                logger_1.logger.info(`Stopped power save blocker (id: ${this.blockerId})`, CONTEXT);
            }
            else {
                logger_1.logger.debug(`Power save blocker ${this.blockerId} was already stopped`, CONTEXT);
            }
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('Error stopping power save blocker', CONTEXT, error);
        }
        finally {
            this.blockerId = null;
            this.activeType = null;
        }
    }
}
// Export singleton instance
exports.powerManager = new PowerManager();
