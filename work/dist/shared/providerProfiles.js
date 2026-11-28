"use strict";
/**
 * Provider profiles.
 *
 * A "provider profile" is the account an agent actually runs as: the provider
 * binary plus, for providers whose credentials live in a config directory, the
 * directory that was selected for it (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`).
 *
 * The distinction matters because `toolType` alone is not the identity anyone
 * cares about once more than one account is in play. Three Claude agents can be
 * three different plans with three different quota buckets, and the only thing
 * that separates them is the config dir. This module is the single answer to
 * "which account is this agent on?", so the Usage Dashboard's provider filter,
 * the per-account agent-count badges on the quota panels, and anything added
 * later cannot disagree about the attribution.
 *
 * Pure and dependency-light on purpose: it is imported from the renderer today
 * and is safe to import from main.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ALL_PROFILES_VALUE = exports.ACCOUNT_DIR_EXCLUDE_RE = exports.PROVIDER_PROFILE_CONFIGS = void 0;
exports.isAccountDirName = isAccountDirName;
exports.getProviderProfileConfig = getProviderProfileConfig;
exports.makeAccountKeyHelpers = makeAccountKeyHelpers;
exports.getAccountKeyHelpers = getAccountKeyHelpers;
exports.resolveAgentAccountKey = resolveAgentAccountKey;
exports.providerProfileKey = providerProfileKey;
exports.parseProviderProfileKey = parseProviderProfileKey;
exports.providerProfileShortLabel = providerProfileShortLabel;
exports.providerProfileLabel = providerProfileLabel;
exports.effectiveAgentCustomEnvVars = effectiveAgentCustomEnvVars;
exports.resolveAgentBillingCredential = resolveAgentBillingCredential;
exports.resolveAgentProfile = resolveAgentProfile;
const agentMetadata_1 = require("./agentMetadata");
const providerAuthIdentity_1 = require("./providerAuthIdentity");
/**
 * Providers whose agents can be split across accounts.
 *
 * A provider absent from this map has exactly one profile - itself. That is a
 * statement about what Maestro can currently attribute, not about what the CLI
 * supports: adding an entry here immediately splits that provider's agents in
 * every surface built on this module.
 *
 * Absent on purpose, verified 2026-09-14 against each vendor's shipped binary
 * and current docs:
 *   - `opencode` has no provider-scoped data-dir var. Its credentials and
 *     transcripts follow `XDG_DATA_HOME`, which is an OS-wide setting rather
 *     than an OpenCode account selector, and `OPENCODE_CONFIG*` selects config
 *     (agents, commands, plugins), not the data store.
 *   - `factory-droid` ships no config-dir override at all: its whole env
 *     surface is `FACTORY_API_KEY`, `FACTORY_API_KEY_HELPER_TTL_MS`,
 *     `FACTORY_DISABLE_KEYRING`, `FACTORY_DROID_AUTO_UPDATE_ENABLED`,
 *     `FACTORY_LOG_FILE`, and `FACTORY_PROJECT_DIR`.
 * If either ships one, the single-line entry here is the whole change.
 */
exports.PROVIDER_PROFILE_CONFIGS = {
    'claude-code': {
        envVar: 'CLAUDE_CONFIG_DIR',
        defaultSubdir: '.claude',
        sessionsSubdir: 'projects',
    },
    codex: { envVar: 'CODEX_HOME', defaultSubdir: '.codex', sessionsSubdir: 'sessions' },
    'copilot-cli': {
        envVar: 'COPILOT_HOME',
        defaultSubdir: '.copilot',
        sessionsSubdir: 'session-state',
    },
};
/**
 * Directory names that read as a copy of an account rather than an account.
 *
 * A `~/.claude-backup` left over from a migration holds a full transcript tree,
 * so nothing about its contents distinguishes it - only its name does.
 */
exports.ACCOUNT_DIR_EXCLUDE_RE = /(^|[-_.])(backup|bak|old|archive|archived|stage|local|server)([-_.]|$)/i;
/**
 * Whether a `$HOME` entry name looks like an account dir for a provider whose
 * default subdir is `prefix` (`.claude` matches `.claude` and `.claude-work`).
 */
