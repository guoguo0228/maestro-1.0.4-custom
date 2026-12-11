"use strict";
/**
 * @file group-chat-router.ts
 * @description Message routing for Group Chat feature.
 *
 * Routes messages between:
 * - User -> Moderator
 * - Moderator -> Participants (via @mentions)
 * - Participants -> Moderator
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
exports.extractAllMentions = exports.setGetCustomShellPathCallback = void 0;
exports.noteGroupChatActivity = noteGroupChatActivity;
exports.settleGroupChatToIdle = settleGroupChatToIdle;
exports.setModeratorResponseTimeout = setModeratorResponseTimeout;
exports.clearModeratorResponseTimeout = clearModeratorResponseTimeout;
exports.getGroupChatReadOnlyState = getGroupChatReadOnlyState;
exports.clearPendingParticipants = clearPendingParticipants;
exports.clearActiveParticipantTaskSession = clearActiveParticipantTaskSession;
exports.markParticipantResponded = markParticipantResponded;
exports.setGetSessionsCallback = setGetSessionsCallback;
exports.setGetCustomEnvVarsCallback = setGetCustomEnvVarsCallback;
exports.setGetAgentConfigCallback = setGetAgentConfigCallback;
exports.setGetModeratorSettingsCallback = setGetModeratorSettingsCallback;
exports.setSshStore = setSshStore;
exports.extractMentions = extractMentions;
exports.findParticipantForMention = findParticipantForMention;
exports.addParticipantFromSession = addParticipantFromSession;
exports.addParticipantByAgentId = addParticipantByAgentId;
exports.extractAutoRunDirectives = extractAutoRunDirectives;
exports.routeUserMessage = routeUserMessage;
exports.routeModeratorResponse = routeModeratorResponse;
exports.routeAgentResponse = routeAgentResponse;
exports.recordGroupChatHistory = recordGroupChatHistory;
exports.spawnModeratorSynthesis = spawnModeratorSynthesis;
exports.respawnParticipantWithRecovery = respawnParticipantWithRecovery;
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const group_chat_storage_1 = require("./group-chat-storage");
const { resolveGroupChatMode } = require("./group-chat-queue");
const group_chat_log_1 = require("./group-chat-log");
const group_chat_turn_metrics_1 = require("./group-chat-turn-metrics");
const group_chat_stats_1 = require("./group-chat-stats");
const idle_watchdog_1 = require("../utils/idle-watchdog");
const group_chat_types_1 = require("../../shared/group-chat-types");
Object.defineProperty(exports, "extractAllMentions", { enumerable: true, get: function () { return group_chat_types_1.extractAllMentions; } });
const group_chat_moderator_1 = require("./group-chat-moderator");
const group_chat_agent_1 = require("./group-chat-agent");
const cue_agent_binary_1 = require("../cue/cue-agent-binary");
const claudeSpawnCore_1 = require("../agents/claudeSpawnCore");
const power_manager_1 = require("../power-manager");
const logger_1 = require("../utils/logger");
const sentry_1 = require("../utils/sentry");
const agent_args_1 = require("../utils/agent-args");
const prompt_manager_1 = require("../prompt-manager");
const group_chat_config_1 = require("./group-chat-config");
Object.defineProperty(exports, "setGetCustomShellPathCallback", { enumerable: true, get: function () { return group_chat_config_1.setGetCustomShellPathCallback; } });
const spawnGroupChatAgent_1 = require("./spawnGroupChatAgent");
const claudeTokenMode_1 = require("../../shared/claudeTokenMode");
const dataUrl_1 = require("../../shared/dataUrl");
// Import emitters from IPC handlers (will be populated after handlers are registered)
const groupChat_1 = require("../ipc/handlers/groupChat");
const { postRoomNotice } = require("./group-chat-notices");
const { sanitizeRoomHistoryForPrompt, sanitizeNoticeContent } = require("./room-text-safety");
const crypto = require("node:crypto");
const LOG_CONTEXT = '[GroupChatRouter]';
/** A stable per-message/per-content key for notices that share a room turn. */
function noticeKey(kind, turnId, content) {
    const hash = crypto.createHash('sha1').update(String(content || '')).digest('hex').slice(0, 10);
    // Hash before the (potentially long) turnId: messageId is capped at 160
    // chars downstream, and truncating the hash would let two different
    // warnings in one turn collide.
    return `notice:${kind}:${hash}:${turnId}`;
}
/** Warnings and notices emitted by the router share one emitter source. */
function emitRoomMessage(groupChatId, message) {
    groupChat_1.groupChatEmitters.emitMessage?.(groupChatId, message);
}
/** Post a router notice without making the caller async (warnings only). */
function postRouterNotice(groupChatId, notice) {
    void postRoomNotice(groupChatId, notice, { emitMessage: emitRoomMessage })
        .catch((error) => logger_1.logger.warn('Could not persist group chat notice', LOG_CONTEXT, {
        groupChatId,
        kind: notice?.kind,
        error: String(error),
    }));
}
/**
 * The room turn a router-level notice belongs to. Set when a user message is
 * accepted; used to dedupe repeated warnings without suppressing a later turn.
 */
const roomTurnIds = new Map();
function setRoomTurnId(groupChatId, turnId) {
    roomTurnIds.set(groupChatId, turnId);
}
function getRoomTurnId(groupChatId) {
    return roomTurnIds.get(groupChatId) || `room:${groupChatId}`;
}
function groupWorkingDirectory(chat, agent) {
    if (agent?.sshRemoteConfig?.enabled) {
        const remoteCwd = agent.sshRemoteConfig.workingDirOverride || agent.cwd;
        if (!remoteCwd) throw new Error('请为 SSH 智能体选择远端工作目录。');
        return remoteCwd;
    }
    return chat.workspacePath || agent?.cwd;
}
function roomScopeTemplate(template, scope, fields = {}) {
    const { applyLaunchScopeToPrompt } = require('../../shared/additionalDirectories');
    let rendered = scope ? applyLaunchScopeToPrompt(template, scope) :
        template.replace(/\{\{ADDITIONAL_DIRECTORIES\}\}/g, '') +
        '\n\nThis turn uses the SSH working directory and permissions of the remote host.';
    if (scope?.temporaryWorkspace) {
        rendered += '\n\nMaestro created a temporary tool directory for this room. Its contents are cleared on normal application exit. Save persistent work in an authorized project directory.';
    }
    return rendered.replace(/\{\{([A-Z_]+)\}\}/g, (original, name) =>
        Object.hasOwn(fields, name) ? fields[name] : original);
}
function roomFallbackDirectory(sourceSession, agentId) {
    if (sourceSession?.cwd) return sourceSession.cwd;
    const sessions = getSessionsCallback?.() ?? [];
    const sourceId = sourceSession?.sourceSessionId || sourceSession?.id;
    if (sourceId) {
        return sessions.find(session => session.id === sourceId && session.toolType === agentId &&
            !session.sessionSshRemoteConfig?.enabled)?.cwd;
    }
    // Legacy room configurations can identify the source by its exact display name.
    if (!sourceSession?.name) return undefined;
    const candidates = sessions.filter(session => session.name === sourceSession.name &&
        session.toolType === agentId && !session.sessionSshRemoteConfig?.enabled && session.cwd);
    return candidates.length === 1 ? candidates[0].cwd : undefined;
}
// Old rooms may only have a chat-store cwd and no link to a project session.
const temporaryRoomDirectories = new Map();
function privateRoomDirectory(roomId, roleId, agentId) {
    const fs = require('node:fs');
    const parent = fs.realpathSync.native(os.tmpdir());
    const key = JSON.stringify([roomId, roleId, agentId]);
    const existing = temporaryRoomDirectories.get(key);
    function isOriginal(entry) {
        try {
            const stat = fs.lstatSync(entry.path, { bigint: true });
            return !stat.isSymbolicLink() && stat.isDirectory() && stat.dev === entry.dev && stat.ino === entry.ino &&
                path.relative(entry.path, fs.realpathSync.native(entry.path)) === '' && path.relative(parent, path.dirname(entry.path)) === '';
        } catch { return false; }
    }
    if (existing) {
        if (!isOriginal(existing)) throw new Error('群聊临时执行目录已改变。请重新打开 Maestro。');
        return existing.path;
    }
    const dir = fs.mkdtempSync(path.join(parent, 'maestro-room-cwd-'));
    const { dev, ino } = fs.lstatSync(dir, { bigint: true });
    const entry = { path: dir, dev, ino };
    temporaryRoomDirectories.set(key, entry);
    if (temporaryRoomDirectories.size === 1) {
        process.once('exit', () => {
            for (const active of temporaryRoomDirectories.values()) {
                if (isOriginal(active)) {
                    try { fs.rmSync(active.path, { recursive: true, force: true }); } catch { /* Locked by an exiting child. */ }
                }
            }
        });
    }
    return dir;
}
function grantSessionForRoom(groupChatId, participant) {
    const memberId = participant && (participant.sessionId || participant.sourceSessionId || participant.name);
    return JSON.stringify(['group-chat', groupChatId, participant ? 'participant' : 'moderator', memberId ?? null]);
}
function moderatorInstanceId(chat) {
    // The moderator is a room-owned session with a stable ID across batch processes.
    return chat.id ? `group-chat-${chat.id}-moderator` : undefined;
}
function reportLaunchWarning(groupChatId, message, turnId) {
    logger_1.logger.warn(message, LOG_CONTEXT);
    const content = String(message).startsWith('⚠️') ? String(message) : '⚠️ ' + String(message);
    const resolvedTurn = turnId || getRoomTurnId(groupChatId);
    postRouterNotice(groupChatId, {
        kind: 'launch-warning',
        turnId: resolvedTurn,
        messageId: noticeKey('launch-warning', resolvedTurn, content),
        terminal: false,
        content,
    });
}
function moderatorExecutionNote(mode) {
    if (mode === 'readonly') return 'This turn is read-only for the moderator and every participant.';
    if (mode === 'full') return 'The user selected full access for this turn.';
    return 'The moderator and participants may perform normal project work in automatic review mode.';
}
async function spawnRoomAgent(groupChatId, roomSettings, sourceSession, config) {
    const { agent, processManager, signal, sessionId } = config;
    const isSshEnabled = !!config.sshRemoteConfig?.enabled;
    const permissionMode = resolveGroupChatMode(config.readOnlyMode, config.permissionMode);
    if (permissionMode === 'readonly' && agent.id === 'antigravity') {
        throw new Error('Antigravity 无法以只读模式执行此任务。');
    }
    const readOnlyMode = permissionMode === 'readonly';
    const grantSessionId = config.grantSessionId;
    const additionalDirectories = isSshEnabled ? [] : sourceSession?.additionalDirectories ?? [];
    const warn = message => reportLaunchWarning(groupChatId, message, config.sessionId);
    let relayPrepared = false;
    try {
        signal?.throwIfAborted();
        const userDataDir = isSshEnabled ? undefined : require('electron').app.getPath('userData');
        const { projectLocalLaunchScope, assertLocalScopeCurrent } = require('../security/local-managed-launch');
        const scopeRequest = isSshEnabled ? undefined : {
            agentId: agent.id, permissionMode, cwd: config.cwd, fallbackCwd: roomFallbackDirectory(sourceSession, agent.id),
            groupWorkspaceDir: config.workspacePath, additionalDirectories, dataDir: userDataDir,
        };
        let scope, temporaryWorkspace = false;
        if (scopeRequest) {
            try {
                scope = projectLocalLaunchScope(scopeRequest);
            } catch (error) {
                if (error?.code !== 'LAUNCH_SCOPE_UNSAFE_CWD') throw error;
                scopeRequest.fallbackCwd = privateRoomDirectory(groupChatId, grantSessionId || sessionId, agent.id);
                scope = projectLocalLaunchScope(scopeRequest);
                temporaryWorkspace = true;
            }
            for (const warning of scope.warnings ?? []) warn(warning);
        }
        const prompt = config.buildPrompt(scope && { ...scope, agentId: agent.id, permissionMode, platform: process.platform, temporaryWorkspace });
        const sessionEnv = sourceSession?.customEnvVars ?? getCustomEnvVarsCallback?.(agent.id);
        let tokenMode = config.tokenMode;
        let interactiveScript;
        if (agent.id === 'claude-code' && !isSshEnabled) {
            const { resolveClaudeSpawnMode } = require('../agents/resolveClaudeSpawnMode');
            const decision = resolveClaudeSpawnMode({
                agent, tokenMode, command: config.command, sshEnabled: false, maestroPPath: config.maestroPPath,
                sessionCustomEnvVars: sessionEnv ?? config.agentConfigValues.customEnvVars,
                now: new Date(),
            });
            tokenMode = decision.mode;
            if (tokenMode === 'interactive') interactiveScript = decision.maestroPBinPath;
        }
        const launch = await agent_args_1.prepareDelegatedLaunch({
            entryPoint: 'group-chat', agent, cwd: scope?.cwd ?? config.cwd, prompt, permissionMode,
            command: config.command, isSshEnabled, agentSessionId: config.agentSessionId, sessionId,
            maestroSessionId: config.maestroSessionId ?? sourceSession?.id,
            groupWorkspaceDir: isSshEnabled ? undefined : config.workspacePath,
            additionalDirectories, sessionAdditionalDirectories: additionalDirectories,
            claudeResolvedMode: tokenMode, relayContext: { sessionId, grantSessionId, userDataDir, execPath: process.execPath },
            headlessTimeoutMs: Math.min(3600000, config.maxWaitSeconds * 1000),
            overrides: {
                roomModelSettings: roomSettings, agentConfigValues: config.agentConfigValues,
                antigravityRemoteId: isSshEnabled ? config.sshRemoteConfig?.remoteId : undefined,
                sessionCustomModel: sourceSession?.customModel, sessionCustomEffort: sourceSession?.customEffort,
                sessionCustomServiceTier: sourceSession?.customServiceTier, isSshEnabled,
                sessionCustomArgs: sourceSession?.customArgs,
                sessionCustomEnvVars: sessionEnv,
            },
        }, {
            dataDir: userDataDir, warn, dispatchMethod: 'spawn', getProcessManager: () => processManager,
            prepareSecurityLaunch: processManager.prepareSecurityLaunch?.bind(processManager),
            async preparePermissionRelayArgs(context) {
                relayPrepared = true;
                return require('../permission-relay/integration').preparePermissionRelayArgs(context);
            },
        });
        if (config.freshContext && launch.args.some(arg => /^(?:resume|--(?:resume(?:-session)?|continue(?:-session)?|last)(?:=|$))/.test(arg)))
            throw new Error("当前智能体的自定义参数要求恢复旧会话，请移除恢复参数后重试。");
        const expectedPromptDirs = scope?.dshRelaxed && launch.dshRelaxed &&
            Array.isArray(launch.promptDirs) && launch.promptDirs.length === 1 && scope.promptDirs.length > 0
            ? scope.promptDirs.slice(0, 1)
            : scope?.promptDirs;
        if (scope && (launch.cwd !== scope.cwd || !Array.isArray(launch.promptDirs) ||
            Boolean(launch.dshRelaxed) !== Boolean(scope.dshRelaxed) ||
            (scope.dshRelaxed && launch.protectedStoragePath !== scope.protectedStoragePath) ||
            JSON.stringify(expectedPromptDirs.map(({path, read, write}) => [path, read, write])) !==
            JSON.stringify(launch.promptDirs.map(({path, read, write}) => [path, read, write])))) {
            throw new Error('群聊的目录授权在准备期间发生变化，请重新发送本轮消息。');
        }
        const dispatch = !isSshEnabled || launch.execution ? {
            spawn(spec) {
                if (scopeRequest) assertLocalScopeCurrent(scopeRequest, scope);
                launch.recheckScope?.();
                if (!launch.execution) return processManager.spawn(spec);
                // A local wrapper can disappear between selection and spawn preparation.
                // A resulting API process needs a fresh plan with a permission relay.
                if (interactiveScript && (spec.command !== process.execPath || spec.args[0] !== interactiveScript)) {
                    throw new Error('Claude 的启动模式已改变，请重新启动本轮群聊以建立相应权限中继。');
                }
                return agent_args_1.dispatchGuardedAgent(launch.execution, launch, spec, signal);
            },
        } : processManager;
        return await spawnGroupChatAgent_1.spawnGroupChatAgent({
            ...config, grantSessionId, additionalDirectories, permissionMode, readOnlyMode, tokenMode, prompt, agent: launch.agent ?? agent,
            acceptWorkspaceTrust: !!config.acceptWorkspaceTrust && config.cwd === launch.cwd,
            args: launch.args, cwd: launch.cwd, customEnvVars: launch.effectiveCustomEnvVars, processManager: dispatch,
        });
    } catch (error) {
        if (relayPrepared) require('../permission-relay/integration').cleanupSessionRelay(sessionId);
        if (!signal?.aborted) warn(`群聊未能启动 ${config.debugLabel}。${error instanceof Error ? error.message : String(error)}`);
        throw error;
    }
}
/** Resolve the agent's own binary for local launches, or the provider command for SSH. */
async function summarizeRoom(chat, prompt, manager, detector) {
    const config = chat.moderatorConfig;
    const agent = await detector.getAgent(chat.moderatorAgentId);
    if (!agent?.available) throw new Error("主持人不可用，无法生成摘要。");
    return require("../utils/context-groomer").collectRoomSummary(manager, (sessionId, signal) =>
        spawnRoomAgent(chat.id, config, config, {
            agent, agentId: agent.id, processManager: manager, sessionId, signal,
            grantSessionId: grantSessionForRoom(chat.id), maestroSessionId: moderatorInstanceId(chat),
            command: config?.customPath || agent.path || agent.command,
            cwd: groupWorkingDirectory(chat, config), workspacePath: chat.workspacePath,
            permissionMode: "readonly", freshContext: true, buildPrompt: scope => roomScopeTemplate("{{ADDITIONAL_DIRECTORIES}}\n{{TASK}}", scope, { TASK: prompt }),
            agentConfigValues: getAgentConfigCallback?.(agent.id) || {},
            sshRemoteConfig: config?.sshRemoteConfig, sshStore, maestroPPath: config?.maestroPPath,
            tokenMode: (0, claudeTokenMode_1.getClaudeTokenMode)(config, { sshEnabled: !!config?.sshRemoteConfig?.enabled }),
            maxWaitSeconds: 120, debugLabel: "上下文摘要",
        }));
}
exports.summarizeRoom = summarizeRoom;

