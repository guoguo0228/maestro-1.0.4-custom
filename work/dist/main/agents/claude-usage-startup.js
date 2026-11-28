"use strict";
/**
 * Claude Usage Startup Sampler
 *
 * Fires a one-shot `maestro-p --status` per unique CLAUDE_CONFIG_DIR account
 * referenced by any recent Claude Code session, and persists each result into
 * `claudeUsageStore`. Invoked from `src/main/index.ts` after settings/CLI
 * watchers come up, as fire-and-forget - the spawner can still fall through
 * with a null snapshot if sampling never completed, and the 5-min stale
 * refresh inside the spawner's mode-selection block tops the store back up
 * lazily when an `auto`-mode tab actually needs the data.
 *
 * Why "per CLAUDE_CONFIG_DIR account":
 *   The Claude plan quota is bucketed per Anthropic account, and Maestro users
 *   commonly switch accounts via `CLAUDE_CONFIG_DIR=/Users/foo/.claude-gmail`
 *   vs `.claude-smash`. Each canonical path is its own snapshot key. We
 *   resolve the effective env per session (agent-level customEnvVars merged
 *   with session-level customEnvVars; session wins, matching the spawner's
 *   runtime precedence), then `resolveConfigDirKey()`-dedup so two sessions
 *   pointing at the same account only sample once.
 *
 * Filter window:
 *   Only sessions younger than 7 days (`createdAt >= now - 7d`) are sampled.
 *   The intent is to skip stale tabs the user hasn't touched in a long
 *   time - sampling those would waste a 30s spawn budget per account that
 *   isn't actually being used in this run.
 *
 * Skip conditions (each logged at warn, then a clean return):
 *   - The claude-code agent isn't detected on this host.
 *   - No Claude Code sessions exist, or none are within the 7-day window.
 *
 * Binary path resolution mirrors the existing speckit-manager / cli pattern:
 *   - In dev, `dist/main/agents/claude-usage-startup.js` resolves
 *     `../cli/maestro-p.js` as a sibling under `dist/`.
 *   - In a packaged build, `process.resourcesPath/maestro-p.js` (added to
 *     `extraResources` in `package.json` for mac/win/linux).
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isMaestroPBinaryPath = exports.USAGE_SNAPSHOT_STALE_MS = exports.STARTUP_SESSION_WINDOW_MS = void 0;
exports.discoverClaudeConfigDirs = discoverClaudeConfigDirs;
exports.getMaestroPBinPath = getMaestroPBinPath;
exports.runStartupUsageSampling = runStartupUsageSampling;
const fs = __importStar(require("fs"));
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const logger_1 = require("../utils/logger");
const claudeSpawnCore_1 = require("./claudeSpawnCore");
Object.defineProperty(exports, "isMaestroPBinaryPath", { enumerable: true, get: function () { return claudeSpawnCore_1.isMaestroPBinaryPath; } });
const claude_usage_sampler_1 = require("./claude-usage-sampler");
const claudeUsageStore_1 = require("../stores/claudeUsageStore");
const quotaAccountsStore_1 = require("../stores/quotaAccountsStore");
const providerProfiles_1 = require("../../shared/providerProfiles");
const LOG_CONTEXT = '[ClaudeUsageStartup]';
/** Only consider Claude sessions touched within the last week. */
exports.STARTUP_SESSION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * Snapshots older than this are refreshed inline by the spawner before
 * running the mode selector. Re-exported so the spawner imports one constant
 * instead of hardcoding 5 minutes in two places.
 */
exports.USAGE_SNAPSHOT_STALE_MS = 5 * 60 * 1000;
/**
 * Discover local Claude Code account directories, mirroring the common
 * `/token-cockpit` setup where each account lives in a separate
 * `~/.claude-*` directory. Backups and local/server scratch dirs are skipped
 * so the dashboard lists active accounts, not migration leftovers.
 */
