"use strict";
/**
 * Windows Diagnostics Collector
 *
 * Collects Windows-specific diagnostic information for troubleshooting
 * process spawning issues on Windows platforms.
 *
 * Privacy: No agent binary paths, installation locations, or directory
 * file listings are included. Only structural info (does the dir exist,
 * PATH entry count, versions) is collected.
 *
 * This collector is only active on Windows (process.platform === 'win32').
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
exports.collectWindowsDiagnostics = collectWindowsDiagnostics;
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
const execFile_1 = require("../../utils/execFile");
const platformDetection_1 = require("../../../shared/platformDetection");
/**
 * Collect Windows-specific diagnostics.
 * Returns minimal info on non-Windows platforms.
 */
async function collectWindowsDiagnostics() {
    if (!(0, platformDetection_1.isWindows)()) {
        return { isWindows: false };
    }
    const result = {
        isWindows: true,
    };
    // Collect environment info (no paths, just structural data)
    const pathext = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
    const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    result.environment = {
        pathext,
        pathDirsCount: pathDirs.length,
    };
    // Collect npm/node versions only (no paths)
    result.npmInfo = await collectNpmInfo();
    // Check whether common installation directories exist (no paths or file listings)
    result.fileSystemChecks = checkInstallationDirectories();
    return result;
}
async function collectNpmInfo() {
    let npmVersion = null;
    let nodeVersion = null;
    try {
        const versionResult = await (0, execFile_1.execFileNoThrow)('npm', ['--version']);
        if (versionResult.exitCode === 0) {
            npmVersion = versionResult.stdout.trim();
        }
    }
    catch {
        // npm not available
    }
    try {
        const nodeResult = await (0, execFile_1.execFileNoThrow)('node', ['--version']);
        if (nodeResult.exitCode === 0) {
            nodeVersion = nodeResult.stdout.trim();
        }
    }
    catch {
        // node not available
    }
    return { npmVersion, nodeVersion };
}
function checkInstallationDirectories() {
    const home = os.homedir();
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const chocolateyInstall = process.env.ChocolateyInstall || 'C:\\ProgramData\\chocolatey';
    const dirsToCheck = {
        npmGlobalDir: path.join(appData, 'npm'),
        localBinDir: path.join(home, '.local', 'bin'),
        wingetLinksDir: path.join(localAppData, 'Microsoft', 'WinGet', 'Links'),
        scoopShimsDir: path.join(home, 'scoop', 'shims'),
        chocolateyBinDir: path.join(chocolateyInstall, 'bin'),
        pythonScriptsDir: path.join(appData, 'Python', 'Scripts'),
    };
    const result = {};
    for (const [key, dirPath] of Object.entries(dirsToCheck)) {
        const check = {
            exists: false,
            isDirectory: false,
        };
        try {
            const stats = fs.statSync(dirPath);
            check.exists = true;
            check.isDirectory = stats.isDirectory();
        }
        catch {
            // Directory doesn't exist
        }
        result[key] = check;
    }
    return result;
}