async function participantBinary(agent, session) {
    const providerCommand = agent.path || agent.command;
    const resolved = await (0, cue_agent_binary_1.resolveCueAgentBinary)({
        sessionCustomPath: session?.customPath,
        sshEnabled: !!session?.sshRemoteConfig?.enabled,
        getDetectedPath: async () => providerCommand,
        onWarn: (message) => logger_1.logger.warn(message, LOG_CONTEXT),
    });
    return resolved ?? providerCommand;
}
/**
 * Non-customizable protocol that connects moderator text to actual participant
 * processes. Keep this in the runtime prompt builder rather than the bundled
 * moderator prompt: users may have an older customized prompt, but routing still
 * depends on literal @mentions in every version.
 */
const MODERATOR_ROUTING_PROTOCOL = `## Required Routing Protocol

Participant work starts only when your response contains a literal \`@AgentName\` token matching a name in Current Participants. Describing a handoff in prose does not start an agent.

- If you want a participant to act now, include that participant's exact \`@AgentName\` and an actionable request in this response.
- Never claim that work was assigned, dispatched, addressed, or started unless the same response contains the matching \`@AgentName\`. Without it, zero participant processes start.
- When the user explicitly @mentions participants and asks them to work, relay an actionable request to each intended participant with its exact \`@AgentName\`. Do not merely acknowledge the assignments.
- If you are returning a final answer to the user, use no participant @mentions.

Before responding, verify that every participant you claim is working has a literal matching @mention in your response.`;
function isModeratorInactiveAutoAddRace(error, groupChatId) {
    if (!(error instanceof Error))
        return false;
    return (error.message ===
        `Moderator must be active before adding participants to group chat: ${groupChatId}`);
}
// Module-level callback for session lookup
let getSessionsCallback = null;
// Module-level callback for custom env vars lookup
let getCustomEnvVarsCallback = null;
let getAgentConfigCallback = null;
// Module-level callback for moderator settings (standing instructions + conductor profile)
let getModeratorSettingsCallback = null;
// Module-level SSH store for remote execution support
let sshStore = null;
/**
 * Tracks pending participant responses for each group chat.
 * When all pending participants have responded, we spawn a moderator synthesis round.
 * Maps groupChatId -> Set<participantName>
 */
const pendingParticipantResponses = new Map();
const roundsWithReplies = new WeakSet();
/**
 * Tracks group chats whose next moderator turn is a synthesis round (the moderator
 * summarizing participant responses). Set when a synthesis process is spawned and
 * consumed when its output routes back through routeModeratorResponse, so that turn's
 * history entry is classified as 'synthesis' rather than a regular moderator response.
 * The moderator runs single-threaded per chat, so a plain groupChatId flag is safe.
 */
const pendingSynthesisRounds = new Set();
/**
 * Writes a group chat history entry and emits it to the renderer. Centralizes the
 * add + emit + failure-handling pattern shared by the moderator, participant, and
 * error history-record sites. History logging is best-effort: a failure here is
 * reported but never thrown, so it can't break the message flow.
 *
 * The entry also closes out the turn's measurement here rather than at each
 * call site: this is the one place every finished turn passes through, and the
 * duration and token totals a chat reports are only as complete as the entries
 * that carry them. Values already on the entry win, so a caller that measured
 * something itself is never overwritten.
 */
async function recordGroupChatHistory(groupChatId, entry) {
    try {
        // `statsSource` is an internal hint, never a history.jsonl field: the
        // autorun completion handler marks its turn 'auto', every other caller
        // falls through to 'user'.
        const { statsSource, ...historyFields } = entry;
        const measured = (0, group_chat_turn_metrics_1.takeGroupChatTurn)(groupChatId, entry.participantName);
        const historyEntry = await (0, group_chat_storage_1.addGroupChatHistoryEntry)(groupChatId, {
            ...measured.metrics,
            ...historyFields,
        });
        groupChat_1.groupChatEmitters.emitHistoryEntry?.(groupChatId, historyEntry);
        logger_1.logger.debug(`[GroupChatRouter] Added ${entry.type} history entry for ${entry.participantName}: ${entry.summary.substring(0, 50)}...`);
        // Measured AI turns get the same query_events row an ordinary tab would
        // write. Unmeasured turns (a user prompt, a spawn failure, a
        // renderer-delegated !autorun batch that already recorded itself) are
        // intentionally not inserted a second time.
        if (measured.startTime !== null &&
            (entry.type === 'response' || entry.type === 'synthesis' || entry.type === 'delegation')) {
            try {
                const chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
                if (chat) {
                    await (0, group_chat_stats_1.recordGroupChatStats)({
                        chat,
                        groupChatId,
                        participantName: entry.participantName,
                        startTime: measured.startTime,
                        duration: measured.metrics.elapsedTimeMs,
                        usage: measured.usage,
                        source: statsSource === 'auto' ? 'auto' : 'user',
                    });
                }
            }
            catch (statsError) {
                logger_1.logger.warn('Failed to record group chat stats (non-fatal)', LOG_CONTEXT, {
                    error: statsError instanceof Error ? statsError.message : String(statsError),
                    groupChatId,
                    participantName: entry.participantName,
                });
            }
        }
    }
    catch (error) {
        logger_1.logger.error(`Failed to add history entry for ${entry.participantName}`, LOG_CONTEXT, {
            error,
            groupChatId,
        });
        (0, sentry_1.captureException)(error, {
            operation: 'groupChat:addHistory',
            participantName: entry.participantName,
            groupChatId,
        });
        // Don't throw - history logging failure shouldn't break the message flow
    }
}
/**
 * Tracks which participants in each group chat were triggered via !autorun directives.
 * Used to gate emitAutoRunBatchComplete so it only fires for autorun participants,
 * not for normal @mention participants sharing the same timeout path.
 * Maps groupChatId -> Set<participantName>
 */
const autoRunParticipantTracker = new Map();
/**
 * Tracks per-participant silence budgets.
 * Maps `${groupChatId}:${participantName}` -> IdleWatchdog
 * Fires if a participant goes quiet for too long (hung process, lost IPC, etc.)
 */
const participantTimeouts = new Map();
/**
 * How long a participant may stay SILENT before it is treated as timed out
 * (10 minutes).
 *
 * This is a silence budget, not a duration cap: it is restarted by every chunk
 * the participant emits (see `noteGroupChatActivity`). It used to be a plain
 * wall-clock timer armed at dispatch, which cannot tell a working agent from a
 * wedged one - a participant was declared dead at the ten-minute mark while its
 * transcript showed 19-41 events per minute straight through the cutoff, and the
 * room was told nothing had been implemented while the process went on to commit
 * four changes and start a push.
 *
 * It is also the value forwarded to maestro-p as `--max-wait`, which is itself an
 * idle budget - so the router's supervision and the wrapper's now agree in KIND
 * as well as in number. They did not before.
 */
const PARTICIPANT_RESPONSE_TIMEOUT_MS = 10 * 60 * 1000;
/**
 * Absolute ceiling on one participant turn, regardless of how chatty it is
 * (30 minutes). A participant stuck in a tool loop emits output forever and can
 * never satisfy the idle budget, so silence alone cannot bound the run. Same
 * split, and the same value, as a cross-agent consult.
 */
const PARTICIPANT_MAX_DURATION_MS = 30 * 60 * 1000;
/** How long the moderator may stay SILENT before it is treated as timed out (10 minutes). */
const MODERATOR_RESPONSE_TIMEOUT_MS = 10 * 60 * 1000;
/** Absolute ceiling on one moderator turn (30 minutes). See PARTICIPANT_MAX_DURATION_MS. */
const MODERATOR_MAX_DURATION_MS = 30 * 60 * 1000;
/**
 * Tracks per-group-chat moderator silence budgets.
 * Maps groupChatId -> IdleWatchdog
 * Fires if the moderator process goes quiet and never exits (hang, API stall, etc.)
 */
const moderatorTimeouts = new Map();
/**
 * Records proof of life for whichever moderator or participant owns `sessionId`,
 * restarting its silence budget.
 *
 * Called from the shared process data listener, which is the one place that
 * already sees every chunk a group chat process emits and can resolve a session
 * id back to a room. Routing liveness through it rather than attaching listeners
 * here keeps `IProcessManager` a spawn/write/kill interface: the router never
 * needed to observe output before, and widening it to an EventEmitter for this
 * would put a second output path beside the buffering one.
 *
 * Unknown or non-group-chat session ids are ignored, so the caller can hand over
 * every chunk it sees without pre-filtering.
 */
function noteGroupChatActivity(sessionId) {
    const key = (0, group_chat_turn_metrics_1.resolveGroupChatTurnKey)(sessionId);
    if (!key)
        return;
    if (key.participantName === group_chat_turn_metrics_1.GROUP_CHAT_MODERATOR_NAME) {
        moderatorTimeouts.get(key.groupChatId)?.touch();
        return;
    }
    participantTimeouts.get(getParticipantTimeoutKey(key.groupChatId, key.participantName))?.touch();
}
/**
 * Puts a room back to rest: clears the running state and releases its power
 * block. These two always belong together - a room left non-idle is reported as
 * a running chat by `collectActiveOperations` (so quitting warns about work that
 * finished, and Quit When Idle never fires again), and a leaked power block
 * keeps the machine awake for the same phantom.
 *
 * Exported because the three places that decide "all participants are done" live
 * in three different files, and only this one has `powerManager` - a caller that
 * emits the state change but cannot release the block fixes half the bug.
 */
function settleGroupChatToIdle(groupChatId) {
    groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'idle');
    power_manager_1.powerManager.removeBlockReason(`groupchat:${groupChatId}`);
}
/**
 * Registers a silence budget for the moderator.
 * If the moderator goes quiet for MODERATOR_RESPONSE_TIMEOUT_MS (or runs past
 * MODERATOR_MAX_DURATION_MS while still talking), its process is killed and the
 * state is force-reset to idle so the chat doesn't hang forever.
 */
function setModeratorResponseTimeout(groupChatId, processManager, sessionId) {
    clearModeratorResponseTimeout(groupChatId);
    const giveUp = async (reason, budgetMs) => {
        clearModeratorResponseTimeout(groupChatId);
        if (sessionId)
            (0, group_chat_moderator_1.finishModeratorBatch)(groupChatId, sessionId);
        console.warn(`[GroupChat:Debug] Moderator ${reason} after ${budgetMs / 1000}s for ${groupChatId} - killing and resetting to idle`);
        logger_1.logger.warn('[GroupChat] Moderator timed out - resetting to idle', LOG_CONTEXT, {
            groupChatId,
            reason,
            timeoutMs: budgetMs,
        });
        // Kill before reporting. A timeout that only changes Maestro's state
        // leaves the process running with write access: the room is told the turn
        // failed while the agent it gave up on keeps editing files, committing,
        // and pushing. Reporting a failure and leaving the cause running is worse
        // than either outcome alone.
        // The FULL spawned session id, not `getModeratorSessionId`, which returns the
        // per-chat PREFIX (`group-chat-<id>-moderator`) that every turn appends a
        // timestamp to. ProcessManager.kill looks its map up by exact key, so the
        // prefix silently kills nothing and the timeout goes back to being a report
        // with no teeth.
        killTimedOutSession(sessionId, processManager, 'moderator');
        const reasonText = reason === 'went silent' ? '长时间没有响应' : '超过单轮时限';
        await postRoomNotice(groupChatId, {
            kind: 'moderator-timeout',
            turnId: sessionId || `${groupChatId}:moderator-timeout:${Date.now()}`,
            terminal: true,
            content: `⚠️ 主持人本轮${reasonText}，已停止该进程并回到空闲。可以再发一条消息重试。`,
        }, { emitMessage: emitRoomMessage }).catch(() => { });
        groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'idle');
        power_manager_1.powerManager.removeBlockReason(`groupchat:${groupChatId}`);
    };
    const fireModeratorTimeout = (reason, budgetMs) => {
        void giveUp(reason, budgetMs).catch((error) => {
            logger_1.logger.error('Moderator timeout handler failed', LOG_CONTEXT, {
                groupChatId, reason, error: String(error),
            });
            groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'idle');
            power_manager_1.powerManager.removeBlockReason(`groupchat:${groupChatId}`);
        });
    };
    const watchdog = (0, idle_watchdog_1.createIdleWatchdog)({
        idleMs: MODERATOR_RESPONSE_TIMEOUT_MS,
        maxMs: MODERATOR_MAX_DURATION_MS,
        onIdle: () => fireModeratorTimeout('went silent', MODERATOR_RESPONSE_TIMEOUT_MS),
        onMax: () => fireModeratorTimeout('exceeded the single-turn limit', MODERATOR_MAX_DURATION_MS),
    });
    const signal = (0, group_chat_moderator_1.getModeratorSignal)(groupChatId);
    const onStop = () => clearModeratorResponseTimeout(groupChatId);
    signal?.addEventListener('abort', onStop, { once: true });
    moderatorTimeouts.set(groupChatId, {
        touch: () => watchdog.touch(),
        disarm: () => {
            signal?.removeEventListener('abort', onStop);
            watchdog.disarm();
        },
    });
}
/**
 * Cancels the moderator response timeout (called when the moderator process exits).
 */
function clearModeratorResponseTimeout(groupChatId) {
    const watchdog = moderatorTimeouts.get(groupChatId);
    if (watchdog) {
        watchdog.disarm();
        moderatorTimeouts.delete(groupChatId);
    }
}
/**
 * Kills the process behind a turn we have just given up on.
 *
 * Best-effort by design: the session may already be gone (that is the ordinary
 * case for a genuinely dead process), and a kill that throws must not stop the
 * room from settling back to idle - a timeout whose cleanup half-ran is how a
 * chat ends up permanently stuck on 'agent-working'.
 */
function killTimedOutSession(sessionId, processManager, label) {
    if (!sessionId || !processManager)
        return;
    try {
        processManager.kill(sessionId);
    }
    catch (err) {
        logger_1.logger.warn(`[GroupChat] Failed to kill timed-out ${label} process`, LOG_CONTEXT, {
            sessionId,
            error: err,
        });
    }
}
function getParticipantTimeoutKey(groupChatId, participantName) {
    return `${groupChatId}:${participantName}`;
}
/**
 * Registers a silence budget for a participant.
 * If the participant goes quiet for PARTICIPANT_RESPONSE_TIMEOUT_MS (or runs past
 * PARTICIPANT_MAX_DURATION_MS while still talking), its process is killed and it is
 * force-marked as responded so synthesis can proceed and the chat doesn't hang forever.
 */
