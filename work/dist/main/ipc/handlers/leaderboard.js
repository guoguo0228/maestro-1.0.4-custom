"use strict";
/**
 * Leaderboard IPC Handlers
 *
 * Handles all leaderboard-related IPC operations:
 * - Getting installation ID
 * - Submitting leaderboard entries
 * - Polling auth status after email confirmation
 * - Resending confirmation emails
 * - Fetching leaderboard data
 * - Syncing stats from server
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerLeaderboardHandlers = registerLeaderboardHandlers;
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const fetchWithTimeout_1 = require("../../utils/fetchWithTimeout");
// ==========================================================================
// Constants
// ==========================================================================
const LEADERBOARD_API_BASE = 'https://runmaestro.ai/api';
const M4ESTR0_API_BASE = 'https://runmaestro.ai/api/m4estr0';
// ==========================================================================
// Helper Functions
// ==========================================================================
// ==========================================================================
// Handler Registration
// ==========================================================================
/**
 * Register all leaderboard-related IPC handlers
 */
function registerLeaderboardHandlers(deps) {
    const { app, settingsStore } = deps;
    // Get the unique installation ID for this Maestro installation
    electron_1.ipcMain.handle('leaderboard:getInstallationId', async () => {
        return settingsStore.get('installationId') || null;
    });
    // Submit leaderboard entry to runmaestro.ai
    electron_1.ipcMain.handle('leaderboard:submit', async (_event, data) => {
        try {
            // Auto-inject installation ID if not provided
            const installationId = data.installationId || settingsStore.get('installationId') || undefined;
            logger_1.logger.info('Submitting leaderboard entry', 'Leaderboard', {
                displayName: data.displayName,
                email: data.email.substring(0, 3) + '***',
                badgeLevel: data.badgeLevel,
                hasClientToken: !!data.clientToken,
                hasAuthToken: !!data.authToken,
                hasInstallationId: !!installationId,
                hasClientTotalTime: !!data.clientTotalTimeMs,
            });
            // Prepare submission data with server-expected field names
            // Server expects 'installId' not 'installationId'
            const submissionData = {
                ...data,
                installId: installationId,
            };
            const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(`${M4ESTR0_API_BASE}/submit`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'User-Agent': `Maestro/${app.getVersion()}`,
                },
                body: JSON.stringify(submissionData),
            });
            const result = (await response.json());
            if (response.ok) {
                logger_1.logger.info('Leaderboard submission successful', 'Leaderboard', {
                    pendingEmailConfirmation: result.pendingEmailConfirmation,
                    ranking: result.ranking,
                    serverTotals: result.serverTotals,
                });
                return {
                    success: true,
                    message: result.message || 'Submission received',
                    pendingEmailConfirmation: result.pendingEmailConfirmation,
                    ranking: result.ranking,
                    serverTotals: result.serverTotals,
                };
            }
            else if (response.status === 401) {
                // Auth token required or invalid
                // Missing OR rejected token: the server answers both with 401.
                logger_1.logger.warn('Leaderboard submission rejected: auth token missing or invalid', 'Leaderboard', {
                    error: result.error || result.message,
                });
                return {
                    success: false,
                    message: result.message || 'Authentication required',
                    error: result.error || 'Auth token required for confirmed email addresses',
                    authTokenRequired: true,
                };
            }
            else {
                logger_1.logger.warn('Leaderboard submission failed', 'Leaderboard', {
                    status: response.status,
                    error: result.error || result.message,
                });
                return {
                    success: false,
                    message: result.message || 'Submission failed',
                    error: result.error || `Server error: ${response.status}`,
                };
            }
        }
        catch (error) {
            // Handle timeout specifically
            if (error instanceof Error && error.name === 'AbortError') {
                logger_1.logger.error('Leaderboard submission timed out', 'Leaderboard');
                return {
                    success: false,
                    message: 'Request timed out',
                    error: 'Request timed out. Please check your network connection and try again.',
                };
            }
            logger_1.logger.error('Error submitting to leaderboard', 'Leaderboard', error);
            return {
                success: false,
                message: 'Failed to connect to leaderboard server',
                error: error instanceof Error ? error.message : 'Unknown error',
            };
        }
    });
    // Poll for auth token after email confirmation
    electron_1.ipcMain.handle('leaderboard:pollAuthStatus', async (_event, clientToken) => {
        try {
            logger_1.logger.debug('Polling leaderboard auth status', 'Leaderboard');
            const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(`${M4ESTR0_API_BASE}/auth-status?clientToken=${encodeURIComponent(clientToken)}`, {
                headers: {
                    'User-Agent': `Maestro/${app.getVersion()}`,
                },
            });
            const result = (await response.json());
            if (response.ok) {
                if (result.status === 'confirmed' && result.authToken) {
                    logger_1.logger.info('Leaderboard auth token received', 'Leaderboard');
                }
                return {
                    status: result.status,
                    authToken: result.authToken,
                    email: result.email,
                    message: result.message,
                };
            }
            else {
                return {
                    status: 'error',
                    error: result.message || `Server error: ${response.status}`,
                };
            }
        }
        catch (error) {
            // Handle timeout specifically
            if (error instanceof Error && error.name === 'AbortError') {
                logger_1.logger.error('Leaderboard auth poll timed out', 'Leaderboard');
                return {
                    status: 'error',
                    error: 'Request timed out',
                };
            }
            logger_1.logger.error('Error polling leaderboard auth status', 'Leaderboard', error);
            return {
                status: 'error',
                error: error instanceof Error ? error.message : 'Unknown error',
            };
        }
    });
    // Resend confirmation email (self-service auth token recovery)
    electron_1.ipcMain.handle('leaderboard:resendConfirmation', async (_event, data) => {
        try {
            logger_1.logger.info('Requesting leaderboard confirmation resend', 'Leaderboard', {
                email: data.email.substring(0, 3) + '***',
            });
            const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(`${M4ESTR0_API_BASE}/resend-confirmation`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'User-Agent': `Maestro/${app.getVersion()}`,
                },
                body: JSON.stringify({
                    email: data.email,
                    clientToken: data.clientToken,
                }),
            });
            const result = (await response.json());
            if (response.ok && result.success) {
                logger_1.logger.info('Leaderboard confirmation email resent', 'Leaderboard');
                return {
                    success: true,
                    message: result.message || 'Confirmation email sent. Please check your inbox.',
                };
            }
            else {
                return {
                    success: false,
                    error: result.error || result.message || `Server error: ${response.status}`,
                };
            }
        }
        catch (error) {
            // Handle timeout specifically
            if (error instanceof Error && error.name === 'AbortError') {
                logger_1.logger.error('Leaderboard resend confirmation timed out', 'Leaderboard');
                return {
                    success: false,
                    error: 'Request timed out',
                };
            }
            logger_1.logger.error('Error resending leaderboard confirmation', 'Leaderboard', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error',
            };
        }
    });
    // Get leaderboard entries
    electron_1.ipcMain.handle('leaderboard:get', async (_event, options) => {
        try {
            const limit = options?.limit || 50;
            const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(`${LEADERBOARD_API_BASE}/leaderboard?limit=${limit}`, {
                headers: {
                    'User-Agent': `Maestro/${app.getVersion()}`,
                },
            });
            if (response.ok) {
                const data = (await response.json());
                return {
                    success: true,
                    entries: data.entries,
                };
            }
            else {
                return {
                    success: false,
                    error: `Server error: ${response.status}`,
                };
            }
        }
        catch (error) {
            // Handle timeout specifically
            if (error instanceof Error && error.name === 'AbortError') {
                logger_1.logger.error('Leaderboard fetch timed out', 'Leaderboard');
                return {
                    success: false,
                    error: 'Request timed out',
                };
            }
            logger_1.logger.error('Error fetching leaderboard', 'Leaderboard', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error',
            };
        }
    });
    // Get longest runs leaderboard
    electron_1.ipcMain.handle('leaderboard:getLongestRuns', async (_event, options) => {
        try {
            const limit = options?.limit || 50;
            const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(`${LEADERBOARD_API_BASE}/longest-runs?limit=${limit}`, {
                headers: {
                    'User-Agent': `Maestro/${app.getVersion()}`,
                },
            });
            if (response.ok) {
                const data = (await response.json());
                return {
                    success: true,
                    entries: data.entries,
                };
            }
            else {
                return {
                    success: false,
                    error: `Server error: ${response.status}`,
                };
            }
        }
        catch (error) {
            // Handle timeout specifically
            if (error instanceof Error && error.name === 'AbortError') {
                logger_1.logger.error('Longest runs fetch timed out', 'Leaderboard');
                return {
                    success: false,
                    error: 'Request timed out',
                };
            }
            logger_1.logger.error('Error fetching longest runs leaderboard', 'Leaderboard', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error',
            };
        }
    });
    // Sync user stats from server (for new device installations)
    electron_1.ipcMain.handle('leaderboard:sync', async (_event, data) => {
        try {
            logger_1.logger.info('Syncing leaderboard stats from server', 'Leaderboard', {
                email: data.email.substring(0, 3) + '***',
            });
            const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(`${M4ESTR0_API_BASE}/sync`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'User-Agent': `Maestro/${app.getVersion()}`,
                },
                body: JSON.stringify({
                    email: data.email,
                    authToken: data.authToken,
                }),
            });
            const result = (await response.json());
            if (response.ok && result.success) {
                if (result.found && result.data) {
                    logger_1.logger.info('Leaderboard sync successful', 'Leaderboard', {
                        badgeLevel: result.data.badgeLevel,
                        cumulativeTimeMs: result.data.cumulativeTimeMs,
                    });
                    return {
                        success: true,
                        found: true,
                        data: result.data,
                    };
                }
                else {
                    logger_1.logger.info('Leaderboard sync: user not found', 'Leaderboard');
                    return {
                        success: true,
                        found: false,
                        message: result.message || 'No existing registration found',
                    };
                }
            }
            else if (response.status === 401) {
                logger_1.logger.warn('Leaderboard sync: invalid token', 'Leaderboard');
                return {
                    success: false,
                    found: false,
                    error: result.error || 'Invalid authentication token',
                    errorCode: 'INVALID_TOKEN',
                };
            }
            else if (response.status === 403) {
                logger_1.logger.warn('Leaderboard sync: email not confirmed', 'Leaderboard');
                return {
                    success: false,
                    found: false,
                    error: result.error || 'Email not yet confirmed',
                    errorCode: 'EMAIL_NOT_CONFIRMED',
                };
            }
            else if (response.status === 400) {
                return {
                    success: false,
                    found: false,
                    error: result.error || 'Missing required fields',
                    errorCode: 'MISSING_FIELDS',
                };
            }
            else {
                return {
                    success: false,
                    found: false,
                    error: result.error || `Server error: ${response.status}`,
                };
            }
        }
        catch (error) {
            // Handle timeout specifically
            if (error instanceof Error && error.name === 'AbortError') {
                logger_1.logger.error('Leaderboard sync timed out', 'Leaderboard');
                return {
                    success: false,
                    found: false,
                    error: 'Request timed out',
                };
            }
            logger_1.logger.error('Error syncing from leaderboard server', 'Leaderboard', error);
            return {
                success: false,
                found: false,
                error: error instanceof Error ? error.message : 'Unknown error',
            };
        }
    });
}
