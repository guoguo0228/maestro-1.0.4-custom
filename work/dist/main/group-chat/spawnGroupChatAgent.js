"use strict";
/**
 * @file spawnGroupChatAgent.ts
 * @description Centralized spawn helper for Group Chat agent processes.
 *
 * Every spawn site in the Group Chat router (moderator, participant, synthesis,
 * recovery) follows the same pattern: maybe SSH-wrap the command, apply
 * Windows-specific shell/stdin config, then call `processManager.spawn`. This
 * helper consolidates that sequence so each call site only needs to describe
 * the semantic spawn intent rather than repeat the mechanics.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.spawnGroupChatAgent = spawnGroupChatAgent;
const group_chat_storage_1 = require("./group-chat-storage");
const agent_args_1 = require("../utils/agent-args");
const ssh_spawn_wrapper_1 = require("../utils/ssh-spawn-wrapper");
const ssh_remote_resolver_1 = require("../utils/ssh-remote-resolver");
const probeRemoteMaestroP_1 = require("../agents/probeRemoteMaestroP");
const group_chat_config_1 = require("./group-chat-config");
const platformDetection_1 = require("../../shared/platformDetection");
const group_chat_turn_metrics_1 = require("./group-chat-turn-metrics");
const resolveClaudeSpawnMode_1 = require("../agents/resolveClaudeSpawnMode");
/**
 * Spawn a Group Chat agent process with SSH + Windows shell handling applied.
 *
 * The helper:
 * 1. Optionally wraps the command with SSH (when `sshRemoteConfig.enabled`)
 * 2. Applies Windows-specific shell/stdin config (skipped for SSH)
 * 3. Calls `processManager.spawn` with the resolved config
 *
 * All four legacy call sites (moderator, participant, synthesis, recovery) used
 * this exact sequence with only cosmetic differences - see git history for the
 * inline versions this replaces.
 */
