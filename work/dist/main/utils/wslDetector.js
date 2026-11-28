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
exports.isWsl = isWsl;
exports.checkWslEnvironment = checkWslEnvironment;
const fs = __importStar(require("fs"));
const logger_1 = require("./logger");
const platformDetection_1 = require("../../shared/platformDetection");
/**
 * WSL (Windows Subsystem for Linux) environment detection utilities.
 *
 * When running in WSL2, using Windows-mounted paths (/mnt/c, /mnt/d, etc.)
 * causes critical issues with Electron, socket binding, npm, and git.
 * These utilities help detect and warn about such configurations.
 */
let wslDetectionCache = null;
/**
 * Detect if the current environment is WSL (Windows Subsystem for Linux).
 * Result is cached after first call.
 */
function isWsl() {
    if (wslDetectionCache !== null) {
        return wslDetectionCache;
    }
    if (!(0, platformDetection_1.isLinux)()) {
        wslDetectionCache = false;
        return false;
    }
    try {
        if (fs.existsSync('/proc/version')) {
            const version = fs.readFileSync('/proc/version', 'utf8').toLowerCase();
            wslDetectionCache = version.includes('microsoft') || version.includes('wsl');
            return wslDetectionCache;
        }
    }
    catch {
        // Ignore read errors
    }
    wslDetectionCache = false;
    return false;
}
/**
 * Check if a path is on a Windows-mounted filesystem in WSL.
 * Windows mounts are typically at /mnt/c, /mnt/d, etc.
 */
function isWindowsMountPath(filepath) {
    return /^\/mnt\/[a-zA-Z](\/|$)/.test(filepath);
}
/**
 * Check if running from a Windows mount in WSL and log a warning.
 * This should be called early in the application lifecycle.
 *
 * @param cwd - The current working directory to check
 * @returns true if running from a problematic Windows mount path
 */
function checkWslEnvironment(cwd) {
    if (!isWsl()) {
        return false;
    }
    if (isWindowsMountPath(cwd)) {
        logger_1.logger.warn('[WSL] Running from Windows mount path - this may cause socket binding failures, ' +
            'Electron sandbox crashes, npm install issues, and git corruption. ' +
            'Consider moving your project to the Linux filesystem (e.g., ~/projects/maestro).', 'WSLDetector', { cwd });
        return true;
    }
    logger_1.logger.debug('[WSL] Running from Linux filesystem - OK', 'WSLDetector', { cwd });
    return false;
}
