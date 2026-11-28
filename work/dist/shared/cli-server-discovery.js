"use strict";
/**
 * CLI Server Discovery
 *
 * Shared module for the CLI server discovery file, used by both the Electron
 * main process (writes) and the CLI (reads) to locate the running server.
 *
 * NOTE: This file has its own `getConfigDir()` implementation (lowercase "maestro")
 * which matches the electron-store default from package.json `"name": "maestro"`.
 * See cli-activity.ts for the same pattern and rationale.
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
exports.writeCliServerInfo = writeCliServerInfo;
exports.readCliServerInfo = readCliServerInfo;
exports.deleteCliServerInfo = deleteCliServerInfo;
exports.isCliServerRunning = isCliServerRunning;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
// Get the Maestro config directory path (lowercase "maestro")
function getConfigDir() {
    // Allow overriding the data directory (e.g. for dev mode: maestro-dev).
    // Matches the override honored by src/cli/services/storage.ts so the CLI's
    // discovery file lookup tracks the same data directory as its session reads.
    if (process.env.MAESTRO_USER_DATA) {
        return path.resolve(process.env.MAESTRO_USER_DATA);
    }
    const platform = os.platform();
    const home = os.homedir();
    if (platform === 'darwin') {
        return path.join(home, 'Library', 'Application Support', 'maestro');
    }
    else if (platform === 'win32') {
        return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'maestro');
    }
    else {
        // Linux and others
        return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'maestro');
    }
}
const DISCOVERY_FILE = 'cli-server.json';
function getDiscoveryFilePath() {
    return path.join(getConfigDir(), DISCOVERY_FILE);
}
/**
 * Owner-only permissions for the discovery file. The token in it grants full
 * control of the app, so other users on the machine must not read it. Ignored
 * on Windows, where the per-user AppData ACL does the same job.
 */
const DISCOVERY_FILE_MODE = 0o600;
/**
 * Write CLI server info atomically (write to .tmp then rename)
 */
function writeCliServerInfo(info) {
    const filePath = getDiscoveryFilePath();
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = filePath + '.tmp';
    // `mode` only applies when the file is created, so a .tmp left over from an
    // older build keeps its old bits; chmod covers that case before the rename.
    fs.writeFileSync(tmpPath, JSON.stringify(info, null, 2), {
        encoding: 'utf-8',
        mode: DISCOVERY_FILE_MODE,
    });
    fs.chmodSync(tmpPath, DISCOVERY_FILE_MODE);
    fs.renameSync(tmpPath, filePath);
}
/**
 * Read CLI server info from the discovery file
 * Returns null if the file is missing or invalid
 */
function readCliServerInfo() {
    try {
        const filePath = getDiscoveryFilePath();
        const content = fs.readFileSync(filePath, 'utf-8');
        const data = JSON.parse(content);
        if (typeof data.port === 'number' &&
            typeof data.token === 'string' &&
            typeof data.pid === 'number' &&
            typeof data.startedAt === 'number') {
            return data;
        }
        return null;
    }
    catch {
        return null;
    }
}
/**
 * Delete the CLI server discovery file (called on shutdown)
 */
function deleteCliServerInfo() {
    try {
        const filePath = getDiscoveryFilePath();
        fs.unlinkSync(filePath);
    }
    catch {
        // File may not exist, ignore
    }
}
/**
 * Check if the CLI server is still running by reading the discovery file
 * and verifying the PID is alive
 */
function isCliServerRunning() {
    const info = readCliServerInfo();
    if (!info)
        return false;
    try {
        process.kill(info.pid, 0); // Doesn't kill, just checks if process exists
        return true;
    }
    catch (error) {
        // EPERM means the process exists but this caller cannot signal it. This is
        // common for sandboxed read-only monitors and must not turn a reachable
        // desktop into a stale discovery result. The authenticated WebSocket
        // connection remains the authoritative reachability check.
        if (error.code === 'EPERM')
            return true;
        return false;
    }
}
