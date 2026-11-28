"use strict";
/**
 * Preload API for leaderboard
 *
 * Provides the window.maestro.leaderboard namespace for:
 * - Getting installation ID
 * - Submitting leaderboard entries
 * - Polling auth status after email confirmation
 * - Resending confirmation emails
 * - Fetching leaderboard data
 * - Syncing stats from server
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createLeaderboardApi = createLeaderboardApi;
const electron_1 = require("electron");
/**
 * Creates the leaderboard API object for preload exposure
 */
function createLeaderboardApi() {
    return {
        /**
         * Get the unique installation ID for this Maestro installation
         */
        getInstallationId: () => electron_1.ipcRenderer.invoke('leaderboard:getInstallationId'),
        /**
         * Submit leaderboard entry to runmaestro.ai
         * @param data - Leaderboard submission data
         */
        submit: (data) => electron_1.ipcRenderer.invoke('leaderboard:submit', data),
        /**
         * Poll for auth token after email confirmation
         * @param clientToken - Client token from initial submission
         */
        pollAuthStatus: (clientToken) => electron_1.ipcRenderer.invoke('leaderboard:pollAuthStatus', clientToken),
        /**
         * Resend confirmation email (self-service auth token recovery)
         * @param data - Email and client token
         */
        resendConfirmation: (data) => electron_1.ipcRenderer.invoke('leaderboard:resendConfirmation', data),
        /**
         * Get leaderboard entries (cumulative time rankings)
         * @param options - Optional limit (default: 50)
         */
        get: (options) => electron_1.ipcRenderer.invoke('leaderboard:get', options),
        /**
         * Get longest runs leaderboard
         * @param options - Optional limit (default: 50)
         */
        getLongestRuns: (options) => electron_1.ipcRenderer.invoke('leaderboard:getLongestRuns', options),
        /**
         * Sync user stats from server (for new device installations)
         * @param data - Email and auth token
         */
        sync: (data) => electron_1.ipcRenderer.invoke('leaderboard:sync', data),
    };
}
