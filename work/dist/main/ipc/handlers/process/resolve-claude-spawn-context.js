"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.findOwningSessionRecord = findOwningSessionRecord;
exports.resolveClaudeSpawnContext = resolveClaudeSpawnContext;
const resolveClaudeSpawnMode_1 = require("../../../agents/resolveClaudeSpawnMode");
const claudeSpawnCore_1 = require("../../../agents/claudeSpawnCore");
const probeRemoteMaestroP_1 = require("../../../agents/probeRemoteMaestroP");
const claudeTokenMode_1 = require("../../../../shared/claudeTokenMode");
const claudeUsageStore_1 = require("../../../stores/claudeUsageStore");
const constants_1 = require("../../../constants");
const ssh_remote_resolver_1 = require("../../../utils/ssh-remote-resolver");
const claude_transcript_sanitize_1 = require("./claude-transcript-sanitize");
/**
 * Find the persisted agent record a spawn belongs to: an exact match on
 * `baseSessionId` first, then the LONGEST record id that prefixes the process
 * id followed by `-` (agent ids are UUIDs, so a prefix match cannot land on a
 * neighbour). Returns undefined for spawns no agent owns (tab naming, wizard
 * generation), which then rely on the inline token fields.
 */
function findOwningSessionRecord(sessions, processSessionId, baseSessionId) {
    const exact = sessions.find((s) => s?.id === baseSessionId);
    if (exact)
        return exact;
    let owner;
    for (const s of sessions) {
        const id = s?.id;
        if (!id || !processSessionId.startsWith(`${id}-`))
            continue;
        if (!owner?.id || id.length > owner.id.length)
            owner = s;
    }
    return owner;
}
/**
 * Resolve Claude Code token source (maestro-p TUI vs `claude --print`) and
 * sanitize API-resume transcripts when needed.
 */
