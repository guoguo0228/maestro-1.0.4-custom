"use strict";
/**
 * Resolves stable absolute paths for the bundled coworking MCP server.
 *
 * The script lives at `<userData>/coworking-mcp-server.js`. We refresh its
 * contents on every Maestro `app.ready` so a Maestro upgrade automatically
 * picks up the latest server. The `command` field in each agent's MCP config
 * points at this path.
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
exports.getCoworkingServerScriptPath = getCoworkingServerScriptPath;
exports.ensureCoworkingServerScript = ensureCoworkingServerScript;
exports.resolveNodeCommand = resolveNodeCommand;
exports.buildMcpServerSpec = buildMcpServerSpec;
const electron_1 = require("electron");
const child_process_1 = require("child_process");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const util_1 = require("util");
const logger_1 = require("../utils/logger");
const platformDetection_1 = require("../../shared/platformDetection");
const coworking_server_script_1 = require("./coworking-server-script");
const SCRIPT_FILENAME = 'coworking-mcp-server.js';
const execFileAsync = (0, util_1.promisify)(child_process_1.execFile);
/** Absolute path of the bundled server script. */
function getCoworkingServerScriptPath() {
    return path.join(electron_1.app.getPath('userData'), SCRIPT_FILENAME);
}
/** Write/refresh the bundled server script at app boot. Idempotent. */
async function ensureCoworkingServerScript() {
    const scriptPath = getCoworkingServerScriptPath();
    const contents = (0, coworking_server_script_1.getCoworkingServerScript)();
    try {
        // Only treat ENOENT as "no existing file"; any other I/O failure is a real
        // problem that should bubble up and be reported.
        let existing = null;
        try {
            existing = await fs.promises.readFile(scriptPath, 'utf8');
        }
        catch (err) {
            if (err.code !== 'ENOENT')
                throw err;
        }
        if (existing === contents)
            return scriptPath;
        await fs.promises.mkdir(path.dirname(scriptPath), { recursive: true });
        await fs.promises.writeFile(scriptPath, contents, { mode: 0o644 });
        logger_1.logger.info(`[Coworking] Refreshed MCP server script at ${scriptPath}`, 'Coworking');
    }
    catch (err) {
        logger_1.logger.error(`[Coworking] Failed to write MCP server script: ${err instanceof Error ? err.message : String(err)}`, 'Coworking');
        throw err;
    }
    return scriptPath;
}
let resolvedNode = null;
async function resolveNodeCommand() {
    if (resolvedNode)
        return resolvedNode;
    const cmd = (0, platformDetection_1.getWhichCommand)();
    try {
        const { stdout } = await execFileAsync(cmd, ['node'], { timeout: 2000 });
        const first = stdout
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean)[0];
        if (first && path.isAbsolute(first)) {
            resolvedNode = { command: first, runAsElectronNode: false };
            return resolvedNode;
        }
    }
    catch {
        // Fall through to the Electron-as-node fallback below.
    }
    resolvedNode = { command: process.execPath, runAsElectronNode: true };
    return resolvedNode;
}
/** Build the spawn command + args + env for the bundled MCP server. When the
 *  runtime is this Electron binary, ELECTRON_RUN_AS_NODE=1 makes it behave as a
 *  plain Node interpreter for the (built-ins-only) server script. */
async function buildMcpServerSpec(env) {
    const { command, runAsElectronNode } = await resolveNodeCommand();
    return {
        command,
        args: [getCoworkingServerScriptPath()],
        env: runAsElectronNode ? { ...env, ELECTRON_RUN_AS_NODE: '1' } : env,
    };
}