function setParticipantResponseTimeout(groupChatId, participantName, processManager, agentDetector) {
    const key = getParticipantTimeoutKey(groupChatId, participantName);
    // Clear any existing budget for this participant
    participantTimeouts.get(key)?.disarm();
    const giveUp = async (reason, budgetMs) => {
        participantTimeouts.delete(key);
        const pending = pendingParticipantResponses.get(groupChatId);
        if (!pending?.has(participantName))
            return; // Already responded
        console.warn(`[GroupChat:Debug] Participant ${participantName} ${reason} after ${budgetMs / 1000}s - killing and force-completing`);
        // Kill before reporting - see killTimedOutSession. An Auto Run participant
        // has no group-chat process of its own (the renderer drives the batch under
        // the agent's own session), so there is nothing to kill and nothing is: we
        // must never take down the user's actual agent to settle a room.
        const activeSessionId = (0, group_chat_agent_1.getParticipantSessionId)(groupChatId, participantName);
        killTimedOutSession(activeSessionId, processManager, `participant ${participantName}`);
        await postRoomNotice(groupChatId, {
            kind: 'participant-timeout',
            turnId: activeSessionId || `${groupChatId}:${participantName}:timeout:${Date.now()}`,
            terminal: true,
            content: `⚠️ @${participantName} 本轮超过 ${Math.round(budgetMs / 60000)} 分钟没有响应，已停止该进程。`,
        }, { emitMessage: emitRoomMessage }).catch(() => { });
        // Log a timeout response so the moderator knows what happened
        try {
            const { loadGroupChat } = await Promise.resolve().then(() => __importStar(require('./group-chat-storage')));
            const { appendToLog } = await Promise.resolve().then(() => __importStar(require('./group-chat-log')));
            const chat = await loadGroupChat(groupChatId);
            if (chat) {
                await appendToLog(chat.logPath, participantName, `[Stopped - ${reason} after ${budgetMs / 60000} minutes]`, undefined, undefined, undefined, groupChatId);
            }
        }
        catch (err) {
            // Non-critical - synthesize anyway, but log and report so we can diagnose
            logger_1.logger.error('Failed to log timeout response', LOG_CONTEXT, {
                groupChatId,
                participantName,
                error: err,
            });
            (0, sentry_1.captureException)(err, {
                operation: 'groupChat:logTimeoutResponse',
                groupChatId,
                participantName,
            });
        }
        // Reset participant state and force-complete the batch so the AUTO badge
        // and progress bar clear immediately - the batch loop may still be awaiting
        // a process exit that will never come.
        groupChat_1.groupChatEmitters.emitParticipantState?.(groupChatId, participantName, 'idle');
        // Only emit batch-complete for participants triggered via !autorun, not normal @mentions
        const autoRunSet = autoRunParticipantTracker.get(groupChatId);
        if (autoRunSet?.has(participantName)) {
            groupChat_1.groupChatEmitters.emitAutoRunBatchComplete?.(groupChatId, participantName);
            autoRunSet.delete(participantName);
            if (autoRunSet.size === 0)
                autoRunParticipantTracker.delete(groupChatId);
        }
        // Same close-out as a normal reply, via the shared helper: a timed-out
        // participant still has to leave the pending set, or the room waits forever
        // on a turn that is already over.
        finishParticipantTurn(groupChatId, participantName, processManager, agentDetector, 'groupChat:spawnSynthesisAfterTimeout');
    };
    // The watchdog's callbacks are sync; `giveUp` is async because it appends to
    // the chat log. A rejection here can only come from the settle path itself, so
    // it is reported rather than left as an unhandled rejection.
    const fire = (reason, budgetMs) => {
        giveUp(reason, budgetMs).catch((err) => {
            logger_1.logger.error('Participant timeout handler failed', LOG_CONTEXT, {
                groupChatId,
                participantName,
                error: err,
            });
            (0, sentry_1.captureException)(err, {
                operation: 'groupChat:participantTimeout',
                groupChatId,
                participantName,
            });
            settleGroupChatToIdle(groupChatId);
        });
    };
    participantTimeouts.set(key, (0, idle_watchdog_1.createIdleWatchdog)({
        idleMs: PARTICIPANT_RESPONSE_TIMEOUT_MS,
        maxMs: PARTICIPANT_MAX_DURATION_MS,
        onIdle: () => fire('went silent', PARTICIPANT_RESPONSE_TIMEOUT_MS),
        onMax: () => fire('exceeded the single-turn limit', PARTICIPANT_MAX_DURATION_MS),
    }));
}
/**
 * Cancels the response timeout for a participant (called when they do respond).
 */
function clearParticipantResponseTimeout(groupChatId, participantName) {
    const key = getParticipantTimeoutKey(groupChatId, participantName);
    const watchdog = participantTimeouts.get(key);
    if (watchdog) {
        watchdog.disarm();
        participantTimeouts.delete(key);
    }
}
// Keep the selected mode for synthesis, recovery and delayed handoffs.
const groupChatTurnModes = new Map();
/**
 * User turns that explicitly addressed one or more participants. The moderator
 * must produce an executable handoff for every addressed participant before its
 * response can be presented as final. One incomplete response gets a correction
 * turn; a second is rejected with an explicit system error.
 */
const pendingExplicitParticipantHandoffs = new Map();
/**
 * Gets the current read-only state for a group chat.
 */
async function currentTurnMode(groupChatId, legacyReadOnly, history) {
    if (groupChatTurnModes.has(groupChatId)) return groupChatTurnModes.get(groupChatId);
    if (!history) {
        const chat = await group_chat_storage_1.loadGroupChat(groupChatId);
        history = chat?.logPath ? await group_chat_log_1.readLog(chat.logPath) : [];
    }
    const userTurn = history.findLast(entry => entry.from === 'user');
    return resolveGroupChatMode(userTurn?.readOnly ?? legacyReadOnly, userTurn?.permissionMode);
}
function getGroupChatReadOnlyState(groupChatId) {
    return resolveGroupChatMode(groupChatTurnModes.get(groupChatId)) === 'readonly';
}
/**
 * Clears all pending participants for a group chat (and their timeouts).
 */
function clearPendingParticipants(groupChatId) {
    // Stop anything still waiting for a busy agent first: a waiter that wakes up
    // after the pending set is gone would deliver work into a stopped chat.
    cancelQueuedDelegations(groupChatId);
    pendingSynthesisRounds.delete(groupChatId);
    // Cancel all timeouts for this chat before clearing
    const pending = pendingParticipantResponses.get(groupChatId);
    if (pending) {
        for (const name of pending) {
            clearParticipantResponseTimeout(groupChatId, name);
        }
    }
    pendingParticipantResponses.delete(groupChatId);
    autoRunParticipantTracker.delete(groupChatId);
    pendingExplicitParticipantHandoffs.delete(groupChatId);
}
/**
 * Clears the active task session tracked for a participant.
 */
function clearActiveParticipantTaskSession(groupChatId, participantName, sessionId) {
    if ((0, group_chat_agent_1.getParticipantSessionId)(groupChatId, participantName) !== sessionId)
        return undefined;
    (0, group_chat_agent_1.clearActiveParticipantSession)(groupChatId, participantName);
    return (0, group_chat_moderator_1.getModeratorSignal)(groupChatId);
}
/**
 * Marks a participant as having responded (removes from pending, cancels timeout).
 * Returns true if this was the last pending participant.
 */
function markParticipantResponded(groupChatId, participantName, successful = true) {
    clearParticipantResponseTimeout(groupChatId, participantName);
    // Clean up autorun tracking for this participant
    const autoRunSet = autoRunParticipantTracker.get(groupChatId);
    if (autoRunSet?.delete(participantName) && autoRunSet.size === 0) {
        autoRunParticipantTracker.delete(groupChatId);
    }
    const pending = pendingParticipantResponses.get(groupChatId);
    if (!pending?.delete(participantName))
        return false;
    if (successful)
        roundsWithReplies.add(pending);
    if (pending.size === 0) {
        pendingParticipantResponses.delete(groupChatId);
        if (group_chat_moderator_1.isDirectRoomActive(groupChatId)) { settleGroupChatToIdle(groupChatId); return false; }
        if (roundsWithReplies.has(pending))
            return true;
        settleGroupChatToIdle(groupChatId);
    }
    return false;
}
/**
 * Sets the callback for getting available sessions.
 * Called from index.ts during initialization.
 */
function setGetSessionsCallback(callback) {
    getSessionsCallback = callback;
}
/**
 * Sets the callback for getting custom environment variables.
 * Called from index.ts during initialization.
 */
function setGetCustomEnvVarsCallback(callback) {
    getCustomEnvVarsCallback = callback;
}
function setGetAgentConfigCallback(callback) {
    getAgentConfigCallback = callback;
}
/**
 * Sets the callback for getting moderator settings (standing instructions + conductor profile).
 * Called from index.ts during initialization.
 */
function setGetModeratorSettingsCallback(callback) {
    getModeratorSettingsCallback = callback;
}
/**
 * Sets the SSH store for remote execution support.
 * Called from index.ts during initialization.
 */
function setSshStore(store) {
    sshStore = store;
}
/**
 * Extracts @mentions from text that match known participants.
 * Supports hyphenated names matching participants with spaces.
 * Handles markdown-formatted mentions (e.g. **@name**, _@name_).
 *
 * @param text - The text to search for mentions
 * @param participants - List of valid participants
 * @returns Array of participant names that were mentioned (using original names, not hyphenated)
 */
function extractMentions(text, participants, sessions = []) {
    const mentions = [];
    for (const mentionedName of (0, group_chat_types_1.extractAllMentions)(text, mentionableNames(participants, sessions))) {
        const matchingParticipant = findParticipantForMention(mentionedName, participants, sessions);
        if (matchingParticipant && !mentions.includes(matchingParticipant.name)) {
            mentions.push(matchingParticipant.name);
        }
    }
    return mentions;
}
/**
 * The participant a mention addresses: by the source agent's full GUID
 * (`@8dac9050-...`), by the participant's name, or by the CURRENT name of the
 * agent a participant was added from (so `@New-Name` still reaches a
 * participant that joined before its agent was renamed).
 */
function findParticipantForMention(mentionedName, participants, sessions = []) {
    const cleaned = (0, group_chat_types_1.stripMarkdownFormatting)(mentionedName);
    if ((0, group_chat_types_1.isAgentGuid)(cleaned)) {
        const lower = cleaned.toLowerCase();
        return participants.find((p) => p.sourceSessionId?.toLowerCase() === lower);
    }
    const byName = (0, group_chat_types_1.findUniqueMentionMatch)(mentionedName, participants, (p) => p.name);
    if (byName)
        return byName;
    const linked = sessions.filter((s) => participants.some((p) => p.sourceSessionId === s.id));
    const session = (0, group_chat_types_1.findUniqueMentionMatch)(mentionedName, linked, (s) => s.name);
    return session ? participants.find((p) => p.sourceSessionId === session.id) : undefined;
}
/**
 * Resolve a moderator/user @mention to the session that should be auto-added.
 *
 * A full agent GUID (`@8dac9050-...`) names its agent directly. Otherwise the
 * mention resolves against existing participants AND available (non-terminal)
 * sessions together so a weak (safe-folded) participant match can't shadow a
 * stronger (exact/legacy) session match, e.g. an existing "Review Bot [Linux]"
 * participant must not block auto-adding a mentioned "Review Bot (Linux)"
 * session. Returns the session to add, or undefined when the mention is already
 * an existing participant (by name or by its linked agent) or resolves
 * ambiguously (a tie refuses to route).
 */
function resolveSessionToAutoAdd(mentionedName, participants, sessions) {
    const addable = sessions.filter((s) => s.toolType !== 'terminal');
    const linkedIds = new Set(participants.map((p) => p.sourceSessionId).filter(Boolean));
    const byGuid = (0, group_chat_types_1.findAgentByGuidMention)(mentionedName, addable);
    if (byGuid)
        return linkedIds.has(byGuid.id) ? undefined : byGuid;
    const candidates = [
        ...participants.map((p) => ({ name: p.name, session: null })),
        // An agent already in the chat under its old name counts as that participant.
        ...addable.map((s) => ({ name: s.name, session: linkedIds.has(s.id) ? null : s })),
    ];
    const best = (0, group_chat_types_1.findUniqueMentionMatch)(mentionedName, candidates, (c) => c.name);
    return best?.session ?? undefined;
}
/**
 * Add a Maestro agent to a group chat as a participant, carrying its cwd,
 * model, custom args, env and SSH config, and linking it by GUID. The one path
 * every add takes: a user @mention, a moderator @mention, and
 * `maestro-cli group-chat add`.
 */
async function addParticipantFromSession(groupChatId, session, processManager, agentDetector, withStatus = false) {
    const customEnvVars = getCustomEnvVarsCallback?.(session.toolType);
    const agentConfigValues = getAgentConfigCallback?.(session.toolType) || {};
    const result = await (0, group_chat_agent_1.addParticipant)(groupChatId, session.name, session.toolType, processManager, session.cwd, agentDetector, agentConfigValues, customEnvVars, {
        sourceSessionId: session.id,
        customModel: session.customModel,
        customArgs: session.customArgs,
        customEnvVars: session.customEnvVars,
        sshRemoteName: session.sshRemoteName,
        sshRemoteConfig: session.sshRemoteConfig,
    }, sshStore ?? undefined, true);
    // Emit participant changed event so UI updates
    const updatedChat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
    if (updatedChat) {
        groupChat_1.groupChatEmitters.emitParticipantsChanged?.(groupChatId, updatedChat.participants);
    }
    return withStatus ? result : result.participant;
}
/**
 * Add the agent with this exact GUID to a group chat, without an @mention.
 * Backs `maestro-cli group-chat add`. Posts a system line so the moderator,
 * which reads the log, learns the agent joined.
 */
async function addParticipantByAgentId(groupChatId, agentId, processManager, agentDetector) {
    const chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
    if (!chat)
        throw new Error(`Group chat not found: ${groupChatId}`);
    if (!getSessionsCallback)
        throw new Error('Agent list is not available');
    const sessions = getSessionsCallback();
    const session = sessions.find((s) => s.id === agentId);
    if (!session)
        throw new Error(`No agent with ID ${agentId}`);
    if (session.toolType === 'terminal') {
        throw new Error(`Agent ${session.name} is a terminal agent and cannot join a group chat`);
    }
    await backfillParticipantSourceIds(groupChatId, chat, sessions);
    const refreshed = (await (0, group_chat_storage_1.loadGroupChat)(groupChatId)) ?? chat;
    const existing = refreshed.participants.find((p) => p.sourceSessionId === session.id);
    if (existing)
        return { participant: existing, alreadyMember: true };
    const result = await addParticipantFromSession(groupChatId, session, processManager, agentDetector, true);
    if (result.alreadyMember) return result;
    const participant = result.participant;
    const peerNames = [...refreshed.participants.map((p) => p.name), participant.name];
    await announceToChat(groupChatId, refreshed.logPath, `@${(0, group_chat_types_1.getMentionNameForContext)(participant.name, peerNames)} joined the chat.`);
    return { participant, alreadyMember: false };
}
/**
 * Migration for chats saved before participants carried `sourceSessionId`:
 * link each such participant to the agent its name matches (conservatively,
 * see `findAgentForParticipantName`), once, so later lookups go by GUID and
 * survive a rename. A participant whose agent was renamed or deleted before
 * this ran stays unlinked and keeps resolving by name.
 */
async function backfillParticipantSourceIds(groupChatId, chat, sessions) {
    const addable = sessions.filter((s) => s.toolType !== 'terminal');
    const linked = new Set(chat.participants.map((p) => p.sourceSessionId).filter(Boolean));
    for (const participant of chat.participants) {
        if (participant.sourceSessionId)
            continue;
        const session = (0, group_chat_types_1.findAgentForParticipantName)(participant.name, addable);
        if (!session || linked.has(session.id))
            continue;
        linked.add(session.id);
        try {
            await (0, group_chat_storage_1.updateParticipant)(groupChatId, participant.name, { sourceSessionId: session.id }, participant.sessionId);
        }
        catch (error) {
            // The participant was removed between load and write; nothing to link.
            logger_1.logger.warn('Could not link group chat participant to its agent', LOG_CONTEXT, {
                groupChatId,
                participantName: participant.name,
                error: String(error),
            });
        }
    }
}
/**
 * Every name a mention in this chat may resolve to: its participants and the
 * agents that could be auto-added, by name and by GUID. Terminal agents are
 * left out, as in `resolveSessionToAutoAdd`.
 */
function mentionableNames(participants, sessions) {
    const addable = sessions.filter((s) => s.toolType !== 'terminal');
    return [
        ...participants.map((p) => p.name),
        ...addable.map((s) => s.name),
        // A full GUID is a valid mention too (`@8dac9050-...`).
        ...addable.map((s) => s.id),
    ];
}
/**
 * Report @mentions that match no participant and no agent. Before this, such a
 * mention did nothing and said nothing, so a misread name looked like an agent
 * that ignored the chat.
 *
 * Every unmatched mention is logged. Only the user's own message also gets a
 * line in the chat: moderator prose often holds literal @tokens (`@example`,
 * decorators), and commit 600b4b9ed1 removed the chat warning for those on
 * purpose.
 */
