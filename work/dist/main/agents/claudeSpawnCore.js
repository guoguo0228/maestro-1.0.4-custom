"use strict";
/**
 * Claude Spawn Core (bundle-safe)
 *
 * The pure, dependency-injected heart of the Claude token-source decision:
 * given a token mode and the injected collaborators, decide whether a Claude
 * Code spawn runs the maestro-p TUI (Max-plan quota) or `claude --print` (API
 * credit), and produce the command/args/env transform that realizes it.
 *
 * This module has NO native/Electron imports (no electron-store, no SQLite, no
 * desktop logger) so it can be bundled into BOTH surfaces:
 *   - the desktop app, via `resolveClaudeSpawnMode.ts`, which supplies the real
 *     native-backed default deps; and
 *   - the standalone `maestro-cli` (Auto Run playbooks, batch, `send`), which
 *     supplies lightweight CLI deps.
 *
 * Keeping ONE decision function shared by every surface is what makes the
 * per-agent token source honored "across the board" - chat, Auto Run, tab
 * naming, history synopsis, group chat, Cue - with no second implementation to
 * drift out of sync.
 *
 * maestro-p is a Node script that allocates its OWN PTY internally (node-pty)
 * to drive the claude TUI, so it runs fine over plain pipe stdio - callers do
 * not need to allocate a PTY. They only invoke it via `process.execPath`, set
 * `MAESTRO_CLAUDE_BIN`, and deliver the prompt the same way they would to
 * `claude` (stdin / CLI arg per agent capability).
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
exports.REMOTE_MAESTRO_P_COMMAND = exports.MAESTRO_P_WORKSPACE_UNTRUSTED_EXIT_CODE = exports.MAESTRO_P_ACCEPT_WORKSPACE_TRUST_ENV = exports.defaultSelectMode = void 0;
exports.isMaestroPBinaryPath = isMaestroPBinaryPath;
exports.resolveConfigDirKeyFromEnv = resolveConfigDirKeyFromEnv;
exports.mergeClaudeSpawnEnvLayers = mergeClaudeSpawnEnvLayers;
exports.resolveClaudeSpawnModeCore = resolveClaudeSpawnModeCore;
exports.isAgentOwnWorkingDirectory = isAgentOwnWorkingDirectory;
exports.applyClaudeSpawnDecision = applyClaudeSpawnDecision;
exports.findPackagedAppHost = findPackagedAppHost;
exports.buildRemoteInteractiveSpawn = buildRemoteInteractiveSpawn;
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const claude_mode_selector_1 = require("./claude-mode-selector");
const agentEnvironment_1 = require("../../shared/agentEnvironment");
const providerProfiles_1 = require("../../shared/providerProfiles");
const worktreePaths_1 = require("../../shared/worktreePaths");
const LOG_CONTEXT = 'ClaudeSpawnCore';
/**
 * Return true when `binaryPath` looks like a maestro-p binary (by basename).
 *
 * Canonical implementation shared by every surface. Recognises the bundled
 * `maestro-p.js` script, a packaged `maestro-p` executable, and the Windows
 * `.exe` variant. Used to detect power-user setups where the `Path` field
 * points directly at maestro-p (bypassing the token-source toggle) so the
 * resolved mode still surfaces as `interactive`, and to avoid pointing
 * `MAESTRO_CLAUDE_BIN` at maestro-p itself (which would make it drive itself
 * instead of the claude TUI).
 */
function isMaestroPBinaryPath(binaryPath) {
    if (!binaryPath)
        return false;
    // Split on both `/` and `\` so a Windows-style path resolves correctly when
    // this code runs on POSIX (path.basename on POSIX doesn't treat `\` as a
    // separator, which would otherwise leave the whole `C:\…` string as the
    // "basename" and miss the match).
    const base = (binaryPath.split(/[\\/]/).pop() ?? '').toLowerCase();
    return base === 'maestro-p' || base === 'maestro-p.js' || base === 'maestro-p.exe';
}
/**
 * Canonical CLAUDE_CONFIG_DIR key: the absolute path of `$CLAUDE_CONFIG_DIR`
 * (or `~/.claude`). Pure. Shared so the desktop usage store and the CLI compute
 * the same key from the same env.
 *
 * Callers pass the env as CONFIGURED (`mergeClaudeSpawnEnvLayers()` below),
 * not the env the child finally receives, so this applies
 * the same two rules `buildChildProcessEnv()` does at spawn time. Without them
 * the key names a directory claude never writes to, and the API-resume
 * sanitizer that uses it silently skips the real transcript:
 *
 * - A blank value means "unset" (see `isBlankEnvValue`), so the child gets no
 *   CLAUDE_CONFIG_DIR and claude uses `~/.claude`. `path.resolve('')` would
 *   instead return the main process's own cwd.
 * - A leading `~/` is expanded against the home directory. `path.resolve()`
 *   does not know `~`, and would turn `~/.claude-work` into `<cwd>/~/.claude-work`.
 */