async function resolveClaudeSpawnContext(config, agent, deps) {
    const isClaudeCode = agent?.id === 'claude-code' && !!agent?.interactiveCommand && !!agent?.interactiveModeArgs;
    const isSshEnabled = !!config.sessionSshRemoteConfig?.enabled;
    // Desktop turns spawn with a COMPOUND session id (`{agentId}-ai-{tabId}`,
    // built in agentStore.processQueuedItem), but persisted session records are
    // keyed by the bare agent id. Strip the `-ai-…` suffix so both the token-mode
    // lookup and the `claudeInteractive` write-back below match the right record.
    // Without this every desktop claude-code turn missed the persisted record,
    // fell through to the inline `config.enableMaestroP` (which the desktop caller
    // never sends), and silently resolved to `api` (`claude --print`) even when the
    // agent was set to TUI/Dynamic. Background surfaces (tab naming, synopsis, group
    // chat, Cue) pass their token-mode fields inline, so they were unaffected. The
    // renderer mirror (`process:claude-mode-resolved`) already strips this suffix on
    // its side, so it still receives `config.sessionId` unchanged.
    const baseSessionId = config.sessionId.replace(constants_1.REGEX_AI_SUFFIX, '');
    // The persisted agent this spawn runs on behalf of. Stripping `-ai-` is not
    // enough: Auto Run and goal iterations spawn as `{agentId}-batch-{ts}`, the Cue
    // assistant as `{agentId}-cue-assist-{ts}`, and none of those send the token
    // fields inline, so they all missed the record and ran `claude --print` on an
    // agent set to TUI. Matching the record whose id prefixes the process id
    // covers every `{agentId}-*` shape, including ones added later.
    let tokenSourceSessionId = baseSessionId;
    let claudeResolvedMode = 'api';
    let claudeResolvedReason = 'auto';
    let resolvedMaestroPBinPath = null;
    let resolvedConfigDirKey;
    // The real claude binary maestro-p should drive, as decided by the
    // resolver. Consumed by the interactive command swap below.
    let claudeDecisionRealBinPath;
    // Interactive resolved for an SSH remote spawn: maestro-p runs on the
    // remote host (not a local script). Realized in the SSH block below.
    let claudeResolvedRemote = false;
    let acceptWorkspaceTrust = false;
    // Resolve the Claude token source (maestro-p TUI vs `claude --print`)
    // through the shared resolver. Token-mode fields are read from the
    // persisted session record (authoritative) with the spawn payload as
    // a fallback, so every desktop spawn surface that reaches this handler
    // (main turn, Auto Run, background synopsis) honors the per-agent
    // selection. The resolver folds in the former three branches:
    // dynamic/interactive selection, the direct-maestro-p-Path power-user
    // case, and stale `claudeInteractive` cleanup.
    if (isClaudeCode) {
        const persistedSession = findOwningSessionRecord(deps.sessionsStore.get('sessions', []), config.sessionId, baseSessionId);
        if (persistedSession?.id)
            tokenSourceSessionId = persistedSession.id;
        // The renderer persists agents on a debounce, so a just-created agent's
        // first turn can spawn before its record lands. Token mode already falls
        // back to the spawn payload in that window, so trust has to as well, or
        // the turn resolves to TUI and exits 7 in the folder the user just picked.
        // The only spawns with no persisted owner are a new agent's own turns.
        acceptWorkspaceTrust = persistedSession
            ? (0, resolveClaudeSpawnMode_1.isAgentOwnWorkingDirectory)(config.cwd, persistedSession)
            : !!config.cwd;
        // Over SSH, warm the remote maestro-p probe BEFORE resolving so the
        // resolver's TUI->API backstop fires on the very first spawn - the
        // readiness probe / config modal that would otherwise warm the cache
        // may never have run (app just launched, agent sent to directly).
        // Without this an unconfigured/interactive SSH agent resolves to the
        // remote TUI on a cold cache and exits 127 when maestro-p is absent.
        let remoteMaestroPAvailable;
        if (isSshEnabled) {
            const sshRemote = (0, ssh_remote_resolver_1.getSshRemoteConfig)((0, ssh_remote_resolver_1.createSshRemoteStoreAdapter)(deps.settingsStore), {
                sessionSshConfig: config.sessionSshRemoteConfig,
            }).config;
            if (sshRemote) {
                remoteMaestroPAvailable = await (0, probeRemoteMaestroP_1.ensureRemoteMaestroPProbed)(sshRemote);
            }
        }
        const tokenMode = (0, claudeTokenMode_1.getClaudeTokenMode)({
            enableMaestroP: persistedSession?.enableMaestroP ?? config.enableMaestroP,
            // Fall back to the inline config when the persisted lookup misses
            // (e.g. background synopsis spawns under a synthetic sessionId that
            // won't match any persisted session, so they forward the token-mode
            // fields explicitly on the spawn payload).
            maestroPMode: persistedSession?.maestroPMode ?? config.maestroPMode,
        }, 
        // Remote agents default to the TUI when the user hasn't chosen,
        // unless the remote has no maestro-p to run it (then API).
        { sshEnabled: isSshEnabled, sshMaestroPAvailable: remoteMaestroPAvailable });
        const decision = (0, resolveClaudeSpawnMode_1.resolveClaudeSpawnMode)({
            agent,
            tokenMode,
            sshEnabled: isSshEnabled,
            // Lets the resolver fall a remote TUI spawn back to API when the
            // remote has no maestro-p on its PATH (avoids exit 127).
            sshRemoteId: config.sessionSshRemoteConfig?.remoteId ?? undefined,
            command: config.command,
            sessionCustomPath: config.sessionCustomPath,
            sessionCustomEnvVars: config.sessionCustomEnvVars,
            globalShellEnvVars: deps.envLayers.globalShellEnvVars,
            agentCustomEnvVars: deps.envLayers.agentCustomEnvVars,
            maestroPPath: persistedSession?.maestroPPath ?? config.maestroPPath,
            persisted: persistedSession?.claudeInteractive,
            now: new Date(),
        });
        claudeResolvedMode = decision.mode;
        claudeResolvedReason = decision.reason;
        resolvedMaestroPBinPath = decision.maestroPBinPath;
        resolvedConfigDirKey = decision.configDirKey;
        claudeDecisionRealBinPath = decision.claudeRealBinPath;
        claudeResolvedRemote = !!decision.remote;
    }
    // Resuming a Claude Code conversation under the API token source? Strip
    // any subscription-account thinking shells first. The sanitizer is
    // narrowly scoped to empty-thinking blocks (maestro-p's signature-only
    // shells); validly-signed API thinking blocks always carry non-empty
    // reasoning text and are preserved, so this is safe to run on any
    // transcript - including pure-API sessions that never touched
    // Adaptive Mode. If `resolvedConfigDirKey` wasn't already computed
    // (Batch Mode currently off, no maestro-p Path, no stale interactive
    // state), compute it now so we can locate the transcript on disk.
    if (claudeResolvedMode === 'api' && config.agentSessionId && isClaudeCode && !isSshEnabled) {
        const configDirKey = resolvedConfigDirKey ?? (0, claudeUsageStore_1.resolveConfigDirKey)((0, claudeSpawnCore_1.mergeClaudeSpawnEnvLayers)(deps.envLayers));
        (0, claude_transcript_sanitize_1.sanitizeClaudeTranscriptBeforeApiResume)({
            configDirKey,
            cwd: config.cwd,
            agentSessionId: config.agentSessionId,
            sessionId: config.sessionId,
        });
    }
    return {
        isClaudeCode,
        isSshEnabled,
        baseSessionId,
        tokenSourceSessionId,
        claudeResolvedMode,
        claudeResolvedReason,
        resolvedMaestroPBinPath,
        resolvedConfigDirKey,
        claudeDecisionRealBinPath,
        claudeResolvedRemote,
        acceptWorkspaceTrust,
    };
}
