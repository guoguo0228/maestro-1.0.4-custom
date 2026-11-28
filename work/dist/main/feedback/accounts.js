"use strict";
/**
 * Feedback account selection, main-process half.
 *
 * Reads the agents and provider settings, builds the candidate list with
 * `src/shared/feedbackAccounts.ts`, and checks each candidate cheaply: is the
 * binary there, and does its config dir hold a login. The desktop Feedback chat
 * and `maestro-cli feedback accounts` both call {@link listFeedbackAccounts}, so
 * they agree on which account runs the interview.
 *
 * The login check reads files and never spawns anything. That makes it a guess
 * (an expired token still leaves its files behind), which is why the renderer
 * also falls through to the next account when a first turn fails.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.FEEDBACK_ACCOUNT_SETTING = void 0;
exports.getLastFeedbackAccountKey = getLastFeedbackAccountKey;
exports.rememberFeedbackAccount = rememberFeedbackAccount;
exports.listFeedbackAccounts = listFeedbackAccounts;
const promises_1 = __importDefault(require("fs/promises"));
const fs_1 = require("fs");
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const claude_account_identity_1 = require("../agents/claude-account-identity");
const getters_1 = require("../stores/getters");
const instances_1 = require("../stores/instances");
const logger_1 = require("../utils/logger");
const providerProfiles_1 = require("../../shared/providerProfiles");
const feedbackAccounts_1 = require("../../shared/feedbackAccounts");
const LOG_CONTEXT = '[FeedbackAccounts]';
/** Settings key holding the account that last carried a feedback conversation. */
exports.FEEDBACK_ACCOUNT_SETTING = 'feedbackAccountKey';
async function isExecutable(filePath) {
    try {
        await promises_1.default.access(filePath, fs_1.constants.X_OK);
        return true;
    }
    catch {
        return false;
    }
}
async function isReadable(filePath) {
    try {
        await promises_1.default.access(filePath, fs_1.constants.R_OK);
        return true;
    }
    catch {
        return false;
    }
}
/**
 * Whether the account's config dir holds a login. A credential in the env (API
 * key, gateway, cloud provider) outranks the login, so it counts as signed in.
 */
async function checkLogin(candidate, homeDir) {
    const credential = (0, providerProfiles_1.resolveAgentBillingCredential)(candidate.toolType, candidate.env);
    if (credential)
        return { status: 'ready', statusDetail: `Uses ${credential.label}` };
    if (candidate.toolType === 'claude-code') {
        const configDir = candidate.env.CLAUDE_CONFIG_DIR?.trim();
        // With CLAUDE_CONFIG_DIR unset, Claude keeps `.claude.json` in $HOME,
        // not inside `~/.claude`.
        const identity = await (0, claude_account_identity_1.readClaudeAccountIdentity)(configDir || homeDir);
        if (identity) {
            return {
                status: 'ready',
                statusDetail: identity.email ? `Signed in as ${identity.email}` : 'Signed in',
            };
        }
        return {
            status: 'not-logged-in',
            statusDetail: `No Claude login in ${configDir || path_1.default.join(homeDir, '.claude')}`,
        };
    }
    if (candidate.toolType === 'codex') {
        const codexHome = candidate.env.CODEX_HOME?.trim() || path_1.default.join(homeDir, '.codex');
        if (await isReadable(path_1.default.join(codexHome, 'auth.json'))) {
            return { status: 'ready', statusDetail: 'Signed in' };
        }
        return { status: 'not-logged-in', statusDetail: `No Codex login in ${codexHome}` };
    }
    // OpenCode keeps no per-account dir Maestro can read.
    return { status: 'unknown' };
}
async function checkCandidate(candidate, availableToolTypes, homeDir) {
    // A remote account is checked by running it: nothing on this disk describes it.
    if (candidate.sshRemoteId) {
        return { ...candidate, status: 'unknown', statusDetail: 'Runs on an SSH remote' };
    }
    const installed = candidate.customPath
        ? await isExecutable(candidate.customPath)
        : availableToolTypes.has(candidate.toolType);
    if (!installed) {
        return {
            ...candidate,
            status: 'not-installed',
            statusDetail: candidate.customPath
                ? `${candidate.customPath} is not executable`
                : 'Not installed on this machine',
        };
    }
    return { ...candidate, ...(await checkLogin(candidate, homeDir)) };
}
function readAgentSources() {
    const sessions = (0, getters_1.getSessionsStore)().get('sessions', []) ?? [];
    return sessions.map((session) => {
        const ssh = session.sessionSshRemoteConfig;
        const remoteId = ssh?.enabled && typeof ssh.remoteId === 'string' ? ssh.remoteId : null;
        return {
            name: session.name,
            toolType: session.toolType,
            customEnvVars: session.customEnvVars,
            customPath: typeof session.customPath === 'string' ? session.customPath : undefined,
            cwd: ssh?.workingDirOverride || session.cwd,
            sshRemote: remoteId ? { id: remoteId, name: (0, getters_1.getSshRemoteById)(remoteId)?.name } : null,
        };
    });
}
function readProviderEnv() {
    const configs = (0, getters_1.getAgentConfigsStore)().get('configs', {}) ?? {};
    const env = {};
    for (const [toolType, config] of Object.entries(configs)) {
        const vars = config?.customEnvVars;
        if (vars && typeof vars === 'object')
            env[toolType] = vars;
    }
    return env;
}
/** The account that last carried a conversation, if one was recorded. */
function getLastFeedbackAccountKey() {
    if (!(0, instances_1.isInitialized)())
        return null;
    const value = (0, getters_1.getSettingsStore)().get(exports.FEEDBACK_ACCOUNT_SETTING);
    return typeof value === 'string' && value ? value : null;
}
/**
 * Remember the account the next conversation should try first. The chat calls
 * it after a turn succeeds; `maestro-cli feedback accounts --use` calls it to
 * pick one by hand.
 */
function rememberFeedbackAccount(key) {
    if (!(0, instances_1.isInitialized)())
        return;
    (0, getters_1.getSettingsStore)().set(exports.FEEDBACK_ACCOUNT_SETTING, key && key.trim() ? key.trim() : null);
}
/**
 * Every account the feedback chat could run as, checked and ordered. The
 * automatic pick is the first entry that is not `not-installed`.
 */
async function listFeedbackAccounts(getAgentDetector) {
    const homeDir = os_1.default.homedir();
    const candidates = (0, instances_1.isInitialized)()
        ? (0, feedbackAccounts_1.buildFeedbackAccountCandidates)({
            agents: readAgentSources(),
            providerEnvByToolType: readProviderEnv(),
            homeDir,
        })
        : (0, feedbackAccounts_1.buildFeedbackAccountCandidates)({ agents: [], providerEnvByToolType: {}, homeDir });
    const detector = getAgentDetector();
    const available = new Set();
    if (detector) {
        for (const agent of await detector.detectAgents()) {
            if (agent.available)
                available.add(agent.id);
        }
    }
    else {
        logger_1.logger.warn('Agent detector not ready; feedback accounts report as not installed', LOG_CONTEXT);
    }
    const checked = await Promise.all(candidates.map((candidate) => checkCandidate(candidate, available, homeDir)));
    const remembered = getLastFeedbackAccountKey();
    const lastWorkingKey = checked.some((account) => account.key === remembered) ? remembered : null;
    return { accounts: (0, feedbackAccounts_1.orderFeedbackAccounts)(checked, lastWorkingKey), lastWorkingKey };
}
