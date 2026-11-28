"use strict";
/**
 * Provider Account Directories
 *
 * Answers one question for any provider that keeps its account in a config
 * directory: which account dirs exist on this machine, deduped to the distinct
 * transcript pools behind them.
 *
 * The account-selecting env var per provider (`CLAUDE_CONFIG_DIR`,
 * `CODEX_HOME`, `COPILOT_HOME`) lives in `PROVIDER_PROFILE_CONFIGS`, so this
 * module is provider-agnostic: a provider gains multi-account attribution by
 * gaining an entry there, not by gaining a discovery function here.
 *
 * Four sources, in order:
 *   1. Every live agent's effective env. Authoritative - it is literally the
 *      value the spawned process receives - and the only source that can find
 *      an account dir outside `$HOME`.
 *   2. Maestro's own `process.env`, for a user who exports the var in a shell
 *      profile.
 *   3. `~/<defaultSubdir>`, the implicit default account.
 *   4. A sibling scan of `$HOME` for `<defaultSubdir>` and `<defaultSubdir>-*`.
 *      The only source that still finds an account whose agents have all been
 *      deleted.
 *
 * Sources 1, 2 and 4 are each sorted before being appended, so the output order
 * (and therefore which dir wins a dedupe) is stable across runs.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getProviderAccountDirs = getProviderAccountDirs;
exports.resolveAgentAccountDir = resolveAgentAccountDir;
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const promises_1 = __importDefault(require("fs/promises"));
const logger_1 = require("../utils/logger");
const sentry_1 = require("../utils/sentry");
const instances_1 = require("../stores/instances");
const getters_1 = require("../stores/getters");
const agentEnvironment_1 = require("../../shared/agentEnvironment");
const agentAccountDir_1 = require("../../shared/agentAccountDir");
const providerProfiles_1 = require("../../shared/providerProfiles");
const LOG_CONTEXT = '[ProviderAccountDirs]';
/** Filesystem errors that mean "not an account dir", not "something is wrong". */
const RECOVERABLE_FS_ERROR_CODES = new Set(['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR', 'ELOOP']);
function errorCode(err) {
    if (!err || typeof err !== 'object' || !('code' in err))
        return undefined;
    const code = err.code;
    return typeof code === 'string' ? code : undefined;
}
function isRecoverableFsError(err) {
    const code = errorCode(err);
    return code !== undefined && RECOVERABLE_FS_ERROR_CODES.has(code);
}
/** Stored agents, or an empty list before `initializeStores()` has run. */
function readStoredSessions() {
    if (!(0, instances_1.isInitialized)())
        return [];
    return (0, getters_1.getSessionsStore)().get('sessions', []);
}
/** Provider-level `customEnvVars`, or none before `initializeStores()` has run. */
function readAgentLevelEnvVars(toolType) {
    if (!(0, instances_1.isInitialized)())
        return {};
    const configs = (0, getters_1.getAgentConfigsStore)().get('configs', {});
    const envVars = configs[toolType]?.customEnvVars;
    return envVars && typeof envVars === 'object' ? envVars : {};
}
/**
 * Account dirs named by a configured agent of this provider.
 *
 * SSH-remote agents are skipped: their env var names a directory on the REMOTE
 * host, so resolving it locally either misses or, worse, hits an unrelated
 * local directory that happens to share the name.
 */
function collectConfiguredAccountDirs(toolType, config, options) {
    const agentLevelEnvVars = options.agentLevelEnvVars ?? readAgentLevelEnvVars(toolType);
    const sessions = options.sessions ?? readStoredSessions();
    const dirs = new Set();
    const add = (value) => {
        if (typeof value !== 'string' || (0, agentEnvironment_1.isBlankEnvValue)(value))
            return;
        dirs.add(value.trim());
    };
    for (const session of sessions) {
        if (session?.toolType !== toolType)
            continue;
        const sshConfig = session.sessionSshRemoteConfig;
        if (sshConfig?.enabled)
            continue;
        const sessionEnvVars = session.customEnvVars && typeof session.customEnvVars === 'object'
            ? session.customEnvVars
            : undefined;
        add((0, providerProfiles_1.effectiveAgentCustomEnvVars)(sessionEnvVars, agentLevelEnvVars)[config.envVar]);
    }
    // The provider-level value counts even when no agent inherits it: the
    // transcripts under it are still this machine's spend.
    add(agentLevelEnvVars[config.envVar]);
    return Array.from(dirs).sort((a, b) => a.localeCompare(b));
}
/**
 * `$HOME` entries that look like an account dir for this provider AND hold its
 * sessions subtree. The subtree requirement is what keeps an unrelated
 * `.codex-notes` folder from being reported as an account.
 */
