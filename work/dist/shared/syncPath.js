"use strict";
/**
 * Sync Path (custom Storage Location)
 *
 * Settings -> General -> Storage Location moves the synced stores (settings,
 * agents, groups, session origins, pasted images, group chats) out of the
 * user-data directory and into a folder the user picked. The choice itself
 * stays behind, in `maestro-bootstrap.json` inside the user-data directory,
 * because something has to say where the rest went.
 *
 * Both the desktop app and maestro-cli resolve it through this module. The CLI
 * used to read every store from the user-data directory alone, so with a custom
 * location it listed the agents that existed before the move and answered
 * "Agent not found" for every one created since (issue #1784).
 *
 * Import-free of Electron on purpose: the CLI bundle loads it too.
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
exports.INSTALL_DIR_SYNC_PATH_ERROR = exports.BOOTSTRAP_STORE_FILE = void 0;
exports.isValidSyncPath = isValidSyncPath;
exports.isInsideInstallDir = isInsideInstallDir;
exports.resolveSyncDir = resolveSyncDir;
exports.resolveStoredSyncPath = resolveStoredSyncPath;
exports.validateSyncPathGuarded = validateSyncPathGuardedWrapper;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const platformDetection_1 = require("./platformDetection");
const jsonUtils_1 = require("./jsonUtils");
function loadGuardedSyncHelpers() {
    try {
        const { validateSyncPathGuarded } = require('../main/security/maestro-adapter/tree-walk-guard');
        const { evaluateFileOperation, loadSecurityPolicy } = require('../main/security/policy');
        return { validateSyncPathGuarded, evaluateFileOperation, loadSecurityPolicy };
    }
    catch {
        return null;
    }
}
// In a packaged desktop or staged CLI, this module is inside
// resources/app.asar[.unpacked]/dist/shared. Source checkouts have no install root.
function packagedInstallDir() {
    const archive = path.resolve(__dirname, '..', '..');
    const resources = path.dirname(archive);
    if (!/^app\.asar(?:\.unpacked)?$/i.test(path.basename(archive)) ||
        path.basename(resources).toLowerCase() !== 'resources') return undefined;
    const parent = path.dirname(resources);
    return process.platform === 'darwin' && path.basename(parent) === 'Contents'
        ? path.dirname(parent) : parent;
}
function validateSyncPathGuardedWrapper(customPath, installDir = packagedInstallDir(), options = {}) {
    const lexicalOk = isValidSyncPathLexical(customPath);
    if (!lexicalOk) {
        return { valid: false, reason: 'Invalid sync path format or reserved system directory.' };
    }
    if (installDir && isInsideInstallDir(customPath, installDir)) {
        return { valid: false, reason: exports.INSTALL_DIR_SYNC_PATH_ERROR };
    }
    const helpers = loadGuardedSyncHelpers();
    if (!helpers || typeof helpers.loadSecurityPolicy !== 'function' ||
        typeof helpers.evaluateFileOperation !== 'function' || typeof helpers.validateSyncPathGuarded !== 'function') {
        return { valid: false, reason: 'Storage path security policy is unavailable.' };
    }
    let policyConfig = options.policyConfig;
    if (!policyConfig) {
        try {
            policyConfig = process.env.MAESTRO_USER_DATA
                ? helpers.loadSecurityPolicy(process.env.MAESTRO_USER_DATA)
                : helpers.loadSecurityPolicy();
        }
        catch {
            return { valid: false, reason: 'Storage path security policy could not be loaded.' };
        }
    }
    return helpers.validateSyncPathGuarded(customPath, {
        ...options,
        installDir,
        fsImpl: fs,
        isValidResolvedPath: isValidSyncPathLexical,
        evaluateFileOperation: helpers.evaluateFileOperation,
        policyConfig,
    });
}
/** The store that records the custom location. Never synced itself. */
exports.BOOTSTRAP_STORE_FILE = 'maestro-bootstrap.json';
/**
 * Validates a custom sync path for security and correctness.
 * @returns true if the path is valid, false otherwise
 */
