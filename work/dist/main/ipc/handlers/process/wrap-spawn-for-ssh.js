"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.wrapSpawnForSsh = wrapSpawnForSsh;
const resolveClaudeSpawnMode_1 = require("../../../agents/resolveClaudeSpawnMode");
const platformDetection_1 = require("../../../../shared/platformDetection");
const logger_1 = require("../../../utils/logger");
const ssh_remote_resolver_1 = require("../../../utils/ssh-remote-resolver");
const ssh_command_builder_1 = require("../../../utils/ssh-command-builder");
const ssh_spawn_wrapper_1 = require("../../../utils/ssh-spawn-wrapper");
const querySource_1 = require("../../../../shared/querySource");
const streamJsonBuilder_1 = require("../../../process-manager/utils/streamJsonBuilder");
const LOG_CONTEXT = '[ProcessManager]';
/**
 * Detect SSH remote config and wrap the spawn command for stdin-script execution.
 */
async function wrapSpawnForSsh(input) {
    const { config, agent, claudeContext, commandToSpawn: initialCommand, argsToSpawn: initialArgs, headlessArgs, customEnvVarsToPass: initialCustomEnvVars, effectiveCustomEnvVars, effectivePrompt, globalShellEnvVars, useShell: initialUseShell, shellToUse: initialShellToUse, settingsStore, } = input;
    let commandToSpawn = initialCommand;
    let argsToSpawn = initialArgs;
    let useShell = initialUseShell;
    let shellToUse = initialShellToUse;
    let sshRemoteUsed = null;
    let customEnvVarsToPass = initialCustomEnvVars;
    let sshStdinScript;
    let sshRemoteCommand;
    const { isClaudeCode, claudeResolvedMode, claudeResolvedReason, claudeDecisionRealBinPath, claudeResolvedRemote, acceptWorkspaceTrust, } = claudeContext;
    // ========================================================================
    // SSH Remote Execution: Detect and wrap command for remote execution
    // Terminal sessions are always local (they need PTY for shell interaction)
    // ========================================================================
    // Only consider SSH remote for non-terminal AI agent sessions
    // SSH is session-level ONLY - no agent-level or global defaults
    // Log SSH evaluation on Windows for debugging
    if ((0, platformDetection_1.isWindows)()) {
        logger_1.logger.info(`Evaluating SSH remote config`, LOG_CONTEXT, {
            toolType: config.toolType,
            isTerminal: config.toolType === 'terminal',
            hasSessionSshRemoteConfig: !!config.sessionSshRemoteConfig,
            sshEnabled: config.sessionSshRemoteConfig?.enabled,
            willUseSsh: config.toolType !== 'terminal' && config.sessionSshRemoteConfig?.enabled,
        });
    }
    if (config.toolType !== 'terminal' && config.sessionSshRemoteConfig?.enabled) {
        // Session-level SSH config provided - resolve and use it
        logger_1.logger.info(`Using session-level SSH config`, LOG_CONTEXT, {
            sessionId: config.sessionId,
            enabled: config.sessionSshRemoteConfig.enabled,
            remoteId: config.sessionSshRemoteConfig.remoteId,
        });
        // Resolve effective SSH remote configuration
        const sshStoreAdapter = (0, ssh_remote_resolver_1.createSshRemoteStoreAdapter)(settingsStore);
        const sshResult = (0, ssh_remote_resolver_1.getSshRemoteConfig)(sshStoreAdapter, {
            sessionSshConfig: config.sessionSshRemoteConfig,
        });
        if (sshResult.config) {
            // SSH remote is configured - use stdin-based execution
            // This completely bypasses shell escaping issues by sending the script via stdin
            sshRemoteUsed = sshResult.config;
            // Claude interactive/dynamic over SSH: run maestro-p on the remote
            // host (it strips the headless flags, drives the remote claude TUI
            // on the Max subscription, and reads the prompt from the stdin
            // passthrough below) instead of `claude --print`. maestro-p must be
            // installed on the remote PATH. For the API path this is null and
            // the spawn stays on the plain claude binary.
            const remoteInteractive = isClaudeCode && claudeResolvedMode === 'interactive' && claudeResolvedRemote
                ? (0, resolveClaudeSpawnMode_1.buildRemoteInteractiveSpawn)({
                    decision: {
                        mode: 'interactive',
                        reason: claudeResolvedReason,
                        maestroPBinPath: null,
                        remote: true,
                        claudeRealBinPath: claudeDecisionRealBinPath,
                    },
                    interactiveModeArgs: agent?.interactiveModeArgs,
                    remoteClaudeBin: claudeDecisionRealBinPath,
                    maxWaitSeconds: config.maestroPMaxWaitSeconds,
                    acceptWorkspaceTrust,
                })
                : null;
            // Determine the command to run on the remote host
            const remoteCommand = remoteInteractive?.command ||
                config.sessionCustomPath ||
                agent?.binaryName ||
                config.command;
            // Build the SSH command with stdin script
            // The script contains PATH setup, cd, env vars, and the actual command
            // This eliminates all shell escaping issues
            //
            // IMPORTANT: ALL agent prompts are passed via stdin passthrough for SSH.
            // Benefits:
            // - Avoids CLI argument length limits (128KB-2MB depending on OS)
            // - No shell escaping needed - prompt is never parsed by any shell
            // - Works with any prompt content (quotes, newlines, special chars)
            // - Simpler code - no heredoc or delimiter collision detection
            //
            // How it works: bash reads the script, `exec` replaces bash with the agent,
            // and the agent reads the remaining stdin (the prompt) directly.
            //
            // IMAGE SUPPORT: When images are present, the approach depends on the agent:
            // - Stream-json agents (Claude Code): Images are embedded as base64 in the
            //   stream-json message sent via stdin passthrough. --input-format stream-json
            //   is added to args so the agent parses the JSON+base64 message correctly.
            // - File-based agents (Codex, OpenCode): Images are decoded from base64 into
            //   temp files on the remote host via the SSH script, then passed as CLI args
            //   (e.g., -i /tmp/image.png for Codex, -f /tmp/image.png for OpenCode).
            const hasImages = config.images && config.images.length > 0;
            // Prepend the interactive flags ahead of the headless arg list when
            // running maestro-p on the remote (it forwards the interactive flags
            // to the TUI and strips the headless ones). No-op for the API path.
            let sshArgs = remoteInteractive
                ? [...remoteInteractive.prependArgs, ...headlessArgs]
                : headlessArgs;
            let stdinInput = effectivePrompt;
            if (hasImages && effectivePrompt && agent?.capabilities?.supportsStreamJsonInput) {
                // Stream-json agent (Claude Code): embed images in the stdin message
                stdinInput = (0, streamJsonBuilder_1.buildStreamJsonMessage)(effectivePrompt, config.images) + '\n';
                if (!sshArgs.includes('--input-format')) {
                    sshArgs = [...sshArgs, '--input-format', 'stream-json'];
                }
                logger_1.logger.info(`SSH: using stream-json stdin for images`, LOG_CONTEXT, {
                    sessionId: config.sessionId,
                    imageCount: config.images.length,
                });
            }
            // Determine if this is a resume with prompt-embed images
            // agentSessionId presence indicates resume; imageResumeMode tells us to embed paths in prompt
            const isResumeWithImages = hasImages &&
                agent?.capabilities?.imageResumeMode === 'prompt-embed' &&
                config.agentSessionId;
            // Merge global environment variables with session custom env vars
            // Session vars take precedence over global vars. Remote interactive
            // adds MAESTRO_CLAUDE_BIN only when a custom remote claude path is
            // set (otherwise maestro-p defaults to `claude` on the remote PATH).
            const mergedSshEnvVars = {
                ...globalShellEnvVars,
                ...(effectiveCustomEnvVars || {}),
                ...(remoteInteractive?.env || {}),
                // Only this map crosses to the remote host, so the turn-origin
                // marker that buildChildProcessEnv() stamps locally has to be
                // re-stated here or every SSH turn looks hand-typed.
                [querySource_1.QUERY_SOURCE_ENV_VAR]: config.querySource ?? querySource_1.DEFAULT_QUERY_SOURCE,
            };
            const sshCommand = await (0, ssh_command_builder_1.buildSshCommandWithStdin)(sshResult.config, {
                command: remoteCommand,
                args: sshArgs,
                cwd: config.cwd,
                env: mergedSshEnvVars,
                // prompt is not passed as CLI arg - it goes via stdinInput
                stdinInput,
                // File-based image agents (Codex, OpenCode): pass images for remote temp file creation
                // Also needed for resume-with-prompt-embed (still creates temp files, just no -i args)
                images: hasImages &&
                    (agent?.imageArgs || agent?.imagePromptBuilder) &&
                    !agent?.capabilities?.supportsStreamJsonInput
                    ? config.images
                    : undefined,
                imageArgs: hasImages && agent?.imageArgs && !agent?.capabilities?.supportsStreamJsonInput
                    ? agent.imageArgs
                    : undefined,
                imagePromptBuilder: hasImages && agent?.imagePromptBuilder && !agent?.capabilities?.supportsStreamJsonInput
                    ? agent.imagePromptBuilder
                    : undefined,
                // Signal resume mode for prompt embedding instead of -i CLI args
                imageResumeMode: isResumeWithImages ? 'prompt-embed' : undefined,
            });
            commandToSpawn = sshCommand.command;
            argsToSpawn = sshCommand.args;
            sshStdinScript = sshCommand.stdinScript;
            sshRemoteCommand = sshCommand.remoteCommandLine;
            // For SSH, env vars are passed in the stdin script, not locally
            customEnvVarsToPass = undefined;
            // CRITICAL: When using SSH, do NOT use shell execution
            // SSH needs direct stdin/stdout/stderr access for the script passthrough to work
            // Running SSH through a shell breaks stdin passthrough and the agent never gets the script
            useShell = false;
            shellToUse = undefined;
            logger_1.logger.info(`SSH command built with stdin passthrough`, LOG_CONTEXT, {
                sessionId: config.sessionId,
                toolType: config.toolType,
                sshBinary: sshCommand.command,
                sshArgsCount: sshCommand.args.length,
                remoteCommand,
                remoteCwd: config.cwd,
                promptLength: config.prompt?.length,
                stdinScriptLength: sshCommand.stdinScript?.length,
                hasImages,
                imageCount: config.images?.length,
            });
        }
        else {
            // The early guard in handleProcessSpawn saw this remote, but several
            // awaits have run since (the remote maestro-p probe can be a real SSH
            // round trip). A remote deleted or disabled in that window must not
            // fall through to a local spawn with the remote's cwd.
            throw new Error((0, ssh_spawn_wrapper_1.sshUnresolvedRemoteMessage)(config.sessionSshRemoteConfig));
        }
    }
    return {
        commandToSpawn,
        argsToSpawn,
        sshRemoteUsed,
        customEnvVarsToPass,
        sshStdinScript,
        sshRemoteCommand,
        useShell,
        shellToUse,
    };
}
