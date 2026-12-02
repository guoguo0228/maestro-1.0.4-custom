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
exports.handleProcessSpawn = handleProcessSpawn;
const electron_1 = require("electron");
const os = __importStar(require("os"));
const fsp = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const path_prober_1 = require("../../../agents/path-prober");
const cue_cli_executor_1 = require("../../../cue/cue-cli-executor");
const plugin_manager_singleton_1 = require("../../../plugins/plugin-manager-singleton");
const mcp_agent_config_1 = require("../../../../shared/plugins/mcp-agent-config");
const logger_1 = require("../../../utils/logger");
const platformDetection_1 = require("../../../../shared/platformDetection");
const embeddedSystemPrompt_1 = require("../../../../shared/embeddedSystemPrompt");
const agentDelegation_1 = require("../../../../shared/agentDelegation");
const webLogin_1 = require("../../../../shared/webLogin");
const acting_user_1 = require("../../../web-server/auth/acting-user");
const turn_attribution_1 = require("../../../web-server/auth/turn-attribution");
const constants_1 = require("../../../constants");
const sentry_1 = require("../../../utils/sentry");
const safe_send_1 = require("../../../utils/safe-send");
const agent_args_1 = require("../../../utils/agent-args");
const ipcHandler_1 = require("../../../utils/ipcHandler");
const prompt_manager_1 = require("../../../prompt-manager");
const shellEscape_1 = require("../../../process-manager/utils/shellEscape");
const envBuilder_1 = require("../../../process-manager/utils/envBuilder");
const synopsisWriterGate_1 = require("../../../process-manager/utils/synopsisWriterGate");
const claude_slash_command_probe_1 = require("../../../agents/claude-slash-command-probe");
const pathUtils_1 = require("../../../../shared/pathUtils");
const ssh_remote_resolver_1 = require("../../../utils/ssh-remote-resolver");
const ssh_spawn_wrapper_1 = require("../../../utils/ssh-spawn-wrapper");
const power_manager_1 = require("../../../power-manager");
const defaults_1 = require("../../../stores/defaults");
const claude_transcript_sanitize_1 = require("./claude-transcript-sanitize");
const resolve_claude_spawn_context_1 = require("./resolve-claude-spawn-context");
const apply_local_interactive_spawn_1 = require("./apply-local-interactive-spawn");
const persist_claude_interactive_mode_1 = require("./persist-claude-interactive-mode");
const wrap_spawn_for_ssh_1 = require("./wrap-spawn-for-ssh");
const permission_relay_1 = require("../../../permission-relay");
const security = require("../../../security");
const { projectLocalLaunchScope, assertLocalScopeCurrent, nativeModeDenial, requestsVerifiedExecutor, authorizeLocalManagedLaunch, requestedLaunchProtection } = require("../../../security/local-managed-launch");
const { applyLaunchScopeToPrompt } = require("../../../../shared/additionalDirectories");
const omp_model_catalog_1 = require("../../../agents/omp-model-catalog");
const LOG_CONTEXT = '[ProcessManager]';
const managedAgents = new Set(['codex', 'deepseek-harness', 'antigravity', 'claude-code']);

function reportSecurityNotice(deps, sessionId, message) {
    logger_1.logger.warn(message, LOG_CONTEXT, { sessionId });
    const text = '\r\n[Maestro] ' + message + '\r\n';
    if (deps.safeSend) deps.safeSend('process:data', sessionId, text);
    else {
        const win = deps.getMainWindow?.();
        if ((0, safe_send_1.isWebContentsAvailable)(win)) win.webContents.send('process:data', sessionId, text);
    }
}

function rejectSecuritySpawn(deps, sessionId, reason, gate) {
    reportSecurityNotice(deps, sessionId, reason);
    return { success: false, pid: 0, error: reason, ...(gate?.code ? { code: gate.code } : {}),
        ...(gate?.reconfirmationTarget ? { reconfirmationTarget: gate.reconfirmationTarget } : {}) };
}

function hasGuardianEnv(env) {
    return Object.entries(env ?? {}).some(([key, value]) =>
        key.toUpperCase() === 'MAESTRO_SECURITY_GUARDIAN' && String(value) === '1');
}

async function confirmDesktopBoundary(boundary, getMainWindow) {
    const win = getMainWindow?.();
    if (!win || win.isDestroyed()) return false;
    const result = await electron_1.dialog.showMessageBox(win, {
        type: 'warning', buttons: ['取消', '允许本次启动'], defaultId: 0, cancelId: 0,
        title: '确认智能体工作目录', message: '允许智能体在此目录中以可写模式启动？',
        detail: boundary.resolvedCwd + '\n' + boundary.reason,
    });
    return result.response === 1;
}
/**
 * Orchestrate a full agent/terminal spawn: resolve Claude mode, build args,
 * apply config overrides, wrap SSH, and delegate to ProcessManager.spawn().
 */
