"use strict";
/**
 * Codex Usage Manual Sampler
 *
 * Builds one quota sampling target per CODEX_HOME referenced by Codex sessions
 * or agent-level custom env vars, then persists the snapshots for the Usage
 * Dashboard. Unlike Claude, Codex sampling is an HTTP metadata request rather
 * than a TUI screen scrape, so the dashboard can refresh it on demand.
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
exports.discoverCodexHomes = discoverCodexHomes;
exports.runCodexUsageSampling = runCodexUsageSampling;
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const fs = __importStar(require("fs"));
const logger_1 = require("../utils/logger");
const sentry_1 = require("../utils/sentry");
const providerProfiles_1 = require("../../shared/providerProfiles");
const codexUsageStore_1 = require("../stores/codexUsageStore");
const quotaAccountsStore_1 = require("../stores/quotaAccountsStore");
const codex_usage_sampler_1 = require("./codex-usage-sampler");
const LOG_CONTEXT = '[CodexUsageSampler]';
const RECOVERABLE_DISCOVERY_ERROR_CODES = new Set(['ENOENT', 'EACCES', 'ENOTDIR']);
const RECOVERABLE_SAMPLE_ERROR_CODES = new Set([
    'ENOENT',
    'EACCES',
    'ENOTDIR',
    'ECONNRESET',
    'ECONNREFUSED',
    'ENOTFOUND',
    'ETIMEDOUT',
    'EAI_AGAIN',
]);
function getErrorCode(err) {
    if (!err || typeof err !== 'object' || !('code' in err))
        return undefined;
    const code = err.code;
    return typeof code === 'string' ? code : undefined;
}
function isRecoverableSampleError(err) {
    const code = getErrorCode(err);
    if (code && RECOVERABLE_SAMPLE_ERROR_CODES.has(code))
        return true;
    return err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
}
/**
 * Discover local Codex account homes, mirroring `/token-cockpit` setups where
 * each OAuth account has its own `CODEX_HOME`.
 */
async function discoverCodexHomes(homeDir = os_1.default.homedir()) {
    let entries;
    try {
        entries = await fs.promises.readdir(homeDir, { withFileTypes: true });
    }
    catch (err) {
        const code = getErrorCode(err);
        if (!code || !RECOVERABLE_DISCOVERY_ERROR_CODES.has(code)) {
            void (0, sentry_1.captureException)(err, {
                operation: 'codexUsage:discoverCodexHomes.readdir',
                homeDir,
            });
            throw err;
        }
        logger_1.logger.warn('Failed to discover Codex homes', LOG_CONTEXT, {
            homeDir,
            error: err instanceof Error ? err.message : String(err),
        });
        return [];
    }
    const homes = [];
    for (const entry of entries) {
        // A symlinked CODEX_HOME is a normal two-account setup and `isDirectory()`
        // is false for it; the `auth.json` check below follows the link.
        if (!entry.isDirectory() && !entry.isSymbolicLink())
            continue;
        if (!(0, providerProfiles_1.isAccountDirName)(entry.name, '.codex'))
            continue;
        const codexHome = path_1.default.join(homeDir, entry.name);
        const authPath = path_1.default.join(codexHome, 'auth.json');
        try {
            await fs.promises.access(authPath, fs.constants.R_OK);
        }
        catch (err) {
            const code = err.code;
            if (code === 'ENOENT' || code === 'EACCES') {
                continue;
            }
            void (0, sentry_1.captureException)(err, {
                operation: 'codexUsage:discoverCodexHomes.access',
                codexHome,
                authPath,
            });
            throw err;
        }
        homes.push(codexHome);
    }
    return homes.sort((a, b) => a.localeCompare(b));
}
/** True when `<codexHome>/auth.json` exists and is readable (symlinks followed). */
async function hasReadableAuth(codexHome) {
    try {
        await fs.promises.access(path_1.default.join(codexHome, 'auth.json'), fs.constants.R_OK);
        return true;
    }
    catch {
        return false;
    }
}
function getAgentLevelEnvVars(agentConfigsStore) {
    const configs = agentConfigsStore.get('configs', {});
    const envVars = configs['codex']?.customEnvVars;
    return envVars && typeof envVars === 'object' ? envVars : {};
}
function isSshRemoteSession(session) {
    const sshRemoteConfig = session.sessionSshRemoteConfig;
    return sshRemoteConfig?.enabled === true;
}
/**
 * The CODEX_HOME a session's process receives: the session's own env vars, or
 * the agent-level set when it has none (they replace, never layer).
 */
