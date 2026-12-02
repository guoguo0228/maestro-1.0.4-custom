"use strict";
/**
 * Cross-Agent Dispatch IPC Handlers (Phase 03).
 *
 * Exposes `cross-agent:send` to the renderer: the user typed `@target ...` in
 * a source agent, and the renderer forwards the (already windowed) source
 * transcript + the user's prompt here. We stamp a `requestId`, kick off
 * {@link startCrossAgentRequest} (non-blocking), and forward every response
 * chunk back to the renderer via `cross-agent:chunk`.
 *
 * Session-config resolution reads the same main-process session store Group
 * Chat uses; SSH is honored via the shared SSH store adapter.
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
exports.resolveCrossAgentWritable = resolveCrossAgentWritable;
exports.registerCrossAgentHandlers = registerCrossAgentHandlers;
const electron_1 = require("electron");
const os = __importStar(require("os"));
const ipcHandler_1 = require("../../utils/ipcHandler");
const uuid_1 = require("../../../shared/uuid");
const logger_1 = require("../../utils/logger");
const cross_agent_router_1 = require("../../cross-agent/cross-agent-router");
const LOG_CONTEXT = '[CrossAgent]';
const handlerOpts = (operation) => ({
    context: LOG_CONTEXT,
    operation,
});
/**
 * Whether a cross-agent request may modify files. A consult answers a question,
 * so it is read-only unless the user opted in (`crossAgentMentionsWritable`,
 * default off). A hand-off passes work on - "feed what we learn to @X" usually
 * means X should save it - so it may write unless the user opted out
 * (`crossAgentHandoffsWritable`, default on). Exported for unit testing.
 */
function resolveCrossAgentWritable(request, settingsStore) {
    if (request.handoffAnswer !== undefined) {
        return settingsStore.get('crossAgentHandoffsWritable', true);
    }
    return settingsStore.get('crossAgentMentionsWritable', false);
}
/**
 * Register the cross-agent dispatch IPC handlers.
 */
function registerCrossAgentHandlers(deps) {
    const { getProcessManager, getAgentDetector, sessionsStore, agentConfigsStore, settingsStore, sshStore, getCustomEnvVars, safeSend, } = deps;
    /** Resolve a target agent's stored config into the router's input shape. */
    const getTargetSession = (sessionId) => {
        const sessions = sessionsStore.get('sessions', []);
        const s = sessions.find((x) => x && typeof x === 'object' && x.id === sessionId);
        if (!s)
            return null;
        return {
            id: s.id,
            name: s.name,
            toolType: s.toolType,
            cwd: s.cwd || s.fullPath || os.homedir(),
            customPath: s.customPath,
            customArgs: s.customArgs,
            customEnvVars: s.customEnvVars,
            customModel: s.customModel,
            customEffort: s.customEffort,
            customServiceTier: s.customServiceTier,
            customContextWindow: s.customContextWindow,
            enableMaestroP: s.enableMaestroP,
            maestroPMode: s.maestroPMode,
            maestroPPath: s.maestroPPath,
            sshRemoteConfig: s.sessionSshRemoteConfig ?? null,
        };
    };
    /** Agent-level config values (mirrors director-notes' resolution). */
    const getAgentConfig = (toolType) => {
        const allConfigs = agentConfigsStore.get('configs', {});
        return allConfigs[toolType] || {};
    };
    electron_1.ipcMain.handle('cross-agent:send', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('send'), async (payload) => {
        const processManager = (0, ipcHandler_1.requireDependency)(getProcessManager, 'Process manager');
        const agentDetector = (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector');
        const requestId = (0, uuid_1.generateUUID)();
        const request = {
            requestId,
            sourceSessionId: payload.sourceSessionId,
            sourceAgentName: payload.sourceAgentName,
            sourceTabId: payload.sourceTabId,
            targetSessionId: payload.targetSessionId,
            targetTabId: payload.targetTabId,
            resumeAgentSessionId: payload.resumeAgentSessionId,
            reconfirmation: payload.reconfirmation,
            ...require('../../security/local-managed-launch').requestedLaunchProtection(payload),
            userPrompt: payload.userPrompt,
            transcript: payload.transcript,
            strategy: payload.strategy,
            sourceCwd: payload.sourceCwd,
            handoffAnswer: payload.handoffAnswer,
            createdAt: Date.now(),
        };
        // Consults are read-only by default; hand-offs may write by default,
        // because passing work on is their point. Each has its own switch
        // under Settings > General > Cross-Agent Mentions.
        const writable = resolveCrossAgentWritable(request, settingsStore);
        logger_1.logger.info(`${LOG_CONTEXT} Dispatching cross-agent request`, LOG_CONTEXT, {
            requestId,
            sourceSessionId: payload.sourceSessionId,
            targetSessionId: payload.targetSessionId,
            transcriptEntries: payload.transcript.length,
            writable,
        });
        // Return a challenge through invoke, before any consult tab or stream is started.
        // Once admitted, release the request id immediately and continue streaming as before.
        let acknowledge;
        const ready = new Promise(resolve => { acknowledge = () => resolve({ requestId }); });
        const dispatch = (0, cross_agent_router_1.startCrossAgentRequest)(request, {
            processManager,
            agentDetector,
            sshStore,
            getTargetSession,
            getAgentConfig,
            getCustomEnvVars,
            writable,
            onDispatchReady: acknowledge,
            onChunk: (chunk) => safeSend('cross-agent:chunk', chunk),
        }).then(refusal => refusal ?? { requestId }).catch((err) => {
            logger_1.logger.error(`${LOG_CONTEXT} Cross-agent dispatch failed`, LOG_CONTEXT, {
                requestId,
                error: err instanceof Error ? err.message : String(err),
            });
            const errorTarget = getTargetSession(payload.targetSessionId);
            const errorChunk = {
                requestId,
                sourceSessionId: payload.sourceSessionId,
                sourceTabId: payload.sourceTabId,
                targetSessionId: payload.targetSessionId,
                targetTabId: payload.targetTabId,
                targetAgentName: errorTarget?.name ?? payload.targetSessionId,
                targetToolType: (errorTarget?.toolType ?? 'claude-code'),
                chunk: '',
                done: true,
                error: err instanceof Error ? err.message : String(err),
            };
            safeSend('cross-agent:chunk', errorChunk);
            return { requestId };
        });
        return Promise.race([ready, dispatch]);
    }));
    electron_1.ipcMain.handle('cross-agent:cancel', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('cancel'), async (payload) => {
        // Stop in the source agent must reach every agent its turn fanned out to,
        // not just the tab process. Addressed by source agent (never by request
        // id) because the renderer only learns a request id once `send` resolves,
        // and a Stop pressed before that would otherwise miss a live consult.
        const canceled = (0, cross_agent_router_1.cancelCrossAgentRequestsForSource)(payload.sourceSessionId);
        if (canceled > 0) {
            logger_1.logger.info(`${LOG_CONTEXT} Stopped in-flight consults`, LOG_CONTEXT, {
                sourceSessionId: payload.sourceSessionId,
                canceled,
            });
        }
        return { canceled };
    }));
}
