"use strict";
/**
 * Store Utilities
 *
 * Helper functions for store operations including:
 * - Sync path resolution
 * - Early settings access (before app.ready)
 * - SSH remote configuration lookup
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getDefaultShell = void 0;
exports.getCustomSyncPath = getCustomSyncPath;
exports.getEarlySettings = getEarlySettings;
const platformDetection_1 = require("../../shared/platformDetection");
const electron_store_1 = __importDefault(require("electron-store"));
const fs_1 = __importDefault(require("fs"));
const jsonUtils_1 = require("../../shared/jsonUtils");
const syncPath_1 = require("../../shared/syncPath");
// Re-export getDefaultShell from defaults for backward compatibility
var defaults_1 = require("./defaults");
Object.defineProperty(exports, "getDefaultShell", { enumerable: true, get: function () { return defaults_1.getDefaultShell; } });
// ============================================================================
// Sync Path Utilities
// ============================================================================
/**
 * Get the custom sync path from the bootstrap store.
 * Creates the directory if it doesn't exist.
 * Returns undefined if no custom path is configured, validation fails, or creation fails.
 */
function getCustomSyncPath(bootstrapStore) {
    const customPath = bootstrapStore.get('customSyncPath');
    if (customPath) {
        // Validate the path before using it
        if (!(0, syncPath_1.isValidSyncPath)(customPath)) {
            return undefined;
        }
        // Ensure the directory exists
        if (!fs_1.default.existsSync(customPath)) {
            try {
                fs_1.default.mkdirSync(customPath, { recursive: true });
            }
            catch {
                // If we can't create the directory, fall back to default
                console.error(`Failed to create custom sync path: ${customPath}, using default`);
                return undefined;
            }
        }
        return customPath;
    }
    return undefined;
}
// ============================================================================
// WSL Detection (early, before app.ready)
// ============================================================================
/**
 * Detect if the current environment is WSL (Windows Subsystem for Linux).
 * This is a simplified version for early startup (before app.ready).
 * The full isWsl() from wslDetector.ts can be used after app.ready.
 */
function isWslEnvironment() {
    if (!(0, platformDetection_1.isLinux)()) {
        return false;
    }
    try {
        if (fs_1.default.existsSync('/proc/version')) {
            const version = fs_1.default.readFileSync('/proc/version', 'utf8').toLowerCase();
            return version.includes('microsoft') || version.includes('wsl');
        }
    }
    catch {
        // Ignore read errors
    }
    return false;
}
// ============================================================================
// Early Settings Access
// ============================================================================
/**
 * Get early settings that need to be read before app.ready.
 * Used for crash reporting and GPU acceleration settings.
 *
 * This creates a temporary store instance just for reading these values
 * before the full store initialization happens.
 *
 * Note: In WSL environments, GPU acceleration is disabled by default due to
 * frequent GPU process crashes (EGL_EXT_create_context_robustness issues).
 * Users can still manually enable it if their WSL setup supports it.
 */
function getEarlySettings(syncPath) {
    const earlyStore = new electron_store_1.default({
        name: 'maestro-settings',
        cwd: syncPath,
        deserialize: jsonUtils_1.parseJsonWithBom,
    });
    // Check if user has explicitly set GPU acceleration preference
    const explicitGpuSetting = earlyStore.get('disableGpuAcceleration');
    // In WSL, default to disabling GPU acceleration due to common EGL/GPU issues
    // unless the user has explicitly set a preference
    const isWsl = isWslEnvironment();
    const defaultDisableGpu = isWsl ? true : false;
    return {
        crashReportingEnabled: earlyStore.get('crashReportingEnabled', true),
        disableGpuAcceleration: explicitGpuSetting ?? defaultDisableGpu,
        useNativeTitleBar: earlyStore.get('useNativeTitleBar') ?? (0, platformDetection_1.isWindows)(),
        autoHideMenuBar: earlyStore.get('autoHideMenuBar', false),
    };
}
// ============================================================================