function buildTarget(session, agentLevelEnvVars) {
    const sessionEnvVars = session.customEnvVars && typeof session.customEnvVars === 'object'
        ? session.customEnvVars
        : undefined;
    const envVars = (0, providerProfiles_1.effectiveAgentCustomEnvVars)(sessionEnvVars, agentLevelEnvVars);
    const configuredCodexHome = typeof envVars.CODEX_HOME === 'string' && envVars.CODEX_HOME.length > 0
        ? envVars.CODEX_HOME
        : null;
    const codexHome = configuredCodexHome ?? path_1.default.join(os_1.default.homedir(), '.codex');
    const codexHomeKey = (0, codexUsageStore_1.resolveCodexHomeKey)({ CODEX_HOME: codexHome });
    return { codexHome, codexHomeKey };
}
async function runCodexUsageSampling(deps) {
    // This HTTP metadata read uses the account home directly. No CLI launch or agent discovery is required.
    const storedSessions = deps.sessionsStore.get('sessions', []);
    const codexSessions = storedSessions.filter((s) => s?.toolType === 'codex');
    const agentLevelEnvVars = getAgentLevelEnvVars(deps.agentConfigsStore);
    const targetsByKey = new Map();
    // SSH-remote agents run codex on the remote host, so their CODEX_HOME names a
    // directory on THAT machine. Reading it here finds no auth.json (or, worse, a
    // local dir of the same name holding a different account) and stores a
    // "needs login" row the user cannot fix from this machine.
    const remoteHomeKeys = new Set();
    for (const session of codexSessions) {
        const target = buildTarget(session, agentLevelEnvVars);
        if (isSshRemoteSession(session)) {
            remoteHomeKeys.add(target.codexHomeKey);
            continue;
        }
        if (!targetsByKey.has(target.codexHomeKey)) {
            targetsByKey.set(target.codexHomeKey, target);
        }
    }
    for (const codexHome of await discoverCodexHomes()) {
        const codexHomeKey = (0, codexUsageStore_1.resolveCodexHomeKey)({ CODEX_HOME: codexHome });
        if (!targetsByKey.has(codexHomeKey)) {
            targetsByKey.set(codexHomeKey, { codexHome, codexHomeKey });
        }
    }
    // Accounts Maestro has used before but the sweep above cannot see: a
    // symlinked CODEX_HOME, one outside $HOME, or one whose name trips the
    // backup/scratch filter. Without this they stop refreshing as soon as their
    // last agent moves away, and the dashboard row dies at the 24h TTL. Sampling
    // Codex reads `auth.json` and calls the quota endpoint - no browser flow - so
    // re-checking a remembered home is safe.
    for (const codexHomeKey of (0, quotaAccountsStore_1.getRememberedQuotaAccountKeys)('codex')) {
        if (targetsByKey.has(codexHomeKey))
            continue;
        if (!(await hasReadableAuth(codexHomeKey)))
            continue;
        targetsByKey.set(codexHomeKey, { codexHome: codexHomeKey, codexHomeKey });
    }
    if (targetsByKey.size === 0) {
        const configuredFallbackHome = typeof agentLevelEnvVars.CODEX_HOME === 'string' && agentLevelEnvVars.CODEX_HOME.length > 0
            ? agentLevelEnvVars.CODEX_HOME
            : null;
        const fallbackHome = configuredFallbackHome ?? path_1.default.join(os_1.default.homedir(), '.codex');
        const fallbackKey = (0, codexUsageStore_1.resolveCodexHomeKey)({ CODEX_HOME: fallbackHome });
        targetsByKey.set(fallbackKey, { codexHome: fallbackHome, codexHomeKey: fallbackKey });
    }
    // Clear the rows earlier builds stored for remote homes. A path that is also
    // a local target keeps its snapshot, since this run re-samples it.
    (0, codexUsageStore_1.forgetCodexUsageSnapshots)(Array.from(remoteHomeKeys).filter((key) => !targetsByKey.has(key)));
    // Remember every account this run targeted, so the dashboard keeps its row
    // after the user moves every agent off it - see `quotaAccountsStore`.
    (0, quotaAccountsStore_1.rememberQuotaAccounts)('codex', targetsByKey.keys());
    logger_1.logger.info(`Sampling Codex usage for ${targetsByKey.size} account(s)`, LOG_CONTEXT, {
        accounts: Array.from(targetsByKey.keys()),
    });
    const results = await Promise.allSettled(Array.from(targetsByKey.values()).map(async (target) => {
        try {
            const snapshot = await sampleCodexHome(target,deps.afterResetHome);
            logger_1.logger.info('Stored Codex usage snapshot', LOG_CONTEXT, {
                codexHomeKey: snapshot.codexHomeKey,
                authState: snapshot.authState,
                sessionPercent: snapshot.session?.percent,
                weeklyPercent: snapshot.weekly?.percent,
            });
        }
        catch (err) {
            const error = err instanceof Error ? err : new Error(String(err));
            const context = {
                codexHomeKey: target.codexHomeKey,
                error: error.message,
            };
            if (isRecoverableSampleError(err)) {
                logger_1.logger.warn('Failed to sample Codex usage snapshot', LOG_CONTEXT, context);
                return;
            }
            logger_1.logger.warn('Unexpected failure while sampling Codex usage snapshot', LOG_CONTEXT, context);
            void (0, sentry_1.captureException)(error, {
                operation: 'codexUsage:runCodexUsageSampling.sample',
                codexHome: target.codexHome,
                codexHomeKey: target.codexHomeKey,
            });
            throw error;
        }
    }));
    const unexpectedFailure = results.find((result) => result.status === 'rejected');
    if (unexpectedFailure) {
        throw unexpectedFailure.reason;
    }
}

