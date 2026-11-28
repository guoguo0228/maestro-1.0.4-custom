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
exports.applyLocalInteractiveSpawnDecision = applyLocalInteractiveSpawnDecision;
const path = __importStar(require("path"));
const resolveClaudeSpawnMode_1 = require("../../../agents/resolveClaudeSpawnMode");
const claude_usage_startup_1 = require("../../../agents/claude-usage-startup");
const logger_1 = require("../../../utils/logger");
const LOG_CONTEXT = '[ProcessManager]';
/**
 * Local interactive (maestro-p): realize command/args/env via the shared
 * helper used by Cue, group chat, and tab naming.
 */
function applyLocalInteractiveSpawnDecision(input) {
    const { config, agent, claudeContext, commandToSpawn, argsToSpawn, customEnvVarsToPass } = input;
    const { claudeResolvedMode, claudeResolvedReason, resolvedMaestroPBinPath, resolvedConfigDirKey, claudeDecisionRealBinPath, claudeResolvedRemote, acceptWorkspaceTrust, } = claudeContext;
    if (config.sessionSshRemoteConfig?.enabled ||
        claudeResolvedMode !== 'interactive' ||
        !resolvedMaestroPBinPath) {
        return { commandToSpawn, argsToSpawn, customEnvVarsToPass };
    }
    const detectedClaudePath = agent?.path && !(0, claude_usage_startup_1.isMaestroPBinaryPath)(agent.path) ? agent.path : undefined;
    const decisionClaudePath = claudeDecisionRealBinPath && !(0, claude_usage_startup_1.isMaestroPBinaryPath)(claudeDecisionRealBinPath)
        ? claudeDecisionRealBinPath
        : undefined;
    // Prefer the detector's absolute path when the spawn payload only has
    // the bare `claude` command, matching the user's shell `which claude`.
    const claudeCommandForInteractive = (path.isAbsolute(decisionClaudePath ?? '') ? decisionClaudePath : undefined) ??
        detectedClaudePath ??
        decisionClaudePath ??
        config.sessionCustomPath ??
        config.command;
    const applied = (0, resolveClaudeSpawnMode_1.applyClaudeSpawnDecision)({
        decision: {
            mode: claudeResolvedMode,
            reason: claudeResolvedReason,
            maestroPBinPath: resolvedMaestroPBinPath,
            claudeRealBinPath: claudeCommandForInteractive,
            configDirKey: resolvedConfigDirKey,
            remote: claudeResolvedRemote,
        },
        interactiveModeArgs: agent?.interactiveModeArgs,
        command: claudeCommandForInteractive,
        args: argsToSpawn,
        customEnvVars: customEnvVarsToPass,
        maxWaitSeconds: config.maestroPMaxWaitSeconds,
        acceptWorkspaceTrust,
    });
    logger_1.logger.debug('Spawning Claude Code in interactive mode (maestro-p)', LOG_CONTEXT, {
        sessionId: config.sessionId,
        maestroPBin: resolvedMaestroPBinPath,
        claudeRealBin: claudeCommandForInteractive,
        configDirKey: resolvedConfigDirKey,
    });
    return {
        commandToSpawn: applied.command,
        argsToSpawn: applied.args,
        customEnvVarsToPass: applied.customEnvVars,
        claudeBinPath: claudeCommandForInteractive,
    };
}
