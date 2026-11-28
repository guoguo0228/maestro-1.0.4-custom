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
exports.resolveShellPath = resolveShellPath;
exports.buildWrappedCommand = buildWrappedCommand;
exports.buildInteractiveShellArgs = buildInteractiveShellArgs;
exports.clearShellPathCache = clearShellPathCache;
const fs = __importStar(require("fs"));
const constants_1 = require("../constants");
const platformDetection_1 = require("../../../shared/platformDetection");
// Cache for shell path resolution
const shellPathCache = new Map();
/**
 * Resolve a shell name to its full path.
 * Uses caching to avoid repeated filesystem checks.
 */
function resolveShellPath(shell) {
    const shellName = shell
        .split(/[/\\]/)
        .pop()
        ?.replace(/\.exe$/i, '') || shell;
    if ((0, platformDetection_1.isWindows)()) {
        // Anything with a separator (either kind) is a path the user chose: return it
        // untouched. Only bare names are mapped, because node-pty does not apply
        // PATHEXT (a bare 'wsl' fails with "File not found: ").
        const isBareName = !/[/\\]/.test(shell);
        if (isBareName) {
            if (shellName === 'powershell')
                return 'powershell.exe';
            if (shellName === 'pwsh')
                return 'pwsh.exe';
            if (shellName === 'cmd')
                return 'cmd.exe';
            if (shellName === 'wsl')
                return 'wsl.exe';
            if (shellName === 'bash')
                return 'bash.exe';
        }
        return shell;
    }
    // Unix: check if already a full path
    if (shell.includes('/')) {
        return shell;
    }
    // Check cache first
    const cachedPath = shellPathCache.get(shell);
    if (cachedPath) {
        return cachedPath;
    }
    // Search common paths
    for (const prefix of constants_1.COMMON_SHELL_PATHS) {
        try {
            const fullPath = prefix + shell;
            fs.accessSync(fullPath, fs.constants.X_OK);
            shellPathCache.set(shell, fullPath);
            return fullPath;
        }
        catch {
            // Try next path
        }
    }
    return shell;
}
/**
 * Build a wrapped command with shell config sourcing for runCommand
 */
function buildWrappedCommand(command, shellName) {
    if ((0, platformDetection_1.isWindows)()) {
        return command;
    }
    if (shellName === 'fish') {
        return command;
    }
    if (shellName === 'zsh') {
        const escapedCommand = command.replace(/'/g, "'\\''");
        return `source ~/.zprofile 2>/dev/null; source ~/.zshrc 2>/dev/null; eval '${escapedCommand}'`;
    }
    if (shellName === 'bash') {
        const escapedCommand = command.replace(/'/g, "'\\''");
        return `source ~/.bash_profile 2>/dev/null; source ~/.bashrc 2>/dev/null; eval '${escapedCommand}'`;
    }
    return command;
}
/**
 * Build shell arguments for interactive one-off PTY commands.
 * Terminal aliases like `ls` -> `eza` only render correctly when the shell has a real PTY.
 */
function buildInteractiveShellArgs(command, shellName) {
    if ((0, platformDetection_1.isWindows)()) {
        return [command];
    }
    if (shellName === 'zsh' || shellName === 'bash') {
        return ['-l', '-i', '-c', command];
    }
    if (shellName === 'fish') {
        return ['-i', '-c', command];
    }
    return ['-c', command];
}
/**
 * Clear the shell path cache (useful for testing)
 */
function clearShellPathCache() {
    shellPathCache.clear();
}