async function discoverClaudeConfigDirs(homeDir = os_1.default.homedir()) {
    let entries;
    try {
        entries = await fs.promises.readdir(homeDir, { withFileTypes: true });
    }
    catch (err) {
        logger_1.logger.warn('Failed to discover Claude config dirs', LOG_CONTEXT, {
            homeDir,
            error: err instanceof Error ? err.message : String(err),
        });
        return [];
    }
    const dirs = [];
    for (const entry of entries) {
        // `Dirent.isDirectory()` is false for a symlink, and pointing
        // `~/.claude-gmail` at another directory is a normal way to run two
        // accounts. The `.claude.json` check below follows the link and settles it.
        if (!entry.isDirectory() && !entry.isSymbolicLink())
            continue;
        if (!(0, providerProfiles_1.isAccountDirName)(entry.name, '.claude'))
            continue;
        const dir = path_1.default.join(homeDir, entry.name);
        try {
            await fs.promises.access(path_1.default.join(dir, '.claude.json'), fs.constants.R_OK);
        }
        catch {
            continue;
        }
        dirs.push(dir);
    }
    return dirs.sort((a, b) => a.localeCompare(b));
}
/**
 * True when `dir` exists and is readable as a directory (symlinks followed).
 * Used to confirm an account dir the discovery sweep did not list is still on
 * disk before sampling it.
 */
async function isReadableDir(dir) {
    try {
        const stat = await fs.promises.stat(dir);
        return stat.isDirectory();
    }
    catch {
        return false;
    }
}
/**
 * Locate the bundled `maestro-p.js` script. Returns null when no candidate
 * exists - callers treat this the same as "claude agent missing" and skip
 * sampling cleanly.
 *
 * Candidate order matches the dev / packaged split:
 *   1. `process.resourcesPath/maestro-p.js` (packaged build extraResources).
 *   2. `dist/cli/maestro-p.js` as a sibling under the running JS path (dev
 *      mode runs from `dist/main/agents/claude-usage-startup.js`).
 *   3. `<cwd>/dist/cli/maestro-p.js` as a last resort for unusual setups
 *      (electron-forge dev shells, packaged tests).
 */
function getMaestroPBinPath() {
    const candidates = [];
    // Packaged build: extraResources lands maestro-p.js at the app resources root.
    // `process.resourcesPath` is empty/undefined when run outside Electron (tests
    // invoking this module directly), so guard before using it.
    if (typeof process.resourcesPath === 'string' && process.resourcesPath.length > 0) {
        candidates.push(path_1.default.join(process.resourcesPath, 'maestro-p.js'));
    }
    // Dev: dist/main/agents/claude-usage-startup.js → ../cli/maestro-p.js
    candidates.push(path_1.default.resolve(__dirname, '..', 'cli', 'maestro-p.js'));
    // Fallback for unusual setups: cwd-relative.
    candidates.push(path_1.default.resolve(process.cwd(), 'dist', 'cli', 'maestro-p.js'));
    for (const candidate of candidates) {
        try {
            fs.accessSync(candidate, fs.constants.R_OK);
            logger_1.logger.debug('Resolved bundled maestro-p.js', LOG_CONTEXT, { path: candidate });
            return candidate;
        }
        catch {
            continue;
        }
    }
    logger_1.logger.warn('No bundled maestro-p.js candidate was readable', LOG_CONTEXT, { candidates });
    return null;
}
/**
 * Read the agent-level customEnvVars for `claude-code` from the agent configs
 * store, defaulting to an empty record when nothing has been configured.
 */
function getAgentLevelEnvVars(agentConfigsStore) {
    const configs = agentConfigsStore.get('configs', {});
    const agentConfig = configs['claude-code'];
    const envVars = agentConfig?.customEnvVars;
    if (envVars && typeof envVars === 'object') {
        return envVars;
    }
    return {};
}
/**
 * Read the agent-level customPath for `claude-code` (the agent's `Path` field).
 * Returns null when nothing's been configured. Used to detect the "static
 * maestro-p Path" case where the spawner runs through the TUI wrapper even
 * though Adaptive Mode is off.
 */
