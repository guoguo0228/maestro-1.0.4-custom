"use strict";
/**
 * SSH Remote Manager for Maestro.
 *
 * Manages SSH remote configurations and provides connection testing.
 * Used to execute AI agent commands on remote hosts via SSH.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.sshRemoteManager = exports.SshRemoteManager = void 0;
const execFile_1 = require("./utils/execFile");
const pathUtils_1 = require("../shared/pathUtils");
const sentry_1 = require("./utils/sentry");
const path_access_cache_1 = require("./utils/path-access-cache");
const sshOptions_1 = require("../shared/sshOptions");
const sshConnection_1 = require("../shared/sshConnection");
const sshRemoteShell_1 = require("../shared/sshRemoteShell");
/**
 * Ceiling for one reachability probe. Longer than the 45s `ConnectTimeout` a
 * tunnelled remote typically sets, so a slow but live host is not misread.
 */
const SSH_REACHABILITY_PROBE_TIMEOUT_MS = 60000;
/**
 * Default dependencies using real implementations. `checkFileAccess` is
 * wrapped behind {@link PathAccessCache} so rapid re-validation (e.g.
 * consecutive Test Connection clicks) skips the duplicate stat. Test
 * deps mock `checkFileAccess` directly and bypass the cache entirely.
 */
const defaultDeps = {
    checkFileAccess: (filePath) => {
        return (0, path_access_cache_1.getPathAccessCache)().check(filePath, path_access_cache_1.defaultReadableProbe);
    },
    execSsh: (command, args, options) => {
        return (0, execFile_1.execFileNoThrow)(command, args, undefined, options);
    },
};
/**
 * Manager for SSH remote configurations and connections.
 *
 * Provides:
 * - Configuration validation
 * - Connection testing
 * - SSH argument building
 */
