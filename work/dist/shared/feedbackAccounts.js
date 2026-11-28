"use strict";
/**
 * Which provider account runs the Send Feedback interview.
 *
 * The feedback chat used to pick a provider TYPE (the first of Claude Code,
 * Codex, OpenCode that detection found) and spawn it with no per-agent env. That
 * ran on the default `~/.claude` / `~/.codex` login, which is not an account
 * anybody who switches accounts per agent has signed into, so the chat failed
 * with an OAuth error while every one of their agents worked.
 *
 * Candidates are therefore built from the user's own agents: each agent's
 * effective env (through {@link effectiveAgentCustomEnvVars}, the same
 * replace-not-layer rule the spawner applies) resolves to an account via
 * {@link resolveAgentProfile}, deduped by that account. The provider-level
 * defaults ride along as fallbacks. Main checks each one and orders them; the
 * renderer uses the first and falls through to the next when a first turn
 * fails.
 *
 * Pure: no fs, no Electron. `src/main/feedback/accounts.ts` supplies the store
 * reads and the checks, so the desktop modal and `maestro-cli feedback accounts`
 * see one list.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.FEEDBACK_PROVIDERS = void 0;
exports.isFeedbackProvider = isFeedbackProvider;
exports.buildFeedbackAccountCandidates = buildFeedbackAccountCandidates;
exports.isFeedbackAccountUsable = isFeedbackAccountUsable;
exports.orderFeedbackAccounts = orderFeedbackAccounts;
exports.describeFeedbackAccountStatus = describeFeedbackAccountStatus;
const providerProfiles_1 = require("./providerProfiles");
/** Providers the feedback interview knows how to drive, in fallback order. */
exports.FEEDBACK_PROVIDERS = ['claude-code', 'codex', 'opencode'];
function isFeedbackProvider(toolType) {
    return exports.FEEDBACK_PROVIDERS.includes(toolType);
}
/**
 * Every distinct account the feedback chat could run as, unchecked.
 *
 * Agent accounts come first, most-used first, because an account several agents
 * run on is the one most likely to be signed in. Provider defaults follow: the
 * provider-level env (what an agent with no overrides of its own receives), then
 * the bare default login when that env points somewhere else.
 */
function buildFeedbackAccountCandidates(input) {
    const byKey = new Map();
    const order = [];
    const add = (candidate, agentName) => {
        const existing = byKey.get(candidate.key);
        if (existing) {
            if (agentName)
                existing.agentNames.push(agentName);
            return;
        }
        byKey.set(candidate.key, candidate);
        order.push(candidate.key);
    };
    for (const agent of input.agents) {
        if (!isFeedbackProvider(agent.toolType))
            continue;
        const env = (0, providerProfiles_1.effectiveAgentCustomEnvVars)(agent.customEnvVars, input.providerEnvByToolType[agent.toolType]);
        const remote = agent.sshRemote ?? null;
        const profile = (0, providerProfiles_1.resolveAgentProfile)(agent.toolType, env, input.homeDir, remote);
        if (!profile)
            continue;
        add({
            key: profile.key,
            toolType: agent.toolType,
            label: profile.label,
            env,
            customPath: agent.customPath?.trim() || undefined,
            sshRemoteId: profile.sshRemoteId,
            remoteCwd: profile.sshRemoteId ? agent.cwd : undefined,
            agentNames: [agent.name],
            source: 'agent',
        }, agent.name);
    }
    const agentKeys = order.slice();
    agentKeys.sort((a, b) => byKey.get(b).agentNames.length - byKey.get(a).agentNames.length);
    const defaultKeys = [];
    for (const toolType of exports.FEEDBACK_PROVIDERS) {
        const providerEnv = input.providerEnvByToolType[toolType] ?? {};
        // `{}` is an explicit override, so it suppresses the provider-level set and
        // lands on the provider's own default login.
        for (const env of [providerEnv, {}]) {
            const profile = (0, providerProfiles_1.resolveAgentProfile)(toolType, env, input.homeDir);
            if (!profile || byKey.has(profile.key))
                continue;
            add({
                key: profile.key,
                toolType,
                label: `${profile.label} (default)`,
                env,
                sshRemoteId: null,
                agentNames: [],
                source: 'provider-default',
            });
            defaultKeys.push(profile.key);
        }
    }
    return [...agentKeys, ...defaultKeys].map((key) => byKey.get(key));
}
const STATUS_RANK = {
    ready: 0,
    unknown: 1,
    'not-logged-in': 2,
    'not-installed': 3,
};
/** Whether the automatic pick may try this account. */
function isFeedbackAccountUsable(account) {
    return account.status !== 'not-installed';
}
/**
 * Order checked accounts for the automatic pick: the last account that worked,
 * then local accounts by status, then SSH accounts. A remote account answers
 * about the remote machine, not this one, so it is a last resort. The sort is
 * stable, so candidate order breaks ties.
 */
function orderFeedbackAccounts(accounts, lastWorkingKey) {
    const rank = (account) => (account.sshRemoteId ? 100 : 0) +
        STATUS_RANK[account.status] * 10 -
        (account.key === lastWorkingKey && isFeedbackAccountUsable(account) ? 1000 : 0);
    return accounts
        .map((account, index) => ({ account, index }))
        .sort((a, b) => rank(a.account) - rank(b.account) || a.index - b.index)
        .map(({ account }) => account);
}
/** Short tag for a status, for a picker row. */
function describeFeedbackAccountStatus(account) {
    switch (account.status) {
        case 'ready':
            return 'signed in';
        case 'unknown':
            return 'not checked';
        case 'not-logged-in':
            return 'not signed in';
        case 'not-installed':
            return 'not installed';
    }
}