function getAgentLevelCustomPath(agentConfigsStore) {
    const configs = agentConfigsStore.get('configs', {});
    const customPath = configs['claude-code']?.customPath;
    return typeof customPath === 'string' && customPath.length > 0 ? customPath : null;
}
/**
 * Build the per-session sampling target: take the customEnvVars the spawner
 * actually hands the process (the session's own set, or the agent-level set
 * when the session has none - they replace, never layer), extract
 * `CLAUDE_CONFIG_DIR`, canonicalize, and produce the call shape `sampleUsage()`
 * expects.
 *
 * Returns null when:
 *   - The session is SSH-remote (`sessionSshRemoteConfig.enabled`). Its
 *     `CLAUDE_CONFIG_DIR` points at the remote host; sampling it locally is
 *     meaningless and can pop an OAuth browser against a tokenless local dir.
 *   - The session bills an API key, gateway, or cloud provider. That credential
 *     outranks the config dir's login, so the agent draws nothing from the
 *     plan, and sampling with the key in the env probes the key instead.
 *   - The effective env does not explicitly set `CLAUDE_CONFIG_DIR`. We refuse
 *     to sample "default" accounts the user hasn't explicitly configured: the
 *     user may have multiple Anthropic accounts on this host, and the default
 *     `~/.claude` may not match wherever claude's tokens actually live in the
 *     Keychain - so a "guess the default" sample would trigger an OAuth browser
 *     prompt. Better to skip than to pop a browser the user didn't ask for.
 */
function buildTarget(session, agentLevelEnvVars) {
    const sessionEnvVars = session.customEnvVars && typeof session.customEnvVars === 'object'
        ? session.customEnvVars
        : undefined;
    const customEnvVars = (0, providerProfiles_1.effectiveAgentCustomEnvVars)(sessionEnvVars, agentLevelEnvVars);
    // SSH-remote agents run claude on the remote host, so their CLAUDE_CONFIG_DIR
    // names a directory on THAT machine. Sampling it locally reads the wrong
    // host's account, and if the local path happens to exist but has no Keychain
    // token (a pristine ~/.claude-* dir), `maestro-p --status` pops an OAuth
    // browser the user never asked for. The remote agent's real turns authenticate
    // remotely; there is nothing useful to sample locally. Skip.
    const sshRemoteConfig = session.sessionSshRemoteConfig;
    if (sshRemoteConfig?.enabled) {
        return null;
    }
    if ((0, providerProfiles_1.resolveAgentBillingCredential)('claude-code', customEnvVars)) {
        return null;
    }
    // Hard requirement: sample only explicitly-configured accounts. If the
    // user didn't set CLAUDE_CONFIG_DIR anywhere, we don't guess - the
    // spawn would inherit the default `~/.claude`, which may have stale
    // `.claude.json` metadata pointing at an account whose Keychain tokens
    // no longer exist, and that combination triggers a browser OAuth flow.
    const explicitConfigDir = customEnvVars.CLAUDE_CONFIG_DIR;
    if (!explicitConfigDir) {
        return null;
    }
    const envForKey = { CLAUDE_CONFIG_DIR: explicitConfigDir };
    const configDirKey = (0, claudeUsageStore_1.resolveConfigDirKey)(envForKey);
    return {
        configDir: explicitConfigDir,
        configDirKey,
        customEnvVars,
    };
}
/**
 * Sample `maestro-p --status` for every unique CLAUDE_CONFIG_DIR account
 * referenced by an eligible Claude Code session, and write each result to
 * `claudeUsageStore`. Resolves when every parallel sample has settled.
 *
 * Eligibility depends on `deps.mode`:
 *   - 'startup' (default): only sessions that will spawn through maestro-p
 *     AND were created within the 7-day window. Keeps boot fast.
 *   - 'manual': every Claude Code session, ignoring the maestro-p filter and
 *     7-day window. Still scoped to accounts a configured agent explicitly
 *     references (session- or agent-level CLAUDE_CONFIG_DIR) - we never
 *     discover unconfigured ~/.claude-* dirs on disk, since sampling a stale
 *     leftover account would pop an OAuth browser the user never asked for.
 *     The one addition: an on-disk account dir that already holds a cached
 *     snapshot is re-sampled too, so a row the dashboard is showing refreshes
 *     even when every agent using it runs over SSH.
 *
 * Never throws - every failure surfaces as a warn log and a skipped entry.
 */
