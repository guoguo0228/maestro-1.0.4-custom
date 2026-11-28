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
exports.registerDirectorNotesCallbacks = registerDirectorNotesCallbacks;
const history_manager_1 = require("../../history-manager");
function registerDirectorNotesCallbacks(server, deps) {
    const { getProcessManager, sessionsStore, settingsStore } = deps;
    server.setGenerateDirectorNotesSynopsisCallback(async (lookbackDays, provider) => {
        const processManager = getProcessManager();
        if (!processManager) {
            return {
                success: false,
                synopsis: '',
                error: 'Process manager not available',
            };
        }
        const { groomContext } = await Promise.resolve().then(() => __importStar(require('../../utils/context-groomer')));
        const { buildDirectorNotesSynopsisPrompt } = await Promise.resolve().then(() => __importStar(require('../../utils/director-notes-prompt')));
        const { getPrompt } = await Promise.resolve().then(() => __importStar(require('../../prompt-manager')));
        const { AgentDetector } = await Promise.resolve().then(() => __importStar(require('../../agents')));
        const { getAgentConfigsStore } = await Promise.resolve().then(() => __importStar(require('../../stores')));
        const agentDetector = new AgentDetector();
        const agentConfigsStore = getAgentConfigsStore();
        // Same resolution the desktop handler uses, so `'auto'` picks the first
        // installed supported provider here too (the CLI sends it by default).
        const { resolveSynopsisProvider } = await Promise.resolve().then(() => __importStar(require('../../utils/director-notes-provider')));
        const resolvedProvider = await resolveSynopsisProvider(provider, agentDetector);
        if ('error' in resolvedProvider) {
            return { success: false, synopsis: '', error: resolvedProvider.error };
        }
        const agentType = resolvedProvider.provider;
        const historyManager = (0, history_manager_1.getHistoryManager)();
        // Build session name map
        const storedSessions = sessionsStore.get('sessions', []);
        const sessionNameMap = new Map();
        for (const s of storedSessions) {
            if (s.id && s.name)
                sessionNameMap.set(s.id, s.name);
        }
        // Same cross-host corpus the desktop path folds in, so a CLI-driven
        // synopsis covers work done by peer Maestro instances too.
        const { prepareSharedHistoryForSynopsis } = await Promise.resolve().then(() => __importStar(require('../../utils/director-notes-shared-history')));
        const cutoffTime = lookbackDays > 0 ? Date.now() - lookbackDays * 24 * 60 * 60 * 1000 : 0;
        // Scope the manifest to the lookback window so the batch agent only
        // reads files it needs (see director-notes-prompt for the rationale).
        const { prompt, agentCount, entryCount } = await buildDirectorNotesSynopsisPrompt({
            historyManager,
            sessionNameMap,
            lookbackDays,
            basePrompt: getPrompt('director-notes'),
            // Same setting the desktop path reads, so a CLI-driven synopsis
            // is framed by the end state too.
            idealEndState: (() => {
                const dn = (settingsStore.get('directorNotesSettings') ?? {});
                return typeof dn.idealEndState === 'string' ? dn.idealEndState : '';
            })(),
            sharedHistoryFile: await prepareSharedHistoryForSynopsis(cutoffTime),
        });
        if (!prompt) {
            return {
                success: true,
                synopsis: `# Director's Notes\n\n*Generated for the past ${lookbackDays} days*\n\nNo history files found.`,
                generatedAt: Date.now(),
                stats: { agentCount: 0, entryCount: 0, durationMs: 0 },
            };
        }
        try {
            const allConfigs = agentConfigsStore.get('configs', {});
            const dnAgentConfigValues = allConfigs[agentType] || {};
            // Intentionally local, same as the desktop Director's Notes handler:
            // the prompt manifests history files on THIS machine, so grooming
            // gets no `sessionSshRemoteConfig` and spawns locally (issue #1416).
            const result = await groomContext({
                projectRoot: process.cwd(),
                agentType,
                prompt,
                readOnlyMode: true,
                agentConfigValues: dnAgentConfigValues,
            }, processManager, agentDetector);
            const synopsis = result.response.trim();
            if (!synopsis) {
                return {
                    success: false,
                    synopsis: '',
                    error: 'Agent returned an empty response.',
                };
            }
            return {
                success: true,
                synopsis,
                generatedAt: Date.now(),
                stats: { agentCount, entryCount, durationMs: result.durationMs },
            };
        }
        catch (err) {
            const errorMsg = err instanceof Error ? err.message : String(err);
            return {
                success: false,
                synopsis: '',
                error: `Synopsis generation failed: ${errorMsg}`,
            };
        }
    });
}
