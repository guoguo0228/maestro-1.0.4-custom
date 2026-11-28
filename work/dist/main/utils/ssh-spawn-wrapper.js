"use strict";
/**
 * SSH Spawn Wrapper Utility
 *
 * Provides a reusable function to wrap spawn configurations with SSH remote execution.
 * This extracts the SSH wrapping logic from the process:spawn IPC handler so it can be
 * used by other components like Group Chat that spawn processes directly.
 *
 * IMPORTANT: Any feature that spawns agent processes must use this utility to properly
 * support SSH remote execution. Without it, agents will always run locally even when
 * the session is configured for SSH remote execution.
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
exports.sshUnresolvedRemoteMessage = sshUnresolvedRemoteMessage;
exports.wrapSpawnWithSsh = wrapSpawnWithSsh;
const os = __importStar(require("os"));
const ssh_remote_resolver_1 = require("./ssh-remote-resolver");
const ssh_command_builder_1 = require("./ssh-command-builder");
const logger_1 = require("./logger");
const querySource_1 = require("../../shared/querySource");
const agentEnvironment_1 = require("../../shared/agentEnvironment");
/**
 * Add the turn-origin marker to the env exported to the remote host. Stamped
 * last so the agent's own overrides cannot relabel a Cue run as interactive.
 *
 * Blank values are dropped rather than exported. Nothing of the local env
 * crosses the SSH boundary, so a blank here can only ever produce `export FOO=''`
 * on the remote - never a meaningful override of a Maestro layer - and a
 * set-but-empty variable is what crashes an agent that reads it as a path.
 */
function withQuerySource(customEnvVars, querySource) {
    return {
        ...(0, agentEnvironment_1.stripBlankEnvVars)(customEnvVars),
        [querySource_1.QUERY_SOURCE_ENV_VAR]: querySource ?? querySource_1.DEFAULT_QUERY_SOURCE,
    };
}
const LOG_CONTEXT = '[SshSpawnWrapper]';
/**
 * The message every caller should use when {@link wrapSpawnWithSsh} came back
 * with `sshRemoteUsed: null` despite SSH being enabled.
 *
 * The wrapper degrades to a local spawn in that case, which is never what the
 * user asked for: they opted into a remote host, so running the agent on their
 * own machine (with the remote's cwd, no less) is a wrong answer dressed up as a
 * working one. Callers must check `sshRemoteUsed` and fail with this.
 */
function sshUnresolvedRemoteMessage(sshConfig) {
    const remoteLabel = sshConfig.remoteId ? ` "${sshConfig.remoteId}"` : '';
    return (`SSH remote execution is enabled for this session but the configured remote${remoteLabel} ` +
        `could not be resolved. Check that the remote exists, is enabled, and that the ` +
        `session's remoteId points at a valid SSH remote.`);
}
/**
 * Wrap a spawn configuration with SSH remote execution if configured.
 *
 * This function handles:
 * 1. Resolving the SSH remote configuration from session config
 * 2. Building the SSH command wrapper for remote execution
 * 3. Handling prompt embedding (small prompts in command line, large via stdin)
 * 4. Adjusting cwd and env vars for SSH execution
 *
 * @param config The original spawn configuration
 * @param sshConfig Session-level SSH configuration (if any)
 * @param sshStore Store adapter for resolving SSH remote settings
 * @returns Wrapped spawn configuration ready for ProcessManager
 *
 * @example
 * const wrapped = await wrapSpawnWithSsh(
 *   { command: 'claude', args: ['--print'], cwd: '/project', prompt: 'Hello' },
 *   { enabled: true, remoteId: 'my-server' },
 *   createSshRemoteStoreAdapter(settingsStore)
 * );
 * processManager.spawn(wrapped);
 */
