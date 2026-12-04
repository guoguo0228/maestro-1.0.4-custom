"use strict";
/**
 * Builds the process-listener dependency object from main/index.ts module
 * state and wires it into the process-listeners module, plus the WakaTime
 * heartbeat listener.
 *
 * Extracted from main/index.ts's setupProcessListeners() (Phase 5
 * refactoring). Named as a sibling to process-listeners/ rather than nested
 * inside it, since process-listeners/index.ts already exports a function
 * literally named setupProcessListeners - nesting this here would create a
 * same-directory import that shadows itself.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.wireProcessListeners = wireProcessListeners;
const process_listeners_1 = require("../process-listeners");
const wakatime_listener_1 = require("../process-listeners/wakatime-listener");
const token_speed_listener_1 = require("../process-listeners/token-speed-listener");
const power_manager_1 = require("../power-manager");
const groupChat_1 = require("../ipc/handlers/groupChat");
const group_chat_moderator_1 = require("../group-chat/group-chat-moderator");
const group_chat_router_1 = require("../group-chat/group-chat-router");
const group_chat_storage_1 = require("../group-chat/group-chat-storage");
const session_recovery_1 = require("../group-chat/session-recovery");
const output_buffer_1 = require("../group-chat/output-buffer");
const session_parser_1 = require("../group-chat/session-parser");
const output_parser_1 = require("../group-chat/output-parser");
const usage_aggregator_1 = require("../parsers/usage-aggregator");
const constants_1 = require("../constants");
const logger_1 = require("../utils/logger");
const capability_snapshot_1 = require("../agents/capability-snapshot");
const definitions_1 = require("../agents/definitions");
const agentConstants_1 = require("../../shared/agentConstants");
function wireProcessListeners(deps) {
    const processManager = deps.getProcessManager();
    if (!processManager)
        return;
    (0, process_listeners_1.setupProcessListeners)(processManager, {
        getProcessManager: deps.getProcessManager,
        getWebServer: deps.getWebServer,
        getAgentDetector: deps.getAgentDetector,
        safeSend: deps.safeSend,
        powerManager: power_manager_1.powerManager,
        groupChatEmitters: groupChat_1.groupChatEmitters,
        emitPluginEvent: (event) => deps.getPluginEventBus()?.emit(event),
        groupChatRouter: {
            finishModeratorBatch: group_chat_moderator_1.finishModeratorBatch,
            routeModeratorResponse: group_chat_router_1.routeModeratorResponse,
            routeAgentResponse: group_chat_router_1.routeAgentResponse,
            markParticipantResponded: group_chat_router_1.markParticipantResponded,
            settleGroupChatToIdle: group_chat_router_1.settleGroupChatToIdle,
            spawnModeratorSynthesis: group_chat_router_1.spawnModeratorSynthesis,
            getGroupChatReadOnlyState: group_chat_router_1.getGroupChatReadOnlyState,
            respawnParticipantWithRecovery: group_chat_router_1.respawnParticipantWithRecovery,
            clearActiveParticipantTaskSession: group_chat_router_1.clearActiveParticipantTaskSession,
            clearModeratorResponseTimeout: group_chat_router_1.clearModeratorResponseTimeout,
        },
        groupChatStorage: {
            loadGroupChat: group_chat_storage_1.loadGroupChat,
            updateGroupChat: group_chat_storage_1.updateGroupChat,
            updateParticipant: group_chat_storage_1.updateParticipant,
        },
        sessionRecovery: {
            needsSessionRecovery: session_recovery_1.needsSessionRecovery,
            initiateSessionRecovery: session_recovery_1.initiateSessionRecovery,
            detectSessionRecoverySignals: session_recovery_1.detectSessionRecoverySignals,
        },
        outputBuffer: {
            appendToGroupChatBuffer: output_buffer_1.appendToGroupChatBuffer,
            getGroupChatBufferedOutput: output_buffer_1.getGroupChatBufferedOutput,
            clearGroupChatBuffer: output_buffer_1.clearGroupChatBuffer,
        },
        outputParser: {
            extractTextFromStreamJson: output_parser_1.extractTextFromStreamJson,
            parseParticipantSessionId: session_parser_1.parseParticipantSessionId,
        },
        usageAggregator: {
            calculateContextTokens: usage_aggregator_1.calculateContextTokens,
        },
        debugLog: constants_1.debugLog,
        patterns: {
            REGEX_MODERATOR_SESSION: constants_1.REGEX_MODERATOR_SESSION,
            REGEX_MODERATOR_SESSION_TIMESTAMP: constants_1.REGEX_MODERATOR_SESSION_TIMESTAMP,
            REGEX_AI_SUFFIX: constants_1.REGEX_AI_SUFFIX,
            REGEX_AI_TAB_ID: constants_1.REGEX_AI_TAB_ID,
            REGEX_BATCH_SESSION: constants_1.REGEX_BATCH_SESSION,
            REGEX_SYNOPSIS_SESSION: constants_1.REGEX_SYNOPSIS_SESSION,
        },
        logger: logger_1.logger,
        getCueEngine: deps.getCueEngine,
        isCueEnabled: () => {
            const ef = deps.settingsStore.get('encoreFeatures', {});
            return !!ef.maestroCue;
        },
        getSshRemoteByName: (name) => {
            const remotes = deps.settingsStore.get('sshRemotes', []);
            return remotes.find((r) => r.name === name) ?? null;
        },
        getAgentContextWindow: (agentId) => {
            // Prefer a runtime-discovered context window from the capability
            // snapshot if one was probed. Falls back to the static table and
            // finally to the agent definition's configOption default.
            const snapshot = capability_snapshot_1.capabilitySnapshots.get(agentId);
            if (typeof snapshot?.contextWindow === 'number' && snapshot.contextWindow > 0) {
                return snapshot.contextWindow;
            }
            const def = (0, definitions_1.getAgentDefinition)(agentId);
            const contextOpt = def?.configOptions?.find((o) => o.key === 'contextWindow');
            const fallbackDefault = typeof contextOpt?.default === 'number' ? contextOpt.default : agentConstants_1.FALLBACK_CONTEXT_WINDOW;
            return agentConstants_1.DEFAULT_CONTEXT_WINDOWS[agentId] ?? fallbackDefault;
        },
    });
    // WakaTime heartbeat listener (query-complete -> heartbeat, exit -> cleanup)
    (0, wakatime_listener_1.setupWakaTimeListener)(processManager, deps.wakatimeManager, deps.settingsStore);
    (0, token_speed_listener_1.setupTokenSpeedListener)(processManager, deps.settingsStore);
}