// A startup probe, timer tick and manual refresh may reach the same home
// concurrently. A successful reset must always start a post-redemption read.
const codexReadsByHome = new Map();
let onCodexSample = () => {};
exports.onCodexQuotaSampled = fn => { onCodexSample = fn; };
exports.getSidebarQuotaTarget = (session, store) => buildTarget(session, getAgentLevelEnvVars(store));
exports.sampleSidebarCodexQuota = target => sampleCodexHome(target);
function sampleCodexHome(target, afterResetHome) {
    const canonical = key => process.platform === 'win32' ? path_1.default.resolve(key).toLowerCase() : path_1.default.resolve(key);
    const key = canonical(target.codexHomeKey);
    const pending = codexReadsByHome.get(key);
    if (pending && (!afterResetHome || canonical(afterResetHome) !== key)) return pending;
    const request = (0,codex_usage_sampler_1.sampleCodexUsage)({codexHome:target.codexHome})
        .then(snapshot => {
            if (codexReadsByHome.get(key) === request) {
                (0,codexUsageStore_1.setCodexUsageSnapshot)(snapshot);
                onCodexSample(snapshot);
            }
            return snapshot;
        }).finally(() => {
            if (codexReadsByHome.get(key) === request) codexReadsByHome.delete(key);
        });
    codexReadsByHome.set(key,request);
    return request;
}
