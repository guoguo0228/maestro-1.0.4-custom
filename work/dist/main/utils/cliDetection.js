"use strict";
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
exports.getExpandedEnv = getExpandedEnv;
exports.isCloudflaredInstalled = isCloudflaredInstalled;
exports.getCloudflaredPath = getCloudflaredPath;
exports.clearCloudflaredCache = clearCloudflaredCache;
exports.isGhInstalled = isGhInstalled;
exports.resolveGhPath = resolveGhPath;
exports.getCachedGhStatus = getCachedGhStatus;
exports.setCachedGhStatus = setCachedGhStatus;
exports.clearGhCache = clearGhCache;
exports.detectSshPath = detectSshPath;
exports.resolveSshPath = resolveSshPath;
const execFile_1 = require("./execFile");
const path = __importStar(require("path"));
const pathUtils_1 = require("../../shared/pathUtils");
const platformDetection_1 = require("../../shared/platformDetection");
let cloudflaredInstalledCache = null;
let cloudflaredPathCache = null;
// PATH detection for gh: whether `which gh` found it, and where. Written only by
// isGhInstalled(), so it always describes the PATH-resolved binary.
let ghInstalledCache = null;
let ghPathCache = null;
// The last installed/authenticated verdict, and the gh command it was reached
// against. Kept apart from the detection cache above because callers probe
// different binaries: most use the PATH-resolved gh, but Send Feedback honours a
// configured custom path. A verdict about one binary says nothing about another.
let ghStatusCache = null;
const GH_STATUS_CACHE_TTL_MS = 60000; // 1 minute TTL for auth status
/**
 * Build an expanded PATH that includes common binary installation locations.
 * This is necessary because packaged Electron apps don't inherit shell environment.
 */
function getExpandedEnv() {
    return (0, pathUtils_1.buildExpandedEnv)();
}
async function isCloudflaredInstalled() {
    // Return cached result if available
    if (cloudflaredInstalledCache !== null) {
        return cloudflaredInstalledCache;
    }
    // Use 'which' on macOS/Linux, 'where' on Windows
    const command = (0, platformDetection_1.getWhichCommand)();
    const env = getExpandedEnv();
    const result = await (0, execFile_1.execFileNoThrow)(command, ['cloudflared'], undefined, env);
    if (result.exitCode === 0 && result.stdout.trim()) {
        cloudflaredInstalledCache = true;
        // Handle Windows CRLF line endings properly
        const lines = result.stdout.trim().split(/\r?\n/);
        cloudflaredPathCache = lines[0]?.trim() || null;
    }
    else {
        cloudflaredInstalledCache = false;
    }
    return cloudflaredInstalledCache;
}
function getCloudflaredPath() {
    return cloudflaredPathCache;
}
function clearCloudflaredCache() {
    cloudflaredInstalledCache = null;
    cloudflaredPathCache = null;
}
/**
 * Check if GitHub CLI (gh) is installed and cache the result.
 * Uses platform-appropriate detection: 'where' on Windows, 'which' on Unix.
 */
async function isGhInstalled() {
    // Return cached result if available
    if (ghInstalledCache !== null) {
        return ghInstalledCache;
    }
    // Use 'which' on macOS/Linux, 'where' on Windows
    const command = (0, platformDetection_1.getWhichCommand)();
    const env = getExpandedEnv();
    const result = await (0, execFile_1.execFileNoThrow)(command, ['gh'], undefined, env);
    if (result.exitCode === 0 && result.stdout.trim()) {
        ghInstalledCache = true;
        // On Windows, 'where' can return multiple paths - take the first one
        // Handle Windows CRLF line endings properly
        const lines = result.stdout.trim().split(/\r?\n/);
        ghPathCache = lines[0]?.trim() || null;
    }
    else {
        ghInstalledCache = false;
    }
    return ghInstalledCache;
}
/**
 * Get the gh CLI path, auto-detecting if not already cached.
 * Allows override with a custom path.
 * @param customPath Optional custom path to gh binary
 * @returns The path to use for gh commands
 */
