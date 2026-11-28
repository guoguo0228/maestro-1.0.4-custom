"use strict";
/**
 * Claude Interactive Replay Controller
 *
 * Reactive limit detection for the `maestro-p` interactive Claude spawn:
 * when the wrapper exits with code 2 mid-turn (Max-plan quota exhausted
 * during the run), the controller transparently transitions the session
 * to API mode and respawns the same prompt under `claude --print` so the
 * user sees one continuous response with a single mode-badge change.
 *
 * Flow on exit code 2:
 *   (a) refresh the `claudeUsageStore` snapshot for the relevant
 *       `configDirKey` (best-effort - failures don't block replay);
 *   (b) persist `session.claudeInteractive = { mode: 'api',
 *       modeReason: 'limit' }` via the injected write-through;
 *   (c) re-emit `process:claude-mode-resolved` so the renderer mirror
 *       flips its badge immediately, before the replay spawn lands;
 *   (d) call the caller's `buildApiSpawnConfig()` closure to produce a
 *       fresh `ProcessConfig` and hand it to `spawnReplay()`.
 *
 * Replay-once semantics: the exit listener removes itself before running
 * the flow, so a duplicate `exit` (process manager re-fires, hook errors,
 * etc.) cannot re-trigger the replay. The replay's own spawn is a
 * fresh, non-interactive turn - it does not re-register the controller.
 *
 * Pure-EventEmitter API: the controller takes an `EventEmitter` and a
 * handful of pure-function callbacks, with no electron / electron-store
 * imports. Unit tests can wire it up against `new EventEmitter()` and
 * Vitest spies without booting Electron.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.LIMIT_EXIT_CODE = void 0;
exports.createInteractiveReplayController = createInteractiveReplayController;
/** Exit code emitted by `maestro-p` when the Max-plan quota is hit mid-turn. */
exports.LIMIT_EXIT_CODE = 2;
/**
 * Create a stateful controller bound to the given EventEmitter. Multiple
 * controllers can coexist (e.g. tests can instantiate fresh ones per case);
 * each maintains its own listener registry and unregisters cleanly via
 * `clearInteractiveReplay`.
 */
function createInteractiveReplayController(deps) {
    const contexts = new Map();
    const handlersBySessionId = new Map();
    function clearInteractiveReplay(sessionId) {
        const handler = handlersBySessionId.get(sessionId);
        if (handler) {
            deps.emitter.removeListener('exit', handler);
            handlersBySessionId.delete(sessionId);
        }
        contexts.delete(sessionId);
    }
    function registerInteractiveReplay(sessionId, context) {
        // Re-registration replacement: drop any prior listener+context for
        // this session before attaching the new one.
        clearInteractiveReplay(sessionId);
        contexts.set(sessionId, context);
        const handler = (eventSessionId, code) => {
            if (eventSessionId !== sessionId)
                return;
            // Pop the context AND detach the listener up front so duplicate
            // `exit` re-emits (or a `clearInteractiveReplay` call racing the
            // flow) cannot re-trigger the replay.
            const ctx = contexts.get(sessionId);
            clearInteractiveReplay(sessionId);
            if (!ctx)
                return;
            if (code !== exports.LIMIT_EXIT_CODE) {
                deps.logger?.debug?.('[ClaudeInteractiveReplay] Non-limit exit; replay skipped', {
                    sessionId,
                    code,
                });
                return;
            }
            // Fire the replay flow without awaiting it on the exit emit. The
            // `exit` listener contract is synchronous; the replay's async
            // hops (sample, write, emit, spawn) shouldn't back up other
            // listeners. Errors are caught inside `runReplay`.
            void runReplay(sessionId, ctx);
        };
        handlersBySessionId.set(sessionId, handler);
        deps.emitter.on('exit', handler);
    }
    function hasInteractiveReplay(sessionId) {
        return contexts.has(sessionId);
    }
    async function runReplay(sessionId, ctx) {
        // (a) Refresh the usage snapshot in the BACKGROUND. It only feeds the usage
        // dashboard and the next turn's resolver - the replay spawn below does not
        // depend on it. Awaiting it here blocked re-sending the user's prompt on a
        // `maestro-p --status` spawn (which can take ~30s), so a limit-hit Dynamic
        // turn looked like it produced no response for half a minute after the
        // mode-switch banner. Fire-and-forget so the API replay spawns immediately.
        // Wrapped in Promise.resolve().then() so a SYNCHRONOUS throw from
        // sampleUsage funnels into the same .catch() as an async rejection - a bare
        // `sampleUsage().catch()` would let a sync throw escape as an unhandled error.
        void Promise.resolve()
            .then(() => deps.sampleUsage(ctx.configDirKey))
            .catch((err) => {
            deps.logger?.warn?.('[ClaudeInteractiveReplay] sampleUsage threw (background)', {
                sessionId,
                configDirKey: ctx.configDirKey,
                error: err instanceof Error ? err.message : String(err),
            });
        });
        const update = {
            mode: 'api',
            modeReason: 'limit',
            lastUsageSnapshotKey: ctx.configDirKey,
        };
        // (b) Write-through the session state. Wrapped because a corrupt
        // sessionsStore shouldn't take down the replay flow either.
        try {
            deps.updateSessionInteractive(sessionId, update);
        }
        catch (err) {
            deps.logger?.warn?.('[ClaudeInteractiveReplay] updateSessionInteractive threw', {
                sessionId,
                error: err instanceof Error ? err.message : String(err),
            });
        }
        // (c) Re-emit mode-resolved so the renderer badge flips ahead of the
        // replay spawn landing.
        try {
            deps.emitModeResolved(sessionId, {
                mode: 'api',
                reason: 'limit',
                configDirKey: ctx.configDirKey,
            });
        }
        catch (err) {
            deps.logger?.warn?.('[ClaudeInteractiveReplay] emitModeResolved threw', {
                sessionId,
                error: err instanceof Error ? err.message : String(err),
            });
        }
        // (d) Build the api-mode spawn config from the caller's closure and
        // hand it to spawnReplay. The closure picks up the latest
        // agentSessionId discovered mid-turn.
        let apiConfig;
        try {
            apiConfig = ctx.buildApiSpawnConfig({ prompt: ctx.prompt });
        }
        catch (err) {
            deps.logger?.warn?.('[ClaudeInteractiveReplay] buildApiSpawnConfig threw; replay aborted', {
                sessionId,
                error: err instanceof Error ? err.message : String(err),
            });
            return;
        }
        if (!apiConfig) {
            deps.logger?.info?.('[ClaudeInteractiveReplay] buildApiSpawnConfig returned null; replay skipped', { sessionId });
            return;
        }
        try {
            deps.spawnReplay(sessionId, apiConfig);
            deps.logger?.info?.('[ClaudeInteractiveReplay] Replay spawned under API mode', {
                sessionId,
                configDirKey: ctx.configDirKey,
            });
        }
        catch (err) {
            deps.logger?.warn?.('[ClaudeInteractiveReplay] spawnReplay threw', {
                sessionId,
                error: err instanceof Error ? err.message : String(err),
            });
        }
    }
    return {
        registerInteractiveReplay,
        clearInteractiveReplay,
        hasInteractiveReplay,
    };
}