async function warnAboutUnmatchedMentions(groupChatId, logPath, text, knownNames, source) {
    const unmatched = (0, group_chat_types_1.findUnmatchedMentions)(text, knownNames);
    if (unmatched.length === 0)
        return;
    logger_1.logger.warn(`Group chat ${source} @mention matched no agent`, LOG_CONTEXT, {
        groupChatId,
        unmatched,
    });
    if (source !== 'user')
        return;
    const list = unmatched.map((name) => `@${name}`).join(', ');
    await announceToChat(groupChatId, logPath, `⚠️ No agent matches ${list}. Mention an agent by its name as shown in the Left Bar, with spaces written as hyphens.`);
}
function extractAutoRunDirectives(text, knownNames) {
    const autoRunDirectives = [];
    // Matches: !autorun @AgentName  OR  !autorun @AgentName:filename.md
    // The target is captured whole, colons included, and split by
    // splitAutoRunTarget: an agent name may itself hold a colon
    // (`@Tome:-RSSidian:plan.md`), so known names decide where the file starts.
    const autoRunPattern = /!autorun\s+@([^\s@,;!?'"<>]+)/g;
    let match;
    while ((match = autoRunPattern.exec(text)) !== null) {
        // splitAutoRunTarget trims unmatched trailing closers from the file, so
        // "(!autorun @Agent:plan.md)" yields "plan.md" not "plan.md)" while
        // balanced brackets in names like "Phase-01-(Setup).md" are preserved.
        const target = (0, group_chat_types_1.splitAutoRunTarget)(match[1], knownNames);
        if (!target)
            continue;
        const { name: participantName, filename } = target;
        if (!autoRunDirectives.some((d) => d.participantName === participantName)) {
            autoRunDirectives.push({ participantName, filename });
        }
    }
    // Remove !autorun lines from the message for display
    const cleanedText = text
        .replace(/^.*!autorun\s+@[^\s@,;!?'"<>]+.*$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    return {
        autoRunDirectives,
        autoRunParticipants: autoRunDirectives.map((d) => d.participantName),
        cleanedText,
    };
}
/**
 * Routes a user message to the moderator.
 *
 * Spawns a batch process for the moderator to handle this specific message.
 * The chat history is included in the system prompt for context.
 *
 * @param groupChatId - The ID of the group chat
 * @param message - The message from the user
 * @param processManager - The process manager (optional)
 * @param agentDetector - The agent detector for resolving agent commands (optional)
 * @param readOnly - Optional flag indicating read-only mode
 */
async function routeUserMessage(groupChatId, message, processManager, agentDetector, readOnly, images, routingRetry, _legacyLaunchRequest, permissionMode, messageId, directRequest) {
    const requestedMode = resolveGroupChatMode(readOnly, permissionMode);
    readOnly = requestedMode === 'readonly';
    const signal = (0, group_chat_moderator_1.getModeratorSignal)(groupChatId);
    signal?.throwIfAborted();
    logger_1.logger.debug(`[GroupChat:Debug] ========== ROUTE USER MESSAGE ==========`);
    logger_1.logger.debug(`[GroupChat:Debug] Group Chat ID: ${groupChatId}`);
    logger_1.logger.debug(`[GroupChat:Debug] Message length: ${message.length}`);
    logger_1.logger.debug(`[GroupChat:Debug] Read-only: ${readOnly ?? false}`);
    logger_1.logger.debug(`[GroupChat:Debug] Has processManager: ${!!processManager}`);
    logger_1.logger.debug(`[GroupChat:Debug] Has agentDetector: ${!!agentDetector}`);
    let chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
    if (!chat) {
        logger_1.logger.debug(`[GroupChat:Debug] ERROR: Group chat not found!`);
        throw new Error(`Group chat not found: ${groupChatId}`);
    }
    logger_1.logger.debug(`[GroupChat:Debug] Chat loaded: "${chat.name}"`);
    logger_1.logger.debug(`[GroupChat:Debug] Current participants: ${chat.participants.map((p) => p.name).join(', ') || '(none)'}`);
    logger_1.logger.debug(`[GroupChat:Debug] Moderator Agent ID: ${chat.moderatorAgentId}`);
    if (!(0, group_chat_moderator_1.isModeratorActive)(groupChatId)) {
        logger_1.logger.debug(`[GroupChat:Debug] ERROR: Moderator is not active!`);
        throw new Error(`Moderator is not active for group chat: ${groupChatId}`);
    }
    logger_1.logger.debug(`[GroupChat:Debug] Moderator is active: true`);
    // Auto-add participants mentioned by the user if they match available sessions.
    // A routing retry reuses the already-resolved participant set and must not
    // reinterpret its correction prompt as a new user turn.
    if (!directRequest && !group_chat_storage_1.isDirectRoom(chat) && !routingRetry && processManager && agentDetector && getSessionsCallback) {
        const sessions = getSessionsCallback();
        await backfillParticipantSourceIds(groupChatId, chat, sessions);
        chat = (await (0, group_chat_storage_1.loadGroupChat)(groupChatId)) ?? chat;
        const userMentions = (0, group_chat_types_1.extractAllMentions)(message, mentionableNames(chat.participants, sessions));
        const knownParticipants = [...chat.participants];
        for (const mentionedName of userMentions) {
            // Resolve against existing participants AND available sessions together
            // so a weak participant match can't shadow a stronger session match.
            // Returns undefined when the mention is already a participant or
            // resolves ambiguously.
            const matchingSession = resolveSessionToAutoAdd(mentionedName, knownParticipants, sessions);
            if (matchingSession) {
                try {
                    logger_1.logger.debug(`[GroupChatRouter] Auto-adding participant @${matchingSession.name} from user mention @${mentionedName} (session ${matchingSession.id})`);
                    knownParticipants.push(await addParticipantFromSession(groupChatId, matchingSession, processManager, agentDetector));
                }
                catch (error) {
                    if (isModeratorInactiveAutoAddRace(error, groupChatId)) {
                        logger_1.logger.warn(`Skipped auto-adding participant ${mentionedName}: moderator is no longer active`, LOG_CONTEXT, { groupChatId });
                        continue;
                    }
                    logger_1.logger.error(`Failed to auto-add participant ${mentionedName} from user mention`, LOG_CONTEXT, { error, groupChatId });
                    (0, sentry_1.captureException)(error, {
                        operation: 'groupChat:autoAddParticipant',
                        participantName: mentionedName,
                        groupChatId,
                    });
                    // Continue with other participants even if one fails
                }
            }
        }
        // Reload chat to get updated participants list
        chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
        if (!chat) {
            throw new Error(`Group chat not found after participant update: ${groupChatId}`);
        }
    }
    // Save images to disk and collect filenames for the log
    const priorMessage = !routingRetry && messageId
        ? (await group_chat_log_1.readLog(chat.logPath)).find(entry => entry.from === 'user' && entry.messageId === messageId)
        : undefined;
    let savedImageFilenames = priorMessage?.images ?? routingRetry?.savedImageFilenames;
    if (!routingRetry && !priorMessage && images && images.length > 0) {
        savedImageFilenames = [];
        for (const dataUrl of images) {
            // Extract base64 data and extension from data URL
            const parsed = (0, dataUrl_1.parseBase64DataUrl)(dataUrl);
            const subtype = parsed ? (0, dataUrl_1.mediaSubtype)(parsed.mediaType) : null;
            if (parsed && subtype && /^\w+$/.test(subtype)) {
                const ext = subtype === 'jpeg' ? 'jpg' : subtype;
                const buffer = Buffer.from(parsed.base64, 'base64');
                const filename = await (0, group_chat_log_1.saveImage)(chat.imagesDir, buffer, `image.${ext}`);
                savedImageFilenames.push(filename);
            }
        }
    }
    // Store the read-only state for this group chat so it can be propagated to participants
    groupChatTurnModes.set(groupChatId, requestedMode);
    if (!routingRetry && !priorMessage) {
        // Log the message as coming from user (with image filenames if any)
        const timestamp = await (0, group_chat_log_1.appendToLog)(chat.logPath, 'user', message, readOnly, savedImageFilenames, { messageId, permissionMode: requestedMode }, groupChatId);
        // Emit message event to renderer so it shows immediately (with original data URLs for display)
        const userMessage = {
            timestamp,
            from: 'user',
            content: message,
            messageId, permissionMode: requestedMode, readOnly,
            ...(images && images.length > 0 && { images }),
        };
        groupChat_1.groupChatEmitters.emitMessage?.(groupChatId, userMessage);
        setRoomTurnId(groupChatId, messageId || `room:${groupChatId}:${Date.now()}`);
        // Without the agent list every non-participant would read as unmatched.
        if (!group_chat_storage_1.isDirectRoom(chat) && getSessionsCallback) {
            await warnAboutUnmatchedMentions(groupChatId, chat.logPath, message, mentionableNames(chat.participants, getSessionsCallback()), 'user');
        }
        // Record the prompt itself in history. Every other entry is something an
        // agent did in reaction to this line, so a history without it shows effects
        // with no causes - and the timestamp is what makes a click here jump the
        // transcript back to the message that started the round.
        await recordGroupChatHistory(groupChatId, {
            timestamp: Date.now(),
            summary: (0, group_chat_storage_1.extractFirstSentence)(message),
            participantName: group_chat_types_1.GROUP_CHAT_USER_NAME,
            participantColor: '#808080',
            type: 'user',
            fullResponse: message,
        });
    }
    if (group_chat_storage_1.isDirectRoom(chat)) {
        signal?.throwIfAborted();
        return dispatchDirectTurn(chat, message, processManager, agentDetector, requestedMode, signal, savedImageFilenames, directRequest);
    }
    if (!routingRetry) {
        const explicitParticipantNames = extractMentions(message, chat.participants, getSessionsCallback?.() ?? []);
        if (processManager && agentDetector && explicitParticipantNames.length > 0) {
            pendingExplicitParticipantHandoffs.set(groupChatId, {
                message,
                messageId,
                participantNames: explicitParticipantNames,
                readOnly,
                permissionMode: requestedMode,
                savedImageFilenames,
                retryAttempted: false,
            });
        }
        else {
            pendingExplicitParticipantHandoffs.delete(groupChatId);
        }
    }
    // Spawn a batch process for the moderator to handle this message
    // The response will be captured via the process:data event handler in index.ts
    if (processManager && agentDetector) {
        logger_1.logger.debug(`[GroupChat:Debug] Preparing to spawn moderator batch process...`);
        const sessionIdPrefix = (0, group_chat_moderator_1.getModeratorSessionId)(groupChatId);
        logger_1.logger.debug(`[GroupChat:Debug] Session ID prefix: ${sessionIdPrefix}`);
        if (sessionIdPrefix) {
            // Resolve the agent configuration to get the executable command
            const agent = await agentDetector.getAgent(chat.moderatorAgentId);
            logger_1.logger.debug(`[GroupChat:Debug] Agent resolved: ${agent?.command || 'null'}`);
            logger_1.logger.debug(`[GroupChat:Debug] Agent available: ${agent?.available ?? false}`);
            if (!agent || !agent.available) {
                logger_1.logger.debug(`[GroupChat:Debug] ERROR: Agent not available!`);
                throw Object.assign(new Error(`Agent '${chat.moderatorAgentId}' is not available`), { code: 'GROUP_CHAT_UNAVAILABLE' });
            }
            // Use custom path from moderator config if set, otherwise use resolved path
            const command = chat.moderatorConfig?.customPath || agent.path || agent.command;
            logger_1.logger.debug(`[GroupChat:Debug] Command to execute: ${command}`);
            // Build participant context
            // Use normalized names (spaces → hyphens) so moderator can @mention them properly
            const participantNamesForMentions = chat.participants.map((p) => p.name);
            const participantContext = chat.participants.length > 0
                ? chat.participants
                    .map((p) => {
                    return `- @${(0, group_chat_types_1.getMentionNameForContext)(p.name, participantNamesForMentions)} (${p.agentId} session)`;
                })
                    .join('\n')
                : '(No agents currently in this group chat)';
            // Build available sessions context (sessions that could be added)
            let availableSessionsContext = '';
            if (getSessionsCallback) {
                const sessions = getSessionsCallback();
                logger_1.logger.debug(`[GroupChat:Debug] Available sessions from callback: ${sessions.map((s) => s.name).join(', ')}`);
                const participantNames = new Set(chat.participants.map((p) => p.name));
                const linkedIds = new Set(chat.participants.map((p) => p.sourceSessionId));
                const availableSessions = sessions.filter((s) => s.toolType !== 'terminal' && !participantNames.has(s.name) && !linkedIds.has(s.id));
                if (availableSessions.length > 0) {
                    // Use normalized names (spaces → hyphens) so moderator can @mention them properly
                    const availableSessionNamesForMentions = [
                        ...chat.participants.map((p) => p.name),
                        ...availableSessions.map((s) => s.name),
                    ];
                    availableSessionsContext = `\n\n## Available Maestro Sessions (can be added via @mention):\n${availableSessions.map((s) => `- @${(0, group_chat_types_1.getMentionNameForContext)(s.name, availableSessionNamesForMentions)} (${s.toolType})`).join('\n')}`;
                }
            }
            // Build the prompt with context
            const chatHistory = await (0, group_chat_log_1.readLog)(chat.logPath);
            logger_1.logger.debug(`[GroupChat:Debug] Chat history entries: ${chatHistory.length}`);
            const historyContext = chat.contextCheckpoint ? require("./context-compaction").history(chat.contextCheckpoint, chatHistory) : sanitizeRoomHistoryForPrompt(chatHistory)
                .slice(-20)
                .map((m) => `[${m.from}]: ${m.content}`)
                .join('\n');
            // Build image context if user attached images
            let imageContext = '';
            if (savedImageFilenames && savedImageFilenames.length > 0) {
                const imagePaths = savedImageFilenames.map((f) => path.join(chat.imagesDir, f));
                imageContext = `\n\n## Attached Images (${savedImageFilenames.length}):\nThe user attached ${savedImageFilenames.length} image(s) to this message. The images are saved at:\n${imagePaths.map((p, i) => `${i + 1}. ${p}`).join('\n')}\nPlease read/view these images to understand the user's request. When delegating to agents, mention the image paths so they can view them too.`;
            }
            // Get moderator settings for prompt customization
            const moderatorSettings = getModeratorSettingsCallback?.() ?? {
                conductorProfile: '',
            };
            // Substitute {{CONDUCTOR_PROFILE}} template variable (global to catch all occurrences)
            const baseSystemPrompt = scope => roomScopeTemplate((0, group_chat_moderator_1.getModeratorSystemPrompt)(), scope, { CONDUCTOR_PROFILE: moderatorSettings.conductorProfile || '(No conductor profile set)' });
            const participantMentionNames = routingRetry?.participantNames.map((name) => (0, group_chat_types_1.getMentionNameForContext)(name, participantNamesForMentions));
            const moderatorRequest = routingRetry
                ? `## Routing Correction

Your previous response was rejected because it did not contain an executable @mention for every participant explicitly addressed by the user. No participant process started.

Participants explicitly addressed by the user: ${participantMentionNames?.map((name) => `@${name}`).join(', ')}

Reissue the handoff now with a literal matching @mention and an actionable request. Do not claim that work is assigned unless this response contains the mention that starts it.

Original user request:
${message}

Rejected response:
${routingRetry.previousResponse}`
                : message;
            const moderatorCwd = groupWorkingDirectory(chat, chat.moderatorConfig);
            const effectiveMode = requestedMode;
            const moderatorCanEdit = effectiveMode !== 'readonly';
            const fullPrompt = scope => `${baseSystemPrompt(scope)}

## Current Participants:
${participantContext}${availableSessionsContext}

${MODERATOR_ROUTING_PROTOCOL}

## Chat History:
${historyContext}

## User Request${readOnly ? ' (READ-ONLY MODE - do not make changes)' : ''}:
${moderatorRequest}${imageContext}

## Execution Mode:
${moderatorExecutionNote(effectiveMode)}`;
            const agentConfigValues = getAgentConfigCallback?.(chat.moderatorAgentId) || {};
            logger_1.logger.debug(`[GroupChat:Debug] ========== SPAWNING MODERATOR PROCESS ==========`);
            signal?.throwIfAborted();
            const sessionId = (0, group_chat_moderator_1.startModeratorBatch)(groupChatId);
            pendingSynthesisRounds.delete(groupChatId);
            logger_1.logger.debug(`[GroupChat:Debug] Session ID: ${sessionId}`);
            logger_1.logger.debug(`[GroupChat:Debug] Tool Type: ${chat.moderatorAgentId}`);
            logger_1.logger.debug(`[GroupChat:Debug] CWD: ${moderatorCwd}`);
            logger_1.logger.debug(`[GroupChat:Debug] Command: ${command}`);
            logger_1.logger.debug(`[GroupChat:Debug] Moderator readOnly: ${!moderatorCanEdit}, participants readOnly: ${readOnly ?? false}`);
            // Spawn the moderator process in batch mode
            try {
                // Emit state change to show moderator is thinking
                groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'moderator-thinking');
                logger_1.logger.debug(`[GroupChat:Debug] Emitted state change: moderator-thinking`);
                // Start moderator timeout to prevent indefinite hanging
                setModeratorResponseTimeout(groupChatId, processManager, sessionId);
                // Add power block reason to prevent sleep during group chat activity
                power_manager_1.powerManager.addBlockReason(`groupchat:${groupChatId}`);
                const spawnResult = await spawnRoomAgent(groupChatId, chat.moderatorConfig, chat.moderatorConfig, {
                    grantSessionId: grantSessionForRoom(groupChatId),
                    maestroSessionId: moderatorInstanceId(chat),
                    signal,
                    sessionId,
                    agentId: chat.moderatorAgentId,
                    agent,
                    command,
                    cwd: moderatorCwd,
                    buildPrompt: fullPrompt, freshContext: Boolean(chat.contextCheckpoint),
                    agentConfigValues,
                    sshRemoteConfig: chat.moderatorConfig?.sshRemoteConfig,
                    tokenMode: (0, claudeTokenMode_1.getClaudeTokenMode)(chat.moderatorConfig, {
                        sshEnabled: !!chat.moderatorConfig?.sshRemoteConfig?.enabled,
                    }),
                    maestroPPath: chat.moderatorConfig?.maestroPPath,
                    sshStore,
                    processManager,
                    permissionMode: effectiveMode,
                    workspacePath: chat.workspacePath,
                    debugLabel: 'moderator',
                    // Match maestro-p's idle budget to the moderator supervising timeout
                    // so a still-working moderator isn't killed at maestro-p's 300s default.
                    maxWaitSeconds: Math.ceil(MODERATOR_RESPONSE_TIMEOUT_MS / 1000),
                });
                logger_1.logger.debug(`[GroupChat:Debug] Spawn result: ${JSON.stringify(spawnResult)}`);
                logger_1.logger.debug(`[GroupChat:Debug] Moderator process spawned successfully`);
                logger_1.logger.debug(`[GroupChat:Debug] promptArgs: ${agent.promptArgs ? 'defined' : 'undefined'}`);
                logger_1.logger.debug(`[GroupChat:Debug] noPromptSeparator: ${agent.noPromptSeparator ?? false}`);
                logger_1.logger.debug(`[GroupChat:Debug] =================================================`);
            }
            catch (error) {
                if (!(0, group_chat_moderator_1.finishModeratorBatch)(groupChatId, sessionId))
                    throw error;
                clearModeratorResponseTimeout(groupChatId);
                // A user stop aborts the turn; it is not a moderator start failure.
                if (signal?.aborted)
                    throw error;
                logger_1.logger.error(`Failed to spawn moderator for ${groupChatId}`, LOG_CONTEXT, { error });
                (0, sentry_1.captureException)(error, { operation: 'groupChat:spawnModerator', groupChatId });
                groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'idle');
                // Remove power block reason on error since we're going idle
                power_manager_1.powerManager.removeBlockReason(`groupchat:${groupChatId}`);
                const reason = error instanceof Error ? error.message : String(error);
                const readonlyHint = /只读/.test(reason)
                    ? ' 如果本轮是只读回合，请改用“标准”或“完全访问”，或更换支持只读的主持人。'
                    : '';
                await postRoomNotice(groupChatId, {
                    kind: 'moderator-spawn-failed',
                    turnId: messageId || sessionId,
                    terminal: true,
                    content: '❌ 主持人本轮没有启动：' + reason + '。未派发任何参与者任务。' +
                        readonlyHint + '请检查主持人的权限模式或登录状态后重试。',
                }, { emitMessage: emitRoomMessage }).catch(() => { });
                if (error?.code) throw error;
                throw new Error(`Failed to spawn moderator: ${reason}`);
            }
        }
        else {
            const reason = '主持人会话尚未就绪。';
            await postRoomNotice(groupChatId, {
                kind: 'moderator-spawn-failed',
                turnId: messageId || getRoomTurnId(groupChatId),
                terminal: true,
                content: '❌ 主持人本轮没有启动：' + reason + '未派发任何参与者任务。请稍后重试。',
            }, { emitMessage: emitRoomMessage }).catch(() => { });
            throw Object.assign(new Error(reason), {code:'GROUP_CHAT_UNAVAILABLE'});
        }
    }
    else if (processManager && !agentDetector) {
        logger_1.logger.error(`[GroupChat:Debug] ERROR: AgentDetector not available!`);
        logger_1.logger.error(`[GroupChatRouter] AgentDetector not available, cannot spawn moderator`);
        throw new Error('AgentDetector not available');
    }
    else {
        logger_1.logger.debug(`[GroupChat:Debug] WARNING: No processManager provided, skipping spawn`);
    }
}
/**
 * Whether a delegation to this agent has to wait because the agent is already
 * working somewhere else.
 *
 * A group chat participant runs as its own process in the AGENT'S working
 * directory, so delegating to an agent the user is talking to directly puts two
 * writers in one repo. `requireIdleParticipants` (on by default) trades a
 * delayed turn for that collision; turning it off is the deliberate override.
 *
 * An agent with no matching Maestro agent can't be probed and is never blocked -
 * "unknown" must not read as "busy", or a participant whose agent was renamed
 * would become permanently unreachable.
 */
function isDelegationBlockedByBusyAgent(chat, matchingSession) {
    if (!(0, group_chat_types_1.requiresIdleParticipants)(chat))
        return false;
    return matchingSession?.isBusy === true;
}
/**
 * Registers a participant the room is waiting on.
 *
 * A turn builds its own set and hands it to the room, which was safe while
 * every registration happened inside the turn that created it. A delegation
 * held for a busy agent can register minutes later, by which time the user may
 * have sent another message and a newer turn may own the room's set - so write
 * to whichever set is live, not just the one this turn started with. Storing
 * the stale set instead would drop everyone the newer turn is waiting on.
 */
function trackPendingParticipant(groupChatId, turnParticipants, participantName) {
    turnParticipants.add(participantName);
    const live = pendingParticipantResponses.get(groupChatId);
    if (live && live !== turnParticipants) {
        live.add(participantName);
        return;
    }
    pendingParticipantResponses.set(groupChatId, turnParticipants);
}
/** How often a queued delegation re-checks whether its agent has gone idle. */
const QUEUED_DELEGATION_POLL_MS = 5 * 1000;
/**
 * How long a queued delegation waits for its agent before giving up. Long
 * enough to outlast an ordinary turn the user is having with that agent, short
 * enough that a room can't sit on 'agent-working' forever behind an agent that
 * is wedged.
 */
const QUEUED_DELEGATION_MAX_WAIT_MS = 15 * 60 * 1000;
/**
 * Cancellation tokens for delegations currently waiting on a busy agent, keyed
 * by group chat. A waiter is not a timer we can clear by handle - it is a poll
 * loop - so stopping a chat (see {@link clearPendingParticipants}) flips these
 * instead, and the loop returns 'cancelled' on its next tick.
 */
const queuedDelegationTokens = new Map();
/** Stops every delegation still waiting on a busy agent in this chat. */
function cancelQueuedDelegations(groupChatId) {
    const tokens = queuedDelegationTokens.get(groupChatId);
    if (!tokens)
        return;
    for (const token of tokens)
        token.cancelled = true;
    queuedDelegationTokens.delete(groupChatId);
}
/**
 * Blocks until the agent behind a participant stops working, so the request can
 * be handed over the moment it frees up rather than being dropped.
 *
 * Polls the live session callback rather than listening for an exit: "busy" is
 * a property of the whole agent (any AI tab, an Auto Run, a CLI run), not of one
 * process, so there is no single event that means "free now".
 *
 * Prefers the agent's id over its name - a rename mid-wait must not silently
 * re-point the wait at a different agent.
 *
 * Re-reads the chat's availability setting on every tick, so turning "Only work
 * with agents that are free" off in Edit Group Chat releases a delegation that
 * is already waiting ('released') instead of leaving it parked for up to the
 * full wait budget under a setting the user just changed.
 */
async function waitForAgentToFree(groupChatId, participantName, sessionId) {
    const token = { cancelled: false };
    let tokens = queuedDelegationTokens.get(groupChatId);
    if (!tokens) {
        tokens = new Set();
        queuedDelegationTokens.set(groupChatId, tokens);
    }
    tokens.add(token);
    const deadline = Date.now() + QUEUED_DELEGATION_MAX_WAIT_MS;
    try {
        for (;;) {
            if (token.cancelled)
                return { outcome: 'cancelled' };
            const sessions = getSessionsCallback?.() || [];
            // By id when we have one; otherwise rc's conservative name lookup, never a
            // loose mention match. The session found here is handed to `deliver()`,
            // which spawns in its cwd with its SSH config - a fuzzy hit would run the
            // delegation against a different agent's working directory.
            const session = sessionId
                ? sessions.find((s) => s.id === sessionId)
                : (0, group_chat_types_1.findAgentForParticipantName)(participantName, sessions);
            // A vanished agent counts as free, matching the delegation rule: an
            // agent we cannot probe is never treated as busy.
            if (session?.isBusy !== true)
                return { outcome: 'free', session };
            const chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
            if (token.cancelled)
                return { outcome: 'cancelled' };
            if (chat && !(0, group_chat_types_1.requiresIdleParticipants)(chat))
                return { outcome: 'released', session };
            if (Date.now() >= deadline)
                return { outcome: 'timeout', session };
            await new Promise((resolve) => setTimeout(resolve, QUEUED_DELEGATION_POLL_MS));
        }
    }
    finally {
        tokens.delete(token);
        if (tokens.size === 0)
            queuedDelegationTokens.delete(groupChatId);
    }
}
/**
 * Closes out a participant that will never report back (timed out, gave up
 * waiting, failed to start) and, when it was the last one the room was waiting
 * on, moves the turn along. Shared by the response timeout and the queued
 * delegation paths: both have to answer "is the room still working?" the same
 * way or a chat hangs on 'agent-working'.
 */
function finishParticipantTurn(groupChatId, participantName, processManager, agentDetector, operation) {
    const isLast = markParticipantResponded(groupChatId, participantName);
    if (!isLast)
        return;
    // The room is done either way. Whether synthesis can run is a separate
    // question from whether the room is still working - folding the two into one
    // condition is what left a timed-out room stuck on 'agent-working' forever.
    if (processManager && agentDetector) {
        spawnModeratorSynthesis(groupChatId, processManager, agentDetector).catch((err) => {
            logger_1.logger.error('Failed to spawn moderator synthesis', LOG_CONTEXT, {
                error: err,
                groupChatId,
                participantName,
                operation,
            });
            (0, sentry_1.captureException)(err, { operation, groupChatId, participantName });
            settleGroupChatToIdle(groupChatId);
        });
    }
    else {
        settleGroupChatToIdle(groupChatId);
    }
}
/** Posts a system line to the chat and to the log the moderator reads back. */
async function announceToChat(groupChatId, logPath, content) {
    // Appended to the log as well as emitted: the moderator reads recent log
    // lines as context, so this is how it learns what happened to the handoff.
    // Neutralize routing sigils and strip control/credential noise: a system
    // line is context, never a command.
    const safeContent = sanitizeNoticeContent(content);
    const timestamp = await (0, group_chat_log_1.appendToLog)(logPath, 'system', safeContent, undefined, undefined, undefined, groupChatId);
    groupChat_1.groupChatEmitters.emitMessage?.(groupChatId, {
        timestamp,
        from: 'system',
        content: safeContent,
    });
}
/**
 * Tells the chat (and, through the log, the moderator's next turn) which agents
 * the turn is holding for. Emitted once per moderator turn rather than once per
 * agent, so a fan-out to three busy agents is one line rather than three.
 */
async function reportQueuedForBusyAgents(groupChatId, logPath, queued) {
    if (queued.length === 0)
        return;
    const names = queued.map((name) => `@${(0, group_chat_types_1.normalizeMentionName)(name)}`).join(', ');
    const content = `⏳ Waiting for ${names} - ${queued.length === 1 ? 'that agent is' : 'those agents are'} busy with ` +
        `their own work right now. This chat only engages agents that are free, so the request goes in ` +
        `as soon as they finish. Turn that off in Edit Group Chat to interrupt them instead.`;
    await announceToChat(groupChatId, logPath, content);
}
/**
 * Parks a delegation until the participant's agent goes idle, then delivers it.
 *
 * The participant is registered as pending BEFORE the wait starts, so the room
 * stays on 'agent-working' and the synthesis round waits for a reply that has
 * not been handed out yet. The wait itself is deliberately not awaited by the
 * caller: a moderator turn that fans out to a busy agent and a free one must
 * not hold the free one hostage.
 */
function queueDelegationUntilAgentIsFree(opts) {
    const { groupChatId, logPath, participantName, participantsToRespond } = opts;
    trackPendingParticipant(groupChatId, participantsToRespond, participantName);
    groupChat_1.groupChatEmitters.emitParticipantState?.(groupChatId, participantName, 'working');
    if (participantsToRespond.size === 1) {
        groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'agent-working');
    }
    void (async () => {
        const { outcome, session } = await waitForAgentToFree(groupChatId, participantName, opts.sessionId);
        // The chat was stopped or deleted while we waited - the pending set is
        // already gone, so there is nothing to close out and nobody to tell.
        if (outcome === 'cancelled')
            return;
        if (outcome === 'released') {
            // Logged like the original "Waiting for" line, so the moderator's next
            // turn knows the agent was interrupted rather than found free.
            await announceToChat(groupChatId, logPath, `▶️ No longer waiting for @${(0, group_chat_types_1.normalizeMentionName)(participantName)} - this chat now ` +
                `hands work to busy agents, so the request goes in now.`);
        }
        if (outcome === 'free' || outcome === 'released') {
            try {
                if (await opts.deliver(session))
                    return;
            }
            catch (error) {
                logger_1.logger.error(`Failed to deliver queued delegation to ${participantName}`, LOG_CONTEXT, {
                    error,
                    groupChatId,
                });
                (0, sentry_1.captureException)(error, {
                    operation: 'groupChat:deliverQueuedDelegation',
                    groupChatId,
                    participantName,
                });
            }
            await announceToChat(groupChatId, logPath, `⚠️ @${(0, group_chat_types_1.normalizeMentionName)(participantName)} freed up but could not be started.`);
        }
        else {
            await announceToChat(groupChatId, logPath, `⏳ Gave up waiting for @${(0, group_chat_types_1.normalizeMentionName)(participantName)} after ` +
                `${QUEUED_DELEGATION_MAX_WAIT_MS / 60000} minutes - that agent is still busy with its own work.`);
        }
        groupChat_1.groupChatEmitters.emitParticipantState?.(groupChatId, participantName, 'idle');
        finishParticipantTurn(groupChatId, participantName, opts.processManager, opts.agentDetector, 'groupChat:spawnSynthesisAfterQueuedDelegation');
    })();
}
/**
 * Routes a moderator response, forwarding to mentioned agents.
 *
 * - Logs the message as coming from 'moderator'
 * - Extracts @mentions and auto-adds new participants from available sessions
 * - Forwards message to mentioned participants
 *
 * @param groupChatId - The ID of the group chat
 * @param message - The message from the moderator
 * @param processManager - The process manager (optional)
 * @param agentDetector - The agent detector for resolving agent commands (optional)
 * @param readOnly - Optional flag indicating read-only mode (propagates to participants)
 */
