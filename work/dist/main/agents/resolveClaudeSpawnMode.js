"use strict";
/**
 * Resolve Claude Spawn Mode (desktop entry)
 *
 * Thin desktop wrapper over the bundle-safe decision core in `claudeSpawnCore.ts`.
 * It supplies the native-backed default deps (electron-store maestro-p path
 * resolution, SQLite usage snapshot, remote-probe cache, desktop logger) and
 * preserves the historical `resolveClaudeSpawnMode(input)` signature every
 * desktop spawn surface already calls.
 *
 * The actual decision logic, the spawn realizers (`applyClaudeSpawnDecision`,
 * `buildRemoteInteractiveSpawn`), and all types now live in `claudeSpawnCore.ts`
 * so the standalone `maestro-cli` can share the exact same logic without pulling
 * the native/Electron dependency graph. See that file for the rationale.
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
exports.REMOTE_MAESTRO_P_COMMAND = exports.isMaestroPBinaryPath = exports.isAgentOwnWorkingDirectory = exports.buildRemoteInteractiveSpawn = exports.applyClaudeSpawnDecision = void 0;
exports.resolveClaudeSpawnMode = resolveClaudeSpawnMode;
const fs = __importStar(require("fs"));
const claude_mode_selector_1 = require("./claude-mode-selector");
const claude_usage_startup_1 = require("./claude-usage-startup");
const claudeUsageStore_1 = require("../stores/claudeUsageStore");
const remoteMaestroPCache_1 = require("./remoteMaestroPCache");
const logger_1 = require("../utils/logger");
const claudeSpawnCore_1 = require("./claudeSpawnCore");
// Re-export the shared realizers, constant, and types so existing desktop
// importers (`process.ts`, `tabNaming.ts`, `cue-spawn-builder.ts`,
// `spawnGroupChatAgent.ts`, tests, …) keep importing from here unchanged.
var claudeSpawnCore_2 = require("./claudeSpawnCore");
Object.defineProperty(exports, "applyClaudeSpawnDecision", { enumerable: true, get: function () { return claudeSpawnCore_2.applyClaudeSpawnDecision; } });
Object.defineProperty(exports, "buildRemoteInteractiveSpawn", { enumerable: true, get: function () { return claudeSpawnCore_2.buildRemoteInteractiveSpawn; } });
Object.defineProperty(exports, "isAgentOwnWorkingDirectory", { enumerable: true, get: function () { return claudeSpawnCore_2.isAgentOwnWorkingDirectory; } });
Object.defineProperty(exports, "isMaestroPBinaryPath", { enumerable: true, get: function () { return claudeSpawnCore_2.isMaestroPBinaryPath; } });
Object.defineProperty(exports, "REMOTE_MAESTRO_P_COMMAND", { enumerable: true, get: function () { return claudeSpawnCore_2.REMOTE_MAESTRO_P_COMMAND; } });
const defaultDeps = {
    getMaestroPBinPath: claude_usage_startup_1.getMaestroPBinPath,
    isMaestroPBinaryPath: claudeSpawnCore_1.isMaestroPBinaryPath,
    resolveConfigDirKey: claudeUsageStore_1.resolveConfigDirKey,
    getUsageSnapshot: claudeUsageStore_1.getSnapshot,
    fileExists: (p) => {
        try {
            return fs.existsSync(p);
        }
        catch {
            return false;
        }
    },
    getRemoteMaestroPAvailable: remoteMaestroPCache_1.getRemoteMaestroPAvailable,
    selectMode: claude_mode_selector_1.selectMode,
    logger: logger_1.logger,
};
/**
 * Desktop entry: resolve the Claude token source for a spawn using the shared
 * core with native-backed defaults. Partial `deps` still override individual
 * collaborators (used by tests).
 */
function resolveClaudeSpawnMode(input) {
    const { deps, ...coreInput } = input;
    return (0, claudeSpawnCore_1.resolveClaudeSpawnModeCore)(coreInput, { ...defaultDeps, ...(deps ?? {}) });
}
