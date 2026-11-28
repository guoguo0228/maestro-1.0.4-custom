"use strict";
/**
 * Whether each SSH remote can be reached right now, and telling the user when
 * that changes.
 *
 * Every path Maestro takes to a remote (agent turns, file reads and saves, the
 * file tree, git polls, shell commands) used to fail on its own terms when the
 * host went away: a raw `Connection closed by UNKNOWN port 65535` in one place,
 * `{}` in the System Log in another, and nothing at all for an agent turn whose
 * stderr matched no pattern. Five agents on one remote meant five unrelated
 * symptoms of one problem.
 *
 * Each of those paths now reports its ssh exit code here (`noteSshExit`). ssh
 * exits 255 only for its OWN failures (host down, tunnel dead, auth refused),
 * so a 255 makes the remote SUSPECT, not down: a tunnelled transport such as a
 * tailcat `ProxyCommand` drops the odd connection under a burst, and a modal
 * for that would be noise. A suspect remote gets one probe (single-flight). If
 * the probe also fails, the remote is UNREACHABLE: one event goes out, the
 * renderer shows one dialog for it, and a background re-probe watches for the
 * host to come back. Any later ssh run that gets through, or a probe that
 * succeeds, marks it reachable and announces the recovery.
 *
 * The module imports nothing from Electron; the transport (`emit`), the remote
 * lookup and the probe are injected once at startup, so the process manager and
 * remote-fs can call it unconditionally. Before configuration every call is a
 * no-op.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SSH_RECOVERY_PROBE_INTERVAL_MS = void 0;
exports.configureSshReachability = configureSshReachability;
exports.noteSshExit = noteSshExit;
exports.checkSshRemote = checkSshRemote;
exports.getUnreachableSshRemotes = getUnreachableSshRemotes;
exports.__resetSshReachabilityForTest = __resetSshReachabilityForTest;
const sshConnection_1 = require("../shared/sshConnection");
const logger_1 = require("./utils/logger");
const LOG_CONTEXT = 'SshReachability';
/**
 * After a probe finds a remote healthy, further suspicion is ignored this long.
 * A repo whose `git status` keeps timing out on a live host (an iCloud folder)
 * would otherwise cost a probe on every poll tick.
 */
const SUSPICION_COOLDOWN_MS = 15000;
/** What `execFileNoThrow` reports when it killed a child for running too long. */
const SSH_TIMEOUT_EXIT_CODE = 'ETIMEDOUT';
/** How often an unreachable remote is probed to detect that it came back. */
exports.SSH_RECOVERY_PROBE_INTERVAL_MS = sshConnection_1.SSH_RECOVERY_PROBE_INTERVAL_SECONDS * 1000;
let deps = null;
const unreachable = new Map();
const probesInFlight = new Map();
/** Epoch ms of the last probe that found each remote reachable. */
const lastHealthyProbeAt = new Map();
/** Wire the transport and probe. Called once from main startup. */
function configureSshReachability(next) {
    deps = next;
}
/** A remote failed to connect when its probe exited 255 or ssh could not be spawned. */
function probeFailed(outcome) {
    return typeof outcome.exitCode === 'string' || (0, sshConnection_1.isSshConnectionFailure)(outcome.exitCode);
}
function labelFor(remote) {
    return remote.name?.trim() || remote.host;
}
/**
 * Record how an ssh run to `remote` ended.
 *
 * Exit 255 makes the remote suspect, and so does a caller's timeout firing
 * (`ETIMEDOUT`), which is how a tunnel that accepts and then hangs looks. Being
 * suspect costs one probe, so a timeout from a slow git status in an iCloud
 * folder is cleared by the probe succeeding rather than raising a dialog. Any
 * other number proves ssh reached the host. Other string codes (a spawn
 * failure such as a missing ssh binary) say nothing about the network.
 */