function directPrompt(scope, name, room, history, request, readOnlyNote) {
    return roomScopeTemplate([
        '你是群聊「{{ROOM}}」中的成员 {{NAME}}。本轮由用户直接发起，请直接向用户回复。',
        '你可以在确实需要其他成员跟进时 @ 对方。Maestro 会先征求用户同意。',
        '{{ADDITIONAL_DIRECTORIES}}', '{{READ_ONLY}}', '最近的群聊记录', '{{HISTORY}}', '本轮任务', '{{REQUEST}}',
    ].join('\n\n'), scope, {ROOM:room, NAME:name, HISTORY:history, REQUEST:request, READ_ONLY:readOnlyNote});
}

function directRecipients(chat, message) {
    // Treat email addresses and scoped package names as ordinary text. Use the
    // room's normal resolver for renamed members, multiword names and GUIDs.
    const text = message.replace(/[A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b|@[\w.-]+\/[\w./-]+/g, ' ')
        .replace(/[，。、；！？：,;!?]/gu,' ');
    const sessions = (getSessionsCallback?.() ?? []).filter(s => chat.participants.some(p => p.sourceSessionId === s.id));
    const known = mentionableNames(chat.participants,sessions);
    const names = extractMentions(text,chat.participants,sessions);
    const unknown = group_chat_types_1.findUnmatchedMentions(text,known);
    return {names, unknown, addressed:!!(names.length || unknown.length || group_chat_types_1.extractAllMentions(text,known).length)};
}

function makeDirectInvitation(chat, author, message) {
    if (!group_chat_storage_1.isDirectRoom(chat)) return {};
    const {names} = directRecipients(chat,message);
    const targets = chat.participants.filter(p => p.sessionId !== author.sessionId && names.includes(p.name))
        .map(({sessionId,name}) => ({sessionId,name}));
    if (!targets.length) return {};
    return {messageId:'invite:'+crypto.randomUUID(), permissionMode:groupChatTurnModes.get(chat.id) || 'readonly',
        invitation:{since:chat.directModeSince, targets}};
}

async function dispatchDirectTurn(chat, message, processManager, agentDetector, turnMode, signal, files, continuation) {
    const groupChatId = chat.id;
    const {names, unknown, addressed} = directRecipients(chat,message);
    const recipients = continuation?.names ?? (addressed ? names : chat.participants.map(p=>p.name));
    if (!continuation && unknown.length) {
        await announceToChat(groupChatId,chat.logPath,'群内没有匹配的成员：'+unknown.map(n=>'@'+n).join('、')+'。');
    }
    if (!recipients.length) {
        if (!unknown.length) await announceToChat(groupChatId,chat.logPath,chat.participants.length ?
            '没有匹配到群内成员。请从 @ 列表选取成员再发言。' : '本群还没有成员。请在群聊成员面板添加智能体后重新发送。');
        settleGroupChatToIdle(groupChatId);
        return;
    }
    if (!processManager || !agentDetector) throw new Error('成员进程服务尚未就绪。');
    const attachmentText = files?.length ? '\n\n本轮附件\n'+files.map(f=>path.join(chat.imagesDir,f)).join('\n') : '';
    const participantsToRespond = new Set(), busyQueuedParticipants = [];
    // Keep the room busy until every launch has either registered or failed,
    // including when one participant answers before its peers finish starting.
    const enrolling = '\u0000direct-dispatch';
    signal?.throwIfAborted();
    trackPendingParticipant(groupChatId,participantsToRespond,enrolling);
    power_manager_1.powerManager.addBlockReason('groupchat:'+groupChatId);
    groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId,'agent-working');
    try {
        await dispatchRoomMembers({groupChatId,updatedChat:chat,mentionsToSpawn:recipients,
            message:(continuation?.request ?? message)+attachmentText,processManager,agentDetector,turnMode,signal,
            participantsToRespond,busyQueuedParticipants,direct:true});
        if (!signal?.aborted) await reportQueuedForBusyAgents(groupChatId,chat.logPath,busyQueuedParticipants);
    } finally {
        if (!signal?.aborted) markParticipantResponded(groupChatId,enrolling,false);
    }
}

