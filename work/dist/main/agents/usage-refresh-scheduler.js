"use strict";
/**
 * Usage Refresh Scheduler
 *
 * Background, window-independent driver for the Usage Dashboard's provider
 * quota auto-refresh. The dashboard's "Auto refresh" dropdown persists a
 * per-provider interval into `settingsStore.usageRefreshIntervals`
 * (`{ 'claude-code': ms, codex: ms }`, 0 = off). This module reads that map and
 * runs the existing samplers (`runStartupUsageSampling` in 'manual' mode for
 * Claude, `runCodexUsageSampling` for Codex) on each provider's cadence - so the
 * on-disk snapshots stay fresh even when the dashboard is closed, and the user
 * sees up-to-date numbers the moment they open it.
 *
 * Why here and not in the renderer: the old `setInterval` lived inside the
 * `useQuotaRefresh` React hook, so it was torn down the instant the panel
 * unmounted (closing the dashboard or switching the Anthropic/OpenAI tab). It
 * could never run "every 15 minutes in the background". Moving the timer to main
 * decouples the cadence from any window lifecycle.
 *
 * Lifecycle:
 *   - `start()` reads the persisted intervals and arms one timer per provider
 *     with a positive interval, then subscribes to `usageRefreshIntervals`
 *     changes to re-arm. Idempotent.
 *   - `warmUp()` runs one sampling pass per provider that has no usable cached
 *     snapshot yet, so the dashboard's provider tabs exist on the FIRST open
 *     rather than only after a sample the user's first open kicked off has
 *     landed. Called once on boot, after the strict startup pass settles.
 *   - Each tick fires the provider's sampler fire-and-forget; the sampler never
 *     throws (failures are warn-logged), and overlapping ticks are guarded so a
 *     slow `--status` spawn can't stack.
 *   - `stop()` clears all timers and the change subscription (used on quit).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.UsageRefreshScheduler = void 0;
const logger_1 = require("../utils/logger");
const claude_usage_startup_1 = require("./claude-usage-startup");
const codex_usage_startup_1 = require("./codex-usage-startup");
const claudeUsageStore_1 = require("../stores/claudeUsageStore");
const codexUsageStore_1 = require("../stores/codexUsageStore");
const usageQuota_1 = require("../../shared/usageQuota");
const LOG_CONTEXT = '[UsageRefreshScheduler]';
/** Provider ids that have a quota panel + sampler. Mirrors the renderer keys. */
const CLAUDE_PROVIDER_ID = 'claude-code';
const CODEX_PROVIDER_ID = 'codex';
/**
 * Floor on the persisted interval. The dropdown's smallest non-off option is
 * 1 min; this clamps any hand-edited settings value so a stray small number
 * can't spin a tight `--status` loop.
 */