async function resolveGhPath(customPath) {
    if (customPath) {
        return customPath;
    }
    // Ensure detection has run
    await isGhInstalled();
    // Return cached path or fallback to 'gh'
    return ghPathCache || 'gh';
}
/**
 * Get the cached gh CLI status (installed + authenticated) for one gh command.
 *
 * `command` is the resolved gh command the caller is about to run, i.e. the
 * result of resolveGhPath(). A verdict reached against any other command is a
 * cache miss: the PATH-resolved gh and a configured custom path are different
 * binaries, and answering for one from the other is how a working install got
 * reported as missing.
 *
 * Returns null if nothing is cached, the verdict has expired, or it was reached
 * against a different command.
 */
function getCachedGhStatus(command) {
    if (ghStatusCache === null) {
        return null;
    }
    // Every cached verdict expires, including a negative one. A failed probe is
    // usually environmental rather than permanent (a shim that could not reach its
    // parent tool, a PATH that had not been expanded yet), so a sticky
    // "not installed" would keep gh unavailable for the rest of the app run with
    // no way to recover short of a restart.
    if (Date.now() - ghStatusCache.cachedAt >= GH_STATUS_CACHE_TTL_MS) {
        // Drop the detection cache too, not just the verdict. isGhInstalled()
        // returns early on any non-null ghInstalledCache, so leaving a stale
        // `false` there would make the next lookup skip `which` entirely and
        // answer from the very result that just expired.
        clearGhCache();
        return null;
    }
    if (ghStatusCache.command !== command) {
        return null;
    }
    return { installed: ghStatusCache.installed, authenticated: ghStatusCache.authenticated };
}
/**
 * Cache the gh CLI status reached by probing `command`, the resolved gh
 * command. Replaces any verdict cached for a different command.
 */
function setCachedGhStatus(command, installed, authenticated) {
    ghStatusCache = { command, installed, authenticated, cachedAt: Date.now() };
}
/**
 * Clear every cached gh CLI fact: installed, resolved path, and auth status.
 * Call this when the configured gh path changes so the next probe re-detects
 * instead of answering from a verdict that was reached against the old binary.
 */
function clearGhCache() {
    ghInstalledCache = null;
    ghPathCache = null;
    ghStatusCache = null;
}
// SSH CLI detection cache
let sshPathCache = null;
let sshDetectionDone = false;
/**
 * Detect the path to the ssh binary.
 * Uses 'which' on Unix, 'where' on Windows with expanded PATH.
 * Results are cached for performance.
 */
async function detectSshPath() {
    if (sshDetectionDone) {
        return sshPathCache;
    }
    const command = (0, platformDetection_1.getWhichCommand)();
    const env = getExpandedEnv();
    const result = await (0, execFile_1.execFileNoThrow)(command, ['ssh'], undefined, env);
    if (result.exitCode === 0 && result.stdout.trim()) {
        // Handle Windows CRLF line endings properly
        // On Windows, 'where' returns paths with \r\n, so we need to split on \r?\n
        const lines = result.stdout.trim().split(/\r?\n/);
        sshPathCache = lines[0]?.trim() || null;
    }
    else if ((0, platformDetection_1.isWindows)()) {
        // Fallback for Windows: Check the built-in OpenSSH location directly
        // This is the standard location for Windows 10/11 OpenSSH
        const fs = await Promise.resolve().then(() => __importStar(require('fs')));
        const systemRoot = process.env.SystemRoot || 'C:\\Windows';
        const opensshPath = path.join(systemRoot, 'System32', 'OpenSSH', 'ssh.exe');
        try {
            if (fs.existsSync(opensshPath)) {
                sshPathCache = opensshPath;
            }
        }
        catch {
            // If check fails, leave sshPathCache as null
        }
    }
    sshDetectionDone = true;
    return sshPathCache;
}
/**
 * Get the SSH binary path, auto-detecting if not already cached.
 * Falls back to 'ssh' if detection fails (will use PATH at runtime).
 * @returns The path to use for ssh commands
 */
async function resolveSshPath() {
    await detectSshPath();
    return sshPathCache || 'ssh';
}