function isValidSyncPath(customPath, installDir) {
    const guarded = validateSyncPathGuardedWrapper(customPath, installDir, { verifyWritable: false });
    if (!guarded || !guarded.valid) {
        if (guarded?.reason) {
            console.error(`Custom sync path blocked by security guard: ${customPath} (${guarded.reason})`);
        }
        return false;
    }
    return true;
}
function isValidSyncPathLexical(customPath) {
    if (typeof customPath !== 'string' || customPath.length === 0) {
        return false;
    }
    // Path must be absolute
    if (!path.isAbsolute(customPath)) {
        console.error(`Custom sync path must be absolute: ${customPath}`);
        return false;
    }
    // Check for null bytes (security issue on Unix systems)
    if (customPath.includes('\0')) {
        console.error(`Custom sync path contains null bytes: ${customPath}`);
        return false;
    }
    // Check for path traversal BEFORE normalization
    // Split by separator and check for literal ".." segments
    const segments = customPath.split(/[/\\]/);
    if (segments.includes('..')) {
        console.error(`Custom sync path contains traversal sequences: ${customPath}`);
        return false;
    }
    // Normalize the path to resolve any . segments and redundant separators
    const normalizedPath = path.normalize(customPath);
    // Reject paths that are too short (likely system directories)
    // Minimum reasonable path: /a/b (5 chars on Unix) or C:\a (4 chars on Windows)
    const minPathLength = (0, platformDetection_1.isWindows)() ? 4 : 5;
    if (normalizedPath.length < minPathLength) {
        console.error(`Custom sync path is too short: ${customPath}`);
        return false;
    }
    // Check for Windows reserved names (CON, PRN, AUX, NUL, COM1-9, LPT1-9)
    if ((0, platformDetection_1.isWindows)()) {
        // Only ordinary drive-qualified and UNC paths have unambiguous
        // Win32 filesystem semantics here. Reject device namespaces and ADS.
        const windowsPath = customPath.replace(/\//g, '\\');
        if (!/^(?:[a-z]:\\|\\\\[^\\]+\\[^\\]+)/i.test(windowsPath) ||
            /^\\\\[?.]\\/.test(windowsPath) || windowsPath.slice(2).includes(':') ||
            windowsPath.split('\\').some(part => part !== '.' && /[. ]$/.test(part))) {
            return false;
        }
        const reservedNames = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
        const pathSegments = normalizedPath.split(/[/\\]/);
        for (const segment of pathSegments) {
            // Check the base name without extension
            const baseName = segment.split('.')[0];
            if (reservedNames.test(baseName)) {
                console.error(`Custom sync path contains Windows reserved name: ${customPath}`);
                return false;
            }
        }
    }
    // Reject known sensitive system directories
    // For Windows, check common sensitive paths across all drive letters
    const sensitiveRoots = (0, platformDetection_1.isWindows)()
        ? [
            '\\Windows',
            '\\Program Files',
            '\\Program Files (x86)',
            '\\System',
            '\\System32',
            '\\SysWOW64',
        ]
        : ['/bin', '/sbin', '/usr/bin', '/usr/sbin', '/etc', '/var', '/tmp', '/dev', '/proc', '/sys'];
    const lowerPath = normalizedPath.toLowerCase();
    if ((0, platformDetection_1.isWindows)()) {
        // For Windows, check if any sensitive root appears after the drive letter
        // e.g., C:\Windows, D:\Windows, etc.
        for (const sensitive of sensitiveRoots) {
            const sensitiveLower = sensitive.toLowerCase();
            // Match pattern like "X:\Windows" or "X:\Windows\..."
            const drivePattern = /^[a-z]:/i;
            if (drivePattern.test(lowerPath)) {
                const pathWithoutDrive = lowerPath.slice(2); // Remove "C:" prefix
                if (pathWithoutDrive === sensitiveLower ||
                    pathWithoutDrive.startsWith(sensitiveLower + '\\')) {
                    console.error(`Custom sync path cannot be in sensitive system directory: ${customPath}`);
                    return false;
                }
            }
        }
    }
    else {
        // Unix path checking
        for (const sensitive of sensitiveRoots) {
            if (lowerPath === sensitive || lowerPath.startsWith(sensitive + '/')) {
                console.error(`Custom sync path cannot be in sensitive system directory: ${customPath}`);
                return false;
            }
        }
    }
    return true;
}
/** Shown when the user picks a Storage Location inside the install directory. */
exports.INSTALL_DIR_SYNC_PATH_ERROR = 'This folder is removed when Maestro updates. Pick a folder outside the Maestro install directory.';
/**
 * Whether `customPath` is the app's install directory or lives inside it.
 *
 * An update replaces the install directory wholesale: the NSIS updater runs the
 * old uninstaller, which deletes everything under `$INSTDIR`, and macOS swaps
 * the whole `.app` bundle. A Storage Location in there loses every agent, group
 * and setting on the next update (issue #1875). `installDir` comes from the
 * main process so this module stays free of Electron.
 */
function isInsideInstallDir(customPath, installDir) {
    const fold = (p) => ((0, platformDetection_1.isWindows)() ? path.resolve(p).toLowerCase() : path.resolve(p));
    const relative = path.relative(fold(installDir), fold(customPath));
    if (relative === '')
        return true;
    return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
// Startup and external readers both use the checked physical directory.
// Only desktop startup creates a previously selected directory if it is missing.
function resolveStoredSyncPath(customPath, installDir, createMissing = false) {
    if (!customPath) return undefined;
    const checked = validateSyncPathGuardedWrapper(customPath, installDir, { verifyWritable: false });
    if (!checked.valid) return undefined;
    const directory = checked.resolvedPath;
    if (fs.existsSync(directory)) return directory;
    if (!createMissing) return undefined;
    try {
        fs.mkdirSync(directory, { recursive: true });
        return directory;
    }
    catch {
        return undefined;
    }
}
/**
 * The directory the synced stores live in, for a process without Electron.
 *
 * Shares the desktop's startup validator and falls back to `userDataDir` when the
 * app does: no bootstrap file, an unparseable one (the app quarantines it and
 * starts from defaults), no path configured, or a path that fails
 * `isValidSyncPath`. A missing directory falls back too rather than being
 * created: the app creates it at startup, so its absence means the app is not
 * using it, and a reader has no business making one.
 */
function resolveSyncDir(userDataDir, installDir) {
    let raw;
    try {
        raw = fs.readFileSync(path.join(userDataDir, exports.BOOTSTRAP_STORE_FILE), 'utf-8');
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            return userDataDir;
        }
        throw error;
    }
    let customPath;
    try {
        customPath = (0, jsonUtils_1.parseJsonWithBom)(raw)?.customSyncPath;
    }
    catch {
        return userDataDir;
    }
    return resolveStoredSyncPath(customPath, installDir) || userDataDir;
}
