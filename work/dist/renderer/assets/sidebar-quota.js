const providers = { codex: "Codex", antigravity: "Antigravity" };
const labels = { short: "5 小时限额", weekly: "周限额" };
const statusText = {
    loading: "正在读取额度",
    login: "未登录",
    unsupported: "当前配置不提供订阅额度",
    unavailable: "暂无额度数据",
    remote: "当前为远程会话",
    error: "暂时无法读取额度",
};
const empty = { groups: [], status: "loading" };
const withDay = new Intl.DateTimeFormat("zh-CN", {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

const isGeminiGroup = group => group.name?.trim().toLowerCase() === "gemini models";
const meterWindowKinds = ["short", "weekly"];

function antigravityMeterGroup(groups) {
    return groups.find(isGeminiGroup) || groups.find(group => group.rows.some(row => meterWindowKinds.includes(row.kind)));
}

export function quotaDisplayGroups(provider, groups, windowKind) {
    if (provider === "antigravity") {
        const gemini = groups.find(isGeminiGroup);
        return gemini ? [gemini, ...groups.filter(group => group !== gemini)] : groups;
    }
    return windowKind
        ? groups.map(group => ({ ...group, rows: group.rows.filter(row => row.kind === windowKind) }))
        : groups;
}

export function meterRows(snapshot, provider) {
    if (provider === "antigravity") {
        const rows = antigravityMeterGroup(snapshot.groups)?.rows ?? [];
        return meterWindowKinds.map(kind => rows.find(row => row.kind === kind)).filter(Boolean);
    }
    const rows = snapshot.groups.flatMap(group => group.rows);
    const windows = meterWindowKinds.flatMap(kind => {
        const matching = rows.filter(row => row.kind === kind);
        return matching.length ? [{ kind, remaining: Math.min(...matching.map(row => row.remaining)) }] : [];
    });
    if (windows.length || !rows.length) return windows;
    return [{ kind: "other", remaining: Math.min(...rows.map(row => row.remaining)) }];
}

// Mirror the endpoints across the vertical diameter. Both arcs start on the
// left, so their remaining stroke grows toward the right.
const meterSize = 24;
const meterCenter = meterSize / 2;
const meterRadius = 9.5;
const shortEndAngle = 2;
const weeklyEndAngle = 24;
const radians = degrees => degrees * Math.PI / 180;

function meterPoint(degrees) {
    const angle = radians(degrees);
    return `${meterCenter + meterRadius * Math.cos(angle)} ${meterCenter + meterRadius * Math.sin(angle)}`;
}
function meterArc(endAngle, longArc) {
    return `M${meterPoint(180 - endAngle)} A${meterRadius} ${meterRadius} 0 ${longArc ? "1 1" : "0 0"} ${meterPoint(endAngle)}`;
}
const splitMeterPaths = [meterArc(shortEndAngle, true), meterArc(weeklyEndAngle, false)];
const gapY = meterCenter + meterRadius *
    (Math.sin(radians(shortEndAngle)) + Math.sin(radians(weeklyEndAngle))) / 2;

export function meterWindowAt(clientY, rect) {
    return clientY < rect.top + rect.height * gapY / meterSize ? "short" : "weekly";
}

const singleMeterPaths = ["M12 2.5a9.5 9.5 0 1 1 0 19a9.5 9.5 0 1 1 0 -19"];

export function meterPaths(split) {
    return split ? splitMeterPaths : singleMeterPaths;
}

export function resetLabel(row, now = Date.now()) {
    if (!row.resetAt || !Number.isFinite(row.resetAt)) return "重置时间未知";
    const remainingMs = row.resetAt - now;
    if (remainingMs <= 0) return "等待刷新重置时间";

    const minutes = Math.floor(remainingMs / 60_000);
    if (minutes === 0) return "不足 1 分钟后重置";

    const totalHours = Math.floor(minutes / 60);
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    const remainder = minutes % 60;
    const detail = remainder ? `${remainder} 分钟` : "";
    if (days) {
        const tail = hours ? `${hours} 小时` : detail;
        return `${days} 天${tail ? " " + tail : ""}后重置`;
    }
    if (!hours) return detail + "后重置";
    return `${hours} 小时${detail ? " " + detail : ""}后重置`;
}

function colors(theme) {
    const c = theme.colors;
    const color = /^#([\da-f]{6})$/i.exec(c.bgMain);
    const light = color && parseInt(color[1].slice(0, 2), 16) * .2126 +
        parseInt(color[1].slice(2, 4), 16) * .7152 + parseInt(color[1].slice(4, 6), 16) * .0722 > 150;
    return {
        "--sq-surface": c.bgSidebar || c.bgMain,
        "--sq-text": c.textMain,
        "--sq-dim": c.textDim,
        "--sq-border": c.border,
        "--sq-track": light ? "#c7cbd0" : "#525a64",
        "--sq-fill": light ? "#626a74" : "#b0b8c2",
        "--sq-warning": light ? "#b4232a" : "#ff8288",
        "--sq-focus": c.accent,
    };
}

export function createSidebarQuota(React, createPortal) {
    const { createElement: h, useCallback, useEffect, useLayoutEffect, useRef, useState } = React;

    function Meter({ provider, snapshot }) {
        const windows = meterRows(snapshot, provider);
        const shapes = meterPaths(windows.length === 2);
        const exhausted = windows.some(row => row.remaining === 0);
        const glyph = provider === "codex" ? "C" : "A";
        return h("svg", { className: "sq-meter", viewBox: "0 0 24 24", preserveAspectRatio: "xMidYMid meet", "aria-hidden": true, "data-exhausted": exhausted },
            shapes.map((d, i) => {
                const row = windows[i];
                return h("g", { key: d, "data-window": row?.kind, "data-empty": row?.remaining === 0 },
                    h("path", { className: "sq-track", d }),
                    row && row.remaining > 0 && h("path", { className: "sq-fill", d, pathLength: 100,
                        strokeDasharray: 100, strokeDashoffset: 100 - row.remaining, "data-low": row.remaining < 15 }));
            }),
            h("text", { x: 12, y: 12, dominantBaseline: "central", textAnchor: "middle", style: provider === "antigravity" ? { fill: "#000000" } : undefined }, glyph));
    }

    function Rows({ provider, snapshot, windowKind, tooltip, now }) {
        const groups = quotaDisplayGroups(provider, snapshot.groups, windowKind);
        if (!groups.length) {
            return h("p", { className: "sq-note", role: "status" }, statusText[snapshot.status] || "暂无额度数据");
        }
        return groups.map(({ name, rows }, groupIndex) => {
            if (!rows.length) return null;
            return h("section", { className: "sq-group", key: groupIndex },
                name && h("h4", null, name),
                rows.map((row, i) => h("div", { className: "sq-quota-row", key: i,
                    "data-hovered": tooltip && row.kind === windowKind },
                    h("span", null, row.label || labels[row.kind] || "额度"),
                    h("span", { className: "sq-value", "data-low": row.remaining < 15 },
                        row.remaining === 0 ? "0% · 已用尽" : Math.round(row.remaining) + "% 剩余"),
                    h("small", null, resetLabel(row, now)))));
        });
    }

    function Surface({ mode, provider, snapshot, windowKind, reference, tokens, surfaceRef, onManage, id }) {
        const [now, setNow] = useState(Date.now);
        useEffect(() => {
            setNow(Date.now());
            const interval = setInterval(() => setNow(Date.now()), 30_000);
            return () => clearInterval(interval);
        }, [mode, provider]);

        useLayoutEffect(() => {
            const surface = surfaceRef.current;
            const anchor = reference.current;
            if (!surface || !anchor) return;
            const list = anchor.closest('[data-tour="session-list"]');
            function place() {
                const rect = anchor.getBoundingClientRect();
                const clip = list?.getBoundingClientRect();
                const visible = rect.height > 0 && rect.bottom > Math.max(0, clip?.top ?? 0) &&
                    rect.top < Math.min(window.innerHeight, clip?.bottom ?? window.innerHeight);
                if (!visible) {
                    surface.style.visibility = "hidden";
                    return;
                }
                const width = surface.offsetWidth;
                const height = surface.offsetHeight;
                const rail = anchor.parentElement.getBoundingClientRect();
                const right = rail.right + 8;
                const left = right + width <= innerWidth - 8 ? right :
                    Math.max(8, Math.min(innerWidth - width - 8, rail.left - width - 8));
                const desiredTop = mode === "popover" ? rect.bottom - height : rect.top + (rect.height - height) / 2;
                const top = Math.max(8, Math.min(innerHeight - height - 8, desiredTop));
                Object.assign(surface.style, { left: left + "px", top: top + "px", visibility: "visible" });
            }
            place();
            const observer = new ResizeObserver(place);
            observer.observe(surface);
            observer.observe(document.body);
            observer.observe(anchor.parentElement);
            if (list) observer.observe(list);
            window.addEventListener("resize", place);
            window.addEventListener("scroll", place, true);
            return () => {
                observer.disconnect();
                window.removeEventListener("resize", place);
                window.removeEventListener("scroll", place, true);
            };
        }, [mode, reference, surfaceRef]);
        const popover = mode === "popover";
        const title = providers[provider] + " 用量";
        return createPortal(h("div", { id, ref: surfaceRef, className: "sq-surface",
            role: popover ? "dialog" : "tooltip", "aria-label": title,
            "data-sidebar-quota-surface": mode, "data-provider": provider, style: tokens },
            h("h3", null, title),
            h("div", { className: "sq-body" },
                h(Rows, { provider, snapshot, windowKind, tooltip: !popover, now }),
                snapshot.status === "error" && snapshot.sampledAt &&
                    h("p", { className: "sq-note", role: "status" }, "更新失败 · 最后读取 " + withDay.format(snapshot.sampledAt)),
                popover && snapshot.status === "ready" && snapshot.sampledAt &&
                    h("p", { className: "sq-note" }, "更新于 " + withDay.format(snapshot.sampledAt))),
            popover && h("button", { className: "sq-manage", type: "button", onClick: onManage }, "管理用量")),
        document.body);
    }

    return function SidebarQuota({ theme, sessionId, onManage, collapsed }) {
        const api = window.maestro?.sidebarQuota;
        const [values, setValues] = useState({});
        const [popup, setPopup] = useState(null);
        const [tooltip, setTooltip] = useState(null);
        const refs = { codex: useRef(null), antigravity: useRef(null) };
        const surfaceRef = useRef(null);
        const hoverDelay = useRef(null);
        const hoverWindow = useRef(null);
        const serial = useRef({ codex: 0, antigravity: 0 });
        const prefix = React.useId();
        const key = useCallback(provider => provider === "codex" ? sessionId || "" : "", [sessionId]);
        const load = useCallback(async (provider, cachedOnly = false) => {
            if (!api) return;
            const version = ++serial.current[provider];
            const scope = key(provider);
            try {
                const snapshot = await api.get(provider, scope, cachedOnly);
                if (version === serial.current[provider]) {
                    setValues(previous => ({ ...previous, [provider]: { scope, snapshot } }));
                }
            } catch {
                if (version === serial.current[provider]) {
                    setValues(previous => ({
                        ...previous,
                        [provider]: { scope, snapshot: { ...empty, ...(
                            previous[provider]?.scope === scope ? previous[provider].snapshot : null), status: "error" } },
                    }));
                }
            }
        }, [api, key]);

        useEffect(() => {
            if (!api) return;
            const off = api.onChanged((provider, invalidated) => {
                if (invalidated) setValues(previous => ({ ...previous, [provider]: undefined }));
                void load(provider, !invalidated);
            });
            const offStats = window.maestro.stats?.onStatsUpdate?.(event => {
                if (event === "codex_quota") void load("codex", true);
            });
            const offAntigravity = window.maestro.stats?.onAntigravityQuota?.(() => { void load("antigravity", true); });
            for (const provider of Object.keys(providers)) void load(provider);
            function onFocus() {
                for (const provider of Object.keys(providers)) void load(provider);
            }
            window.addEventListener("focus", onFocus);
            return () => {
                off?.(); offStats?.(); offAntigravity?.();
                window.removeEventListener("focus", onFocus);
                for (const provider of Object.keys(providers)) ++serial.current[provider];
            };
        }, [api, load]);

        useEffect(() => {
            if (!popup) return;
            const timer = setInterval(() => { void load(popup); }, 60_000);
            function outside(event) {
                if (!surfaceRef.current?.contains(event.target) &&
                    !Object.values(refs).some(ref => ref.current?.contains(event.target))) setPopup(null);
            }
            function escape(event) {
                if (event.key !== "Escape") return;
                event.preventDefault();
                event.stopPropagation();
                refs[popup].current?.focus();
                setPopup(null);
            }
            document.addEventListener("pointerdown", outside);
            document.addEventListener("keydown", escape, true);
            surfaceRef.current?.querySelector("button")?.focus();
            return () => {
                clearInterval(timer);
                document.removeEventListener("pointerdown", outside);
                document.removeEventListener("keydown", escape, true);
            };
        }, [popup, load]);

        function cancelTip() {
            clearTimeout(hoverDelay.current);
            hoverDelay.current = null;
            setTooltip(null);
        }
        useEffect(() => () => clearTimeout(hoverDelay.current), []);

        function begin(provider, event) {
            if (popup) return;
            hoverWindow.current = event ? part(provider, event) : null;
            if (hoverDelay.current || tooltip?.provider === provider) return;
            void load(provider);
            hoverDelay.current = setTimeout(() => {
                hoverDelay.current = null;
                setTooltip({ provider, windowKind: hoverWindow.current });
            }, 350);
        }
        function getSnapshot(provider) {
            return values[provider]?.scope === key(provider) ? values[provider].snapshot : empty;
        }
        function part(provider, event) {
            const rows = meterRows(getSnapshot(provider), provider);
            if (rows.length < 2) return null;
            const meter = event.currentTarget.querySelector(".sq-meter");
            return meterWindowAt(event.clientY, meter.getBoundingClientRect());
        }

        if (!api) return null;
        const active = popup || tooltip?.provider;
        const tokens = colors(theme);
        return h("div", { className: "sq-footer", "data-sidebar-quota": true, "data-collapsed": collapsed, style: tokens },
            Object.keys(providers).map(provider => {
                const snapshot = getSnapshot(provider);
                const rows = meterRows(snapshot, provider);
                const summary = rows.map(row => (labels[row.kind] || "额度") + " " + Math.round(row.remaining) + "% 剩余");
                const group = provider === "antigravity" ? antigravityMeterGroup(snapshot.groups)?.name : null;
                const ariaLabel = [providers[provider] + " 用量", group,
                    ...(summary.length ? summary : [statusText[snapshot.status] || statusText.unavailable])].filter(Boolean).join("，");
                return h("button", { key: provider, type: "button", className: "sq-trigger",
                    ref: refs[provider], "data-provider": provider, "data-status": snapshot.status,
                    "aria-label": ariaLabel, "aria-haspopup": "dialog",
                    "aria-expanded": popup === provider, "aria-controls": popup === provider ? prefix + "-surface" : undefined,
                    "aria-describedby": tooltip?.provider === provider ? prefix + "-surface" : undefined,
                    onPointerEnter: event => begin(provider, event),
                    onPointerMove: event => {
                        const windowKind = part(provider, event);
                        if (hoverWindow.current === windowKind) return;
                        hoverWindow.current = windowKind;
                        if (tooltip?.provider === provider) setTooltip({ provider, windowKind });
                    },
                    onPointerLeave: cancelTip,
                    onFocus: () => begin(provider),
                    onBlur: cancelTip,
                    onClick: () => {
                        cancelTip();
                        setPopup(popup === provider ? null : provider);
                        if (popup !== provider) void load(provider);
                    },
                }, h(Meter, { provider, snapshot }));
            }),
            active && h(Surface, { mode: popup ? "popover" : "tooltip", provider: active,
                snapshot: getSnapshot(active), windowKind: tooltip?.windowKind, reference: refs[active],
                surfaceRef, tokens, id: prefix + "-surface", onManage: () => {
                    setPopup(null);
                    onManage(active);
                } }));
    };
}

let requestedSection = null;
export function requestQuotaSection(provider) {
    requestedSection = provider;
}
export function peekQuotaSection() {
    return requestedSection;
}
export function consumeQuotaSection() {
    const provider = requestedSection;
    requestedSection = null;
    return provider;
}