async function runStartupUsageSampling(deps) {
    const now = (deps.now ?? Date.now)();
    const mode = deps.mode ?? 'startup';
    const claudeAgent = await deps.agentDetector.getAgent('claude-code');
    if (!claudeAgent) {
        logger_1.logger.warn('Skipping Claude usage sampling: claude-code agent not detected', LOG_CONTEXT, {
            mode,
        });
        return;
    }
    const storedSessions = deps.sessionsStore.get('sessions', []);
    const agentLevelCustomPath = getAgentLevelCustomPath(deps.agentConfigsStore);
    const agentLevelIsMaestroP = (0, claudeSpawnCore_1.isMaestroPBinaryPath)(agentLevelCustomPath);
    const eligibleClaudeSessions = storedSessions.filter((s) => {
        if (s?.toolType !== 'claude-code')
            return false;
        if (mode === 'manual')
            return true;
        // startup: sample only for sessions that will spawn through maestro-p
        // (Adaptive Mode toggle, or maestro-p as the session/agent-level Path),
        // and only when fresh enough to be worth a 30s `--status` spawn on boot.
        const sessionPath = typeof s?.customPath === 'string' ? s.customPath : null;
        const usesMaestroP = s?.enableMaestroP === true ||
            (0, claudeSpawnCore_1.isMaestroPBinaryPath)(sessionPath) ||
            (sessionPath === null && agentLevelIsMaestroP);
        if (!usesMaestroP)
            return false;
        const createdAt = typeof s.createdAt === 'number' ? s.createdAt : null;
        if (createdAt === null)
            return false;
        return createdAt >= now - exports.STARTUP_SESSION_WINDOW_MS;
    });
    const binPath = getMaestroPBinPath();
    if (!binPath) {
        logger_1.logger.warn('Skipping Claude usage sampling: bundled maestro-p.js not found', LOG_CONTEXT, {
            mode,
        });
        return;
    }
    const agentLevelEnvVars = getAgentLevelEnvVars(deps.agentConfigsStore);
    // Dedup by canonical configDirKey so two sessions pointing at the same
    // Anthropic account only sample once. First session wins on env shape - the
    // snapshot is a per-account quota, not per-session.
    const targetsByKey = new Map();
    for (const session of eligibleClaudeSessions) {
        const target = buildTarget(session, agentLevelEnvVars);
        if (!target)
            continue;
        if (!targetsByKey.has(target.configDirKey)) {
            targetsByKey.set(target.configDirKey, target);
        }
    }
    // Remember every account a configured agent points at, before sampling. The
    // dashboard unions these into its account list, so moving every agent off an
    // account (what the user does the moment it hits its limit) no longer erases
    // the row they moved off - see `quotaAccountsStore`.
    (0, quotaAccountsStore_1.rememberQuotaAccounts)('claude-code', targetsByKey.keys());
    // NB: manual mode does NOT sweep the filesystem for ~/.claude-* account
    // dirs. A blind sweep would spawn `maestro-p --status` against every
    // leftover/stale account on disk, and any whose Keychain tokens have
    // expired launch the Claude TUI's OAuth browser flow on each refresh tick.
    // We sample only what a configured agent explicitly references, exactly
    // like the startup path - see buildTarget()'s "don't guess the account"
    // guard. (discoverClaudeConfigDirs() still backs the account-key listing
    // IPC handler, which lists keys without spawning anything.)
    //
    // The exception is a dir Maestro has already used: one that holds a cached
    // snapshot, or one remembered in `quotaAccountsStore` because a sampler
    // targeted it for a real agent. The dashboard keeps rendering those rows, and
    // nothing else re-samples them once their agents move away (or all run over
    // SSH, which buildTarget skips): the dashboard footer reads a fresh sample age
    // off the other accounts while this row's bars sit frozen. Neither source is
    // a leftover dir on disk, this only runs when the user pressed Refresh, and
    // the sampler points BROWSER at a no-op besides.
    if (mode === 'manual') {
        const knownKeys = new Set([
            ...Object.keys((0, claudeUsageStore_1.getAllSnapshots)()),
            ...(0, quotaAccountsStore_1.getRememberedQuotaAccountKeys)('claude-code'),
        ]);
        const knownOnlyKeys = Array.from(knownKeys).filter((key) => !targetsByKey.has(key));
        if (knownOnlyKeys.length > 0) {
            const onDiskDirsByKey = new Map((await discoverClaudeConfigDirs()).map((dir) => [
                (0, claudeUsageStore_1.resolveConfigDirKey)({ CLAUDE_CONFIG_DIR: dir }),
                dir,
            ]));
            for (const configDirKey of knownOnlyKeys) {
                // A discovery hit has already proven the dir exists. Otherwise the
                // key IS the canonical dir path, so check it directly: the sweep
                // only matches real `~/.claude-*` directories, and misses a
                // symlinked account dir, one outside $HOME, and one whose name trips
                // the backup/scratch filter. Those accounts used to stop refreshing
                // the moment their last agent moved away, then dropped off the panel
                // at the 24h TTL.
                let configDir = onDiskDirsByKey.get(configDirKey);
                if (!configDir) {
                    if (!(await isReadableDir(configDirKey)))
                        continue;
                    configDir = configDirKey;
                }
                targetsByKey.set(configDirKey, {
                    configDir,
                    configDirKey,
                    customEnvVars: { ...agentLevelEnvVars },
                });
            }
        }
    }
    if (targetsByKey.size === 0) {
        logger_1.logger.info('Skipping Claude usage sampling: no eligible accounts to sample', LOG_CONTEXT, {
            mode,
            totalSessions: storedSessions.length,
        });
        return;
    }
    logger_1.logger.info(`Sampling Claude usage for ${targetsByKey.size} account(s)`, LOG_CONTEXT, {
        accounts: Array.from(targetsByKey.keys()),
    });
    // The real claude binary path: prefer the detector's resolved `path`
    // (matches the spawner's `agent.path || agent.command` convention), fall
    // back to the bare binary name when the detector didn't resolve a path
    // (in which case maestro-p will PATH-resolve internally).
    const claudeRealBinPath = claudeAgent.path || claudeAgent.command;
    const targets = Array.from(targetsByKey.values());
    await Promise.all(targets.map(async (target) => {
        // Compose the env passed to sampleUsage:
        //   - Inherit the target's effective customEnvVars so callers (e.g.
        //     `ANTHROPIC_API_KEY`) reach the claude TUI as configured.
        //   - Override MAESTRO_CLAUDE_BIN with the resolved real-claude path
        //     when available, so the agent doesn't depend on PATH inside
        //     the sampler's spawn (which inherits process.env via the
        //     sampler's own composition).
        const sampleEnv = { ...target.customEnvVars };
        if (claudeRealBinPath) {
            sampleEnv.MAESTRO_CLAUDE_BIN = claudeRealBinPath;
        }
        const snapshot = await (0, claude_usage_sampler_1.sampleUsage)({
            binPath,
            configDir: target.configDir,
            customEnvVars: sampleEnv,
        });
        if (!snapshot) {
            logger_1.logger.warn('maestro-p --status sample failed; skipping account', LOG_CONTEXT, {
                configDirKey: target.configDirKey,
            });
            return;
        }
        try {
            (0, claudeUsageStore_1.setSnapshot)(snapshot);
            logger_1.logger.info('Stored Claude usage snapshot', LOG_CONTEXT, {
                configDirKey: snapshot.configDirKey,
                sessionPercent: snapshot.session?.percent,
                weekAllPercent: snapshot.weekAllModels.percent,
            });
        }
        catch (err) {
            logger_1.logger.warn('Failed to persist Claude usage snapshot', LOG_CONTEXT, {
                configDirKey: target.configDirKey,
                error: err instanceof Error ? err.message : String(err),
            });
        }
    }));
}
