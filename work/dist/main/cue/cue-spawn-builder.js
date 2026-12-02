"use strict";
/**
 * Cue Spawn Builder - constructs a fully resolved spawn specification
 * from a CueExecutionConfig.
 *
 * Single responsibility: given session/agent/prompt/SSH config, produce a
 * SpawnSpec (command, args, cwd, env, stdin data). No side effects beyond
 * the async SSH resolution.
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
exports.buildSpawnSpec = buildSpawnSpec;
const path = __importStar(require("path"));
const agents_1 = require("../agents");
const { unacceptedProviderDenial, requestedLaunchProtection } = require("../security/local-managed-launch");
const agent_args_1 = require("../utils/agent-args");
const ssh_spawn_wrapper_1 = require("../utils/ssh-spawn-wrapper");
const ssh_remote_resolver_1 = require("../utils/ssh-remote-resolver");
const probeRemoteMaestroP_1 = require("../agents/probeRemoteMaestroP");
const cue_env_sanitizer_1 = require("./cue-env-sanitizer");
const resolveClaudeSpawnMode_1 = require("../agents/resolveClaudeSpawnMode");
const claudeTokenMode_1 = require("../../shared/claudeTokenMode");
const querySource_1 = require("../../shared/querySource");
const spawnPath_1 = require("../utils/spawnPath");
const platformDetection_1 = require("../../shared/platformDetection");
const shellEscape_1 = require("../process-manager/utils/shellEscape");
/**
 * Whether a local command is a Windows batch-file shim (`claude.cmd`,
 * `codex.cmd`, `opencode.cmd` - what an npm global install puts on PATH).
 *
 * Node refuses to start a `.cmd` / `.bat` without a shell (`spawn EINVAL`,
 * since the CVE-2024-27980 fix), so a Cue run of such an agent failed before
 * it started (MAESTRO-R0). Same rule ChildProcessSpawner applies to desktop
 * spawns (MAESTRO-Q8).
 */