function resolveConfigDirKeyFromEnv(env) {
    const configured = env.CLAUDE_CONFIG_DIR;
    if (configured === undefined || (0, agentEnvironment_1.isBlankEnvValue)(configured)) {
        return path.resolve(path.join(os.homedir(), '.claude'));
    }
    if (configured.startsWith('~/')) {
        return path.resolve(path.join(os.homedir(), configured.slice(2)));
    }
    return path.resolve(configured);
}
/**
 * Merge the env layers in the order the spawn applies them, so a lookup keyed
 * on the result (the CLAUDE_CONFIG_DIR key) names the directory the child
 * actually uses. Lowest to highest:
 *
 *   process env < global shell vars < agent defaults < (session ?? agent-level)
 *
 * That is not a guess at "sensible" precedence, it is what the desktop spawn
 * does: `applyAgentConfigOverrides()` builds `{ ...defaults, ...user }` and
 * `buildChildProcessEnv()` lays that over the global vars. The user set is ONE
 * set - the agent's own vars REPLACE the provider-level ones rather than
 * layering over them (`effectiveAgentCustomEnvVars`), so a merge of the two
 * would describe a process nobody runs.
 *
 * Every Claude config-dir lookup must go through this: the key used to be
 * built from process env + defaults + session vars only, so a
 * CLAUDE_CONFIG_DIR set globally or at the provider level sent the API-resume
 * sanitizer to `~/.claude` while claude wrote somewhere else.
 */
function mergeClaudeSpawnEnvLayers(layers, processEnv = process.env) {
    return {
        ...processEnv,
        ...(layers.globalShellEnvVars ?? {}),
        ...(layers.agentDefaultEnvVars ?? {}),
        ...(0, providerProfiles_1.effectiveAgentCustomEnvVars)(layers.sessionCustomEnvVars, layers.agentCustomEnvVars),
    };
}
/**
 * Decide the Claude token source for a spawn. Pure aside from the injected
 * collaborators (usage snapshot read + filesystem existence check).
 *
 * This is the SINGLE decision every surface runs. The desktop `resolveClaudeSpawnMode`
 * wrapper and the CLI spawner both call it with their own deps.
 */