async function scanHomeForAccountDirs(config, homeDir) {
    let entries;
    try {
        entries = await promises_1.default.readdir(homeDir, { withFileTypes: true });
    }
    catch (err) {
        if (!isRecoverableFsError(err))
            throw err;
        logger_1.logger.warn('Failed to scan $HOME for provider account dirs', LOG_CONTEXT, {
            homeDir,
            error: err instanceof Error ? err.message : String(err),
        });
        return [];
    }
    const dirs = [];
    for (const entry of entries) {
        if (!entry.isDirectory())
            continue;
        if (!(0, providerProfiles_1.isAccountDirName)(entry.name, config.defaultSubdir))
            continue;
        const dir = path_1.default.join(homeDir, entry.name);
        try {
            const stat = await promises_1.default.stat(path_1.default.join(dir, config.sessionsSubdir));
            if (!stat.isDirectory())
                continue;
        }
        catch (err) {
            if (!isRecoverableFsError(err))
                throw err;
            continue;
        }
        dirs.push(dir);
    }
    return dirs.sort((a, b) => a.localeCompare(b));
}
/**
 * The account dirs to read for a provider, deduped by the REAL path of their
 * sessions subtree.
 *
 * Returns `[]` for a provider with no account concept, which callers read as
 * "one pass against the default root".
 *
 * The dedupe is load-bearing, not defensive. A common multi-account setup
 * symlinks `~/.claude-<name>/projects` back at `~/.claude/projects` so every
 * account shares one transcript pool (only the credentials differ). Reading
 * each config dir blindly would then count the same sessions once per account
 * and multiply the reported tokens. Collapsing on the resolved target means a
 * shared pool is read exactly once; genuinely separate accounts still each get
 * read. First writer wins, and every source is sorted, so a shared pool is
 * attributed to the same dir on every run.
 */
async function getProviderAccountDirs(toolType, options = {}) {
    const config = (0, providerProfiles_1.getProviderProfileConfig)(toolType);
    if (!config)
        return [];
    const homeDir = options.homeDir ?? os_1.default.homedir();
    const env = options.env ?? process.env;
    const candidates = collectConfiguredAccountDirs(toolType, config, options);
    const fromProcessEnv = env[config.envVar];
    if (typeof fromProcessEnv === 'string' && !(0, agentEnvironment_1.isBlankEnvValue)(fromProcessEnv)) {
        candidates.push(fromProcessEnv.trim());
    }
    candidates.push(path_1.default.join(homeDir, config.defaultSubdir));
    candidates.push(...(await scanHomeForAccountDirs(config, homeDir)));
    const byRealSessionsDir = new Map();
    for (const candidate of candidates) {
        const resolved = path_1.default.resolve(candidate);
        let realSessionsDir;
        try {
            realSessionsDir = await promises_1.default.realpath(path_1.default.join(resolved, config.sessionsSubdir));
        }
        catch (err) {
            if (!isRecoverableFsError(err)) {
                void (0, sentry_1.captureException)(err, {
                    operation: 'providerAccountDirs:realpath',
                    toolType,
                    accountDir: resolved,
                });
                continue;
            }
            // No sessions subtree yet (a fresh account): key on the dir itself so
            // it still appears rather than silently collapsing into another one.
            realSessionsDir = resolved;
        }
        if (!byRealSessionsDir.has(realSessionsDir)) {
            byRealSessionsDir.set(realSessionsDir, resolved);
        }
    }
    return Array.from(byRealSessionsDir.values());
}
/** Settings -> Environment, or none before `initializeStores()` has run. */
function readGlobalShellEnvVars() {
    if (!(0, instances_1.isInitialized)())
        return {};
    const vars = (0, getters_1.getSettingsStore)().get('shellEnvVars', {});
    return vars && typeof vars === 'object' ? vars : {};
}
/**
 * The account dir one STORED agent runs under, read from the stores. The rule
 * itself lives in `shared/agentAccountDir.ts`, shared with the CLI.
 */
function resolveAgentAccountDir(maestroSessionId, options = {}) {
    const sessions = options.sessions ?? readStoredSessions();
    const session = sessions.find((s) => s?.id === maestroSessionId);
    if (!session || typeof session.toolType !== 'string')
        return undefined;
    const sshConfig = session.sessionSshRemoteConfig;
    return (0, agentAccountDir_1.resolveAgentAccountDir)({
        toolType: session.toolType,
        customEnvVars: session.customEnvVars && typeof session.customEnvVars === 'object'
            ? session.customEnvVars
            : undefined,
        sshRemote: !!sshConfig?.enabled,
    }, {
        agentLevelEnvVars: options.agentLevelEnvVars ?? readAgentLevelEnvVars(session.toolType),
        globalShellEnvVars: options.globalShellEnvVars ?? readGlobalShellEnvVars(),
        env: options.env ?? process.env,
        homeDir: options.homeDir ?? os_1.default.homedir(),
    });
}