const MIN_INTERVAL_MS = 60000;
class UsageRefreshScheduler {
    constructor(deps) {
        this.timers = new Map();
        /** Guards against overlapping ticks while a sampler is still running. */
        this.inFlight = new Set();
        this.unsubscribe = null;
        this.started = false;
        this.deps = deps;
    }
    /** Arm timers from persisted settings and watch for changes. Idempotent. */
    start() {
        if (this.started)
            return;
        this.started = true;
        void Promise.resolve().then(() => {
            if (this.started && !Object.values((0,codexUsageStore_1.getAllCodexUsageSnapshots)()).some(usageQuota_1.hasUsefulCodexQuotaDetails)) {
                return this.tick(CODEX_PROVIDER_ID);
            }
        }).catch(() => {});
        // Start a single cold read for local Antigravity users while the window
        // opens. The interval (including Off) still controls all recurring work.
        const quotas = require('../stats/usage-dashboard-reads');
        void quotas.getAntigravityQuota('cached').then(previous => {
            if (!this.started) return;
            const configured = this.deps.agentConfigsStore.get('configs', {}).antigravity;
            if (previous || configured || this.deps.sessionsStore.get('sessions', []).some(s =>
                s?.toolType === 'antigravity' && !s.sessionSshRemoteConfig?.enabled)) {
                return quotas.getAntigravityQuota(false);
            }
        }).catch(() => {});

        this.reschedule();
        this.unsubscribe = this.deps.settingsStore.onDidChange('usageRefreshIntervals', () => this.reschedule());
    }
    /**
     * One-shot boot pass: sample any provider whose snapshot store holds nothing
     * the dashboard could render. Without this, the provider tabs are a closed
     * loop for anyone who never picked an auto-refresh interval - the tab only
     * appears once a usable snapshot exists, and the only thing that produced
     * the first one was opening the dashboard (whose sampler frequently lands
     * after the user has already closed it, hence "reopen and now they show up").
     *
     * Skips providers that already have usable data so a normal launch costs
     * nothing, and reuses `tick()`'s in-flight guard so it can't stack with a
     * scheduled refresh. Never throws.
     */
    async warmUp() {
        const claudeCold = !Object.values((0, claudeUsageStore_1.getAllSnapshots)()).some(usageQuota_1.hasUsefulAnthropicQuotaDetails);
        const codexCold = !Object.values((0, codexUsageStore_1.getAllCodexUsageSnapshots)()).some(usageQuota_1.hasUsefulCodexQuotaDetails);
        if (!claudeCold && !codexCold)
            return;
        logger_1.logger.info('Warming cold provider quota snapshots', LOG_CONTEXT, {
            claude: claudeCold,
            codex: codexCold,
        });
        await Promise.all([
            claudeCold ? this.tick(CLAUDE_PROVIDER_ID) : Promise.resolve(),
            codexCold ? this.tick(CODEX_PROVIDER_ID) : Promise.resolve(),
        ]);
    }
    /** Tear down all timers and the settings subscription. */
    stop() {
        for (const timer of this.timers.values())
            clearInterval(timer);
        this.timers.clear();
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.started = false;
    }
    /** Re-read intervals and (re)arm exactly the providers that want refreshing. */
    reschedule() {
        const intervals = this.readIntervals();
        this.applyProvider(CLAUDE_PROVIDER_ID, intervals[CLAUDE_PROVIDER_ID] ?? 0);
        this.applyProvider(CODEX_PROVIDER_ID, intervals[CODEX_PROVIDER_ID] ?? 0);
        this.applyProvider('antigravity', intervals[CODEX_PROVIDER_ID] ?? 0);
    }
    readIntervals() {
        const raw = this.deps.settingsStore.get('usageRefreshIntervals');
        return raw && typeof raw === 'object' ? raw : {};
    }
    applyProvider(providerId, rawMs) {
        const existing = this.timers.get(providerId);
        if (existing) {
            clearInterval(existing);
            this.timers.delete(providerId);
        }
        const ms = Number(rawMs);
        if (!Number.isFinite(ms) || ms <= 0)
            return; // off
        const intervalMs = Math.max(MIN_INTERVAL_MS, ms);
        const timer = setInterval(() => {
            void this.tick(providerId);
        }, intervalMs);
        // Don't let the timer hold the process open on quit.
        timer.unref?.();
        this.timers.set(providerId, timer);
        logger_1.logger.info(`Armed background quota refresh for ${providerId} every ${intervalMs}ms`, LOG_CONTEXT);
    }
    async tick(providerId) {
        if (this.inFlight.has(providerId))
            return; // previous sample still running
        this.inFlight.add(providerId);
        try {
            if (providerId === CLAUDE_PROVIDER_ID) {
                await (0, claude_usage_startup_1.runStartupUsageSampling)({
                    sessionsStore: this.deps.sessionsStore,
                    agentConfigsStore: this.deps.agentConfigsStore,
                    settingsStore: this.deps.settingsStore,
                    agentDetector: this.deps.agentDetector,
                    // 'manual': sample every configured account, not just maestro-p
                    // sessions in the 7-day window. The user asked for live data.
                    mode: 'manual',
                });
            }
            else if (providerId === 'antigravity') {
                await require('../stats/usage-dashboard-reads').getAntigravityQuota(true);
            }
            else if (providerId === CODEX_PROVIDER_ID) {
                await (0, codex_usage_startup_1.runCodexUsageSampling)({
                    sessionsStore: this.deps.sessionsStore,
                    agentConfigsStore: this.deps.agentConfigsStore,
                    agentDetector: this.deps.agentDetector,
                });
            }
        }
        catch (err) {
            // Samplers warn-log their own failures; this is a belt-and-suspenders
            // guard so a throw can't kill the interval.
            logger_1.logger.warn(`Background quota refresh failed for ${providerId}`, LOG_CONTEXT, {
                error: err instanceof Error ? err.message : String(err),
            });
        }
        finally {
            this.inFlight.delete(providerId);
        }
    }
}
exports.UsageRefreshScheduler = UsageRefreshScheduler;