function resolveClaudeSpawnModeCore(input, deps) {
    const d = deps;
    const log = d.logger;
    const { agent, tokenMode, sshEnabled, command, sessionCustomPath } = input;
    const isClaudeCode = agent?.id === 'claude-code' && !!agent?.interactiveCommand && !!agent?.interactiveModeArgs;
    // Non-Claude agents never route through maestro-p.
    if (!isClaudeCode) {
        return { mode: 'api', reason: 'auto', maestroPBinPath: null };
    }
    const envForKey = mergeClaudeSpawnEnvLayers({
        agentDefaultEnvVars: agent?.defaultEnvVars,
        globalShellEnvVars: input.globalShellEnvVars,
        agentCustomEnvVars: input.agentCustomEnvVars,
        sessionCustomEnvVars: input.sessionCustomEnvVars,
    });
    // ── API mode ────────────────────────────────────────────────────────────
    if (tokenMode === 'api') {
        // Power-user setup: the Path field itself points at a maestro-p binary.
        // The command already launches maestro-p, so we leave the spawn alone and
        // only reflect that it's really interactive (for the TUI/API pill + the
        // renderStyle tagger that reads claudeInteractive.mode). Local-only: a
        // remote custom path can't be probed against the local filesystem.
        if (!sshEnabled && d.isMaestroPBinaryPath(sessionCustomPath)) {
            return {
                mode: 'interactive',
                reason: 'auto',
                maestroPBinPath: null,
                directBinary: true,
                configDirKey: d.resolveConfigDirKey(envForKey),
            };
        }
        // Stale-state cleanup: if a prior turn persisted interactive, surface the
        // config-dir key so the caller can write 'api' back over it.
        const configDirKey = input.persisted?.mode === 'interactive' ? d.resolveConfigDirKey(envForKey) : undefined;
        return { mode: 'api', reason: 'auto', maestroPBinPath: null, configDirKey };
    }
    // ── SSH remote: maestro-p runs on the REMOTE host ─────────────────────────
    // The interactive wrapper used to be local-only because it needs the claude
    // TUI binary. Over SSH that binary lives on the remote, and maestro-p (which
    // the user must have installed on the remote PATH) drives it there. There is
    // no local script to resolve, so the SSH-wrapping caller realizes the spawn
    // via buildRemoteInteractiveSpawn.
    //
    // Only the explicit `interactive` (TUI) choice routes through maestro-p on
    // remote. `dynamic` is NOT offered for SSH agents because the auto-switch
    // reads a LOCAL usage snapshot that says nothing about the remote account's
    // quota - there's no honest signal to switch on. A `dynamic` value that
    // reaches here anyway falls back to `api` rather than silently spending
    // Max-plan quota the user never explicitly opted into.
    if (sshEnabled) {
        if (tokenMode === 'interactive') {
            // The remote must have maestro-p on its PATH to drive the TUI. If a
            // probe has already determined it is absent, fall back to API rather
            // than spawning `maestro-p` on the remote and exiting 127 on every turn.
            // Unknown (never probed) stays optimistic.
            if (d.getRemoteMaestroPAvailable(input.sshRemoteId) === false) {
                log?.warn('maestro-p (TUI) selected for an SSH remote that has no maestro-p on its PATH - falling back to API mode', LOG_CONTEXT, { sshRemoteId: input.sshRemoteId });
                return {
                    mode: 'api',
                    reason: 'auto',
                    maestroPBinPath: null,
                    configDirKey: d.resolveConfigDirKey(envForKey),
                };
            }
            return {
                mode: 'interactive',
                reason: 'auto',
                maestroPBinPath: null,
                remote: true,
                // A custom remote claude path, when set, becomes MAESTRO_CLAUDE_BIN on
                // the remote; otherwise maestro-p defaults to `claude` on the remote
                // PATH. Never forward a maestro-p path here: when the agent's binary
                // IS maestro-p, using it as MAESTRO_CLAUDE_BIN makes the remote
                // maestro-p drive ITSELF in the PTY instead of claude - the child
                // exits instantly and every turn dies as `tui_exited`.
                claudeRealBinPath: sessionCustomPath && !d.isMaestroPBinaryPath(sessionCustomPath)
                    ? sessionCustomPath
                    : undefined,
                configDirKey: d.resolveConfigDirKey(envForKey),
            };
        }
        // dynamic over SSH: no remote quota signal, fall back to API.
        return {
            mode: 'api',
            reason: 'auto',
            maestroPBinPath: null,
            configDirKey: d.resolveConfigDirKey(envForKey),
        };
    }
    // ── interactive / dynamic ─────────────────────────────────────────────────
    const candidate = (input.maestroPPath && input.maestroPPath.trim()) || d.getMaestroPBinPath();
    if (!candidate || !d.fileExists(candidate)) {
        log?.warn('maestro-p selected but no maestro-p binary found - falling back to API mode', LOG_CONTEXT, { tokenMode, override: input.maestroPPath });
        return { mode: 'api', reason: 'auto', maestroPBinPath: null };
    }
    const configDirKey = d.resolveConfigDirKey(envForKey);
    // Same self-reference guard as the remote branch: neither the custom path nor
    // the resolved command may become MAESTRO_CLAUDE_BIN if it points at maestro-p
    // itself, or maestro-p would spawn itself instead of the claude TUI. Fall back
    // to `claude` on PATH (undefined) when both are maestro-p.
    const claudeRealBinPath = (sessionCustomPath && !d.isMaestroPBinaryPath(sessionCustomPath)
        ? sessionCustomPath
        : undefined) ?? (command && !d.isMaestroPBinaryPath(command) ? command : undefined);
    if (tokenMode === 'interactive') {
        return {
            mode: 'interactive',
            reason: 'auto',
            maestroPBinPath: candidate,
            claudeRealBinPath,
            configDirKey,
        };
    }
    // dynamic: let the usage snapshot decide, with sticky-limit fallback.
    const snapshot = d.getUsageSnapshot(configDirKey);
    const decision = d.selectMode({
        perTabReason: input.persisted?.modeReason === 'limit' ? 'limit' : 'auto',
        usageSnapshot: snapshot,
        now: input.now,
    });
    if (decision.mode === 'interactive') {
        return {
            mode: 'interactive',
            reason: decision.reason,
            maestroPBinPath: candidate,
            claudeRealBinPath,
            configDirKey,
        };
    }
    return { mode: 'api', reason: decision.reason, maestroPBinPath: null, configDirKey };
}
/** Convenience: the built-in selectMode, re-exported so surfaces share one impl. */
exports.defaultSelectMode = claude_mode_selector_1.selectMode;
/**
 * The env opt-in that makes maestro-p answer claude's folder-trust prompt with
 * "Yes" instead of failing the turn as `workspace_untrusted` (exit 7). Trust
 * persists in claude for that folder.
 */