function isWindowsBatchShim(command) {
    if (!(0, platformDetection_1.isWindows)())
        return false;
    const ext = path.win32.extname(command.replace(/"/g, '')).toLowerCase();
    return ext === '.cmd' || ext === '.bat';
}
/**
 * Text cmd.exe treats as a variable reference on a command line: a `%`, at
 * least one character, and the next `%`.
 *
 * cmd.exe takes everything between two `%` signs as the name, so a name is not
 * limited to letters and digits (`%ProgramFiles(x86)%`, `%a b%`, `%=C:%`), and
 * the substring and substitution forms (`%PATH:~0,3%`, `%X:a=b%`) are the same
 * shape. On a command line (unlike in a batch file) an undefined name is left
 * as it is and `%%` has no special meaning, so `%%PATH%%` still expands the
 * inner `%PATH%`; the pair is found wherever it sits. The pattern does not ask
 * whether the name is defined: dynamic variables (`%CD%`, `%RANDOM%`,
 * `%ERRORLEVEL%`) are never in the spawn environment, names match without
 * regard to case, and a pair with a name nobody defines costs only a refusal.
 */
const CMD_PERCENT_PAIR = /%[^%]+%/;
/**
 * Why `arg` cannot reach the program intact as one argument of a cmd.exe
 * command line built with `escapeCmdArg()`, or null when it can.
 *
 * - A line break ends the command line, so the rest of the argument is lost
 *   (or runs as a second command).
 * - A `%NAME%` pair (`CMD_PERCENT_PAIR`) is expanded inside double quotes,
 *   and there is no escape for it on a command line.
 * - `^` is literal inside double quotes, so the `^^` that `escapeCmdArg()`
 *   writes arrives doubled.
 *
 * A `%` with no partner (`100%`, `%20`, `50% off`) and an empty `%%` pass
 * unchanged: cmd.exe leaves them alone on a command line, and npm's `.cmd`
 * shim forwards its arguments with a bare `%*`, which is not expanded a second
 * time. A shim that forwards through `CALL` would expand them again; that is
 * the shim's own parsing, outside what this rule can see. Two lone `%` in
 * DIFFERENT arguments do form a pair on the joined line, but `escapeCmdArg()`
 * quotes every argument holding a `%`, so that name always contains a `"`,
 * which no variable Windows defines has.
 *
 * Same rule, name and wording as rc's `cmdShellArgProblem()` in
 * `src/shared/maestro-lib/launch/windows-command.ts`, which main does not have
 * yet, and the cue-spawn-builder tests run the same cases as rc's
 * `windows-command.test.ts`: change both together. When main is merged into
 * rc, rc's builder (which imports that one) wins this file and this copy goes.
 */
function cmdShellArgProblem(arg) {
    if (/[\r\n]/.test(arg))
        return 'it contains a line break, which ends a cmd.exe command line';
    if (CMD_PERCENT_PAIR.test(arg)) {
        return 'it contains a %NAME% pair, which cmd.exe expands as a variable';
    }
    if (arg.includes('^'))
        return 'it contains ^, which cmd.exe would pass on doubled';
    return null;
}
/**
 * A bare flag name: `--long-name` or a single-letter `-c`. Anything else that
 * starts with `-` can carry a value of its own (`-pSECRET`, a value that
 * happens to start with a dash), so it is never named in a message.
 */
const CMD_SHELL_FLAG_NAME = /^(--[A-Za-z][A-Za-z0-9-]*|-[A-Za-z])$/;
/**
 * Name `args[index]` for a refusal message without quoting it. A value can be
 * a credential (a custom `--api-key=...`), and the message lands in the Cue log
 * and the run history; a bare flag name is not a secret, so a value is named by
 * the flag it belongs to, and anything else by its position.
 */
function describeCmdShellArg(args, index, promptArgs) {
    const arg = args[index];
    if (promptArgs.has(arg))
        return 'the prompt';
    const eq = arg.indexOf('=');
    if (eq > 0 && CMD_SHELL_FLAG_NAME.test(arg.slice(0, eq))) {
        return `the value of ${arg.slice(0, eq)}`;
    }
    const previous = index > 0 ? args[index - 1] : undefined;
    if (previous !== undefined && CMD_SHELL_FLAG_NAME.test(previous)) {
        return `the value of ${previous}`;
    }
    return `argument ${index + 1}`;
}
// ─── Public API ──────────────────────────────────────────────────────────────
/**
 * Build a SpawnSpec from the given execution config.
 *
 * Follows the same pipeline as `process:spawn` IPC handler:
 * 1. Look up agent definition and capabilities
 * 2. Build base args via buildAgentArgs
 * 3. Apply config overrides (custom model, args, env)
 * 4. Apply SSH wrapping if enabled
 * 5. Append prompt to args for local execution
 */
async function buildSpawnSpec(config, substitutedPrompt) {
    const { session, toolType, projectRoot, sshRemoteConfig, customPath, customArgs, customEnvVars, customModel, customEffort, customServiceTier, sshStore, agentConfigValues, } = config;
    const refusal = unacceptedProviderDenial(toolType, sshRemoteConfig?.enabled);
    if (refusal) return { ok: false, message: refusal };
    // 1. Look up agent definition
    const agentDef = (0, agents_1.getAgentDefinition)(toolType);
    if (!agentDef) {
        return { ok: false, message: `Unknown agent type: ${toolType}` };
    }
    // 2. Build args following the same pipeline as process:spawn
    const agentConfig = {
        ...agentDef,
        available: true,
        path: customPath || agentDef.command,
        capabilities: (0, agents_1.getAgentCapabilities)(toolType),
    };
    const remote = sshRemoteConfig?.enabled === true;
    if (remote && !sshStore) return { ok: false, message: 'Cue SSH remote could not be resolved.' };
    const permissionMode = agentConfig.capabilities.supportsStandardPermissionMode ? 'standard' : 'full';
    const overrides = {
        agentConfigValues: agentConfigValues ?? {},
        sessionCustomModel: customModel, sessionCustomEffort: customEffort,
        antigravityRemoteId: remote ? sshRemoteConfig?.remoteId : undefined,
        sessionCustomServiceTier: customServiceTier, isSshEnabled: remote,
        sessionCustomArgs: customArgs, sessionCustomEnvVars: customEnvVars, permissionMode,
    };
    const sanitizeEnv = env => (0, cue_env_sanitizer_1.sanitizeCustomEnvVars)(env, config.onLog).sanitized;
    // Token source resolution needs the same sanitized environment as the eventual command.
    const effectiveEnvVars = sanitizeEnv({ ...agentDef.defaultEnvVars, ...(customEnvVars ?? agentConfigValues?.customEnvVars) });
    let command = customPath || agentDef.command;
    let sshStdinScript;
    let sshRemoteCommand;
    let stdinPrompt;
    // The args step 5 appended to carry the prompt locally, so a cmd.exe refusal
    // can say it was the prompt.
    let promptArgv = [];
    let sshRemoteUsed;
    // 3b. Resolve the Claude token source (TUI / API / dynamic) the same way the
    // desktop `process:spawn` handler does, so a Cue run honors the triggering
    // agent's selection. The decision is computed here (the command + sanitized
    // env are now known) but APPLIED after the prompt is appended below, so
    // maestro-p's "prompt is the trailing positional" contract stays intact.
    // SSH spawns resolve to `api` (the resolver short-circuits on sshEnabled),
    // because maestro-p needs the local TUI and SSH runs `claude --print`.
    // Over SSH, warm the remote maestro-p probe BEFORE resolving so a headless Cue
    // spawn falls a remote TUI selection back to API instead of exiting 127 when
    // maestro-p isn't installed on the remote (no UI/readiness probe runs first).
    let remoteMaestroPAvailable;
    if (sshRemoteConfig?.enabled && sshStore) {
        const sshRemote = (0, ssh_remote_resolver_1.getSshRemoteConfig)(sshStore, {
            sessionSshConfig: sshRemoteConfig,
        }).config;
        if (sshRemote) {
            remoteMaestroPAvailable = await (0, probeRemoteMaestroP_1.ensureRemoteMaestroPProbed)(sshRemote);
        }
    }
    const tokenMode = (0, claudeTokenMode_1.getClaudeTokenMode)({
        enableMaestroP: config.enableMaestroP,
        maestroPMode: config.maestroPMode,
    }, 
    // Remote agents default to the TUI when the user hasn't chosen, unless the
    // remote has no maestro-p to run it (then API).
    { sshEnabled: !!sshRemoteConfig?.enabled, sshMaestroPAvailable: remoteMaestroPAvailable });
    const claudeSpawnDecision = (0, resolveClaudeSpawnMode_1.resolveClaudeSpawnMode)({
        agent: {
            id: agentDef.id,
            interactiveCommand: agentDef.interactiveCommand,
            interactiveModeArgs: agentDef.interactiveModeArgs,
            defaultEnvVars: agentDef.defaultEnvVars,
        },
        tokenMode,
        sshEnabled: !!sshRemoteConfig?.enabled,
        // Lets the resolver fall a remote TUI spawn back to API when the remote
        // has no maestro-p on its PATH (avoids exit 127).
        sshRemoteId: sshRemoteConfig?.remoteId ?? undefined,
        command,
        sessionCustomPath: config.customPath,
        sessionCustomEnvVars: effectiveEnvVars,
        maestroPPath: config.maestroPPath,
        now: new Date(),
    });
    let launch;
    try {
        launch = await (0, agent_args_1.prepareDelegatedLaunch)({
            entryPoint: 'cue', maestroSessionId: session?.id, sessionId: config.runId ? `cue-${config.runId}` : undefined,
            reconfirmation: config.reconfirmation, ...requestedLaunchProtection(config),
            agent: agentConfig, permissionMode, cwd: projectRoot, command,
            prompt: substitutedPrompt, additionalDirectories: session?.additionalDirectories,
            claudeResolvedMode: claudeSpawnDecision.mode, isSshEnabled: remote, overrides,
            headlessTimeoutMs: Math.min(config.timeoutMs ?? 1800000, 3600000),
        }, {
            dataDir: config.dataDir, dispatchMethod: toolType === 'antigravity' ? 'wrapHeadlessSpec' : 'wrapSpawnSpec',
            prepareSecurityLaunch: config.prepareSecurityLaunch,
            warn: message => config.onLog?.('warn', message),
        });
    } catch (error) {
        return { ok: false, message: error.message, code: error.code };
    }
    const finalArgs = launch.args;
    let spawnArgs = finalArgs;
    let spawnCwd = launch.cwd;
    let spawnEnvVars = sanitizeEnv(launch.effectiveCustomEnvVars);
    // A Cue run is the agent working in its own project root, so a TUI run may
    // accept claude's folder-trust prompt there (#1872).
    const acceptWorkspaceTrust = (0, resolveClaudeSpawnMode_1.isAgentOwnWorkingDirectory)(projectRoot, session);
    // 4. Apply SSH wrapping if configured
    if (sshRemoteConfig?.enabled && sshStore) {
        // Claude interactive/dynamic over SSH runs maestro-p on the remote host
        // (must be on its PATH) to drive the remote TUI on the Max subscription,
        // honoring the Cue run's configured timeout as the idle budget. Returns
        // null for the API path, leaving the SSH config on the plain claude binary.
        const remoteInteractive = (0, resolveClaudeSpawnMode_1.buildRemoteInteractiveSpawn)({
            decision: claudeSpawnDecision,
            interactiveModeArgs: agentDef.interactiveModeArgs,
            remoteClaudeBin: claudeSpawnDecision.claudeRealBinPath,
            maxWaitSeconds: Math.ceil(config.timeoutMs / 1000),
            acceptWorkspaceTrust,
        });
        const sshWrapConfig = {
            command,
            args: remoteInteractive ? [...remoteInteractive.prependArgs, ...finalArgs] : finalArgs,
            cwd: projectRoot,
            prompt: substitutedPrompt,
            customEnvVars: remoteInteractive
                ? { ...spawnEnvVars, ...remoteInteractive.env }
                : spawnEnvVars,
            agentBinaryName: remoteInteractive ? remoteInteractive.command : agentDef.binaryName,
            promptArgs: agentDef.promptArgs,
            noPromptSeparator: agentDef.noPromptSeparator,
            querySource: 'cue',
        };
        const sshResult = await (0, ssh_spawn_wrapper_1.wrapSpawnWithSsh)(sshWrapConfig, sshRemoteConfig, sshStore);
        // The wrapper hands back the LOCAL config when the remote is missing or
        // disabled, still carrying the remote's cwd. Running that would leak the
        // prompt to this machine against the wrong (or no) directory.
        if (!sshResult.sshRemoteUsed) {
            return { ok: false, message: (0, ssh_spawn_wrapper_1.sshUnresolvedRemoteMessage)(sshRemoteConfig) };
        }
        command = sshResult.command;
        spawnArgs = sshResult.args;
        spawnCwd = sshResult.cwd;
        spawnEnvVars = sshResult.customEnvVars;
        sshStdinScript = sshResult.sshStdinScript;
        sshRemoteCommand = sshResult.sshRemoteCommand;
        stdinPrompt = sshResult.prompt;
        sshRemoteUsed = sshResult.sshRemoteUsed;
    }
    // A local maestro-p run reads the prompt as its trailing positional (step 6).
    const runsMaestroPLocally = !sshRemoteUsed &&
        claudeSpawnDecision.mode === 'interactive' &&
        !!claudeSpawnDecision.maestroPBinPath;
    // 5. Append prompt as a positional CLI argument when the SSH wrapper
    // was not requested. An unresolved SSH target has already failed above.
    //
    // A Windows `.cmd` / `.bat` shim has to start through cmd.exe (below), and
    // cmd.exe ends the command at the first line break, so a multi-line prompt
    // in argv would arrive cut short. An agent that reads its prompt from stdin
    // gets it there instead, as the desktop spawn does on Windows.
    if (!sshRemoteUsed &&
        !runsMaestroPLocally &&
        isWindowsBatchShim(command) &&
        agentConfig.capabilities?.supportsPromptViaStdin) {
        if (agentDef.stdinPromptArgs) {
            spawnArgs = [...spawnArgs, ...agentDef.stdinPromptArgs];
        }
        stdinPrompt = substitutedPrompt;
    }
    else if (!sshRemoteUsed) {
        if (agentDef.promptArgs) {
            promptArgv = agentDef.promptArgs(substitutedPrompt);
        }
        else if (agentDef.noPromptSeparator) {
            promptArgv = [substitutedPrompt];
        }
        else {
            promptArgv = ['--', substitutedPrompt];
        }
        spawnArgs = [...spawnArgs, ...promptArgv];
    }
    // 6. Realize an interactive (maestro-p) decision for local spawns. Applied
    // AFTER the prompt append so the maestro-p script + interactive flags come
    // FIRST and the prompt stays LAST (maestro-p strips the headless-only flags,
    // forwards the rest to the claude TUI, and reads the trailing positional as
    // the prompt). The injected MAESTRO_CLAUDE_BIN flows into the spec env below
    // via spawnEnvVars. SSH was already handled above and resolves to `api`.
    if (runsMaestroPLocally) {
        const applied = (0, resolveClaudeSpawnMode_1.applyClaudeSpawnDecision)({
            decision: claudeSpawnDecision,
            interactiveModeArgs: agentDef.interactiveModeArgs,
            command,
            args: spawnArgs,
            customEnvVars: spawnEnvVars,
            // Honor the Cue run's configured timeout as maestro-p's idle budget
            // (`--max-wait`) instead of its 300s default. Without this a Cue
            // prompt dispatch through maestro-p was capped at 300s regardless of
            // `timeout_minutes`, killing every long-running background turn.
            maxWaitSeconds: Math.ceil(config.timeoutMs / 1000),
            acceptWorkspaceTrust,
        });
        command = applied.command;
        spawnArgs = applied.args;
        spawnEnvVars = applied.customEnvVars;
    }
    let headlessPlan;
    if (launch.bindHeadlessArgs) {
        try { headlessPlan = launch.bindHeadlessArgs(spawnArgs); }
        catch (error) { return { ok: false, message: error.message }; }
    }
    // 7. A local Windows `.cmd` / `.bat` shim starts through cmd.exe, with every
    // argument escaped for it and a command path containing spaces quoted
    // (cmd.exe would split "C:\Users\First Last\...\claude.cmd"), matching
    // ChildProcessSpawner.
    //
    // Every argument rides the cmd.exe command line: the agent's own flags, the
    // model, custom args, and the prompt when the agent cannot read it from
    // stdin (omp). One that cmd.exe would cut off or rewrite fails the run here
    // rather than handing the agent different instructions, as rc's
    // planSessionTurn does.
    let shell;
    const nativeDsh = launch.protectionLevel === 'provider_sandbox' && toolType === 'deepseek-harness';
    if (!sshRemoteUsed && !nativeDsh && isWindowsBatchShim(command)) {
        const promptArgs = new Set(promptArgv);
        for (const [index, arg] of spawnArgs.entries()) {
            const problem = cmdShellArgProblem(arg);
            if (!problem)
                continue;
            const what = describeCmdShellArg(spawnArgs, index, promptArgs);
            return {
                ok: false,
                message: `${agentDef.name} at ${command} only starts through cmd.exe, which cannot pass ${what} intact: ${problem}`,
            };
        }
        shell = true;
        spawnArgs = (0, shellEscape_1.escapeCmdArgs)(spawnArgs);
        if (/\s/.test(command) && !command.startsWith('"')) {
            command = `"${command}"`;
        }
    }
    const spec = {
        command,
        args: spawnArgs,
        cwd: spawnCwd,
        env: {
            ...process.env,
            // A Dock/Finder launch hands Maestro launchd's bare PATH
            // (/usr/bin:/bin:/usr/sbin:/sbin), so inheriting it verbatim leaves the
            // agent and every tool it shells out to blind to Homebrew and other
            // user installs. Same PATH the desktop agent spawn builds (#1573).
            PATH: (0, spawnPath_1.buildSpawnPath)(),
            ...(spawnEnvVars || {}),
            // Stamped after the user's own vars: a Cue run is a Cue run no matter
            // what the agent's env overrides say. Without this every downstream
            // consumer of the spawned process (Claude Code hooks, telemetry
            // sidecars) sees a turn indistinguishable from one the user typed,
            // because Cue prompts ARE the user's words from cue.yaml.
            [querySource_1.QUERY_SOURCE_ENV_VAR]: 'cue',
        },
        sshStdinScript,
        sshRemoteCommand,
        stdinPrompt,
        shell,
        sshRemoteUsed,
    };
    if (!launch.execution) return { ok: true, spec };
    // Cue's lifecycle calls child_process.spawn with the returned command. Bind isolation
    // to that executable and its final argv, including cmd.exe/maestro-p transports.
    try {
        const wrapped = headlessPlan
            ? await launch.execution.wrapHeadlessSpec(spec, headlessPlan)
            : await launch.execution.wrapSpawnSpec(spec);
        if (!wrapped?.command || !Array.isArray(wrapped.args)) throw new Error('隔离执行器未返回有效的 Cue 启动参数。');
        return { ok: true, spec: wrapped };
    } catch (error) {
        return { ok: false, message: error.message };
    }
}