class SshRemoteManager {
    /**
     * Default SSH options used for all connections.
     * These options ensure non-interactive key-based authentication.
     */
    /**
     * Create a new SshRemoteManager.
     *
     * @param deps Optional dependencies for testing. Uses real implementations if not provided.
     */
    constructor(deps) {
        this.deps = { ...defaultDeps, ...deps };
    }
    /**
     * Validate an SSH remote configuration.
     *
     * Checks:
     * - Required fields are present
     * - Port is in valid range (1-65535)
     * - Private key file exists and is readable (unless using SSH config)
     *
     * When useSshConfig is true, username and privateKeyPath are optional
     * as they can be inherited from ~/.ssh/config.
     *
     * @param config The SSH remote configuration to validate
     * @returns Validation result with any error messages
     */
    validateConfig(config) {
        const errors = [];
        // Note: id is intentionally NOT validated here. It is a storage concern,
        // not a connection concern, and the save handler always assigns one
        // (crypto.randomUUID) before persisting. Requiring it here would break
        // "Test Connection" before saving a brand-new remote, which has no id yet.
        if (!config.name || config.name.trim() === '') {
            errors.push('Name is required');
        }
        if (!config.host || config.host.trim() === '') {
            errors.push('Host is required');
        }
        // Username and privateKeyPath are always optional - SSH will use:
        // 1. Values from ~/.ssh/config if the host matches a Host pattern
        // 2. ssh-agent for key authentication
        // 3. System defaults (current user, default keys)
        // The connection test will verify if the configuration actually works.
        // Port validation
        if (typeof config.port !== 'number' || config.port < 1 || config.port > 65535) {
            errors.push('Port must be between 1 and 65535');
        }
        // Private key file existence check (only if path is provided)
        if (config.privateKeyPath && config.privateKeyPath.trim() !== '') {
            const keyPath = (0, pathUtils_1.expandTilde)(config.privateKeyPath);
            if (!this.deps.checkFileAccess(keyPath)) {
                errors.push(`Private key not readable: ${config.privateKeyPath}`);
            }
        }
        // Extra `-o` options. A malformed keyword makes ssh exit before it dials,
        // so rejecting it here names the offending option instead of surfacing a
        // bare "command-line: line 0: Bad configuration option" at spawn time.
        for (const [key, value] of Object.entries(config.sshOptions ?? {})) {
            const invalid = (0, sshOptions_1.validateSshOption)(key, value);
            if (invalid)
                errors.push(invalid);
        }
        return {
            valid: errors.length === 0,
            errors,
        };
    }
    /**
     * Test SSH connection to a remote host.
     *
     * Executes a simple command on the remote to verify:
     * - SSH connection can be established
     * - Authentication succeeds
     * - Remote shell is accessible
     *
     * Optionally checks if the specified agent command is available.
     *
     * @param config The SSH remote configuration to test
     * @param agentCommand Optional agent command to check availability (e.g., 'claude')
     * @returns Test result with success status and remote info
     */
    async testConnection(config, agentCommand) {
        // First validate the config
        const validation = this.validateConfig(config);
        if (!validation.valid) {
            return {
                success: false,
                error: validation.errors.join('; '),
            };
        }
        // Build SSH command for connection test
        const sshArgs = this.buildSshArgs(config);
        sshArgs.push((0, sshConnection_1.buildSshProbeCommand)(agentCommand));
        try {
            const result = await this.deps.execSsh('ssh', sshArgs);
            if (result.exitCode !== 0) {
                // A Windows shell rejecting `&&` means SSH itself worked; say so
                // rather than surfacing the PowerShell parser dump as a connection error.
                const shell = (0, sshRemoteShell_1.detectNonPosixRemoteShell)(`${result.stdout}\n${result.stderr}`);
                if (shell) {
                    const remediation = (0, sshRemoteShell_1.nonPosixRemoteShellRemediation)(shell, await this.probeHostname(config));
                    return { success: false, error: remediation.detail, remediation };
                }
                // Parse common SSH error patterns
                const errorMessage = this.parseSSHError(result.stderr) || 'Connection failed';
                return { success: false, error: errorMessage };
            }
            const reading = (0, sshConnection_1.readSshProbeOutput)(result.stdout, Boolean(agentCommand));
            if (!reading.ok) {
                // cmd.exe honors `&&` but does not strip the quotes around the marker,
                // so a quoted marker identifies the shell rather than a broken host.
                const lines = result.stdout.trim().split('\n');
                if (lines[0]?.trim() === `"${sshConnection_1.SSH_PROBE_MARKER}"`) {
                    const remediation = (0, sshRemoteShell_1.nonPosixRemoteShellRemediation)('cmd', lines[1]?.trim() || undefined);
                    return { success: false, error: remediation.detail, remediation };
                }
                return { success: false, error: 'Unexpected response from remote host' };
            }
            return {
                success: true,
                remoteInfo: {
                    hostname: reading.hostname ?? 'unknown',
                    agentVersion: reading.agentFound ? 'installed' : undefined,
                },
            };
        }
        catch (err) {
            void (0, sentry_1.captureException)(err);
            return {
                success: false,
                error: `Connection test failed: ${String(err)}`,
            };
        }
    }
    /**
     * Ask a remote for its hostname with a command every shell understands.
     *
     * `hostname` is a bare executable on Windows and a builtin or binary on
     * POSIX systems, so it survives the shell mismatch that broke the main test
     * command. Used only to name the host in the non-POSIX shell error.
     *
     * @param config The SSH remote configuration
     * @returns The remote hostname, or undefined if the probe failed
     */
    async probeHostname(config) {
        try {
            const args = this.buildSshArgs(config);
            args.push('hostname');
            const result = await this.deps.execSsh('ssh', args);
            if (result.exitCode !== 0) {
                return undefined;
            }
            return result.stdout.trim().split('\n')[0]?.trim() || undefined;
        }
        catch {
            // The caller already has a failure to report; a missing hostname only
            // costs the error message some specificity.
            return undefined;
        }
    }
    /**
     * Build SSH command-line arguments for a remote connection.
     *
     * Constructs the argument array needed for spawning SSH with
     * proper authentication and connection options.
     *
     * When config.useSshConfig is true, the arguments are minimal,
     * allowing SSH to use settings from ~/.ssh/config.
     *
     * @param config The SSH remote configuration
     * @returns Array of SSH command-line arguments
     */
    /**
     * Run `true` on the remote and report how ssh exited, for the reachability
     * tracker (`src/main/ssh-reachability.ts`). Unlike `testConnection` it does
     * not interpret the answer: exit 255 is ssh failing to connect, any other
     * code means it got through.
     */
    async probeReachability(config) {
        // Bounded: a ProxyCommand that connects and then hangs would otherwise hold
        // the single-flight probe, and with it every later check, forever. The
        // timeout comes back as a string exit code, which counts as unreachable.
        const result = await this.deps.execSsh('ssh', [...this.buildSshArgs(config), 'true'], {
            timeout: SSH_REACHABILITY_PROBE_TIMEOUT_MS,
        });
        return { exitCode: result.exitCode, stderr: result.stderr };
    }
    buildSshArgs(config) {
        // Delegates so the connection this tests is byte-identical to the one an
        // agent spawn opens. See src/shared/sshConnection.ts.
        return (0, sshConnection_1.buildSshConnectionArgs)(config);
    }
    /**
     * Parse SSH error messages to provide user-friendly descriptions.
     *
     * @param stderr The stderr output from SSH
     * @returns Human-readable error message, or undefined if not recognized
     */
    parseSSHError(stderr) {
        // Shared so the CLI's test verb names a failure exactly as the app does.
        return (0, sshConnection_1.describeSshConnectionError)(stderr);
    }
}
exports.SshRemoteManager = SshRemoteManager;
/**
 * Singleton instance of SshRemoteManager.
 * Use this for all SSH remote operations.
 */
exports.sshRemoteManager = new SshRemoteManager();