async function dispatchRoomMembers({groupChatId, updatedChat, mentionsToSpawn, message, processManager, agentDetector, turnMode, signal, participantsToRespond, busyQueuedParticipants, direct = false}) {
    const readOnly = turnMode === "readonly";

    if (processManager && agentDetector && mentionsToSpawn.length > 0) {
        // Captured once: TypeScript does not carry the narrowing above into the
        // delivery closure below, and that closure may also run long after this
        // turn returns, when a queued delegation's agent finally frees up.
        const activeProcessManager = processManager;
        const activeAgentDetector = agentDetector;
        logger_1.logger.debug(`[GroupChat:Debug] ========== SPAWNING PARTICIPANT AGENTS ==========`);
        logger_1.logger.debug(`[GroupChat:Debug] Will spawn ${mentionsToSpawn.length} participant agent(s)`);
        // Get available sessions for cwd lookup
        const sessions = getSessionsCallback?.() || [];
        // Get chat history for context
        const chatHistory = await (0, group_chat_log_1.readLog)(updatedChat.logPath);
        const historyContext = updatedChat.contextCheckpoint ? require("./context-compaction").history(updatedChat.contextCheckpoint, chatHistory) : sanitizeRoomHistoryForPrompt(chatHistory)
            .slice(-15)
            .map((m) => `[${m.from}]: ${m.content.substring(0, 500)}${m.content.length > 500 ? '...' : ''}`)
            .join('\n');
        // One participant's delegation, from agent resolution through spawn. Lives
        // as a closure so a delegation held back by a busy agent can be replayed
        // verbatim later, once that agent frees up, without re-deriving the whole
        // turn's context. Returns whether the participant was actually started.
        const deliverToParticipant = async (participant, matchingSession, cwd) => {
            const participantName = participant.name;
            // Declared outside the try so the catch can key its failure notice to
            // this attempt. The const inside the try is block-scoped and would be
            // invisible there.
            let attemptedSessionId = '';
            try {
                // Resolve agent configuration
                const agent = await activeAgentDetector.getAgent(participant.agentId);
                logger_1.logger.debug(`[GroupChat:Debug] Agent resolved: ${agent?.command || 'null'}, available: ${agent?.available ?? false}`);
                if (!agent || !agent.available) {
                    logger_1.logger.error(`[GroupChat:Debug] ERROR: Agent '${participant.agentId}' not available for ${participantName}`);
                    throw new Error('智能体程序不可用：' + participant.agentId);
                }
                // Build the prompt with context for this participant
                // Uses template from src/prompts/group-chat-participant-request.md
                const readOnlyNote = readOnly
                    ? '\n\n**READ-ONLY MODE:** Do not make any file changes. Only analyze, review, or provide information.'
                    : '';
                const readOnlyLabel = readOnly ? ' (READ-ONLY MODE)' : '';
                const readOnlyInstruction = readOnly
                    ? ' Remember: READ-ONLY mode is active, do not modify any files.'
                    : ' If you need to perform any actions, do so and report your findings.';
                // Get the group chat folder path for file access permissions
                const groupChatFolder = '(Maestro-managed chat records; access is subject to the host policy)';
                // When the agent's prior session is being resumed (e.g. Copilot's
                // `--resume=<id>`), it already has the full identity/role preamble
                // from the first turn - re-sending it on every moderator turn just
                // burns tokens and confuses the model. Use the slim continuation
                // template in that case; full template only on the first turn or
                // when the agent doesn't support resume.
                const resumeId = updatedChat.contextCheckpoint ? undefined : participant.agentSessionId;
                const isResume = Boolean(resumeId && agent.resumeArgs);
                const promptTemplateId = isResume
                    ? 'group-chat-participant-continuation'
                    : 'group-chat-participant-request';
                const participantInstructions = scope => direct ? directPrompt(scope, participantName, updatedChat.name, historyContext, message, readOnlyNote) : roomScopeTemplate((0, prompt_manager_1.getPrompt)(promptTemplateId), scope, {
                    PARTICIPANT_NAME: participantName, GROUP_CHAT_NAME: updatedChat.name, READ_ONLY_NOTE: readOnlyNote,
                    GROUP_CHAT_FOLDER: groupChatFolder, HISTORY_CONTEXT: historyContext, READ_ONLY_LABEL: readOnlyLabel,
                    MESSAGE: message, READ_ONLY_INSTRUCTION: readOnlyInstruction,
                });
                // Create a unique session ID for this batch process
                const sessionId = `group-chat-${groupChatId}-participant-${participantName}-${Date.now()}`;
                attemptedSessionId = sessionId;
                logger_1.logger.debug(`[GroupChat:Debug] Generated session ID: ${sessionId}`);
                const agentConfigValues = getAgentConfigCallback?.(participant.agentId) || {};
                // Emit participant state change to show this participant is working
                groupChat_1.groupChatEmitters.emitParticipantState?.(groupChatId, participantName, 'working');
                logger_1.logger.debug(`[GroupChat:Debug] Emitted participant state: working`);
                // Log spawn details for debugging
                const spawnCommand = await participantBinary(agent, matchingSession);
                const spawnResult = await spawnRoomAgent(groupChatId, participant, matchingSession, {
                    grantSessionId: grantSessionForRoom(groupChatId, participant),
                    signal,
                    sessionId,
                    agentId: participant.agentId,
                    agentSessionId: resumeId,
                    agent,
                    command: spawnCommand,
                    cwd,
                    buildPrompt: participantInstructions, freshContext: Boolean(updatedChat.contextCheckpoint),
                    agentConfigValues,
                    sshRemoteConfig: matchingSession?.sshRemoteConfig,
                    tokenMode: (0, claudeTokenMode_1.getClaudeTokenMode)(matchingSession, {
                        sshEnabled: !!matchingSession?.sshRemoteConfig?.enabled,
                    }),
                    maestroPPath: matchingSession?.maestroPPath,
                    sshStore,
                    processManager: activeProcessManager,
                    permissionMode: turnMode,
                    workspacePath: updatedChat.workspacePath,
                    debugLabel: `participant: ${participantName}`,
                    // A participant runs in its own agent's cwd (the home-dir fallback is not),
                    // so a TUI participant may accept claude's folder-trust prompt there (#1872).
                    acceptWorkspaceTrust: (0, claudeSpawnCore_1.isAgentOwnWorkingDirectory)(cwd, matchingSession),
                    // Match maestro-p's idle budget to the participant supervising timeout
                    // so a still-working participant isn't killed at maestro-p's 300s default.
                    maxWaitSeconds: Math.ceil(PARTICIPANT_RESPONSE_TIMEOUT_MS / 1000),
                });
                logger_1.logger.debug(`[GroupChat:Debug] Spawn result for ${participantName}: ${JSON.stringify(spawnResult)}`);
                logger_1.logger.debug(`[GroupChat:Debug] promptArgs: ${agent.promptArgs ? 'defined' : 'undefined'}`);
                logger_1.logger.debug(`[GroupChat:Debug] noPromptSeparator: ${agent.noPromptSeparator ?? false}`);
                if (direct && signal?.aborted) {
                    const child = activeProcessManager.get?.(sessionId);
                    if (child) child.interrupted = true;
                    activeProcessManager.kill(sessionId);
                    return false;
                }
                (0, group_chat_agent_1.setActiveParticipantSession)(groupChatId, participantName, sessionId);
                // Register this participant in the global pending map IMMEDIATELY after spawn.
                // This prevents a race condition where the process exits before the post-loop
                // registration (the exit listener would call markParticipantResponded which checks
                // this map - if the participant isn't registered yet, synthesis never triggers).
                trackPendingParticipant(groupChatId, participantsToRespond, participantName);
                setParticipantResponseTimeout(groupChatId, participantName, activeProcessManager, activeAgentDetector);
                // Emit 'agent-working' on first spawn so sidebar and chat indicators update immediately
                if (participantsToRespond.size === 1) {
                    groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'agent-working');
                    logger_1.logger.debug(`[GroupChat:Debug] Emitted state change: agent-working`);
                }
                logger_1.logger.debug(`[GroupChat:Debug] Spawned batch process for participant @${participantName} (session ${sessionId}, readOnly=${readOnly ?? false})`);
                return true;
            }
            catch (error) {
                if (signal?.aborted)
                    return false;
                logger_1.logger.error(`Failed to spawn participant ${participantName}`, LOG_CONTEXT, {
                    error,
                    groupChatId,
                });
                (0, sentry_1.captureException)(error, {
                    operation: 'groupChat:spawnParticipant',
                    participantName,
                    groupChatId,
                });
                const reason = error instanceof Error ? error.message : String(error);
                groupChat_1.groupChatEmitters.emitParticipantState?.(groupChatId, participantName, 'idle');
                await postRoomNotice(groupChatId, {
                    kind: 'participant-spawn-failed',
                    turnId: attemptedSessionId || `room:${groupChatId}:participant-spawn:${participantName}`,
                    terminal: true,
                    content: '⚠️ @' + participantName + ' 本轮没有派发：' + reason + '。其他参与者不受影响。',
                }, { emitMessage: emitRoomMessage }).catch(() => { });
                await recordGroupChatHistory(groupChatId, {
                    timestamp: Date.now(),
                    summary: participantName + ' 未派发：' + reason,
                    participantName,
                    participantColor: participant.color || '#808080',
                    type: 'error',
                });
                // Continue with other participants even if one fails
                return false;
            }
        };
        const deliver = async participantName => {
            if (signal?.aborted)
                return;
            logger_1.logger.debug(`[GroupChat:Debug] --- Spawning participant: @${participantName} ---`);
            // Find the participant info
            const participant = updatedChat.participants.find((p) => p.name === participantName);
            if (!participant) {
                console.warn(`[GroupChat:Debug] Participant ${participantName} not found in chat - skipping`);
                return;
            }
            logger_1.logger.debug(`[GroupChat:Debug] Participant agent ID: ${participant.agentId}`);
            // Find matching session to get cwd
            const matchingSession = (0, group_chat_types_1.findParticipantSourceAgent)(participant, sessions);
            const cwd = groupWorkingDirectory(updatedChat, matchingSession);
            logger_1.logger.debug(`[GroupChat:Debug] CWD for participant: ${cwd}`);
            // Rather than run a second process in a working directory the user's own
            // conversation is already writing to, hold the handoff and deliver it
            // when that agent finishes.
            if (isDelegationBlockedByBusyAgent(updatedChat, matchingSession)) {
                logger_1.logger.info(`Queuing delegation to busy agent @${participantName}`, LOG_CONTEXT, {
                    groupChatId,
                });
                busyQueuedParticipants.push(participantName);
                queueDelegationUntilAgentIsFree({
                    groupChatId,
                    logPath: updatedChat.logPath,
                    participantName,
                    sessionId: matchingSession?.id,
                    participantsToRespond,
                    processManager,
                    agentDetector,
                    deliver: async (freedSession) => {
                        const current = (await (0, group_chat_storage_1.loadGroupChat)(groupChatId))?.participants.find((member) => member.sessionId === participant.sessionId);
                        if (!current)
                            return false;
                        return deliverToParticipant(current, freedSession ?? matchingSession, groupWorkingDirectory(updatedChat, freedSession ?? matchingSession));
                    },
                });
                return;
            }
            await deliverToParticipant(participant, matchingSession, cwd);
        };
        if (direct) await Promise.all(mentionsToSpawn.map(deliver));
        else for (const name of mentionsToSpawn) await deliver(name);
        logger_1.logger.debug(`[GroupChat:Debug] =================================================`);
    }
}