function isAccountDirName(name, prefix) {
    if (exports.ACCOUNT_DIR_EXCLUDE_RE.test(name))
        return false;
    return name === prefix || name.startsWith(`${prefix}-`);
}
function getProviderProfileConfig(toolType) {
    return exports.PROVIDER_PROFILE_CONFIGS[toolType];
}
/**
 * Build the account-key string helpers for a provider whose accounts live in
 * `~/<prefix>` / `~/<prefix>-<name>` directories (`.claude`, `.codex`).
 *
 * Full `path.resolve()` semantics live on the main side; user-configured
 * account dirs are clean absolute paths in practice, so a string-level
 * normalize is enough here. If a renderer-derived key ever drifts from a
 * main-side snapshot key the quota tab simply shows the "Refresh to sample"
 * CTA instead of bars - graceful degradation rather than a crash.
 */
function makeAccountKeyHelpers(prefix) {
    const dashPrefix = `${prefix}-`;
    function deriveShortName(key) {
        if (!key)
            return 'default';
        const trimmed = key.replace(/\/+$/, '');
        const basename = trimmed.slice(trimmed.lastIndexOf('/') + 1);
        if (!basename || basename === prefix)
            return 'default';
        if (basename.startsWith(dashPrefix))
            return basename.slice(dashPrefix.length);
        if (basename.startsWith(prefix))
            return basename.slice(prefix.length) || 'default';
        return basename;
    }
    function deriveDisplayName(key) {
        const shortName = deriveShortName(key);
        return shortName === 'default' ? 'Default account' : shortName;
    }
    function normalizeKey(value) {
        return value.replace(/\/+$/, '');
    }
    return { deriveShortName, deriveDisplayName, normalizeKey };
}
/** Cached helpers per provider so callers don't rebuild the closures per row. */
const helpersByToolType = new Map();
/** Account-key helpers for a provider, or undefined when it has no accounts. */
function getAccountKeyHelpers(toolType) {
    const config = getProviderProfileConfig(toolType);
    if (!config)
        return undefined;
    let helpers = helpersByToolType.get(toolType);
    if (!helpers) {
        helpers = makeAccountKeyHelpers(config.defaultSubdir);
        helpersByToolType.set(toolType, helpers);
    }
    return helpers;
}
/**
 * Resolve which account directory an agent runs against.
 *
 * `env` must already be the effective environment for the agent, lowest layer
 * first (agent-level `customEnvVars` merged under the session's own), matching
 * what the spawner assembles.
 *
 * Returns `null` when the provider has no account concept, or when the env var
 * is unset and `homeDir` has not resolved yet - in that second case there is no
 * key to attribute the agent to, and guessing one would file it under an
 * account that may not be the default.
 */
function resolveAgentAccountKey(toolType, env, homeDir) {
    const config = getProviderProfileConfig(toolType);
    if (!config)
        return null;
    const helpers = getAccountKeyHelpers(toolType);
    const configured = env?.[config.envVar];
    if (typeof configured === 'string' && configured.length > 0) {
        return helpers.normalizeKey(configured);
    }
    return homeDir ? helpers.normalizeKey(`${homeDir}/${config.defaultSubdir}`) : null;
}
/** Dropdown value meaning "do not narrow by provider profile". */
exports.ALL_PROFILES_VALUE = '__all_profiles__';
/** Separator between the provider id and the account key inside a profile key. */
const PROFILE_KEY_SEPARATOR = '::';
/**
 * Stable identity for a provider profile, safe to use as a dropdown value.
 *
 * Split on the FIRST separator only: provider ids never contain `::`, while an
 * account key is a filesystem path that is not ours to make promises about.
 */
function providerProfileKey(toolType, accountKey) {
    return accountKey ? `${toolType}${PROFILE_KEY_SEPARATOR}${accountKey}` : toolType;
}
function parseProviderProfileKey(key) {
    const at = key.indexOf(PROFILE_KEY_SEPARATOR);
    if (at < 0)
        return { toolType: key, accountKey: null };
    return {
        toolType: key.slice(0, at),
        accountKey: key.slice(at + PROFILE_KEY_SEPARATOR.length),
    };
}
/**
 * Short label for a profile - the account's own name (`smash`) for providers
 * with accounts, and the provider name otherwise. Used where space is tight and
 * the full label would not fit, e.g. a card badge.
 *
 * The implicit `~/<subdir>` account has no name of its own, so it is named
 * after its provider (`Codex default`) rather than as a bare "Default account":
 * that phrase reads identically for every provider, so a Codex card and a
 * Claude card carried the same badge with nothing to tell them apart.
 */