exports.MAESTRO_P_ACCEPT_WORKSPACE_TRUST_ENV = 'MAESTRO_P_ACCEPT_WORKSPACE_TRUST';
/** maestro-p's exit code when claude's folder-trust prompt ended the turn. */
exports.MAESTRO_P_WORKSPACE_UNTRUSTED_EXIT_CODE = 7;
/**
 * Whether a spawn runs in the agent's own configured working directory.
 *
 * Choosing TUI or Dynamic for an agent counts as trusting that one folder
 * (#1872). An agent that only ran `claude --print` never saw claude's trust
 * prompt, so its cwd is usually untrusted on its account, and without the
 * opt-in every turn after the switch failed with exit 7. Any other folder (the
 * home dir, a temp dir, a probe dir) gets no opt-in and still fails loudly.
 */
function isAgentOwnWorkingDirectory(cwd, agent) {
    if (!cwd || !agent)
        return false;
    const target = (0, worktreePaths_1.normalizeWorktreePath)(cwd);
    return [agent.cwd, agent.projectRoot].some((dir) => typeof dir === 'string' && dir.length > 0 && (0, worktreePaths_1.normalizeWorktreePath)(dir) === target);
}
/**
 * Realize a {@link ClaudeSpawnDecision} as concrete spawn inputs for a BATCH
 * spawn surface (Auto Run, group chat, Cue, tab naming) whose arg list already
 * carries the prompt as a positional. For the toggle-driven interactive path it
 * runs maestro-p via `process.execPath`, prepending the maestro-p script and its
 * interactive flags to the existing args (maestro-p strips the headless flags
 * and reads the prompt itself), and injects `MAESTRO_CLAUDE_BIN`. Every other
 * case (API, or direct-binary interactive) passes through unchanged.
 */
function applyClaudeSpawnDecision(input) {
    const { decision, interactiveModeArgs, command, args, customEnvVars } = input;
    if (decision.mode === 'interactive' && decision.maestroPBinPath) {
        const realBin = decision.claudeRealBinPath ?? command;
        const env = {
            ...(customEnvVars ?? {}),
            MAESTRO_CLAUDE_BIN: realBin,
            // `process.execPath` under Electron is the app binary. Running it against
            // a `.js` script (maestro-p) without this flag does NOT execute the
            // script as Node in a PACKAGED app - it launches a second Maestro GUI, so
            // maestro-p never runs and the caller gets a null result. Under the plain
            // `node` binary (the standalone CLI) the flag is harmless. Setting it
            // unconditionally keeps both surfaces correct.
            ELECTRON_RUN_AS_NODE: '1',
        };
        if (input.acceptWorkspaceTrust)
            env[exports.MAESTRO_P_ACCEPT_WORKSPACE_TRUST_ENV] = '1';
        // Under ELECTRON_RUN_AS_NODE, maestro-p runs as pure Node and does
        // `require('node-pty')`, which esbuild left external. In a packaged app
        // maestro-p.js sits at the resources root, OUTSIDE the asar, so Node can't
        // find node-pty without help. Point NODE_PATH at the IN-ASAR node_modules
        // (`<resources>/app.asar/node_modules`). node-pty computes its `spawn-helper`
        // path by rewriting `app.asar` → `app.asar.unpacked`, so we must feed it the
        // asar path (not the already-unpacked one, which would double-apply). Only
        // the app binary can read inside an asar, so a caller outside the app must
        // also pass that binary as `execPath`. In dev `resourcesPath` is empty, so
        // this is skipped and node-pty resolves from the surrounding node_modules.
        const resourcesPath = input.resourcesPath ?? process.resourcesPath;
        if (typeof resourcesPath === 'string' && resourcesPath.length > 0) {
            const asarModules = path.join(resourcesPath, 'app.asar', 'node_modules');
            const existing = env.NODE_PATH ?? process.env.NODE_PATH;
            env.NODE_PATH = existing ? `${asarModules}${path.delimiter}${existing}` : asarModules;
        }
        // `--max-wait` must precede the batch args because those end with the
        // `-- <prompt>` end-of-options marker; anything after `--` is read by
        // maestro-p's parser as the prompt positional, not a flag.
        const maxWaitArgs = typeof input.maxWaitSeconds === 'number' && input.maxWaitSeconds > 0
            ? ['--max-wait', String(Math.ceil(input.maxWaitSeconds))]
            : [];
        return {
            command: input.execPath ?? process.execPath,
            args: [decision.maestroPBinPath, ...maxWaitArgs, ...(interactiveModeArgs ?? []), ...args],
            customEnvVars: env,
        };
    }
    return { command, args, customEnvVars };
}
/**
 * Find the packaged Maestro app that ships the scripts in `scriptDir`, for a
 * process running OUTSIDE it - `maestro-cli.js` started with a system `node`
 * (#1770). maestro-p needs `node-pty`, which lives only inside `app.asar`, and
 * no plain `node` can read an asar. Handing node-pty the unpacked copy instead
 * does not work either: it rewrites `app.asar` to `app.asar.unpacked` in its
 * `spawn-helper` path, so an already-unpacked path becomes
 * `app.asar.unpacked.unpacked` and every turn dies in `posix_spawn`. The only
 * runtime that loads it correctly is the app binary itself, so the caller runs
 * maestro-p under that binary exactly as the desktop does.
 *
 * Returns null when `scriptDir` is not a packaged resources dir (a dev build in
 * `dist/cli/`, which resolves node-pty from the repo's node_modules) or when no
 * app binary is found beside it, which leaves the spawn as it was.
 */