async function spawnGroupChatAgent(config) {
    const { sessionId, agentId, agent, args, cwd, prompt, customEnvVars, agentConfigValues, sshRemoteConfig, sshStore, processManager, readOnlyMode = false, debugLabel, } = config;
    const baseCommand = config.command ?? agent.path ?? agent.command;
    let spawnCommand = baseCommand;
    let spawnArgs = args;
    let spawnCwd = cwd;
    let spawnPrompt = prompt;
    let spawnEnvVars = customEnvVars;
    let spawnSshStdinScript;
    let spawnSshRemoteCommand;
    // Over SSH, warm the remote maestro-p probe BEFORE resolving so a remote TUI
    // selection falls back to API instead of exiting 127 when maestro-p isn't
    // installed on the remote (the resolver reads this from the cache).
    if (sshRemoteConfig?.enabled && sshStore) {
        const sshRemote = (0, ssh_remote_resolver_1.getSshRemoteConfig)(sshStore, {
            sessionSshConfig: sshRemoteConfig,
        }).config;
        if (sshRemote) {
            await (0, probeRemoteMaestroP_1.ensureRemoteMaestroPProbed)(sshRemote);
        }
    }
    // Resolve the Claude token source (maestro-p TUI vs `claude --print`) and,
    // for the interactive/dynamic case, rewrite the spawn to run maestro-p via
    // process.execPath. The resolver returns API for non-Claude agents and SSH
    // spawns, so this is a no-op outside the local Claude Code interactive path.
    // maestro-p reads the prompt the same way claude does (positional after the
    // args processManager appends), so prompt delivery is unchanged.
    const claudeDecision = (0, resolveClaudeSpawnMode_1.resolveClaudeSpawnMode)({
        agent,
        tokenMode: config.tokenMode ?? 'api',
        sshEnabled: !!sshRemoteConfig?.enabled,
        // Lets the resolver fall a remote TUI spawn back to API when the remote
        // has no maestro-p on its PATH (avoids exit 127).
        sshRemoteId: sshRemoteConfig?.remoteId ?? undefined,
        command: baseCommand,
        sessionCustomEnvVars: customEnvVars,
        maestroPPath: config.maestroPPath,
        now: new Date(),
    });
    if (claudeDecision.mode === 'interactive' && claudeDecision.maestroPBinPath) {
        const applied = (0, resolveClaudeSpawnMode_1.applyClaudeSpawnDecision)({
            decision: claudeDecision,
            interactiveModeArgs: agent.interactiveModeArgs,
            command: baseCommand,
            args,
            customEnvVars,
            maxWaitSeconds: config.maxWaitSeconds,
            acceptWorkspaceTrust: config.acceptWorkspaceTrust,
        });
        spawnCommand = applied.command;
        spawnArgs = applied.args;
        spawnEnvVars = applied.customEnvVars;
        if (debugLabel) {
            console.log(`[GroupChat:Debug] ${debugLabel} resolved to maestro-p (tokenMode=${config.tokenMode})`);
        }
    }
    // Apply SSH wrapping if configured
    if (sshRemoteConfig?.enabled && !sshStore) {
        throw new Error(`SSH remote is enabled but sshStore is not available for ${debugLabel ?? sessionId}`);
    }
    if (sshStore && sshRemoteConfig?.enabled) {
        if (debugLabel) {
            console.log(`[GroupChat:Debug] Applying SSH wrapping for ${debugLabel}...`);
        }
        // Claude interactive/dynamic over SSH runs maestro-p on the remote host
        // (must be on its PATH) to drive the remote TUI on the Max subscription.
        // Returns null for the API path, leaving the SSH config untouched.
        const remoteInteractive = (0, resolveClaudeSpawnMode_1.buildRemoteInteractiveSpawn)({
            decision: claudeDecision,
            interactiveModeArgs: agent.interactiveModeArgs,
            remoteClaudeBin: claudeDecision.claudeRealBinPath,
            maxWaitSeconds: config.maxWaitSeconds,
            acceptWorkspaceTrust: config.acceptWorkspaceTrust,
        });
        if (remoteInteractive && debugLabel) {
            console.log(`[GroupChat:Debug] ${debugLabel} resolved to remote maestro-p over SSH (tokenMode=${config.tokenMode})`);
        }
        const sshWrapped = await (0, ssh_spawn_wrapper_1.wrapSpawnWithSsh)({
            command: baseCommand,
            args: remoteInteractive ? [...remoteInteractive.prependArgs, ...args] : args,
            cwd,
            prompt,
            customEnvVars: remoteInteractive
                ? { ...(customEnvVars ?? {}), ...remoteInteractive.env }
                : customEnvVars,
            promptArgs: agent.promptArgs,
            noPromptSeparator: agent.noPromptSeparator,
            agentBinaryName: remoteInteractive ? remoteInteractive.command : agent.binaryName,
        }, sshRemoteConfig, sshStore);
        // wrapSpawnWithSsh quietly hands back the unmodified local config when the
        // remote cannot be resolved. Taking it would run this agent on the user's
        // own machine against the REMOTE's cwd - the participant would either fail
        // on a missing directory or, worse, succeed against the wrong files. The
        // user opted into a remote host, so fail loudly instead of degrading.
        if (!sshWrapped.sshRemoteUsed) {
            throw new Error((0, ssh_spawn_wrapper_1.sshUnresolvedRemoteMessage)(sshRemoteConfig));
        }
        spawnCommand = sshWrapped.command;
        spawnArgs = sshWrapped.args;
        spawnCwd = sshWrapped.cwd;
        spawnPrompt = sshWrapped.prompt;
        spawnEnvVars = sshWrapped.customEnvVars;
        spawnSshStdinScript = sshWrapped.sshStdinScript;
        spawnSshRemoteCommand = sshWrapped.sshRemoteCommand;
        if (sshWrapped.sshRemoteUsed && debugLabel) {
            console.log(`[GroupChat:Debug] SSH remote used for ${debugLabel}: ${sshWrapped.sshRemoteUsed.name}`);
        }
    }
    // Get Windows-specific spawn config (shell, stdin mode) - skipped for SSH
    const winConfig = (0, group_chat_config_1.getWindowsSpawnConfig)(agentId, sshRemoteConfig ?? undefined);
    // Windows counts the entire command line toward its limit, including quoted chat history.
    // agy reads one user event from stdin for this turn, then exits at EOF.
    if (agentId === 'antigravity' && (0, platformDetection_1.isWindows)() && !sshRemoteConfig?.enabled) {
        spawnArgs = [...spawnArgs, '--input-format', 'stream-json'];
    }
    if (winConfig.shell && debugLabel) {
        console.log(`[GroupChat:Debug] Windows shell config for ${debugLabel}: ${winConfig.shell}`);
    }
    // Start the clock at the single choke point every turn shape goes through
    // (moderator, participant, synthesis, recovery), so a new spawn site is
    // measured without having to remember to opt in.
    if (config.workspacePath && !sshRemoteConfig?.enabled)
        await (0, group_chat_storage_1.validateGroupWorkspace)(config.workspacePath);
    config.signal?.throwIfAborted();
    const spawnResult = await processManager.spawn({
        sessionId,
        toolType: agentId,
        cwd: spawnCwd,
        command: spawnCommand,
        args: spawnArgs,
        readOnlyMode,
        permissionMode: config.permissionMode ?? (readOnlyMode ? 'readonly' : 'standard'),
        grantSessionId: config.grantSessionId,
        sessionAdditionalDirectories: config.additionalDirectories,
        yoloMode: config.permissionMode === 'full',
        prompt: spawnPrompt,
        contextWindow: (0, agent_args_1.getContextWindowValue)(agent, agentConfigValues ?? {}),
        customEnvVars: spawnEnvVars,
        promptArgs: agent.promptArgs,
        noPromptSeparator: agent.noPromptSeparator,
        shell: winConfig.shell,
        runInShell: winConfig.runInShell,
        sendPromptViaStdin: winConfig.sendPromptViaStdin,
        sendPromptViaStdinRaw: winConfig.sendPromptViaStdinRaw,
        sshStdinScript: spawnSshStdinScript,
        sshRemoteCommand: spawnSshRemoteCommand,
    });
    if (!spawnResult.success) {
        const detail = spawnResult.errorCode ? '（' + spawnResult.errorCode + '）' : '';
        throw new Error(agentId + ' 进程启动失败' + detail);
    }
    (0, group_chat_turn_metrics_1.beginGroupChatTurn)(sessionId, { agentType: agentId });
    return spawnResult;
}