function providerProfileShortLabel(toolType, accountKey) {
    const provider = (0, agentMetadata_1.getAgentDisplayName)(toolType);
    const helpers = getAccountKeyHelpers(toolType);
    if (!helpers || !accountKey)
        return provider;
    if (helpers.deriveShortName(accountKey) === 'default')
        return `${provider} default`;
    return helpers.deriveDisplayName(accountKey);
}
/**
 * Full label for a profile: `Claude Code - smash`, or just `OpenCode` for a
 * provider with no account split. Used in the filter dropdown, where the
 * provider name has to carry itself.
 */
function providerProfileLabel(toolType, accountKey) {
    const provider = (0, agentMetadata_1.getAgentDisplayName)(toolType);
    const helpers = getAccountKeyHelpers(toolType);
    if (!helpers || !accountKey)
        return provider;
    return `${provider} - ${helpers.deriveDisplayName(accountKey)}`;
}
/**
 * The custom env vars an agent's process actually receives from Maestro.
 *
 * The agent's own vars REPLACE the provider-level set; they do not layer over
 * it. That is what `applyAgentConfigOverrides()` and the CLI's
 * `resolveAgentOverrides()` do, so an agent that sets only `ANTHROPIC_API_KEY`
 * never sees the provider's `CLAUDE_CONFIG_DIR`. Attribution built from a
 * layered merge files that agent under an account its process never uses.
 */
function effectiveAgentCustomEnvVars(sessionEnv, providerEnv) {
    return sessionEnv ?? providerEnv ?? {};
}
/**
 * The API key, gateway, or cloud provider an agent bills, or null when it runs
 * on its config dir's login. A set credential outranks the login, so an agent
 * holding one draws nothing from that account's plan quota.
 *
 * Only providers with an account split are considered: for the rest there is
 * no login bucket for a credential to be pulled out of.
 */
function resolveAgentBillingCredential(toolType, env) {
    if (!getProviderProfileConfig(toolType))
        return null;
    const classification = (0, providerAuthIdentity_1.classifyCredentialKind)(toolType, env);
    if (classification.kind === 'oauth')
        return null;
    if (classification.kind === 'api-key') {
        const hint = (env[classification.envVarName ?? ''] ?? '').trim().slice(-4);
        return { kind: 'api-key', id: `api-key:${hint}`, label: `API key …${hint}` };
    }
    const label = classification.label ?? classification.kind;
    return { kind: classification.kind, id: `${classification.kind}:${label}`, label };
}
/**
 * The profile an agent belongs to, from the env its process receives (see
 * {@link effectiveAgentCustomEnvVars}). Null when the agent needs a config-dir
 * account and $HOME has not resolved yet.
 *
 * An SSH-remote agent's config dir is a path on THAT host and holds the host's
 * own login, so it is a separate profile per host (`banaco @ pedtome`), never
 * the local account that happens to share the directory name. A credential is
 * the same account wherever it is presented, so credential profiles are not
 * split by host.
 */
function resolveAgentProfile(toolType, env, homeDir, remote) {
    const credential = resolveAgentBillingCredential(toolType, env);
    if (credential) {
        return {
            key: providerProfileKey(toolType, credential.id),
            accountKey: null,
            credential,
            sshRemoteId: null,
            label: `${(0, agentMetadata_1.getAgentDisplayName)(toolType)} - ${credential.label}`,
            shortLabel: credential.label,
        };
    }
    const hasAccounts = Boolean(getProviderProfileConfig(toolType));
    const accountKey = hasAccounts ? resolveAgentAccountKey(toolType, env, homeDir) : null;
    if (hasAccounts && !accountKey)
        return null;
    const label = providerProfileLabel(toolType, accountKey);
    const shortLabel = providerProfileShortLabel(toolType, accountKey);
    if (!remote || !accountKey) {
        return {
            key: providerProfileKey(toolType, accountKey),
            accountKey,
            credential: null,
            sshRemoteId: null,
            label,
            shortLabel,
        };
    }
    const host = remote.name || 'unknown host';
    return {
        key: providerProfileKey(toolType, `${accountKey}@ssh:${remote.id}`),
        accountKey,
        credential: null,
        sshRemoteId: remote.id,
        label: `${label} @ ${host}`,
        shortLabel: `${shortLabel} @ ${host}`,
    };
}