function noteSshExit(remote, exitCode) {
    if (!deps || remote == null || exitCode == null)
        return;
    const remoteId = typeof remote === 'string' ? remote : remote.id;
    if (!remoteId)
        return;
    if (exitCode === sshConnection_1.SSH_CONNECTION_FAILED_EXIT_CODE || exitCode === SSH_TIMEOUT_EXIT_CODE) {
        if (unreachable.has(remoteId))
            return;
        const healthyAt = lastHealthyProbeAt.get(remoteId);
        if (healthyAt !== undefined && Date.now() - healthyAt < SUSPICION_COOLDOWN_MS)
            return;
        void checkSshRemote(remoteId);
        return;
    }
    if (typeof exitCode === 'number')
        markReachable(remoteId);
}
/**
 * Probe a remote now and settle its state from the answer. Single-flight per
 * remote: callers arriving while a probe runs share its result. Returns true
 * when the remote is reachable.
 *
 * This is what the dialog's "Check Now" and `maestro-cli` call, so it also
 * works for a remote nobody has reported as failing yet.
 */
function checkSshRemote(remoteId) {
    const running = probesInFlight.get(remoteId);
    if (running)
        return running;
    const run = (async () => {
        const current = deps;
        const remote = current?.resolveRemote(remoteId);
        if (!current || !remote) {
            // A deleted remote can no longer be down.
            clearUnreachable(remoteId, false);
            return false;
        }
        let outcome;
        try {
            outcome = await current.probe(remote);
        }
        catch (err) {
            outcome = { exitCode: 'EPROBE', stderr: err instanceof Error ? err.message : String(err) };
        }
        if (probeFailed(outcome)) {
            markUnreachable(remote, outcome.stderr);
            return false;
        }
        lastHealthyProbeAt.set(remoteId, Date.now());
        markReachable(remoteId);
        return true;
    })();
    probesInFlight.set(remoteId, run);
    void run.finally(() => probesInFlight.delete(remoteId));
    return run;
}
function markUnreachable(remote, stderr) {
    const message = (0, sshConnection_1.describeSshUnreachable)(remote, stderr);
    const existing = unreachable.get(remote.id);
    if (existing) {
        // Still down. Keep the original `since`; refresh the reason, since a
        // tunnel's error text can change while it stays broken.
        existing.event = { ...existing.event, message };
        return;
    }
    const event = {
        remoteId: remote.id,
        remoteName: labelFor(remote),
        reachable: false,
        message,
        since: Date.now(),
    };
    const timer = setInterval(() => {
        void checkSshRemote(remote.id);
    }, exports.SSH_RECOVERY_PROBE_INTERVAL_MS);
    // Never keep the process alive just to watch a dead host.
    timer.unref?.();
    unreachable.set(remote.id, { event, timer });
    logger_1.logger.warn(`SSH remote unreachable: ${event.remoteName}`, LOG_CONTEXT, { message });
    deps?.emit(event);
}
function markReachable(remoteId) {
    clearUnreachable(remoteId, true);
}
function clearUnreachable(remoteId, announce) {
    const state = unreachable.get(remoteId);
    if (!state)
        return;
    if (state.timer)
        clearInterval(state.timer);
    unreachable.delete(remoteId);
    if (!announce)
        return;
    const event = {
        remoteId,
        remoteName: state.event.remoteName,
        reachable: true,
        since: Date.now(),
    };
    logger_1.logger.info(`SSH remote reachable again: ${event.remoteName}`, LOG_CONTEXT);
    deps?.emit(event);
}
/** Every remote currently known to be unreachable, for a client that just connected. */
function getUnreachableSshRemotes() {
    return [...unreachable.values()].map((state) => state.event);
}
/** Test-only: drop all state and timers. */
function __resetSshReachabilityForTest() {
    for (const state of unreachable.values()) {
        if (state.timer)
            clearInterval(state.timer);
    }
    unreachable.clear();
    probesInFlight.clear();
    lastHealthyProbeAt.clear();
    deps = null;
}
