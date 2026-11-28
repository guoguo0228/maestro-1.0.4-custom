"use strict";
/**
 * Context Merge IPC Handlers
 *
 * This module provides IPC handlers for context merging operations,
 * enabling session context transfer and grooming across AI agents.
 *
 * Usage:
 * - window.maestro.context.getStoredSession(agentId, projectRoot, sessionId)
 * - window.maestro.context.groomContext(projectRoot, agentType, prompt)
 * - window.maestro.context.cancelGrooming()
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerContextHandlers = registerContextHandlers;
const electron_1 = require("electron");
const logger_1 = require("../../utils/logger");
const ipcHandler_1 = require("../../utils/ipcHandler");
const agents_1 = require("../../agents");
const context_groomer_1 = require("../../utils/context-groomer");
const ssh_remote_resolver_1 = require("../../utils/ssh-remote-resolver");
const stores_1 = require("../../stores");
const sentry_1 = require("../../utils/sentry");
const modelTiers_1 = require("../../../shared/modelTiers");
const LOG_CONTEXT = '[ContextMerge]';
/**
 * Helper to create handler options with consistent context
 */
const handlerOpts = (operation, extra) => ({
    context: LOG_CONTEXT,
    operation,
    logSuccess: false,
    ...extra,
});
/**
 * Register all Context Merge IPC handlers.
 *
 * These handlers support context merging operations:
 * - getStoredSession: Retrieve messages from an agent session storage
 * - groomContext: Run one batch turn with a prompt and return its response
 * - cancelGrooming: Stop every grooming turn in progress
 */
function registerContextHandlers(deps) {
    const { getProcessManager, getAgentDetector, agentConfigsStore, settingsStore } = deps;
    logger_1.logger.info('Registering context IPC handlers', LOG_CONTEXT);
    // Get context from a stored agent session
    electron_1.ipcMain.handle('context:getStoredSession', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getStoredSession'), async (agentId, projectRoot, sessionId) => {
        logger_1.logger.debug('Getting stored session context', LOG_CONTEXT, {
            agentId,
            projectRoot,
            sessionId,
        });
        const storage = (0, agents_1.getSessionStorage)(agentId);
        if (!storage) {
            logger_1.logger.warn(`No session storage available for agent: ${agentId}`, LOG_CONTEXT);
            return null;
        }
        try {
            const result = await storage.readSessionMessages(projectRoot, sessionId);
            logger_1.logger.debug('Retrieved session messages', LOG_CONTEXT, {
                agentId,
                sessionId,
                messageCount: result.messages.length,
                total: result.total,
            });
            return result;
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('Failed to read session messages', LOG_CONTEXT, {
                agentId,
                projectRoot,
                sessionId,
                error: String(error),
            });
            return null;
        }
    }));
    // Single-call grooming: spawns a batch mode process with the prompt.
    electron_1.ipcMain.handle('context:groomContext', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('groomContext'), async (projectRoot, agentType, prompt, options) => {
        const processManager = (0, ipcHandler_1.requireDependency)(getProcessManager, 'Process manager');
        const agentDetector = (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector');
        // Resolve the agent: use the utility agent if configured, otherwise the
        // requested agent. Null/empty leaves behavior unchanged (session agent).
        const utilityAgentId = settingsStore.get('utilityAgentId', null);
        const utilityModelId = settingsStore.get('utilityModelId', null);
        const effectiveAgentType = utilityAgentId || agentType;
        // Look up agent-level config values for override resolution
        const allConfigs = agentConfigsStore.get('configs', {});
        const agentConfigValues = allConfigs[effectiveAgentType] || {};
        // The session's executable overrides describe the SESSION's agent: a
        // pinned binary path, its CLI flags, its env. Carrying them onto a
        // different utility agent would launch the wrong executable, or feed
        // one agent's flags to another. The utility agent's own settings come
        // from `agentConfigValues`, which is already keyed by the effective id.
        //
        // `sshRemoteConfig` is deliberately NOT dropped: it says WHERE the work
        // runs, not WHICH binary runs it, and grooming a remote agent's context
        // on the local machine would look at the wrong filesystem.
        const usingUtilityAgent = !!utilityAgentId && effectiveAgentType !== agentType;
        // Only summarization opts in (see `cheapTurn` above). Left undefined
        // for grooming and transfer, which keep the agent's configured model.
        const cheapTurn = options?.cheapTurn ? (0, modelTiers_1.cheapTurnSettings)(agentType) : undefined;
        // Use the shared groomContext utility
        const result = await (0, context_groomer_1.groomContext)({
            projectRoot,
            agentType: effectiveAgentType,
            prompt,
            // Only apply the model override when a utility agent is actually in use.
            modelId: utilityAgentId ? (utilityModelId ?? undefined) : undefined,
            // Pass SSH and custom config for remote execution support.
            // The store lets groomContext resolve `remoteId` and actually
            // wrap the spawn with ssh - without it grooming would run the
            // prompt locally (issue #1416).
            sessionSshRemoteConfig: options?.sshRemoteConfig,
            sshStore: options?.sshRemoteConfig?.enabled
                ? (0, ssh_remote_resolver_1.createSshRemoteStoreAdapter)((0, stores_1.getSettingsStore)())
                : undefined,
            // A utility agent runs as ITSELF, so the calling session's own
            // binary path / args / env must not leak into its spawn.
            sessionCustomPath: usingUtilityAgent ? undefined : options?.customPath,
            sessionCustomArgs: usingUtilityAgent ? undefined : options?.customArgs,
            sessionCustomEnvVars: usingUtilityAgent ? undefined : options?.customEnvVars,
            // Undefined unless the caller asked for a cheap turn, and
            // undefined means "inherit the agent's own value" all the way
            // down - so grooming and transfer are untouched by this. An
            // explicit tier is not the caller's own setting leaking, so it
            // applies to a utility agent too.
            sessionCustomModel: cheapTurn?.model,
            sessionCustomEffort: cheapTurn?.effort,
            // The token source belongs to the session's agent, like its path
            // and env above, so a utility agent runs on its own default.
            claudeTokenSource: usingUtilityAgent ? undefined : options?.claudeTokenSource,
            agentConfigValues,
        }, processManager, agentDetector);
        return result.response;
    }));
    // Cancel all active grooming sessions
    electron_1.ipcMain.handle('context:cancelGrooming', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('cancelGrooming'), async () => {
        logger_1.logger.info('Cancelling all grooming sessions via IPC', LOG_CONTEXT);
        (0, context_groomer_1.cancelAllGroomingSessions)();
    }));
}