async function handleProcessSpawn(config, deps, replayContext) {
    const { getProcessManager, getAgentDetector, agentConfigsStore, settingsStore, getMainWindow, safeSend, } = deps;
    if (security.isGuardianContext(config) || [process.env, config.env, config.customEnvVars,
        config.sessionCustomEnvVars, config.shellEnvVars].some(hasGuardianEnv)) {
        return rejectSecuritySpawn(deps, config.sessionId, 'Guardian 审核进程不能递归启动智能体。');
    }
    const processManager = (0, ipcHandler_1.requireProcessManager)(getProcessManager);
    const agentDetector = (0, ipcHandler_1.requireDependency)(getAgentDetector, 'Agent detector');
    // Get agent definition to access config options and argument builders
    const agent = await agentDetector.getAgent(config.toolType);
    const local = config.toolType === 'terminal' || !config.sessionSshRemoteConfig?.enabled;
    const provider = managedAgents.has(config.toolType);
    const managed = local && provider && requestsVerifiedExecutor(config);
    const requestedDirs = config.sessionAdditionalDirectories;
    let execution, boundary, dataDir, launchContext, nativeScope, scopeInput;
    const legacyMode = config.readOnlyMode === true ? 'readonly' : config.yoloMode === true ? 'full'
        : config.readOnlyMode !== undefined || config.yoloMode !== undefined ? 'standard' : undefined;
    const permissionMode = config.permissionMode ?? legacyMode ?? (provider
        ? security.policy.loadSecurityPolicy(electron_1.app.getPath('userData')).defaultPermissionMode : 'standard');
    if (provider && (agent?.id !== config.toolType || !['standard', 'readonly', 'full'].includes(permissionMode))) {
        return rejectSecuritySpawn(deps, config.sessionId, '无法确认智能体或权限模式。');
    }
    const unsupported = provider && nativeModeDenial(config.toolType, permissionMode);
    if (unsupported) return rejectSecuritySpawn(deps, config.sessionId, unsupported.reason, unsupported);
    if (provider && local && requestedLaunchProtection(config).requireHostIsolation) {
        return rejectSecuritySpawn(deps, config.sessionId, '本机执行端无法提供要求的宿主隔离。');
    }
    if (provider) config = { ...config, permissionMode, readOnlyMode: permissionMode === 'readonly', yoloMode: permissionMode === 'full' };
    if (local && provider && !managed) {
        scopeInput = { agentId:config.toolType, cwd:config.cwd, permissionMode,
            additionalDirectories:requestedDirs,
            dataDir:permissionMode === 'full' ? undefined : electron_1.app.getPath('userData') };
        try { nativeScope = projectLocalLaunchScope(scopeInput); }
        catch (error) { return rejectSecuritySpawn(deps, config.sessionId, error.message); }
        for (const warning of nativeScope.warnings) reportSecurityNotice(deps, config.sessionId, warning);
        config = { ...config, cwd:nativeScope.cwd, sessionAdditionalDirectories:nativeScope.dirs };
    }
    if (managed) {
        dataDir = electron_1.app.getPath('userData');
        boundary = security.policy.evaluateCliSpawnBoundary({ agentId: config.toolType, permissionMode,
            cwd: config.cwd, additionalDirs: requestedDirs, dataDir });
        if (boundary.blocked) return rejectSecuritySpawn(deps, config.sessionId, boundary.reason);
    }
    const agentConfigValues = agentConfigsStore.get('configs', {})[config.toolType] || {};
    const modelOverrides = {agentConfigValues, sessionCustomModel: config.sessionCustomModel, sessionCustomEffort: config.sessionCustomEffort};
    const launchModel = config.toolType === 'antigravity' ? require('../../../security/guardian/antigravity-model-selection')
        .pinLaunchSelection({...modelOverrides, isSshEnabled: !local, antigravityRemoteId: !local ? config.sessionSshRemoteConfig?.remoteId : undefined}, config.modelId) : modelOverrides;
    if (managed) {
        const ownerSession = typeof config.sessionId === 'string' && config.sessionId
            ? resolve_claude_spawn_context_1.findOwningSessionRecord(deps.sessionsStore.get('sessions', []),
                config.sessionId, config.sessionId.replace(constants_1.REGEX_AI_SUFFIX, ''))
            : undefined;
        launchContext = { entryPoint: 'desktop', previousAgentId: ownerSession?.toolType,
            maestroSessionId: ownerSession?.id ?? config.sessionId, modelId: config.modelId,
            overrides: launchModel,
            agentSessionId: config.agentSessionId, reconfirmation: config.reconfirmation,
            ...requestedLaunchProtection(config) };
        const gate = authorizeLocalManagedLaunch({ ...launchContext, agentId: agent.id, mode: permissionMode,
            workDir: boundary.resolvedCwd, dataDir });
        if (gate.blocked) return rejectSecuritySpawn(deps, config.sessionId, gate.reason, gate);
        // Only a host executor bound to this dispatch can attest to enforcement
        // on the resulting child, its tools and MCP. IPC options cannot attest.
        const request = { ...launchContext, agentId: agent.id, sessionId: config.sessionId, tabId: config.tabId,
            permissionMode, prompt: config.prompt, dataDir, cwd: boundary.resolvedCwd, boundary,
            sessionAdditionalDirectories:requestedDirs, protectionContext: gate.protectionContext };
        const owner = typeof deps.prepareSecurityLaunch === 'function' ? deps
            : typeof processManager.prepareSecurityLaunch === 'function' ? processManager : security.getSecurityRuntime({ dataDir, getProcessManager });
        execution = await owner.prepareSecurityLaunch?.(request);
        if (execution?.guards?.protectionLevel !== gate.protectionLevel || execution.guards.providerAgentId !== agent.id ||
            execution.guards.filesystemBoundary !== false
            || (typeof execution.spawn !== 'function' && typeof execution.spawnHeadless !== 'function')) {
            return rejectSecuritySpawn(deps, config.sessionId, '本次启动缺少与厂商保护等级匹配的执行器。');
        }
        config = { ...config, cwd: boundary.resolvedCwd };
    }
    let invalidLocalCustomPath = false;
    if (config.sessionCustomPath && !config.sessionSshRemoteConfig?.enabled) {
        const requestedCustomPath = config.sessionCustomPath;
        const detection = await (0, path_prober_1.checkCustomPath)(requestedCustomPath);
        if (detection.exists && detection.path) {
            config = { ...config, sessionCustomPath: detection.path };
            if (detection.path !== requestedCustomPath) {
                logger_1.logger.info(`Resolved updated local custom path for ${config.toolType}`, LOG_CONTEXT, {
                    requestedCustomPath,
                    resolvedCustomPath: detection.path,
                });
            }
        }
        else {
            invalidLocalCustomPath = true;
            config = { ...config, sessionCustomPath: undefined };
            logger_1.logger.warn(`Ignoring invalid local custom path for ${config.toolType}`, LOG_CONTEXT, {
                requestedCustomPath,
                fallbackPath: agent?.path || config.command,
            });
        }
    }
    // Use INFO level on Windows for better visibility in logs
    const logFn = (0, platformDetection_1.isWindows)() ? logger_1.logger.info.bind(logger_1.logger) : logger_1.logger.debug.bind(logger_1.logger);
    logFn(`Spawn config received`, LOG_CONTEXT, {
        platform: process.platform,
        configToolType: config.toolType,
        configCommand: config.command,
        agentId: agent?.id,
        agentCommand: agent?.command,
        agentPath: agent?.path,
        agentPathExtension: agent?.path ? require('path').extname(agent.path) : 'none',
        hasAgentSessionId: !!config.agentSessionId,
        hasPrompt: !!config.prompt,
        promptLength: config.prompt?.length,
        // On Windows, show prompt preview to help debug truncation issues
        promptPreview: config.prompt && (0, platformDetection_1.isWindows)()
            ? {
                first50: config.prompt.substring(0, 50),
                last50: config.prompt.substring(Math.max(0, config.prompt.length - 50)),
                containsHash: config.prompt.includes('#'),
                containsNewline: config.prompt.includes('\n'),
            }
            : undefined,
        // SSH remote config logging
        hasSessionSshRemoteConfig: !!config.sessionSshRemoteConfig,
        sessionSshRemoteConfig: config.sessionSshRemoteConfig
            ? {
                enabled: config.sessionSshRemoteConfig.enabled,
                remoteId: config.sessionSshRemoteConfig.remoteId,
                hasWorkingDirOverride: !!config.sessionSshRemoteConfig.workingDirOverride,
            }
            : null,
    });
    // The user opted this agent into a remote host. If that remote was
    // deleted or disabled, refuse the spawn up front: the local fallback
    // would run the agent on this machine against the REMOTE's cwd, and
    // nothing (session mode, token resolution) should be persisted for a
    // turn that never starts. Terminal tabs are always local here.
    if (config.toolType !== 'terminal' &&
        config.sessionSshRemoteConfig?.enabled &&
        !(0, ssh_remote_resolver_1.getSshRemoteConfig)((0, ssh_remote_resolver_1.createSshRemoteStoreAdapter)(settingsStore), {
            sessionSshConfig: config.sessionSshRemoteConfig,
        }).config) {
        throw new Error((0, ssh_spawn_wrapper_1.sshUnresolvedRemoteMessage)(config.sessionSshRemoteConfig));
    }
    // Env layers the spawned process receives beyond its own custom vars:
    // the provider-level config (`agentConfigValues.customEnvVars`) and the
    // global Shell Configuration vars. Read once here because the Claude
    // config-dir lookups in resolveClaudeSpawnContext (spawn-mode resolution
    // and the API-resume sanitizer) must see the same env the child will, and
    // both layers are applied again at spawn further down.
    const globalShellEnvVars = settingsStore.get('shellEnvVars', {});
    if ([agent?.defaultEnvVars, agentConfigValues.customEnvVars, globalShellEnvVars].some(hasGuardianEnv)) {
        return rejectSecuritySpawn(deps, config.sessionId, 'Guardian 审核进程不能递归启动智能体。');
    }
    const claudeEnvLayers = {
        agentDefaultEnvVars: agent?.defaultEnvVars,
        globalShellEnvVars,
        agentCustomEnvVars: agentConfigValues.customEnvVars,
        sessionCustomEnvVars: config.sessionCustomEnvVars,
    };
    // Delay transcript writes until the launch policy (including confirmation) permits this resume.
    const claudeContext = replayContext ?? await (0, resolve_claude_spawn_context_1.resolveClaudeSpawnContext)(
        managed && config.agentSessionId ? { ...config, agentSessionId: undefined } : config, agent, {
        sessionsStore: deps.sessionsStore,
        settingsStore,
        envLayers: claudeEnvLayers,
    });
    const { baseSessionId, claudeResolvedMode, resolvedMaestroPBinPath, resolvedConfigDirKey, isClaudeCode, isSshEnabled, } = claudeContext;
    const overrides = {
        ...launchModel,
        sessionCustomModel: config.sessionCustomModel,
        sessionCustomEffort: config.sessionCustomEffort,
        sessionCustomServiceTier: config.sessionCustomServiceTier,
        isSshEnabled,
        sessionCustomArgs: config.sessionCustomArgs,
        sessionCustomEnvVars: config.sessionCustomEnvVars,
        permissionMode: provider ? permissionMode : config.permissionMode,
        readOnlyMode: permissionMode === 'readonly',
    };
    let plan, configResolution;
    if (managed) {
        let guards = execution.guards;
        if (agent.id === 'codex' && process.platform === 'win32' && permissionMode !== 'full'
            && !guards.codexSandboxReadiness) {
            guards = { ...guards, codexSandboxReadiness: await security.probeCodexSandbox().catch(() => undefined) };
        }
        plan = await security.resolveAgentLaunchPolicy({
            ...launchContext, agent, capabilities: agent.capabilities, permissionMode,
            dataDir, cwd: config.cwd, policyConfig: boundary.effectiveDirs.policyConfig,
            baseArgs: config.args, prompt: config.prompt, agentSessionId: config.agentSessionId,
            sessionAdditionalDirectories: config.sessionAdditionalDirectories, modelId: config.modelId,
            claudeResolvedMode, overrides, relayContext: { sessionId: config.sessionId,
                tabId: config.tabId, userDataDir: dataDir, execPath: process.execPath },
        }, {
            guards, buildAgentArgs: agent_args_1.buildAgentArgs,
            applyAgentConfigOverrides: agent_args_1.applyAgentConfigOverrides,
            confirmBoundary: current => confirmDesktopBoundary(current, getMainWindow),
            preparePermissionRelayArgs: execution.preparePermissionRelayArgs?.bind(execution) ?? permission_relay_1.preparePermissionRelayArgs,
        });
        for (const warning of plan.warnings) reportSecurityNotice(deps, config.sessionId, warning);
        if (plan.blocked || plan.decision !== 'allow' || plan.cwd !== boundary.resolvedCwd) {
            return rejectSecuritySpawn(deps, config.sessionId, plan.reason || '智能体工作目录已改变，请重新启动。', plan);
        }
        const dispatchMethod = plan.bindHeadlessArgs ? 'spawnHeadless' : 'spawn';
        if (typeof execution[dispatchMethod] !== 'function') {
            return rejectSecuritySpawn(deps, config.sessionId, '本机执行器无法按本次审核策略启动或监护该智能体。');
        }
        config = { ...config, cwd: plan.cwd, permissionMode, sessionAdditionalDirectories: plan.promptDirs };
        if (isClaudeCode && claudeResolvedMode === 'api' && config.agentSessionId) {
            const configDirKey = resolvedConfigDirKey ?? require('../../../stores/claudeUsageStore')
                .resolveConfigDirKey(require('../../../agents/claudeSpawnCore').mergeClaudeSpawnEnvLayers(claudeEnvLayers));
            (0, claude_transcript_sanitize_1.sanitizeClaudeTranscriptBeforeApiResume)({
                configDirKey, cwd: config.cwd, agentSessionId: config.agentSessionId, sessionId: config.sessionId,
            });
        }
        configResolution = plan;
    } else {
        let baseArgs = config.args;
        if (provider && permissionMode !== 'full') {
            const stock = agent.args ?? [];
            const supplied = baseArgs ?? stock;
            const extras = stock.every((arg, index) => supplied[index] === arg) ? supplied.slice(stock.length) : supplied;
            const cleaned = security.stripConflictingSecurityCustomArgs(agent.id, permissionMode, extras);
            if (cleaned.length !== extras.length) {
                reportSecurityNotice(deps, config.sessionId, '已移除 启动基础参数中与权限模式冲突的选项。');
            }
            baseArgs = [...stock, ...cleaned];
        }
        const effectiveAgent = nativeScope?.dshRelaxed
            ? { ...agent, standardArgs: ['--permission-mode', 'danger-full-access'] }
            : agent;
        const args = (0, agent_args_1.buildAgentArgs)(effectiveAgent, {
            baseArgs, prompt: config.prompt, cwd: config.cwd, readOnlyMode: config.readOnlyMode,
            modelId: config.modelId, yoloMode: config.yoloMode, permissionMode: overrides.permissionMode,
            agentSessionId: config.agentSessionId, additionalDirectories: config.sessionAdditionalDirectories,
        });
        configResolution = (0, agent_args_1.applyAgentConfigOverrides)(effectiveAgent, args, overrides);
    }
    let finalArgs = configResolution.args;
    if (configResolution.modelSource === 'session' && config.sessionCustomModel) {
        logger_1.logger.debug(`Using session-level model for ${config.toolType}`, LOG_CONTEXT, {
            model: config.sessionCustomModel,
        });
    }
    if (configResolution.customArgsSource !== 'none') {
        logger_1.logger.debug(`Appending custom args for ${config.toolType} (${configResolution.customArgsSource}-level)`, LOG_CONTEXT);
    }
    // ========================================================================
    // Prompt delivery: argv vs stdin. Decided HERE, never by the caller.
    //
    // Windows spawns hand the prompt to the child over stdin instead of argv to
    // stay under the ~32K CreateProcess command-line limit. That is a property of
    // the machine that runs the CLI and of the CLI itself, so the renderer must
    // not decide it: a web-desktop client is a browser that can sit on a
    // completely different OS than the host (`window.maestro.platform` there is
    // derived from the browser's user agent), so a Windows browser driving a Linux
    // host used to request stdin delivery. Agents that only accept a positional
    // prompt then started with no prompt at all - omp emitted its session line and
    // exited 0, which left the tab holding an agent session id omp never persisted,
    // so every later turn failed to resume it too.
    // ========================================================================
    // An agent that has not declared the capability keeps its prompt in argv: an
    // over-long command line fails loudly at spawn, while stdin delivery to a CLI
    // that ignores stdin fails silently and poisons the tab's session id.
    const hostDeliversPromptViaStdin = (0, platformDetection_1.isWindows)() && !isSshEnabled && (agent?.capabilities?.supportsPromptViaStdin ?? false);
    const promptHasImages = !!config.images?.length;
    const supportsStreamJsonInput = agent?.capabilities?.supportsStreamJsonInput ?? false;
    const sendPromptViaStdin = hostDeliversPromptViaStdin && supportsStreamJsonInput && promptHasImages;
    const sendPromptViaStdinRaw = hostDeliversPromptViaStdin && (!supportsStreamJsonInput || !promptHasImages);
    // Derive effective read-only state, honoring the legacy boolean flag only
    // when permissionMode wasn't explicitly set (back-compat for older configs).
    const hasExplicitPermissionMode = config.permissionMode !== undefined;
    const isReadOnly = config.permissionMode === 'readonly' ||
        (!hasExplicitPermissionMode && config.readOnlyMode === true);
    // In read-only mode, apply agent-specific env var overrides to strip blanket
    // permission grants.
    let effectiveCustomEnvVars = configResolution.effectiveCustomEnvVars;
    if (isReadOnly && agent?.readOnlyEnvOverrides) {
        effectiveCustomEnvVars = {
            ...(effectiveCustomEnvVars || {}),
            ...agent.readOnlyEnvOverrides,
        };
    }
    if (configResolution.customEnvSource !== 'none' && effectiveCustomEnvVars) {
        logger_1.logger.debug(`Custom env vars configured for ${config.toolType} (${configResolution.customEnvSource}-level)`, LOG_CONTEXT, { keys: Object.keys(effectiveCustomEnvVars) });
    }
    // Pianola manager agent: expose the bundled maestro-cli to the agent's
    // Bash (via MAESTRO_CLI_JS) so it can orchestrate other agents - list,
    // create, dispatch, watch, and set rules - without any PATH assumptions,
    // and tell it its own id (MAESTRO_AGENT_ID) so it never acts on itself.
    // Injected into effectiveCustomEnvVars so it flows through both the local
    // and SSH env-merge paths below.
    const isPianolaSession = deps.sessionsStore.get('sessions', []).some((s) => s?.id === baseSessionId && s?.isPianola === true);
    if (isPianolaSession) {
        effectiveCustomEnvVars = {
            ...(effectiveCustomEnvVars || {}),
            MAESTRO_CLI_JS: (0, cue_cli_executor_1.resolveMaestroCliScriptPath)(),
            MAESTRO_AGENT_ID: baseSessionId,
        };
    }
    // Tell the agent's shell who it is, so a `maestro-cli dispatch` or `ask` it
    // runs can be marked in its own transcript (see shared/agentDelegation.ts).
    // Same injection point as Pianola's id, for the same reason: it has to reach
    // both the local and the SSH env-merge paths. A terminal is a shell the user
    // drives, not an agent turn, so it is never stamped.
    if (config.toolType !== 'terminal') {
        effectiveCustomEnvVars = {
            ...(effectiveCustomEnvVars || {}),
            ...(0, agentDelegation_1.buildCallerIdentityEnv)(baseSessionId, config.tabId),
        };
        // Who asked for this turn, when the spawn came from a logged-in browser.
        // This is the ONLY point where the answer is in scope: the History entry
        // and the stats row for the turn are written later by the DESKTOP
        // renderer's exit listener, which owns one-shot turn effects, and by
        // then no acting user exists. So note it here keyed by agent + tab and
        // let those handlers look it up (see web-server/auth/turn-attribution).
        // A desktop-started spawn passes `undefined`, which CLEARS the entry -
        // deliberately, so a phone's earlier turn is never credited to a later
        // one typed at the keyboard. A terminal is a shell the user drives, not
        // an agent turn, so it is neither noted nor stamped.
        const actingUser = (0, acting_user_1.getActingUser)();
        (0, turn_attribution_1.noteTurnActor)(baseSessionId, config.tabId, actingUser);
        if (actingUser) {
            // Same injection point as the caller identity above, for the same
            // reason: it has to reach both the local and the SSH env-merge paths.
            effectiveCustomEnvVars = {
                ...effectiveCustomEnvVars,
                [webLogin_1.QUERY_USER_ENV_VAR]: actingUser.username,
            };
        }
    }
    // MCP plugin-tool bridge: when the plugins feature is on, this agent
    // supports a verified ephemeral MCP config, and at least one plugin tool
    // is registered, point the agent at `maestro-cli mcp serve` so its model
    // can call plugin tools (each call risk-gated in the app). Local spawns
    // only - the bridge reaches the app over a localhost WebSocket + discovery
    // file an SSH-remote agent cannot see. Best-guess (unverified) agents are
    // intentionally skipped to avoid breaking their startup with a wrong shape.
    const mcpCap = mcp_agent_config_1.MCP_CONFIG_BY_AGENT[config.toolType];
    if (mcpCap?.verified &&
        (0, plugin_manager_singleton_1.isPluginsFeatureEnabled)() &&
        !config.sessionSshRemoteConfig?.enabled &&
        // Skip the electron-as-node interactive path (claude maestro-p): there
        // argv[0] is a script path, so prepending global flags ahead of it would
        // make Node reject the launch. API-mode/codex spawn the agent binary
        // directly, where leading flags are valid.
        !(claudeResolvedMode === 'interactive' && resolvedMaestroPBinPath)) {
        const mcpTools = (0, plugin_manager_singleton_1.getActivePluginManager)()?.getContributions().tools ?? [];
        if (mcpTools.length > 0) {
            const mcpSpec = {
                command: process.execPath,
                args: [(0, cue_cli_executor_1.resolveMaestroCliScriptPath)(), 'mcp', 'serve', '--tab', baseSessionId],
                env: {
                    ELECTRON_RUN_AS_NODE: '1',
                    // The agent's MCP client forwards only a sanitized env subset to
                    // the spawned bridge; forward the data-dir overrides the app
                    // itself honors so the bridge resolves the SAME discovery file
                    // (else custom-data-dir / dev installs silently connect nowhere
                    // and advertise zero tools).
                    ...(process.env.MAESTRO_USER_DATA
                        ? { MAESTRO_USER_DATA: process.env.MAESTRO_USER_DATA }
                        : {}),
                    ...(process.env.XDG_CONFIG_HOME ? { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME } : {}),
                },
            };
            // Cheap pure pre-build to learn whether this strategy needs temp
            // files; only then allocate a unique per-spawn dir (so concurrent
            // spawns never share/clobber a config) and rebuild with real paths.
            let mcpInjection = (0, mcp_agent_config_1.buildMcpInjection)(mcpCap, mcpSpec, {
                tmpDir: os.tmpdir(),
                join: path.join,
            });
            if (mcpInjection.files.length > 0) {
                const mcpTmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'maestro-mcp-'));
                mcpInjection = (0, mcp_agent_config_1.buildMcpInjection)(mcpCap, mcpSpec, {
                    tmpDir: mcpTmpDir,
                    join: path.join,
                });
                for (const file of mcpInjection.files) {
                    await fsp.writeFile(file.path, file.content, 'utf-8');
                }
                setTimeout(() => {
                    fsp.rm(mcpTmpDir, { recursive: true, force: true }).catch((err) => {
                        if (err.code !== 'ENOENT') {
                            (0, sentry_1.captureException)(err instanceof Error ? err : new Error(String(err)), {
                                context: 'mcp config temp dir cleanup',
                                dir: mcpTmpDir,
                            });
                        }
                    });
                }, 30000);
            }
            execution?.bindPluginArgs?.(mcpInjection.globalArgs);
            finalArgs = [...mcpInjection.globalArgs, ...finalArgs];
            effectiveCustomEnvVars = {
                ...(effectiveCustomEnvVars || {}),
                ...mcpInjection.env,
            };
            logger_1.logger.debug(`[Plugins] MCP tool bridge enabled for ${config.toolType} (${mcpTools.length} tools)`, LOG_CONTEXT);
        }
    }
    // ========================================================================
    // Standard permission mode (Claude Code, API/print path): route tool
    // permission prompts through the Maestro relay. Without this, Claude
    // aborts the whole run on the first non-allowed tool call. The relay
    // injects `--permission-prompt-tool` + `--mcp-config` pointing at a
    // stdio bridge that dials Maestro's loopback socket for a user
    // decision. Not applicable to full/read-only modes, non-claude agents,
    // or the interactive (maestro-p/TUI) path, which renders its own
    // native prompts.
    // ========================================================================
    if (!managed && isClaudeCode && claudeResolvedMode === 'api' && permissionMode === 'standard') {
        if (isSshEnabled) {
            // Fail loud: never silently downgrade to full/unsafe over SSH.
            // The relay socket is local-only, so it cannot mediate a remote
            // spawn's tool calls; running standard mode remotely without it
            // would leave the agent unable to act. Matches the SSH fail-loud
            // convention (see CLAUDE.md / agent-spawner sshUnresolvedFailure).
            logger_1.logger.error('Claude Code standard permission mode is not supported over SSH', LOG_CONTEXT, {
                sessionId: config.sessionId,
            });
            const win = getMainWindow();
            if (win && (0, safe_send_1.isWebContentsAvailable)(win)) {
                win.webContents.send('process:data', config.sessionId, '\r\n[Maestro] Standard permission mode is not available for Claude Code over SSH. ' +
                    'Switch this agent to Full Access or Read-Only, or disable SSH.\r\n');
            }
            return { success: false, pid: 0 };
        }
        try {
            const relayArgs = await (0, permission_relay_1.preparePermissionRelayArgs)({
                sessionId: config.sessionId,
                tabId: config.tabId,
                userDataDir: electron_1.app.getPath('userData'),
                execPath: process.execPath,
            });
            finalArgs = [...finalArgs, ...relayArgs];
        }
        catch (e) {
            // Fail loud: don't spawn standard mode without the relay (it would
            // abort on the first tool call).
            logger_1.logger.error('Failed to prepare permission relay', LOG_CONTEXT, {
                sessionId: config.sessionId,
                error: e instanceof Error ? e.message : String(e),
            });
            const win = getMainWindow();
            if (win && (0, safe_send_1.isWebContentsAvailable)(win)) {
                win.webContents.send('process:data', config.sessionId, '\r\n[Maestro] Could not start the permission relay for Standard mode. ' +
                    'Switch to Full Access or Read-Only to continue.\r\n');
            }
            return { success: false, pid: 0 };
        }
    }
    // ========================================================================
    // System prompt delivery: use --append-system-prompt for supported agents,
    // otherwise embed in the user prompt as fallback.
    // On Windows local execution, use --append-system-prompt-file with a temp
    // file to avoid exceeding the ~32K CreateProcess command-line length limit.
    // SSH sessions are exempt (the command runs inside a stdin script, not the
    // OS command line) and always use inline --append-system-prompt.
    //
    // Resume behavior: for agents WITHOUT native --append-system-prompt support,
    // the fallback path embeds the system prompt into the first user turn. That
    // turn is preserved in the agent's session transcript, so on resume we skip
    // re-embedding to avoid polluting every subsequent user message with the
    // full system prompt (which would be redundant context and waste tokens).
    // Agents with native support re-send per invocation - that flag is metadata,
    // not conversation content, and some agents (e.g. Claude Code) require it
    // every turn because it isn't persisted into the session transcript.
    // ========================================================================
    let effectivePrompt = config.prompt;
    let systemPromptTempFile;
    const isSshSession = config.sessionSshRemoteConfig?.enabled;
    const isResume = !!config.agentSessionId;
    const launchScope = nativeScope ?? (managed && plan);
    const scopeForPrompt = launchScope && { ...launchScope, agentId:config.toolType, permissionMode, platform:process.platform };
    if (scopeForPrompt && (config.prompt || config.appendSystemPrompt)) {
        config = { ...config, appendSystemPrompt:applyLaunchScopeToPrompt(config.appendSystemPrompt || '', scopeForPrompt) };
    }
    if (config.appendSystemPrompt) {
        if (agent?.capabilities?.supportsAppendSystemPrompt) {
            if ((0, platformDetection_1.isWindows)() && !isSshSession) {
                // Windows local: write to temp file to avoid CLI length limits
                const tmpDir = os.tmpdir();
                systemPromptTempFile = path.join(tmpDir, `maestro-sysprompt-${config.sessionId}-${Date.now()}.txt`);
                await fsp.writeFile(systemPromptTempFile, config.appendSystemPrompt, 'utf-8');
                // Schedule cleanup early so the file is removed even if spawn fails.
                // 30s gives the agent plenty of time to read it after spawning.
                // Fire-and-forget unlink mirrors process-manager/utils/imageUtils.cleanupTempFiles:
                // silence ENOENT (file already gone), capture other codes via Sentry.
                const tempFileToClean = systemPromptTempFile;
                setTimeout(() => {
                    fsp.unlink(tempFileToClean).catch((cleanupErr) => {
                        if (cleanupErr.code !== 'ENOENT') {
                            (0, sentry_1.captureException)(cleanupErr instanceof Error ? cleanupErr : new Error(String(cleanupErr)), {
                                context: 'systemPromptTempFile cleanup (safety)',
                                file: tempFileToClean,
                            });
                        }
                    });
                }, 30000);
                finalArgs = [...finalArgs, '--append-system-prompt-file', systemPromptTempFile];
                logger_1.logger.debug('Using --append-system-prompt-file for system prompt delivery (Windows)', LOG_CONTEXT, {
                    agentId: agent?.id,
                    systemPromptLength: config.appendSystemPrompt.length,
                    tempFile: systemPromptTempFile,
                });
            }
            else {
                // Non-Windows or SSH: pass inline (no command-line length concern)
                finalArgs = [...finalArgs, '--append-system-prompt', config.appendSystemPrompt];
                logger_1.logger.debug('Using --append-system-prompt for system prompt delivery', LOG_CONTEXT, {
                    agentId: agent?.id,
                    systemPromptLength: config.appendSystemPrompt.length,
                });
            }
        }
        else if (isResume) {
            if (scopeForPrompt && effectivePrompt) {
                const scopeText = applyLaunchScopeToPrompt('', scopeForPrompt);
                effectivePrompt = (0, embeddedSystemPrompt_1.embedSystemPromptInPrompt)(scopeText, effectivePrompt);
            }
            // Resume path for agents without native --append-system-prompt:
            // the system prompt was embedded in the first user turn at initial
            // spawn and is preserved in the agent's session transcript. Skip
            // re-embedding to avoid polluting every subsequent user message.
            logger_1.logger.debug('Skipping system prompt re-injection on resume (already in transcript)', LOG_CONTEXT, {
                agentId: agent?.id,
                systemPromptLength: config.appendSystemPrompt.length,
            });
        }
        else if (effectivePrompt) {
            // Fallback: embed system prompt in user message. The envelope is
            // built by the shared helper because the transcript renderer has
            // to take it back apart again when a tab is hydrated from disk
            // (see src/shared/embeddedSystemPrompt.ts).
            effectivePrompt = (0, embeddedSystemPrompt_1.embedSystemPromptInPrompt)(config.appendSystemPrompt, effectivePrompt);
            logger_1.logger.debug('Embedding system prompt in user message (fallback)', LOG_CONTEXT, {
                agentId: agent?.id,
                systemPromptLength: config.appendSystemPrompt.length,
            });
        }
        else {
            // No user message to embed into - send system prompt as sole content
            effectivePrompt = config.appendSystemPrompt;
            logger_1.logger.warn('appendSystemPrompt provided without a user prompt; using as sole prompt', LOG_CONTEXT, {
                agentId: agent?.id,
                systemPromptLength: config.appendSystemPrompt.length,
            });
        }
    }
    // Copilot-CLI batch-mode preamble.
    //
    // Copilot's `-p` mode auto-flips into autopilot, where the model ends
    // each run by calling the `task_complete` tool. The built-in autopilot
    // system prompt biases the model toward calling that tool *early*,
    // which manifests in Maestro as "the turn came back to me but the
    // task wasn't actually done". The remedy isn't a CLI flag - it's a
    // user-message preamble injected on every batch invocation that
    // pushes back on premature completion and instructs the model to
    // put its real conclusion in `task_complete.summary` (which is what
    // CopilotShutdownWaiter.readCopilotFinalAnswer surfaces to the user).
    //
    // Repeated every turn intentionally: each batch spawn is a fresh
    // Copilot process with its own system prompt reload, and the
    // preamble has to ride in the user prompt to be in-context for
    // that turn's reasoning. The text is user-editable via Maestro
    // Prompts (`copilot-preamble`); an empty customization disables it.
    if (agent?.id === 'copilot-cli' && effectivePrompt) {
        try {
            const preamble = (0, prompt_manager_1.getPrompt)('copilot-preamble').trim();
            if (preamble) {
                effectivePrompt = `${preamble}\n\n${effectivePrompt}`;
                logger_1.logger.debug('Prepended copilot-preamble to user prompt', LOG_CONTEXT, {
                    preambleLength: preamble.length,
                });
            }
        }
        catch (err) {
            // Prompt not loaded yet (initializePrompts not called) - skip silently.
            // This path is hit by tests that stub the IPC handler without bootstrapping
            // prompts. Production code always runs initializePrompts() at app start.
            logger_1.logger.debug('copilot-preamble unavailable; skipping injection', LOG_CONTEXT, {
                error: String(err),
            });
        }
    }
    // If no shell is specified and this is a terminal session, use the default shell from settings
    // For terminal sessions, we also load custom shell path, args, and env vars
    let shellToUse = config.shell ||
        (config.toolType === 'terminal'
            ? settingsStore.get('defaultShell', (0, defaults_1.getDefaultShell)())
            : undefined);
    let shellArgsStr;
    // Load global shell environment variables for ALL process types (terminals and agents)
    //
    // IMPORTANT: These are the user-defined global env vars from Settings → General → Shell Configuration.
    // They apply to BOTH terminal sessions AND agent processes. This allows users to set API keys,
    // proxy settings, and other environment variables once and have them apply everywhere.
    //
    // Precedence order (highest to lowest):
    // 1. Session-level overrides (config.sessionCustomEnvVars)
    // 2. Global vars (shellEnvVars from Settings) - loaded here
    // 3. Process defaults (with Electron/IDE vars stripped for agents)
    //
    // The actual merging happens in buildChildProcessEnv() or buildPtyTerminalEnv().
    // (`globalShellEnvVars` itself is read before resolveClaudeSpawnContext above.)
    // Debug logging when global env vars are configured
    if (Object.keys(globalShellEnvVars).length > 0) {
        logger_1.logger.debug(`Applying ${Object.keys(globalShellEnvVars).length} global environment variables to ${config.toolType}`, LOG_CONTEXT, {
            sessionId: config.sessionId,
            toolType: config.toolType,
            globalEnvVarKeys: Object.keys(globalShellEnvVars).join(', '),
        });
    }
    if (config.toolType === 'terminal') {
        // Custom shell path overrides the detected/selected shell path
        const customShellPath = settingsStore.get('customShellPath', '');
        if (customShellPath && customShellPath.trim()) {
            shellToUse = customShellPath.trim();
            logger_1.logger.debug('Using custom shell path for terminal', LOG_CONTEXT, { customShellPath });
        }
        // Load additional shell args (env vars are loaded globally for both terminals and agents)
        shellArgsStr = settingsStore.get('shellArgs', '');
    }
    // Extract session ID from args for logging (supports both --resume and --session flags)
    const resumeArgIndex = finalArgs.indexOf('--resume');
    const sessionArgIndex = finalArgs.indexOf('--session');
    const agentSessionId = resumeArgIndex !== -1
        ? finalArgs[resumeArgIndex + 1]
        : sessionArgIndex !== -1
            ? finalArgs[sessionArgIndex + 1]
            : config.agentSessionId;
    // Redact system prompt content from logged args (can be large and sensitive)
    const appendPromptIdx = finalArgs.indexOf('--append-system-prompt');
    const argsToLog = appendPromptIdx !== -1
        ? [
            ...finalArgs.slice(0, appendPromptIdx + 1),
            `<${finalArgs[appendPromptIdx + 1]?.length ?? 0} chars>`,
            ...finalArgs.slice(appendPromptIdx + 2),
        ]
        : finalArgs;
    logger_1.logger.info(`Spawning process: ${config.command}`, LOG_CONTEXT, {
        sessionId: config.sessionId,
        toolType: config.toolType,
        cwd: config.cwd,
        command: config.command,
        fullCommand: `${config.command} ${argsToLog.join(' ')}`,
        args: argsToLog,
        requiresPty: agent?.requiresPty || false,
        shell: shellToUse,
        ...(agentSessionId && { agentSessionId }),
        ...(config.readOnlyMode && { readOnlyMode: true }),
        ...(config.yoloMode && { yoloMode: true }),
        ...(config.permissionMode && { permissionMode: config.permissionMode }),
        ...(config.modelId && { modelId: config.modelId }),
        ...(config.prompt && {
            prompt: config.prompt.length > 500 ? config.prompt.substring(0, 500) + '...' : config.prompt,
        }),
        ...(config.appendSystemPrompt && {
            systemPromptDelivery: agent?.capabilities?.supportsAppendSystemPrompt
                ? systemPromptTempFile
                    ? 'file'
                    : 'cli-arg'
                : 'embedded',
            ...(systemPromptTempFile && { systemPromptFile: systemPromptTempFile }),
            effectivePromptLength: effectivePrompt?.length ?? 0,
        }),
    });
    // Add breadcrumb for crash diagnostics (MAESTRO-5A/4Y)
    await (0, sentry_1.addBreadcrumb)('agent', `Spawn: ${config.toolType}`, {
        sessionId: config.sessionId,
        toolType: config.toolType,
        command: config.command,
        hasPrompt: !!config.prompt,
    });
    // Get contextWindow: session-level override takes priority over agent-level config
    // Falls back to the agent's configOptions default (e.g., 400000 for Codex, 128000 for OpenCode)
    const contextWindow = (0, agent_args_1.getContextWindowValue)(agent, agentConfigValues, config.sessionCustomContextWindow);
    // ========================================================================
    // Command Resolution: Apply session-level custom path override if set
    // This allows users to override the detected agent path per-session
    //
    // NEW: Always use shell execution for agent processes on Windows (except SSH),
    // so PATH and other environment variables are available. This ensures cross-platform
    // compatibility and correct agent behavior.
    // ========================================================================
    let commandToSpawn = config.sessionCustomPath ||
        (invalidLocalCustomPath ? agent?.path : undefined) ||
        config.command;
    let argsToSpawn = finalArgs;
    let useShell = false;
    let sshRemoteUsed = null;
    let customEnvVarsToPass = effectiveCustomEnvVars;
    const interactiveSpawn = (0, apply_local_interactive_spawn_1.applyLocalInteractiveSpawnDecision)({
        config,
        agent,
        claudeContext,
        commandToSpawn,
        argsToSpawn,
        customEnvVarsToPass,
    });
    ({ commandToSpawn, argsToSpawn, customEnvVarsToPass } = interactiveSpawn);
    const interactiveClaudeBinPath = interactiveSpawn.claudeBinPath;
    (0, persist_claude_interactive_mode_1.persistClaudeInteractiveMode)(config, claudeContext, {
        sessionsStore: deps.sessionsStore,
        safeSend,
        getMainWindow,
    });
    if (config.sessionCustomPath) {
        logger_1.logger.debug(`Using session-level custom path for ${config.toolType}`, LOG_CONTEXT, {
            customPath: config.sessionCustomPath,
            originalCommand: config.command,
        });
    }
    // On Windows (except SSH), always use shell execution for agents
    // This avoids cmd.exe command line length limits (~8191 chars) which can cause
    // "Die Befehlszeile ist zu lang" errors with long prompts
    const nativeAgy = plan?.protectionLevel === 'provider_sandbox' && agent?.id === 'antigravity';
    if (!nativeAgy && (0, platformDetection_1.isWindows)() && !config.sessionSshRemoteConfig?.enabled) {
        // Use expanded environment with custom env vars to ensure PATH includes all binary locations
        const expandedEnv = (0, pathUtils_1.buildExpandedEnv)(customEnvVarsToPass);
        // The expanded env carries every INHERITED variable, and custom vars are
        // applied after the global shell layer. An inherited copy of a key the
        // global layer sets would therefore beat it, which no other platform
        // does (and which sent the API-resume sanitizer, keyed off the global
        // CLAUDE_CONFIG_DIR, to a different transcript than claude used). Drop
        // those inherited copies so the global value wins. PATH stays expanded.
        const explicitKeys = new Set(Object.keys(customEnvVarsToPass ?? {}).map((k) => k.toUpperCase()));
        const globalKeys = new Set(Object.keys(globalShellEnvVars).map((k) => k.toUpperCase()));
        customEnvVarsToPass = Object.fromEntries(Object.entries(expandedEnv).filter(([key, value]) => {
            if (value === undefined)
                return false;
            const upper = key.toUpperCase();
            return upper === 'PATH' || explicitKeys.has(upper) || !globalKeys.has(upper);
        }));
        // Get the preferred shell for Windows (custom -> current -> PowerShell)
        // PowerShell is preferred over cmd.exe to avoid command line length limits
        const customShellPath = settingsStore.get('customShellPath', '');
        const shellConfig = (0, shellEscape_1.getWindowsShellForAgentExecution)({
            customShellPath,
            currentShell: shellToUse,
        });
        shellToUse = shellConfig.shell;
        useShell = shellConfig.useShell;
        logger_1.logger.info(`Forcing shell execution for agent on Windows for PATH access`, LOG_CONTEXT, {
            agentId: agent?.id,
            command: commandToSpawn,
            args: argsToSpawn,
            shell: shellToUse,
            shellSource: shellConfig.source,
        });
    }
    const sshWrap = await (0, wrap_spawn_for_ssh_1.wrapSpawnForSsh)({
        config,
        agent,
        claudeContext,
        commandToSpawn,
        argsToSpawn,
        headlessArgs: finalArgs,
        customEnvVarsToPass,
        effectiveCustomEnvVars,
        effectivePrompt,
        globalShellEnvVars,
        useShell,
        shellToUse,
        settingsStore,
    });
    const sshStdinScript = sshWrap.sshStdinScript;
    const sshRemoteCommand = sshWrap.sshRemoteCommand;
    commandToSpawn = sshWrap.commandToSpawn;
    argsToSpawn = sshWrap.argsToSpawn;
    sshRemoteUsed = sshWrap.sshRemoteUsed;
    customEnvVarsToPass = sshWrap.customEnvVarsToPass;
    useShell = sshWrap.useShell;
    shellToUse = sshWrap.shellToUse;
    // Debug logging for shell configuration
    logger_1.logger.info(`Shell configuration before spawn`, LOG_CONTEXT, {
        sessionId: config.sessionId,
        useShell,
        shellToUse,
        isWindows: (0, platformDetection_1.isWindows)(),
        isSshCommand: !!sshRemoteUsed,
        globalEnvVarsCount: Object.keys(globalShellEnvVars).length,
    });
    // For local (non-SSH) spawns, prepend the parent dir of the binary
    // we're actually about to spawn to PATH. Covers npm-style script
    // agents (codex, claude, etc.) installed alongside a non-standard
    // `node` that's outside our hardcoded version-manager paths -
    // the script's `#!/usr/bin/env node` shebang needs that node on
    // PATH. SSH path is built separately on the remote and must not
    // inherit any local directories.
    //
    // Prefer the session's effective custom path over the detected
    // agent path: if the user overrode the binary, the co-located
    // runtime belongs to *that* dir, not the auto-detected one.
    // Skip non-absolute paths so `path.dirname("codex")` doesn't
    // inject "." into PATH (which would let a binary in cwd shadow
    // system tools).
    const localSpawnBinaryPath = !sshRemoteUsed ? config.sessionCustomPath || agent?.path : undefined;
    const localAgentBinDir = localSpawnBinaryPath && path.isAbsolute(localSpawnBinaryPath)
        ? path.dirname(localSpawnBinaryPath)
        : undefined;
    // Warm the omp model -> context-window catalog for local runs so the first
    // turn's usage can resolve the model's real window (e.g. opus 1M) rather than
    // the static fallback. Keyed to this binary + env overrides so one config's
    // catalog is never served to another (see computeOmpCatalogKey). SSH remotes
    // are skipped (their catalog may differ) and fall back to the configured window.
    let ompModelCatalogKey;
    // Set only when the prime outran the spawn cap: the spawn continues without a
    // catalog, so the first turn emits the fallback window and we push a corrected
    // one once this settles (see below, after the process exists).
    let ompLatePrime;
    if (config.toolType === 'omp' && !sshRemoteUsed) {
        // The prime needs an ABSOLUTE binary path (buildOmpPrimeEnv prepends its
        // dirname, and the catalog key must identify one binary). A bare or
        // relative path used to skip the whole block silently, which left
        // ompModelCatalogKey undefined and latched the 200k fallback for the life
        // of the process. Resolve it instead, reusing the same probes detection
        // uses (they already cover ~/.bun/bin), and warn if it still cannot be.
        let ompPrimeBinaryPath = localSpawnBinaryPath && path.isAbsolute(localSpawnBinaryPath)
            ? localSpawnBinaryPath
            : undefined;
        if (!ompPrimeBinaryPath) {
            const relativeDetection = localSpawnBinaryPath
                ? await (0, path_prober_1.checkCustomPath)(localSpawnBinaryPath)
                : undefined;
            if (relativeDetection?.exists && relativeDetection.path) {
                ompPrimeBinaryPath = relativeDetection.path;
            }
            else {
                const probed = await (0, path_prober_1.checkBinaryExists)(agent?.binaryName || localSpawnBinaryPath || 'omp');
                if (probed.exists && probed.path && path.isAbsolute(probed.path)) {
                    ompPrimeBinaryPath = probed.path;
                }
            }
        }
        if (!ompPrimeBinaryPath) {
            logger_1.logger.warn(`Skipped omp model catalog prime: no absolute binary path`, LOG_CONTEXT, {
                sessionId: config.sessionId,
                sessionCustomPath: config.sessionCustomPath,
                agentPath: agent?.path,
                binaryName: agent?.binaryName,
            });
        }
        else {
            // Identity uses the session's stable custom env overrides (not the
            // platform-expanded `customEnvVarsToPass`, which on Windows is the whole
            // env) so the same logical config maps to one catalog across platforms and
            // matches the detector's default-identity warm-up. The caller identity is
            // dropped for the same reason: it names the agent, not its configuration.
            ompModelCatalogKey = (0, omp_model_catalog_1.computeOmpCatalogKey)(ompPrimeBinaryPath, (0, agentDelegation_1.withoutCallerIdentityEnv)(effectiveCustomEnvVars));
            // Bounded await: block the spawn only briefly so the first turn resolves
            // correctly on a warm/fast catalog, and proceed (letting the prime finish
            // in the background for later turns) when it is slow or fails.
            const OMP_PRIME_SPAWN_CAP_MS = 3500;
            // Prime with the platform-expanded env (mirroring the Windows agent path
            // above) so the bun-based `omp` binary resolves in a packaged app: packaged
            // Electron apps do not inherit the shell PATH, so a raw `process.env` lacks
            // user-local bin dirs like `~/.bun/bin`. buildOmpPrimeEnv also prepends the
            // binary's own dir so a co-located runtime is found first, and the detector's
            // warm-up shares it so both prime sites build an identical env.
            const primeEnv = (0, omp_model_catalog_1.buildOmpPrimeEnv)(ompPrimeBinaryPath, customEnvVarsToPass);
            const primeStartedAt = Date.now();
            // retryFailedPrime: a user starting an agent must get a fresh attempt
            // rather than inheriting a negative-cached failure (e.g. from a cold
            // packaged start) that would pin the fallback window for 5 minutes.
            const prime = (0, omp_model_catalog_1.primeOmpModelCatalog)(ompPrimeBinaryPath, primeEnv, ompModelCatalogKey, {
                retryFailedPrime: true,
            });
            const primeExceededCap = await Promise.race([
                prime.then(() => false),
                new Promise((resolve) => setTimeout(() => resolve(true), OMP_PRIME_SPAWN_CAP_MS)),
            ]);
            if (primeExceededCap) {
                // Makes the cold-start theory checkable in the packaged app's log:
                // the first turn will show the fallback window until the prime lands.
                logger_1.logger.warn(`omp prime exceeded spawn cap, continuing in background`, LOG_CONTEXT, {
                    sessionId: config.sessionId,
                    command: ompPrimeBinaryPath,
                    elapsedMs: Date.now() - primeStartedAt,
                    capMs: OMP_PRIME_SPAWN_CAP_MS,
                });
                ompLatePrime = prime;
            }
        }
    }
    // A background synopsis may still be writing the provider session this
    // spawn resumes. Two writers on one session fail the turn on Codex and
    // interleave the transcript on Claude, so wait it out (see the helper).
    if (agentSessionId) {
        const gate = await (0, synopsisWriterGate_1.awaitSynopsisWriters)(processManager, agentSessionId);
        if (gate.waitedFor.length > 0) {
            logger_1.logger.info('Spawn waited for a synopsis writing the same provider session', LOG_CONTEXT, {
                sessionId: config.sessionId,
                agentSessionId,
                waitedFor: gate.waitedFor,
                killed: gate.killed,
                elapsedMs: gate.elapsedMs,
            });
        }
    }
    const spawnConfig = {
        ...config,
        command: commandToSpawn,
        args: argsToSpawn,
        // When using SSH, use user's home directory as local cwd
        // The remote working directory is embedded in the SSH stdin script
        // This fixes ENOENT errors when session.cwd is a remote-only path
        cwd: sshRemoteUsed ? os.homedir() : config.cwd,
        // When using SSH, disable PTY (SSH provides its own terminal handling)
        requiresPty: sshRemoteUsed ? false : agent?.requiresPty,
        // For SSH, prompt is included in the stdin script, not passed separately
        // For local execution, pass prompt (with system prompt embedded for non-append-system-prompt agents)
        prompt: sshRemoteUsed ? undefined : effectivePrompt,
        // Host-authoritative (see above): overrides whatever the caller sent.
        sendPromptViaStdin,
        sendPromptViaStdinRaw,
        shell: shellToUse,
        runInShell: useShell,
        shellArgs: shellArgsStr, // Shell-specific CLI args (for terminal sessions)
        shellEnvVars: globalShellEnvVars, // Global shell env vars (for both terminals and agents)
        contextWindow, // Pass configured context window to process manager
        ompModelCatalogKey, // Identity for the omp model catalog (local omp only)
        // When using SSH, env vars are passed in the stdin script, not locally
        customEnvVars: customEnvVarsToPass,
        imageArgs: agent?.imageArgs, // Function to build image CLI args (for Codex, OpenCode)
        imagePromptBuilder: agent?.imagePromptBuilder, // Function to embed image refs into prompts (for Copilot)
        promptArgs: agent?.promptArgs, // Function to build prompt args (e.g., ['-p', prompt] for OpenCode)
        noPromptSeparator: agent?.noPromptSeparator, // Some agents don't support '--' before prompt
        // Stats tracking: use cwd as projectPath if not explicitly provided
        projectPath: config.cwd,
        // SSH remote context (for SSH-specific error messages)
        sshRemoteId: sshRemoteUsed?.id,
        sshRemoteHost: sshRemoteUsed?.host,
        // SSH stdin script - the entire command is sent via stdin to /bin/bash on remote
        sshStdinScript,
        // Human-readable remote agent invocation (shown in Process Details)
        sshRemoteCommand,
        // Extra dirs to prepend to spawn PATH (local non-SSH only)
        extraPathDirs: localAgentBinDir ? [localAgentBinDir] : undefined,
    };
    if (nativeScope) {
        try { assertLocalScopeCurrent(scopeInput, nativeScope); }
        catch (error) { return rejectSecuritySpawn(deps, config.sessionId, error.message); }
    }
    const result = managed
        ? await (0, agent_args_1.dispatchGuardedAgent)(execution, plan, spawnConfig, execution.signal)
        : processManager.spawn(spawnConfig);
    // The prime outran the spawn cap, so the process started without a usable
    // catalog and its first usage event carries the 200k fallback. Close the loop:
    // when the prime lands, re-emit that turn's usage with the real window instead
    // of leaving the gauge wrong until the next turn. Attached AFTER spawn so the
    // managed process exists; the push itself no-ops if it already exited.
    if (ompLatePrime && ompModelCatalogKey) {
        const latePrimeCatalogKey = ompModelCatalogKey;
        void ompLatePrime
            .then(() => {
            processManager.pushResolvedOmpContextWindow(config.sessionId, latePrimeCatalogKey);
        })
            .catch(() => {
            // primeOmpModelCatalog already warn-logs its own failures.
        });
    }
    // Report what actually happened. This used to log success
    // unconditionally, so a refused spawn (pid -1) read as a healthy one
    // and the real reason had to be dug out of the ProcessManager line
    // above it.
    logger_1.logger[result.success ? 'info' : 'error'](result.success ? `Process spawned successfully` : `Process spawn failed`, LOG_CONTEXT, {
        sessionId: config.sessionId,
        pid: result.pid,
        ...(sshRemoteUsed && {
            sshRemoteId: sshRemoteUsed.id,
            sshRemoteName: sshRemoteUsed.name,
        }),
    });
    // A `claude --print` turn names the folder's slash commands in its init
    // event; a maestro-p turn drives the TUI, which names none. Probe for them
    // (cached, so once per folder in a while, not once per turn) and hand them
    // to the renderer on the same channel the init event uses. Local only: the
    // probe would run this machine's claude, not the remote host's.
    if (!managed && interactiveClaudeBinPath && !sshRemoteUsed && safeSend) {
        // The probe runs claude itself, never maestro-p driving claude, so the
        // wrapper's pointer is stripped from the FINAL env: it can arrive through
        // the user's custom vars or be inherited from whatever launched Maestro.
        const probeEnv = (0, envBuilder_1.buildChildProcessEnv)(customEnvVarsToPass, false, globalShellEnvVars);
        delete probeEnv.MAESTRO_CLAUDE_BIN;
        void (0, claude_slash_command_probe_1.probeClaudeSlashCommandsCached)(interactiveClaudeBinPath, config.cwd, probeEnv).then((commands) => {
            if (commands && commands.length > 0) {
                safeSend('process:slash-commands', config.sessionId, commands);
            }
        });
    }
    // Arm the interactive-mode replay controller when this turn ran
    // through maestro-p. If the wrapper exits with code 2 (Max-plan
    // quota hit mid-turn), the controller re-spawns the same prompt
    // under `claude --print` so the user sees one continuous response
    // after a single visible mode switch.
    if (result.success && claudeResolvedMode === 'interactive' &&
        resolvedMaestroPBinPath &&
        resolvedConfigDirKey &&
        deps.interactiveReplayController &&
        agent) {
        const replayPrompt = config.prompt ?? '';
        const originalConfig = config;
        const originalAgent = agent;
        const originalEffectivePrompt = effectivePrompt;
        const originalCustomEnvVars = effectiveCustomEnvVars;
        const originalContextWindow = contextWindow;
        // Snapshot the global shell vars at registration time so the replay
        // spawn uses the same environment as the original turn even if settings
        // change before the quota retry fires.
        const originalGlobalShellEnvVars = globalShellEnvVars;
        deps.interactiveReplayController.registerInteractiveReplay(config.sessionId, {
            configDirKey: resolvedConfigDirKey,
            prompt: replayPrompt,
            buildApiSpawnConfig: ({ prompt }) => {
                // Pull the freshest agentSessionId for this session/tab off the
                // sessions store - maestro-p's session-id watcher may have stamped
                // one between spawn and exit.
                let freshAgentSessionId = originalConfig.agentSessionId;
                try {
                    const sessions = deps.sessionsStore.get('sessions', []);
                    // Same compound-id caveat as the token-mode lookup above: the
                    // replay config carries the `{agentId}-ai-{tabId}` spawn id, but
                    // sessions are keyed by the bare agent id. Strip the suffix or the
                    // owner lookup misses and we never pick up the fresh agentSessionId.
                    const ownerSessionId = originalConfig.sessionId.replace(constants_1.REGEX_AI_SUFFIX, '');
                    const ownerSession = sessions.find((s) => s?.id === ownerSessionId);
                    const targetTab = ownerSession?.aiTabs?.find((t) => t?.id === originalConfig.tabId);
                    if (targetTab?.agentSessionId) {
                        freshAgentSessionId = targetTab.agentSessionId;
                    }
                }
                catch {
                    // Best-effort: stale agentSessionId is fine; resume will fall back to a new session.
                }
                if (managed) {
                    // The replay controller otherwise sends the returned config straight
                    // to ProcessManager. Dispatch the API replay through a new policy
                    // decision and executor instead. The controller accepts null as handled.
                    const replay = { ...originalConfig, prompt, agentSessionId: freshAgentSessionId,
                        sessionAdditionalDirectories: requestedDirs,
                        command: originalAgent.apiCommand ?? 'claude', args: originalAgent.apiModeArgs ?? originalConfig.args };
                    void handleProcessSpawn(replay, deps, { ...claudeContext, claudeResolvedMode: 'api',
                        claudeResolvedReason: 'limit', resolvedMaestroPBinPath: null, claudeDecisionRealBinPath: undefined })
                        .catch(error => reportSecurityNotice(deps, replay.sessionId, error.message));
                    return null;
                }
                // Sanitize the transcript we're about to `--resume` before the API
                // turn re-sends it (see helper for the full thinking-block 400
                // rationale). Best-effort: a failure must not abort the replay.
                if (freshAgentSessionId) {
                    (0, claude_transcript_sanitize_1.sanitizeClaudeTranscriptBeforeApiResume)({
                        configDirKey: resolvedConfigDirKey,
                        cwd: originalConfig.cwd,
                        agentSessionId: freshAgentSessionId,
                        sessionId: originalConfig.sessionId,
                    });
                }
                const apiArgs = (0, agent_args_1.buildAgentArgs)(originalAgent, {
                    baseArgs: originalAgent.apiModeArgs ?? originalConfig.args,
                    prompt,
                    cwd: originalConfig.cwd,
                    readOnlyMode: originalConfig.readOnlyMode,
                    modelId: originalConfig.modelId,
                    yoloMode: originalConfig.yoloMode,
                    permissionMode: originalConfig.permissionMode,
                    agentSessionId: freshAgentSessionId,
                    additionalDirectories: originalConfig.sessionAdditionalDirectories,
                });
                const replayEnv = originalCustomEnvVars ? { ...originalCustomEnvVars } : undefined;
                if (replayEnv) {
                    delete replayEnv.MAESTRO_CLAUDE_BIN;
                }
                const apiCommand = originalAgent.apiCommand ?? 'claude';
                const apiCommandToSpawn = originalConfig.sessionCustomPath || apiCommand;
                return {
                    sessionId: originalConfig.sessionId,
                    toolType: originalConfig.toolType,
                    cwd: originalConfig.cwd,
                    command: apiCommandToSpawn,
                    args: apiArgs,
                    prompt: originalEffectivePrompt,
                    requiresPty: originalAgent.requiresPty,
                    contextWindow: originalContextWindow,
                    customEnvVars: replayEnv,
                    imageArgs: originalAgent.imageArgs,
                    imagePromptBuilder: originalAgent.imagePromptBuilder,
                    promptArgs: originalAgent.promptArgs,
                    noPromptSeparator: originalAgent.noPromptSeparator,
                    projectPath: originalConfig.cwd,
                    querySource: originalConfig.querySource,
                    shellEnvVars: originalGlobalShellEnvVars,
                    tabId: originalConfig.tabId,
                };
            },
        });
    }
    // Temp file cleanup is scheduled at creation time (30s safety net)
    // so it's cleaned up even if spawn fails above.
    // Add power block reason for AI sessions (not terminals)
    // This prevents system sleep while AI is processing
    if (config.toolType !== 'terminal') {
        power_manager_1.powerManager.addBlockReason(`session:${config.sessionId}`);
    }
    // Emit SSH remote status event for renderer to update session state
    // This is emitted for all spawns (sshRemote will be null for local execution)
    const sshRemoteInfo = sshRemoteUsed
        ? {
            id: sshRemoteUsed.id,
            name: sshRemoteUsed.name,
            host: sshRemoteUsed.host,
        }
        : null;
    if (safeSend) {
        safeSend('process:ssh-remote', config.sessionId, sshRemoteInfo);
    }
    else {
        const mainWindow = getMainWindow();
        if ((0, safe_send_1.isWebContentsAvailable)(mainWindow)) {
            mainWindow.webContents.send('process:ssh-remote', config.sessionId, sshRemoteInfo);
        }
    }
    // Return spawn result with SSH remote info if used
    return {
        ...result,
        sshRemote: sshRemoteUsed
            ? {
                id: sshRemoteUsed.id,
                name: sshRemoteUsed.name,
                host: sshRemoteUsed.host,
            }
            : undefined,
    };
}
