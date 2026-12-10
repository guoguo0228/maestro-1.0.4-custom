"use strict";

const STALE_MS = 60_000;
const TURN_DELAY_MS = 1800;
const TURN_MIN_INTERVAL_MS = 5000;
const PROVIDERS = new Set(["codex", "antigravity"]);
const EMPTY = { groups: [], sampledAt: null, status: "loading" };

function time(value) {
    const ms = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
    return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function row(kind, label, remaining, resetAt) {
    if (!Number.isFinite(remaining) || remaining < 0 || remaining > 100) return null;
    return { kind, label, remaining, resetAt: time(resetAt) };
}

function windowKind(value) {
    if (value === "5h" || value === "session") return "short";
    if (value === "weekly") return "weekly";
    return "other";
}

function codexGroup(snapshot) {
    if (!snapshot || snapshot.authState !== "authenticated") return [];
    const rows = [
        row("short", snapshot.session?.windowSeconds && snapshot.session.windowSeconds !== 18000
            ? null : "5 小时限额", 100 - snapshot.session?.percent, snapshot.session?.resetsAt),
        row("weekly", "周限额", 100 - snapshot.weekly?.percent, snapshot.weekly?.resetsAt),
        ...(snapshot.additionalLimits || []).map(limit => row("other", limit.name, 100 - limit.percent, limit.resetsAt)),
    ].filter(Boolean);
    for (const entry of rows) {
        if (!entry.label) {
            entry.kind = "other";
            entry.label = "会话限额";
        }
    }
    return rows.length ? [{ name: "", rows }] : [];
}

function convert(provider, snapshot) {
    if (!snapshot) return EMPTY;
    if (provider === "codex") {
        const groups = codexGroup(snapshot);
        const auth = snapshot.authState;
        const status = auth === "unauthenticated" || auth === "missing_auth" ? "login"
            : auth === "api-key" || auth === "api_key" ? "unsupported"
                : auth === "authenticated" ? (groups.length ? "ready" : "unavailable") : "error";
        return { groups, sampledAt: time(snapshot.sampledAt), status };
    }
    const groups = (snapshot.groups || []).map(group => ({
        name: group.name,
        rows: group.buckets.map(bucket => row(windowKind(bucket.window),
            bucket.window === "5h" ? "5 小时限额" : bucket.window === "weekly" ? "周限额" : (bucket.name || bucket.window || "额度"),
            Number.isFinite(bucket.remaining) ? 100 * bucket.remaining : NaN, bucket.resetAt)).filter(Boolean)
            .sort((a, b) => ["short", "weekly", "other"].indexOf(a.kind) - ["short", "weekly", "other"].indexOf(b.kind)),
    })).filter(group => group.rows.length);
    const status = snapshot.error === "login" ? "login"
        : snapshot.error === "missing" || snapshot.error === "unsupported" ? "unsupported"
            : snapshot.error ? "error" : groups.length ? "ready" : snapshot.sampledAt ? "unavailable" : "loading";
    return { groups, sampledAt: time(snapshot.sampledAt), status };
}

function createQuotaBroker(deps) {
    const entries = new Map();
    const timers = new Map();
    function stateFor(key) {
        if (!entries.has(key)) entries.set(key, { pending: null, lastGood: null, result: EMPTY, attemptedAt: 0 });
        return entries.get(key);
    }
    function merge(state, result) {
        if (result.status === "ready") state.lastGood = result;
        if (["login", "unsupported", "remote", "unavailable"].includes(result.status)) state.lastGood = null;
        if (result.status === "error" && !result.groups.length && state.lastGood &&
            deps.now() - state.lastGood.sampledAt < 24 * 60 * 60 * 1000) {
            return { ...state.lastGood, status: "error" };
        }
        return result;
    }
    async function read(provider, sessionId, mode = "refresh") {
        if (!PROVIDERS.has(provider)) return EMPTY;
        const scope = deps.scope(provider, sessionId);
        if (scope.remote) return { ...EMPTY, status: "remote" };
        const key = provider + ":" + scope.id;
        const state = stateFor(key);
        const startingRevision = state.revision || 0;
        let cached;
        try {
            cached = convert(provider, await deps.cached(provider, scope));
        } catch {
            cached = { ...EMPTY, status: "error" };
        }
        if (startingRevision === (state.revision || 0)) {
            const current = state.result;
            if (cached.status !== "loading" && (cached.sampledAt || 0) > (current.sampledAt || 0)) {
                state.result = merge(state, cached);
            }
            if (["login", "unsupported"].includes(cached.status) ||
                (current.status === "loading" && cached.status !== "loading")) {
                state.result = merge(state, cached);
            }
        }
        const now = deps.now();
        const fresh = state.result.status === "ready" && now - state.result.sampledAt < STALE_MS;
        const hold = state.attemptedAt && now - state.attemptedAt < (mode === "turn" ? TURN_MIN_INTERVAL_MS : STALE_MS);
        if (mode !== "cached" && (!fresh || mode === "turn") && !hold && !state.pending) {
            state.attemptedAt = now;
            const request = Promise.resolve().then(() => deps.refresh(provider, scope))
                .then(snapshot => convert(provider, snapshot), () => ({ ...EMPTY, status: "error" }))
                .then(result => {
                    if (entries.get(key) !== state) return result;
                    state.result = merge(state, result);
                    state.revision = (state.revision || 0) + 1;
                    deps.changed(provider);
                    return state.result;
                }).finally(() => { state.pending = null; });
            state.pending = request;
        }
        return { ...state.result, refreshing: Boolean(state.pending) };
    }
    function completed(provider, sessionId) {
        if (!PROVIDERS.has(provider)) return;
        const scope = deps.scope(provider, sessionId);
        if (scope.remote) return;
        const key = provider + ":" + scope.id;
        clearTimeout(timers.get(key));
        const timer = setTimeout(() => {
            timers.delete(key);
            void read(provider, sessionId, "turn").catch(() => {});
        }, TURN_DELAY_MS);
        timer.unref?.();
        timers.set(key, timer);
    }
    function invalidate() {
        entries.clear();
        for (const timer of timers.values()) clearTimeout(timer);
        timers.clear();
        for (const provider of PROVIDERS) deps.changed(provider, true);
    }
    return { read, completed, invalidate };
}

let broker;
function registerSidebarQuota(deps) {
    const { ipcMain, BrowserWindow, app } = require("electron");
    const codex = require("../agents/codex-usage-startup");
    const store = require("../stores/codexUsageStore");
    const dashboard = require("./usage-dashboard-reads");
    broker = createQuotaBroker({
        scope(provider, sessionId) {
            const configs = deps.agentConfigsStore.get("configs", {});
            if (provider === "antigravity") {
                return { id: configs.antigravity?.customPath || "default" };
            }
            const session = sessionId && deps.sessionsStore.get("sessions", [])
                .find(item => item.id === sessionId && item.toolType === "codex");
            if (session?.sessionSshRemoteConfig?.enabled) return { remote: true };
            const target = codex.getSidebarQuotaTarget(session || {}, deps.agentConfigsStore);
            return { ...target, id: target.codexHomeKey };
        },
        now: Date.now,
        cached(provider, scope) {
            return provider === "codex"
                ? store.getRetainedCodexUsageSnapshots()[scope.codexHomeKey]
                : dashboard.getAntigravityQuota("sidebar-cache");
        },
        refresh(provider, scope) {
            return provider === "codex"
                ? codex.sampleSidebarCodexQuota(scope)
                : dashboard.getAntigravityQuota(true);
        },
        changed(provider, invalidated = false) {
            for (const win of BrowserWindow.getAllWindows()) {
                if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
                    win.webContents.send("sidebar-quota:changed", provider, invalidated);
                }
            }
        },
    });
    ipcMain.handle("sidebar-quota:get", (_event, provider, sessionId, cacheOnly) =>
        broker.read(provider, typeof sessionId === "string" && sessionId.length <= 512 ? sessionId : null,
            cacheOnly === true ? "cached" : "refresh"));
    const unsubscribe = deps.agentConfigsStore.onDidChange("configs", (next, previous) => {
        const oldCodex = previous?.codex?.customEnvVars?.CODEX_HOME;
        const newCodex = next?.codex?.customEnvVars?.CODEX_HOME;
        const oldAntigravity = previous?.antigravity?.customPath;
        const newAntigravity = next?.antigravity?.customPath;
        if (oldCodex !== newCodex || oldAntigravity !== newAntigravity) broker.invalidate();
    });
    app.once("will-quit", unsubscribe);
}

function onSidebarQuotaTurn(provider, sessionId) {
    try {
        broker?.completed(provider, sessionId);
    } catch {
        // Quota refresh is independent of the conversation exit path.
    }
}

module.exports = { createQuotaBroker, convert, registerSidebarQuota, onSidebarQuotaTurn };