async function routeModeratorResponse(groupChatId, message, processManager, agentDetector, readOnly) {
    const turnMode = typeof readOnly === 'string' ? resolveGroupChatMode(readOnly)
        : await currentTurnMode(groupChatId, readOnly);
    readOnly = turnMode === 'readonly';
    const signal = (0, group_chat_moderator_1.getModeratorSignal)(groupChatId);
    logger_1.logger.debug(`[GroupChat:Debug] ========== ROUTE MODERATOR RESPONSE ==========`);
    logger_1.logger.debug(`[GroupChat:Debug] Group Chat ID: ${groupChatId}`);
    logger_1.logger.debug(`[GroupChat:Debug] Message length: ${message.length}`);
    logger_1.logger.debug(`[GroupChat:Debug] Message preview: "${message.substring(0, 300)}${message.length > 300 ? '...' : ''}"`);
    logger_1.logger.debug(`[GroupChat:Debug] Read-only: ${readOnly ?? false}`);
    // Consume the synthesis flag set by spawnModeratorSynthesis. If set, this moderator
    // turn is the post-round summary and its history entry is classified as 'synthesis'.
    const isSynthesisRound = pendingSynthesisRounds.delete(groupChatId);
    let chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
    if (!chat) {
        // Benign race: the group chat was deleted while a moderator process was still
        // running. The exit handler routes here on process exit; nothing left to do.
        logger_1.logger.info(`[GroupChat] Skipping moderator routing - chat ${groupChatId} no longer exists`, 'GroupChatRouter');
        return;
    }
    logger_1.logger.debug(`[GroupChat:Debug] Chat loaded: "${chat.name}"`);
    if (group_chat_storage_1.isDirectRoom(chat)) return;
    // Strip internal !autorun directives from the message before logging/display.
    // These are machine-to-machine commands; storing them in the chat log causes
    // the synthesis moderator to see them in history and potentially re-trigger them.
    const moderatorSessions = getSessionsCallback?.() ?? [];
    await backfillParticipantSourceIds(groupChatId, chat, moderatorSessions);
    chat = (await (0, group_chat_storage_1.loadGroupChat)(groupChatId)) ?? chat;
    if (signal?.aborted)
        return;
    const moderatorKnownNames = mentionableNames(chat.participants, moderatorSessions);
    const { autoRunDirectives, cleanedText: displayMessage } = extractAutoRunDirectives(message, moderatorKnownNames);
    // Only persist/emit the moderator message if it has visible content after stripping directives
    const shouldPersistModeratorMessage = displayMessage.trim().length > 0;
    // The moderator history entry is written at the end of this function, once we know
    // whether this turn delegated work to participants ('delegation'), was a synthesis
    // summary ('synthesis'), or was a plain final response ('response').
    // Extract ALL mentions from the message
    const allMentions = (0, group_chat_types_1.extractAllMentions)(message, moderatorKnownNames);
    logger_1.logger.debug(`[GroupChat:Debug] Extracted @mentions: ${allMentions.join(', ') || '(none)'}`);
    const knownParticipants = [...chat.participants];
    logger_1.logger.debug(`[GroupChat:Debug] Existing participants: ${knownParticipants.map((p) => p.name).join(', ') || '(none)'}`);
    // Check for mentions that aren't already participants but match available sessions
    if (processManager && getSessionsCallback) {
        const sessions = getSessionsCallback();
        logger_1.logger.debug(`[GroupChat:Debug] Available sessions for auto-add: ${sessions.map((s) => s.name).join(', ')}`);
        for (const mentionedName of allMentions) {
            // Resolve against existing participants AND available sessions together
            // so a weak participant match can't shadow a stronger session match.
            // Returns undefined when the mention is already a participant or
            // resolves ambiguously.
            const matchingSession = resolveSessionToAutoAdd(mentionedName, knownParticipants, sessions);
            if (matchingSession) {
                // Respect an explicit user removal: a moderator turn that was in
                // flight when the user removed this participant (or any later turn)
                // must not silently re-add them via an @mention (issue #1100). The
                // guard clears once the user re-adds the participant.
                if ((0, group_chat_agent_1.wasParticipantRecentlyRemoved)(groupChatId, matchingSession.name)) {
                    logger_1.logger.debug(`[GroupChatRouter] Skipping auto-add of @${matchingSession.name}: recently removed by user`);
                    continue;
                }
                try {
                    logger_1.logger.debug(`[GroupChatRouter] Auto-adding participant @${matchingSession.name} from moderator mention @${mentionedName} (session ${matchingSession.id})`);
                    knownParticipants.push(await addParticipantFromSession(groupChatId, matchingSession, processManager, agentDetector));
                }
                catch (error) {
                    if (isModeratorInactiveAutoAddRace(error, groupChatId)) {
                        logger_1.logger.warn(`Skipped auto-adding participant ${mentionedName}: moderator is no longer active`, LOG_CONTEXT, { groupChatId });
                        continue;
                    }
                    logger_1.logger.error(`Failed to auto-add participant ${mentionedName}`, LOG_CONTEXT, {
                        error,
                        groupChatId,
                    });
                    (0, sentry_1.captureException)(error, {
                        operation: 'groupChat:autoAddParticipant',
                        participantName: mentionedName,
                        groupChatId,
                    });
                    // Continue with other participants even if one fails
                }
            }
        }
    }
    // Now extract mentions that are actual participants (including newly added ones)
    // Reload chat to get updated participants list
    const updatedChat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
    if (signal?.aborted)
        return;
    if (!updatedChat) {
        logger_1.logger.debug(`[GroupChat:Debug] WARNING: Could not reload chat after participant updates`);
        return;
    }
    const mentions = extractMentions(message, updatedChat.participants, moderatorSessions);
    logger_1.logger.debug(`[GroupChat:Debug] Valid participant mentions found: ${mentions.join(', ') || '(none)'}`);
    const pendingExplicitHandoff = pendingExplicitParticipantHandoffs.get(groupChatId);
    // `extractMentions` has already resolved these names against the live participant
    // list. When the user explicitly addressed participants, require the full set:
    // accepting a partial match would silently drop the omitted participant while
    // clearing the pending validation state.
    const hasExecutableHandoff = pendingExplicitHandoff
        ? pendingExplicitHandoff.participantNames.every((name) => mentions.includes(name))
        : mentions.length > 0;
    if (pendingExplicitHandoff && !hasExecutableHandoff) {
        const participantMentionNames = pendingExplicitHandoff.participantNames.map((name) => (0, group_chat_types_1.getMentionNameForContext)(name, updatedChat.participants.map((participant) => participant.name)));
        if (!pendingExplicitHandoff.retryAttempted && processManager && agentDetector) {
            pendingExplicitHandoff.retryAttempted = true;
            logger_1.logger.warn('Moderator omitted one or more explicitly addressed participants; retrying once', LOG_CONTEXT, {
                groupChatId,
                participantNames: pendingExplicitHandoff.participantNames,
            });
            try {
                await routeUserMessage(groupChatId, pendingExplicitHandoff.message, processManager, agentDetector, pendingExplicitHandoff.readOnly, undefined, {
                    previousResponse: displayMessage || message,
                    participantNames: pendingExplicitHandoff.participantNames,
                    savedImageFilenames: pendingExplicitHandoff.savedImageFilenames,
                }, undefined, pendingExplicitHandoff.permissionMode, pendingExplicitHandoff.messageId);
                return;
            }
            catch (error) {
                logger_1.logger.error('Failed to spawn moderator routing retry', LOG_CONTEXT, {
                    error,
                    groupChatId,
                });
                (0, sentry_1.captureException)(error, {
                    operation: 'groupChat:spawnModeratorRoutingRetry',
                    groupChatId,
                });
            }
        }
        pendingExplicitParticipantHandoffs.delete(groupChatId);
        const names = participantMentionNames.map((name) => `@${name}`).join(', ');
        const errorMessage = pendingExplicitHandoff.retryAttempted
            ? `⚠️ The moderator still did not produce an executable handoff for ${names} after one retry. No participant processes were started.`
            : `⚠️ The moderator did not produce an executable handoff for ${names}. No participant processes were started.`;
        await announceToChat(groupChatId, updatedChat.logPath, errorMessage);
        await recordGroupChatHistory(groupChatId, {
            timestamp: Date.now(),
            summary: 'Moderator failed to route explicitly addressed participants.',
            participantName: 'Moderator',
            participantColor: '#808080',
            type: 'error',
            fullResponse: displayMessage || message,
        });
        settleGroupChatToIdle(groupChatId);
        return;
    }
    if (hasExecutableHandoff) {
        pendingExplicitParticipantHandoffs.delete(groupChatId);
    }
    if (shouldPersistModeratorMessage) {
        // Persist only after validating an explicitly requested handoff. A prose-only
        // acknowledgement is retried or rejected instead of appearing as a final answer.
        const badgeMessageId = require('node:crypto').randomUUID();
        const savedAt = await (0, group_chat_log_1.appendToLog)(chat.logPath, 'moderator', displayMessage, false, undefined, {messageId:badgeMessageId}, groupChatId);
        if (signal?.aborted)
            return;
        logger_1.logger.debug(`[GroupChat:Debug] Message appended to log`);
        const moderatorMessage = {
            messageId: badgeMessageId,
            timestamp: savedAt,
            from: 'moderator',
            content: displayMessage,
        };
        require('../taskbar-unread/service').moderator(groupChatId, moderatorMessage);
        groupChat_1.groupChatEmitters.emitMessage?.(groupChatId, moderatorMessage);
        logger_1.logger.debug(`[GroupChat:Debug] Emitted moderator message to renderer`);
        if (getSessionsCallback) {
            await warnAboutUnmatchedMentions(groupChatId, chat.logPath, displayMessage, mentionableNames(updatedChat.participants, getSessionsCallback()), 'moderator');
        }
    }
    // Track participants that will need to respond for synthesis round
    if (signal?.aborted)
        return;
    const participantsToRespond = new Set();
    const autoRunParticipantNames = new Set();
    // Agents whose handoff is parked until they finish what they are doing.
    // Reported once after the delegation loops below.
    const busyQueuedParticipants = [];
    // Use the !autorun directives already extracted above (same `message` input)
    if (autoRunDirectives.length > 0) {
        logger_1.logger.debug(`[GroupChat:Debug] Found !autorun directives for: ${autoRunDirectives.map((d) => (d.filename ? `${d.participantName}:${d.filename}` : d.participantName)).join(', ')}`);
    }
    // Trigger Auto Run for participants via the renderer's batch processor
    // This delegates to the renderer so the full useBatchProcessor pipeline runs:
    // progress indicators, multi-document sequencing, task checking, achievements, etc.
    if (autoRunDirectives.length > 0) {
        logger_1.logger.debug(`[GroupChat:Debug] ========== TRIGGERING AUTORUN VIA RENDERER ==========`);
        const sessions = getSessionsCallback?.() || [];
        // Hands one Auto Run to the renderer's batch processor. Returns whether it
        // actually started, so a delegation parked behind a busy agent can replay
        // it later and still be closed out if it turns out to be unrunnable.
        const startAutoRunFor = (participant, matchingSession, targetFilename) => {
            if (readOnly) {
                reportLaunchWarning(groupChatId, `本轮群聊为只读，无法为 @${participant.name} 启动 Auto Run。`, getRoomTurnId(groupChatId));
                return false;
            }
            if (!matchingSession?.autoRunFolderPath) {
                console.warn(`[GroupChat:Debug] No autoRunFolderPath configured for ${participant.name} - skipping`);
                const content = `⚠️ No Auto Run folder configured for @${participant.name}. Open the agent in Maestro, go to the Auto Run tab, and configure a folder first.`;
                postRouterNotice(groupChatId, {
                    kind: 'autorun-unavailable',
                    turnId: getRoomTurnId(groupChatId),
                    messageId: noticeKey('autorun-unavailable', getRoomTurnId(groupChatId), content),
                    terminal: false,
                    content,
                });
                return false;
            }
            // Emit event to renderer - the renderer will call startBatchRun via useBatchProcessor.
            // When the batch completes, the renderer calls groupChat:reportAutoRunComplete which
            // invokes routeAgentResponse to trigger the synthesis round.
            groupChat_1.groupChatEmitters.emitParticipantState?.(groupChatId, participant.name, 'working');
            // Register in the global pending map BEFORE emitting the trigger event to the renderer.
            // The renderer's batch processor could complete and call reportAutoRunComplete
            // before the post-loop registration - this prevents that race.
            trackPendingParticipant(groupChatId, participantsToRespond, participant.name);
            setParticipantResponseTimeout(groupChatId, participant.name, processManager ?? undefined, agentDetector ?? undefined);
            // Track as autorun so timeout path only emits batch-complete for autorun participants
            if (!autoRunParticipantTracker.has(groupChatId)) {
                autoRunParticipantTracker.set(groupChatId, new Set());
            }
            autoRunParticipantTracker.get(groupChatId).add(participant.name);
            // Emit 'agent-working' on first participant so UI indicators activate immediately
            if (participantsToRespond.size === 1) {
                groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'agent-working');
                logger_1.logger.debug(`[GroupChat:Debug] Emitted state change: agent-working`);
            }
            // Now emit the trigger - renderer will start the batch run
            groupChat_1.groupChatEmitters.emitAutoRunTriggered?.(groupChatId, participant.name, targetFilename, turnMode);
            logger_1.logger.debug(`[GroupChat:Debug] Emitted autoRunTriggered for @${participant.name}${targetFilename ? `:${targetFilename}` : ''} in chat ${groupChatId}`);
            return true;
        };
        for (const directive of autoRunDirectives) {
            const { participantName: autoRunName, filename: targetFilename } = directive;
            const participant = findParticipantForMention(autoRunName, updatedChat.participants, sessions);
            if (!participant) {
                console.warn(`[GroupChat:Debug] Autorun participant ${autoRunName} not found in chat - skipping`);
                const content = `⚠️ Could not find participant @${autoRunName} for !autorun. Make sure the agent is added to the group chat.`;
                postRouterNotice(groupChatId, {
                    kind: 'autorun-unavailable',
                    turnId: getRoomTurnId(groupChatId),
                    messageId: noticeKey('autorun-unavailable', getRoomTurnId(groupChatId), content),
                    terminal: false,
                    content,
                });
                continue;
            }
            // Multiple aliases can resolve to the same canonical participant
            // (e.g. "@CIA-Agent-Super-Cool" and "@CIA-Agent-(Super-Cool)").
            // extractAutoRunDirectives only dedupes raw aliases, so guard here to
            // avoid emitting duplicate autoRunTriggered events for one agent. The set
            // is also what keeps an !autorun target from being spawned a second time
            // as an ordinary @mention below.
            if (autoRunParticipantNames.has(participant.name)) {
                continue;
            }
            autoRunParticipantNames.add(participant.name);
            const matchingSession = (0, group_chat_types_1.findParticipantSourceAgent)(participant, sessions);
            // An Auto Run batch runs INSIDE the user's agent, so a busy agent is an
            // even harder conflict here than a participant spawn is. Hold the batch
            // until that agent is done rather than dropping it.
            if (isDelegationBlockedByBusyAgent(updatedChat, matchingSession)) {
                logger_1.logger.info(`Queuing !autorun for busy agent @${participant.name}`, LOG_CONTEXT, {
                    groupChatId,
                });
                busyQueuedParticipants.push(participant.name);
                queueDelegationUntilAgentIsFree({
                    groupChatId,
                    logPath: updatedChat.logPath,
                    participantName: participant.name,
                    sessionId: matchingSession?.id,
                    participantsToRespond,
                    processManager,
                    agentDetector,
                    deliver: async (freedSession) => startAutoRunFor(participant, freedSession ?? matchingSession, targetFilename),
                });
                continue;
            }
            startAutoRunFor(participant, matchingSession, targetFilename);
        }
        logger_1.logger.debug(`[GroupChat:Debug] =================================================`);
    }
    const mentionsToSpawn = mentions.filter((name) => !autoRunParticipantNames.has(name));
    await dispatchRoomMembers({groupChatId, updatedChat, mentionsToSpawn, message, processManager, agentDetector, turnMode, signal, participantsToRespond, busyQueuedParticipants});
    // Tell the chat about anything that is waiting on a busy agent. Done before
    // the lifecycle cleanup below so the note lands in the log ahead of the turn
    // settling, whether or not any other participant was engaged.
    await reportQueuedForBusyAgents(groupChatId, updatedChat.logPath, busyQueuedParticipants);
    if (signal?.aborted)
        return;
    // If no actionable participant work was started (all directives invalid/skipped, no mentions),
    // clean up lifecycle state so power blocks don't leak.
    if (participantsToRespond.size === 0) {
        logger_1.logger.debug(`[GroupChat:Debug] No actionable participant work started - moderator response is final`);
        // Unknown @tokens should be treated as plain text, not as a system error.
        // Only emit a system warning here when explicit !autorun directives were present
        // but none could be activated.
        // A busy-agent skip already explained itself above; adding this vague retry
        // notice on top of it reads as a second, unrelated failure.
        if (autoRunDirectives.length > 0 &&
            mentions.length === 0 &&
            busyQueuedParticipants.length === 0) {
            const content = '⚠️ The moderator included !autorun directives but none could be activated. You may need to send another message to retry.';
            postRouterNotice(groupChatId, {
                kind: 'autorun-unavailable',
                turnId: getRoomTurnId(groupChatId),
                messageId: noticeKey('autorun-unavailable', getRoomTurnId(groupChatId), content),
                terminal: false,
                content,
            });
        }
        groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'idle');
        logger_1.logger.debug(`[GroupChat:Debug] Emitted state change: idle`);
        power_manager_1.powerManager.removeBlockReason(`groupchat:${groupChatId}`);
    }
    // Add history entry for the moderator turn now that delegation is known.
    // - synthesis round  -> 'synthesis'
    // - forwarded work to participant(s) -> 'delegation'
    // - otherwise (plain/final response) -> 'response'
    if (shouldPersistModeratorMessage) {
        const moderatorEntryType = isSynthesisRound
            ? 'synthesis'
            : participantsToRespond.size > 0
                ? 'delegation'
                : 'response';
        await recordGroupChatHistory(groupChatId, {
            timestamp: Date.now(),
            summary: (0, group_chat_storage_1.extractFirstSentence)(displayMessage),
            participantName: 'Moderator',
            participantColor: '#808080', // Gray for moderator
            type: moderatorEntryType,
            fullResponse: displayMessage,
        });
    }
    // Log final pending state (registration now happens incrementally per-participant above)
    if (participantsToRespond.size > 0) {
        logger_1.logger.debug(`[GroupChat:Debug] Waiting for ${participantsToRespond.size} participant(s) to respond: ${[...participantsToRespond].join(', ')}`);
    }
    logger_1.logger.debug(`[GroupChat:Debug] ===================================================`);
}
/**
 * Routes an agent's response back to the moderator.
 *
 * - Logs the message as coming from the participant
 * - Notifies the moderator of the response
 *
 * @param groupChatId - The ID of the group chat
 * @param participantName - The name of the responding participant
 * @param message - The message from the participant
 * @param processManager - The process manager (optional)
 */
async function routeAgentResponse(groupChatId, participantName, message, _processManager, statsSource) {
    logger_1.logger.debug(`[GroupChat:Debug] ========== ROUTE AGENT RESPONSE ==========`);
    logger_1.logger.debug(`[GroupChat:Debug] Group Chat ID: ${groupChatId}`);
    logger_1.logger.debug(`[GroupChat:Debug] Participant: ${participantName}`);
    logger_1.logger.debug(`[GroupChat:Debug] Message length: ${message.length}`);
    logger_1.logger.debug(`[GroupChat:Debug] Message preview: "${message.substring(0, 200)}${message.length > 200 ? '...' : ''}"`);
    const chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
    if (!chat) {
        logger_1.logger.debug(`[GroupChat:Debug] ERROR: Group chat not found!`);
        throw new Error(`Group chat not found: ${groupChatId}`);
    }
    // Verify participant exists
    const participant = chat.participants.find((p) => p.name === participantName);
    if (!participant) {
        logger_1.logger.debug(`[GroupChat:Debug] ERROR: Participant '${participantName}' not found!`);
        throw new Error(`Participant '${participantName}' not found in group chat`);
    }
    logger_1.logger.debug(`[GroupChat:Debug] Participant verified: ${participantName} (agent: ${participant.agentId})`);
    // Log the message as coming from the participant
    const invitation = makeDirectInvitation(chat, participant, message);
    const timestamp = await (0, group_chat_log_1.appendToLog)(chat.logPath, participantName, message, false, undefined, invitation, groupChatId);
    logger_1.logger.debug(`[GroupChat:Debug] Message appended to log`);
    // Emit message event to renderer so it shows immediately
    const agentMessage = {
        timestamp, ...invitation,
        from: participantName,
        content: message,
    };
    groupChat_1.groupChatEmitters.emitMessage?.(groupChatId, agentMessage);
    // Extract summary from first sentence (agents are prompted to start with a summary sentence)
    const summary = (0, group_chat_storage_1.extractFirstSentence)(message);
    // Update participant stats
    const currentParticipant = participant;
    const newMessageCount = (currentParticipant.messageCount || 0) + 1;
    try {
        await (0, group_chat_storage_1.updateParticipant)(groupChatId, participantName, {
            lastActivity: Date.now(),
            lastSummary: summary,
            messageCount: newMessageCount,
        });
        // Emit participants changed so UI updates
        const updatedChat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
        if (updatedChat) {
            groupChat_1.groupChatEmitters.emitParticipantsChanged?.(groupChatId, updatedChat.participants);
        }
    }
    catch (error) {
        logger_1.logger.error(`Failed to update participant stats for ${participantName}`, LOG_CONTEXT, {
            error,
            groupChatId,
        });
        (0, sentry_1.captureException)(error, {
            operation: 'groupChat:updateParticipantStats',
            participantName,
            groupChatId,
        });
        // Don't throw - stats update failure shouldn't break the message flow
    }
    // Add history entry for this response
    await recordGroupChatHistory(groupChatId, {
        timestamp: Date.now(),
        summary,
        participantName,
        participantColor: participant.color || '#808080', // Default gray if no color assigned
        type: 'response',
        fullResponse: message,
        ...(statsSource ? { statsSource } : {}),
    });
    // Note: The moderator runs in batch mode (one-shot per message), so we can't write to it.
    // Instead, we track pending responses and spawn a synthesis round after all participants respond.
    // The synthesis is triggered from index.ts when the last pending participant exits.
}
/**
 * Spawns a moderator synthesis round to summarize participant responses.
 * Called from index.ts when the last pending participant has responded.
 *
 * @param groupChatId - The ID of the group chat
 * @param processManager - The process manager for spawning
 * @param agentDetector - The agent detector for resolving agent commands
 */
