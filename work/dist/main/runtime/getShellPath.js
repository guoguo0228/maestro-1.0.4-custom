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
exports.refreshShellPath = refreshShellPath;
exports.getShellPath = getShellPath;
exports.peekShellPath = peekShellPath;
exports.clearShellPathCache = clearShellPathCache;
const child_process_1 = require("child_process");
const path = __importStar(require("path"));
const platformDetection_1 = require("../../shared/platformDetection");
let cachedPath = null;
let cachedPathPromise = null;
/**
 * Spawn the user's login shell and print the PATH. Cache the result for the
 * process lifetime. Times out after 2000ms and rejects on failure.
 */
async function refreshShellPath() {
    // Cache in-flight promise so concurrent callers don't spawn multiple shells
    if (cachedPathPromise)
        return cachedPathPromise;
    cachedPathPromise = (async () => {
        // On Windows, there's no reliable POSIX login shell to probe - fall back to
        // the current process env PATH so callers still receive something useful.
        if ((0, platformDetection_1.isWindows)()) {
            const p = process.env.PATH || '';
            cachedPath = p;
            return p;
        }
        const shell = process.env.SHELL || '/bin/bash';
        const shellBase = path.basename(shell);
        // Use -l to load login files; some shells (zsh) need -i to load interactive rc
        const args = shellBase === 'zsh'
            ? ['-l', '-i', '-c', 'printf "%s" "$PATH"']
            : ['-l', '-c', 'printf "%s" "$PATH"'];
        return await new Promise((resolve, reject) => {
            const child = (0, child_process_1.spawn)(shell, args, { stdio: ['ignore', 'pipe', 'pipe'] });
            let stdout = '';
            let stderr = '';
            const timeout = setTimeout(() => {
                try {
                    child.kill();
                }
                catch {
                    // Ignore kill errors - process may have already exited
                }
                reject(new Error('Timed out reading shell PATH'));
            }, 2000);
            child.stdout?.on('data', (d) => (stdout += d.toString()));
            child.stderr?.on('data', (d) => (stderr += d.toString()));
            child.on('error', (err) => {
                clearTimeout(timeout);
                reject(err);
            });
            child.on('close', (code) => {
                clearTimeout(timeout);
                // Treat any successful exit (code === 0) as success, even if stdout is empty
                if (code === 0) {
                    const result = (stdout || '').trim();
                    cachedPath = result;
                    resolve(result);
                }
                else {
                    const msg = stderr || `Shell exited with code ${code}`;
                    reject(new Error(msg));
                }
            });
        });
    })();
    try {
        return await cachedPathPromise;
    }
    finally {
        // Clear the in-flight promise so subsequent calls can retry if needed
        cachedPathPromise = null;
    }
}
/**
 * Return cached shell PATH if available, otherwise refresh.
 */
async function getShellPath() {
    if (cachedPath)
        return cachedPath;
    return refreshShellPath();
}
/**
 * Synchronously read the cached shell PATH. Returns null when no probe has
 * completed yet. Callers that can't await (e.g. PATH builders used in hot
 * spawn paths) use this to opportunistically inherit the user's login-shell
 * PATH without blocking.
 */
function peekShellPath() {
    return cachedPath;
}
/** Clear the in-memory cache (useful for tests). */
function clearShellPathCache() {
    cachedPath = null;
    cachedPathPromise = null;
}
exports.default = getShellPath;
