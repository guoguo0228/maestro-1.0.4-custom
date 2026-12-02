"use strict";
/**
 * AI Command Mode IPC Handler
 *
 * AI command mode is the second rung of the composer's bang ladder: the user
 * describes what they want in plain English and the tab's own model returns ONE
 * shell command line, which Maestro shows for a yes/no before running it.
 *
 * This handler is only the model round trip. It never executes anything - the
 * accepted command goes back through the renderer's ordinary command-mode path
 * (`process:runCommand`), so a suggested command and a typed one run through
 * exactly the same code, in the same directory, on the same SSH remote.
 *
 * Usage:
 * - window.maestro.aiCommand.suggest(request)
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
exports.registerAiCommandHandlers = registerAiCommandHandlers;
const electron_1 = require("electron");
const os = __importStar(require("os"));
const logger_1 = require("../../utils/logger");
const ipcHandler_1 = require("../../utils/ipcHandler");
const prompt_manager_1 = require("../../prompt-manager");
const context_groomer_1 = require("../../utils/context-groomer");
const ssh_remote_resolver_1 = require("../../utils/ssh-remote-resolver");
const defaults_1 = require("../../stores/defaults");
const aiCommand_1 = require("../../../shared/aiCommand");
const LOG_CONTEXT = '[AICommand]';
const handlerOpts = (operation, extra) => ({
    context: LOG_CONTEXT,
    operation,
    logSuccess: false,
    ...extra,
});
function registerAiCommandHandlers(deps) {
    const { getProcessManager, getAgentDetector, agentConfigsStore, settingsStore } = deps;
    logger_1.logger.info('Registering AI command IPC handlers', LOG_CONTEXT);
    electron_1.ipcMain.handle('aiCommand:suggest', (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('suggest'), async (config) => {
        const processManager = (0, ipcHandler_1.requireDependency)(getProcessManager, 'Process manager');
        const agentDetector = (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector');
        const request = (config.request || '').trim();
        if (!request) {
            return { success: false, error: 'Describe what you want to do first.' };
        }
        const agent = await agentDetector.getAgent(config.agentType);
        if (!agent || !agent.available) {
            return {
                success: false,
                error: `${config.agentType} is not available, so it cannot suggest a command.`,
            };
        }
        // Describe the machine the command will actually land on. Over SSH the
        // shell and OS are the remote's and we cannot see them from here, so
        // the prompt names the remote and the model is told to stay portable
        // rather than being handed a local shell that is not the one running.
        const isRemote = !!config.sessionSshRemoteConfig?.enabled;
        // Re-clamp here rather than trusting the renderer's slice: this is an
        // IPC boundary, and an oversized history would silently blow up the
        // prompt (and the bill) for every suggestion.
        const recentCommands = (config.recentCommands ?? []).slice(-aiCommand_1.AI_COMMAND_HISTORY_LIMIT);
        const prompt = (0, aiCommand_1.buildAiCommandPrompt)((0, prompt_manager_1.getPrompt)('ai-command'), {
            platform: isRemote ? 'linux' : process.platform,
            release: isRemote ? undefined : os.release(),
            shell: isRemote ? 'POSIX shell over SSH' : (0, defaults_1.resolveConfiguredShell)(settingsStore),
            cwd: config.cwd,
            isGitRepo: config.isGitRepo,
            remoteName: isRemote ? config.sshRemoteName : undefined,
        }, request, recentCommands);
        const allConfigs = agentConfigsStore.get('configs', {});
        const agentConfigValues = allConfigs[config.agentType] || {};
        logger_1.logger.info('Requesting command suggestion', LOG_CONTEXT, {
            agentType: config.agentType,
            requestLength: request.length,
            model: config.customModel,
            effort: config.customEffort,
            remote: isRemote,
            historyCount: recentCommands.length,
        });
        let response;
        try {
            const result = await (0, context_groomer_1.groomContext)({
                projectRoot: config.cwd,
                agentType: config.agentType,
                prompt,
                // A command suggestion is a text transform, not an errand. Both
                // flags exist to stop the model wandering off into the repo: it
                // must not edit anything, and with tools available a task-shaped
                // request ("clean up the build output") makes it try to DO the
                // work instead of naming the command.
                readOnlyMode: true,
                disableTools: true,
                timeoutMs: aiCommand_1.AI_COMMAND_TIMEOUT_MS,
                sessionSshRemoteConfig: config.sessionSshRemoteConfig,
                // Where groomContext looks the remote up. It refuses an SSH agent
                // that comes without one rather than run the prompt on this
                // machine, so leaving it out fails every suggestion for an agent
                // on a remote.
                sshStore: isRemote ? (0, ssh_remote_resolver_1.createSshRemoteStoreAdapter)(settingsStore) : undefined,
                sessionCustomPath: config.customPath,
                sessionCustomArgs: config.customArgs,
                sessionCustomEnvVars: config.customEnvVars,
                sessionCustomModel: config.customModel,
                sessionCustomEffort: config.customEffort,
                sessionCustomServiceTier: config.customServiceTier,
                claudeTokenSource: config.claudeTokenSource,
                // `cwd` is always the requesting agent's own directory
                // (resolveCommandCwd), so the folder-trust opt-in applies.
                acceptWorkspaceTrust: true,
                agentConfigValues,
            }, processManager, agentDetector);
            response = result.response;
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger_1.logger.warn('Command suggestion failed', LOG_CONTEXT, { error: message });
            return { success: false, error: message };
        }
        const command = (0, aiCommand_1.extractCommandLine)(response);
        if (!command) {
            logger_1.logger.warn('Command suggestion returned nothing usable', LOG_CONTEXT, {
                responseLength: response.length,
            });
            return {
                success: false,
                error: 'The model did not return a command. Try rephrasing the request.',
            };
        }
        logger_1.logger.info('Command suggestion ready', LOG_CONTEXT, { length: command.length });
        return { success: true, command };
    }));
}