async function wrapSpawnWithSsh(config, sshConfig, sshStore) {
    // Check if SSH is enabled for this session
    if (!sshConfig?.enabled) {
        // Local execution - return config unchanged
        return {
            command: config.command,
            args: config.args,
            cwd: config.cwd,
            customEnvVars: config.customEnvVars,
            prompt: config.prompt,
            sshRemoteUsed: null,
        };
    }
    // Resolve the SSH remote configuration
    const sshResult = (0, ssh_remote_resolver_1.getSshRemoteConfig)(sshStore, {
        sessionSshConfig: sshConfig,
    });
    if (!sshResult.config) {
        // SSH config not found or disabled - fall back to local execution
        logger_1.logger.warn('SSH remote config not found, falling back to local execution', LOG_CONTEXT, {
            remoteId: sshConfig.remoteId,
            source: sshResult.source,
        });
        return {
            command: config.command,
            args: config.args,
            cwd: config.cwd,
            customEnvVars: config.customEnvVars,
            prompt: config.prompt,
            sshRemoteUsed: null,
        };
    }
    logger_1.logger.info('Wrapping spawn with SSH remote execution', LOG_CONTEXT, {
        remoteId: sshResult.config.id,
        remoteName: sshResult.config.name,
        host: sshResult.config.host,
    });
    // Determine the command to run on the remote host:
    // Use agentBinaryName if provided (e.g., 'codex', 'claude'), otherwise use the command
    // This avoids using local paths like '/opt/homebrew/bin/codex' on the remote
    const remoteCommand = config.agentBinaryName || config.command;
    // For SSH execution, we need to include the prompt in the args or send via stdin.
    // Small prompts (<= 4000 chars) are embedded in the command line via buildSshCommand.
    // Large prompts use buildSshCommandWithStdin which sends everything (PATH setup,
    // cd, env vars, exec command, and prompt) via stdin to /bin/bash on the remote.
    // This matches the approach used by the process:spawn IPC handler.
    const isLargePrompt = config.prompt && config.prompt.length > 4000;
    if (config.prompt && isLargePrompt) {
        // Large prompt - use stdin passthrough via buildSshCommandWithStdin
        // The prompt is appended after the exec line in the stdin script, so the
        // exec'd agent reads it directly from stdin as raw text.
        logger_1.logger.info('Using stdin passthrough for large prompt in SSH remote execution', LOG_CONTEXT, {
            promptLength: config.prompt.length,
            reason: 'avoid-command-line-length-limit',
        });
        const sshCommand = await (0, ssh_command_builder_1.buildSshCommandWithStdin)(sshResult.config, {
            command: remoteCommand,
            args: [...config.args],
            cwd: config.cwd,
            env: withQuerySource(config.customEnvVars, config.querySource),
            stdinInput: config.prompt,
        });
        return {
            command: sshCommand.command,
            args: sshCommand.args,
            cwd: os.homedir(),
            customEnvVars: undefined,
            prompt: undefined,
            sshStdinScript: sshCommand.stdinScript,
            sshRemoteCommand: sshCommand.remoteCommandLine,
            sshRemoteUsed: sshResult.config,
        };
    }
    // Small or no prompt - embed in command line via buildSshCommand
    let sshArgs = [...config.args];
    if (config.prompt) {
        if (config.promptArgs) {
            sshArgs = [...config.args, ...config.promptArgs(config.prompt)];
        }
        else if (config.noPromptSeparator) {
            sshArgs = [...config.args, config.prompt];
        }
        else {
            sshArgs = [...config.args, '--', config.prompt];
        }
    }
    const sshCommand = await (0, ssh_command_builder_1.buildSshCommand)(sshResult.config, {
        command: remoteCommand,
        args: sshArgs,
        cwd: config.cwd,
        env: withQuerySource(config.customEnvVars, config.querySource),
    });
    logger_1.logger.debug('SSH command built', LOG_CONTEXT, {
        sshBinary: sshCommand.command,
        sshArgsCount: sshCommand.args.length,
        remoteCommand,
        remoteArgs: sshArgs,
        remoteCwd: config.cwd,
    });
    return {
        command: sshCommand.command,
        args: sshCommand.args,
        cwd: os.homedir(),
        customEnvVars: undefined,
        prompt: undefined,
        sshRemoteCommand: sshCommand.remoteCommandLine,
        sshRemoteUsed: sshResult.config,
    };
}