function findPackagedAppHost(scriptDir, platform = process.platform, exists = fs.existsSync) {
    if (!exists(path.join(scriptDir, 'app.asar')))
        return null;
    const appRoot = path.dirname(scriptDir);
    // electron-builder names the binary after `productName` on macOS and
    // Windows, and after the package `name` on Linux.
    const candidates = platform === 'darwin'
        ? [path.join(appRoot, 'MacOS', 'Maestro')]
        : platform === 'win32'
            ? [path.join(appRoot, 'Maestro.exe')]
            : [path.join(appRoot, 'maestro'), path.join(appRoot, 'Maestro')];
    const execPath = candidates.find((candidate) => exists(candidate));
    return execPath ? { execPath, resourcesPath: scriptDir } : null;
}
/**
 * Command name used to invoke maestro-p on a remote SSH host. The user must have
 * maestro-p installed and on PATH there. Unlike the local path it is a bare
 * command: the SSH stdin script's login-shell PATH resolves it the same way it
 * resolves `claude` for the API path.
 */
exports.REMOTE_MAESTRO_P_COMMAND = 'maestro-p';
/**
 * Realize an interactive {@link ClaudeSpawnDecision} for an SSH REMOTE spawn.
 *
 * Where {@link applyClaudeSpawnDecision} wraps a LOCAL maestro-p script via
 * `process.execPath`, this returns the substitutions an SSH-wrapping caller
 * folds into its remote command: run `maestro-p` on the remote host, prepend
 * the interactive flags (and an optional `--max-wait` idle budget), and point
 * MAESTRO_CLAUDE_BIN at the remote claude binary when a custom remote path is
 * configured. Returns null when the decision is not remote-interactive.
 */
function buildRemoteInteractiveSpawn(input) {
    const { decision, interactiveModeArgs, remoteClaudeBin } = input;
    if (decision.mode !== 'interactive' || !decision.remote) {
        return null;
    }
    const maxWaitArgs = typeof input.maxWaitSeconds === 'number' && input.maxWaitSeconds > 0
        ? ['--max-wait', String(Math.ceil(input.maxWaitSeconds))]
        : [];
    const env = {};
    if (remoteClaudeBin && remoteClaudeBin.length > 0) {
        env.MAESTRO_CLAUDE_BIN = remoteClaudeBin;
    }
    if (input.acceptWorkspaceTrust)
        env[exports.MAESTRO_P_ACCEPT_WORKSPACE_TRUST_ENV] = '1';
    return {
        command: exports.REMOTE_MAESTRO_P_COMMAND,
        prependArgs: [...maxWaitArgs, ...(interactiveModeArgs ?? [])],
        env,
    };
}