async function spawnModeratorSynthesis(groupChatId, processManager, agentDetector) {
    const signal = (0, group_chat_moderator_1.getModeratorSignal)(groupChatId);
    logger_1.logger.debug(`[GroupChat:Debug] ========== SPAWN MODERATOR SYNTHESIS ==========`);
    logger_1.logger.debug(`[GroupChat:Debug] Group Chat ID: ${groupChatId}`);
    if (group_chat_moderator_1.isDirectRoomActive(groupChatId)) { settleGroupChatToIdle(groupChatId); return; }
    const chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
    if (signal?.aborted)
        return;
    if (!chat) {
        logger_1.logger.error(`Cannot spawn synthesis - chat not found: ${groupChatId}`, LOG_CONTEXT);
        // Reset UI state and remove power block on early return
        groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'idle');
        power_manager_1.powerManager.removeBlockReason(`groupchat:${groupChatId}`);
        return;
    }
    logger_1.logger.debug(`[GroupChat:Debug] Chat loaded: "${chat.name}"`);
    if (!(0, group_chat_moderator_1.isModeratorActive)(groupChatId)) {
        logger_1.logger.error(`Cannot spawn synthesis - moderator not active for: ${groupChatId}`, LOG_CONTEXT);
        // Reset UI state and remove power block on early return
        groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'idle');
        power_manager_1.powerManager.removeBlockReason(`groupchat:${groupChatId}`);
        return;
    }
    const sessionIdPrefix = (0, group_chat_moderator_1.getModeratorSessionId)(groupChatId);
    logger_1.logger.debug(`[GroupChat:Debug] Session ID prefix: ${sessionIdPrefix}`);
    if (!sessionIdPrefix) {
        logger_1.logger.error(`Cannot spawn synthesis - no moderator session ID for: ${groupChatId}`, LOG_CONTEXT);
        // Reset UI state and remove power block on early return
        groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'idle');
        power_manager_1.powerManager.removeBlockReason(`groupchat:${groupChatId}`);
        return;
    }
    // Resolve the agent configuration
    const agent = await agentDetector.getAgent(chat.moderatorAgentId);
    logger_1.logger.debug(`[GroupChat:Debug] Agent resolved: ${agent?.command || 'null'}, available: ${agent?.available ?? false}`);
    if (!agent || !agent.available) {
        logger_1.logger.error(`Agent '${chat.moderatorAgentId}' is not available for synthesis`, LOG_CONTEXT);
        // Reset UI state and remove power block on early return
        groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'idle');
        power_manager_1.powerManager.removeBlockReason(`groupchat:${groupChatId}`);
        return;
    }
    // Use custom path from moderator config if set
    const command = chat.moderatorConfig?.customPath || agent.path || agent.command;
    logger_1.logger.debug(`[GroupChat:Debug] Command: ${command}`);
    // Build the synthesis prompt with recent chat history
    const chatHistory = await (0, group_chat_log_1.readLog)(chat.logPath);
    logger_1.logger.debug(`[GroupChat:Debug] Chat history entries for synthesis: ${chatHistory.length}`);
    const historyContext = chat.contextCheckpoint ? require("./context-compaction").history(chat.contextCheckpoint, chatHistory) : sanitizeRoomHistoryForPrompt(chatHistory)
        .slice(-30)
        .map((m) => `[${m.from}]: ${m.content}`)
        .join('\n');
    // Build participant context for potential follow-up @mentions
    // Use normalized names (spaces → hyphens) so moderator can @mention them properly
    const participantNamesForMentions = chat.participants.map((p) => p.name);
    const participantContext = chat.participants.length > 0
        ? chat.participants
            .map((p) => {
            return `- @${(0, group_chat_types_1.getMentionNameForContext)(p.name, participantNamesForMentions)} (${p.agentId} session)`;
        })
            .join('\n')
        : '(No agents currently in this group chat)';
    // Get moderator settings for prompt customization
    const synthModeratorSettings = getModeratorSettingsCallback?.() ?? {
        conductorProfile: '',
    };
    const synthBasePrompt = scope => roomScopeTemplate((0, group_chat_moderator_1.getModeratorSystemPrompt)(), scope, { CONDUCTOR_PROFILE: synthModeratorSettings.conductorProfile || '(No conductor profile set)' });
    const moderatorCwd = groupWorkingDirectory(chat, chat.moderatorConfig);
    const effectiveMode = await currentTurnMode(groupChatId, undefined, chatHistory);
    const synthesisPrompt = scope => `${synthBasePrompt(scope)}

${(0, group_chat_moderator_1.getModeratorSynthesisPrompt)()}

## Current Participants (you can @mention these for follow-up):
${participantContext}

${MODERATOR_ROUTING_PROTOCOL}

## Recent Chat History (including participant responses):
${historyContext}

## Your Task:
Review the agent responses above. Either:
1. Synthesize into a final answer for the user (NO @mentions, NO !autorun) if the question is fully answered
2. @mention specific agents for follow-up if you need more information

**IMPORTANT: Do NOT include any !autorun directives in this synthesis response.**

## Execution Mode
${moderatorExecutionNote(effectiveMode)}`;
    const agentConfigValues = getAgentConfigCallback?.(chat.moderatorAgentId) || {};
    // Spawn the synthesis process
    if (signal?.aborted)
        return;
    const sessionId = (0, group_chat_moderator_1.startModeratorBatch)(groupChatId);
    try {
        logger_1.logger.debug(`[GroupChat:Debug] Spawning synthesis moderator process...`);
        // Emit state change to show moderator is thinking (synthesizing)
        groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'moderator-thinking');
        logger_1.logger.debug(`[GroupChat:Debug] Emitted state change: moderator-thinking`);
        // Start moderator timeout to prevent indefinite hanging
        setModeratorResponseTimeout(groupChatId, processManager, sessionId);
        // Mark this turn so routeModeratorResponse classifies its history entry as
        // 'synthesis'. Cleared in the catch below if the spawn never gets off the ground.
        pendingSynthesisRounds.add(groupChatId);
        const spawnResult = await spawnRoomAgent(groupChatId, chat.moderatorConfig, chat.moderatorConfig, {
            grantSessionId: grantSessionForRoom(groupChatId),
            signal,
            sessionId,
            agentId: chat.moderatorAgentId,
            agent,
            command,
            cwd: moderatorCwd,
            buildPrompt: synthesisPrompt, freshContext: Boolean(chat.contextCheckpoint),
            agentConfigValues,
            sshRemoteConfig: chat.moderatorConfig?.sshRemoteConfig,
            tokenMode: (0, claudeTokenMode_1.getClaudeTokenMode)(chat.moderatorConfig, {
                sshEnabled: !!chat.moderatorConfig?.sshRemoteConfig?.enabled,
            }),
            maestroPPath: chat.moderatorConfig?.maestroPPath,
            sshStore,
            processManager,
            permissionMode: effectiveMode,
            workspacePath: chat.workspacePath,
            debugLabel: 'synthesis moderator',
            // Match maestro-p's idle budget to the moderator supervising timeout
            // so a still-working synthesis turn isn't killed at maestro-p's 300s default.
            maxWaitSeconds: Math.ceil(MODERATOR_RESPONSE_TIMEOUT_MS / 1000),
        });
        logger_1.logger.debug(`[GroupChat:Debug] Synthesis spawn result: ${JSON.stringify(spawnResult)}`);
        logger_1.logger.debug(`[GroupChat:Debug] Synthesis moderator process spawned successfully`);
        logger_1.logger.debug(`[GroupChat:Debug] promptArgs: ${agent.promptArgs ? 'defined' : 'undefined'}`);
        logger_1.logger.debug(`[GroupChat:Debug] noPromptSeparator: ${agent.noPromptSeparator ?? false}`);
        logger_1.logger.debug(`[GroupChat:Debug] ================================================`);
    }
    catch (error) {
        if (!(0, group_chat_moderator_1.finishModeratorBatch)(groupChatId, sessionId))
            return;
        clearModeratorResponseTimeout(groupChatId);
        logger_1.logger.error(`Failed to spawn moderator synthesis for ${groupChatId}`, LOG_CONTEXT, { error });
        (0, sentry_1.captureException)(error, { operation: 'groupChat:spawnSynthesis', groupChatId });
        // Spawn failed before producing output, so no synthesis turn will route back -
        // drop the flag so the next moderator turn isn't mis-tagged as synthesis.
        pendingSynthesisRounds.delete(groupChatId);
        const summary = '主持人未能启动汇总进程：' + (error instanceof Error ? error.message : String(error));
        await postRoomNotice(groupChatId, {
            kind: 'synthesis-failed',
            turnId: sessionId,
            terminal: true,
            content: '❌ 主持人汇总本轮没有启动：' + (error instanceof Error ? error.message : String(error)) +
                '。参与者的回复已保留，可以再发一条消息继续。',
        }, { emitMessage: emitRoomMessage }).catch(() => { });
        await recordGroupChatHistory(groupChatId, {
            timestamp: Date.now(),
            summary,
            participantName: 'Moderator',
            participantColor: '#808080',
            type: 'error',
        });
        groupChat_1.groupChatEmitters.emitStateChange?.(groupChatId, 'idle');
        // Remove power block reason on synthesis error since we're going idle
        power_manager_1.powerManager.removeBlockReason(`groupchat:${groupChatId}`);
    }
}
/**
 * Re-spawn a participant with session recovery context.
 *
 * This is called when a participant's session was not found (deleted out of band).
 * It builds rich context including the agent's prior statements and re-spawns
 * the participant to continue the conversation.
 *
 * @param groupChatId - The group chat ID
 * @param participantName - The participant who needs recovery
 * @param processManager - The process manager for spawning
 * @param agentDetector - The agent detector for agent configuration
 */
async function respawnParticipantWithRecovery(groupChatId, participantName, processManager, agentDetector) {
    const signal = (0, group_chat_moderator_1.getModeratorSignal)(groupChatId);
    logger_1.logger.debug(`[GroupChat:Debug] ========== RESPAWN WITH RECOVERY ==========`);
    logger_1.logger.debug(`[GroupChat:Debug] Group Chat: ${groupChatId}`);
    logger_1.logger.debug(`[GroupChat:Debug] Participant: ${participantName}`);
    // Import buildRecoveryContext here to avoid circular dependencies
    const { buildRecoveryContext } = await Promise.resolve().then(() => __importStar(require('./session-recovery')));
    // Load the chat and find the participant
    const chat = await (0, group_chat_storage_1.loadGroupChat)(groupChatId);
    if (!chat) {
        throw new Error(`Group chat not found: ${groupChatId}`);
    }
    const participant = chat.participants.find((p) => p.name === participantName);
    if (!participant) {
        throw new Error(`Participant not found: ${participantName}`);
    }
    const sessions = getSessionsCallback?.() || [];
    const matchingSession = (0, group_chat_types_1.findParticipantSourceAgent)(participant, sessions);
    // Get the agent configuration
    const agent = await agentDetector.getAgent(participant.agentId);
    if (!agent || !agent.available) {
        throw new Error(`Agent not available: ${participant.agentId}`);
    }
    // Build recovery context with the agent's prior statements
    const recoveryContext = chat.contextCheckpoint ? "Continue from the shared room summary and current messages below." : await buildRecoveryContext(groupChatId, participantName, 30);
    logger_1.logger.debug(`[GroupChat:Debug] Recovery context length: ${recoveryContext.length}`);
    // Get the read-only state
    const permissionMode = await currentTurnMode(groupChatId);
    const readOnly = permissionMode === 'readonly';
    // Get chat history for additional context
    const chatHistory = await (0, group_chat_log_1.readLog)(chat.logPath);
    const historyContext = chat.contextCheckpoint ? require("./context-compaction").history(chat.contextCheckpoint, chatHistory) : sanitizeRoomHistoryForPrompt(chatHistory)
        .slice(-15)
        .map((m) => `[${m.from}]: ${m.content.substring(0, 500)}${m.content.length > 500 ? '...' : ''}`)
        .join('\n');
    const cwd = groupWorkingDirectory(chat, matchingSession);
    // Build the prompt with recovery context
    const readOnlyNote = readOnly
        ? '\n\n**READ-ONLY MODE:** Do not make any file changes. Only analyze, review, or provide information.'
        : '';
    const readOnlyLabel = readOnly ? ' (READ-ONLY MODE)' : '';
    const readOnlyInstruction = readOnly
        ? ' Remember: READ-ONLY mode is active, do not modify any files.'
        : ' If you need to perform any actions, do so and report your findings.';
    const groupChatFolder = '(Maestro-managed chat records; access is subject to the host policy)';
    // Build the recovery prompt - includes standard prompt plus recovery context
    const basePrompt = scope => group_chat_storage_1.isDirectRoom(chat) ? directPrompt(scope, participantName, chat.name, historyContext, '请依据恢复的上下文继续处理本轮用户消息。', readOnlyNote) : roomScopeTemplate((0, prompt_manager_1.getPrompt)('group-chat-participant-request'), scope, {
        PARTICIPANT_NAME: participantName, GROUP_CHAT_NAME: chat.name, READ_ONLY_NOTE: readOnlyNote,
        GROUP_CHAT_FOLDER: groupChatFolder, HISTORY_CONTEXT: historyContext, READ_ONLY_LABEL: readOnlyLabel,
        MESSAGE: 'Please continue from where you left off based on the recovery context below.', READ_ONLY_INSTRUCTION: readOnlyInstruction,
    });
    // Prepend recovery context
    const fullPrompt = scope => `${recoveryContext}\n\n${basePrompt(scope)}`;
    // Create a unique session ID for this recovery spawn
    const sessionId = `group-chat-${groupChatId}-participant-${participantName}-recovery-${Date.now()}`;
    logger_1.logger.debug(`[GroupChat:Debug] Recovery session ID: ${sessionId}`);
    // Build args - note: no agentSessionId since we're starting fresh
    const agentConfigValues = getAgentConfigCallback?.(participant.agentId) || {};
    // Emit participant state change to show this participant is working
    groupChat_1.groupChatEmitters.emitParticipantState?.(groupChatId, participantName, 'working');
    // Spawn the recovery process - with SSH wrapping if configured
    const recoveryCommand = await participantBinary(agent, matchingSession);
    logger_1.logger.debug(`[GroupChat:Debug] Recovery spawn command: ${recoveryCommand}`);
    const spawnResult = await spawnRoomAgent(groupChatId, participant, matchingSession, {
        grantSessionId: grantSessionForRoom(groupChatId, participant),
        signal,
        sessionId,
        agentId: participant.agentId,
        agent,
        command: recoveryCommand,
        cwd,
        buildPrompt: fullPrompt, freshContext: Boolean(chat.contextCheckpoint),
        agentConfigValues,
        sshRemoteConfig: matchingSession?.sshRemoteConfig,
        tokenMode: (0, claudeTokenMode_1.getClaudeTokenMode)(matchingSession, {
            sshEnabled: !!matchingSession?.sshRemoteConfig?.enabled,
        }),
        maestroPPath: matchingSession?.maestroPPath,
        sshStore,
        processManager,
        permissionMode,
        readOnlyMode: readOnly,
        workspacePath: chat.workspacePath,
        debugLabel: `recovery of ${participantName}`,
        // A participant runs in its own agent's cwd (the home-dir fallback is not),
        // so a TUI participant may accept claude's folder-trust prompt there (#1872).
        acceptWorkspaceTrust: (0, claudeSpawnCore_1.isAgentOwnWorkingDirectory)(cwd, matchingSession),
        // Match maestro-p's idle budget to the participant supervising timeout
        // so a still-working recovery turn isn't killed at maestro-p's 300s default.
        maxWaitSeconds: Math.ceil(PARTICIPANT_RESPONSE_TIMEOUT_MS / 1000),
    });
    logger_1.logger.debug(`[GroupChat:Debug] Recovery spawn result: ${JSON.stringify(spawnResult)}`);
    logger_1.logger.debug(`[GroupChat:Debug] promptArgs: ${agent.promptArgs ? 'defined' : 'undefined'}`);
    (0, group_chat_agent_1.setActiveParticipantSession)(groupChatId, participantName, sessionId);
    logger_1.logger.debug(`[GroupChat:Debug] =============================================`);
}
