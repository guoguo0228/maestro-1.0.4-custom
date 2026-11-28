/**
 * SolidWorks MCP setup UI (renderer-side, framework-free).
 *
 * The renderer bundle is a minified ESM build; injecting React components into
 * it is fragile. This module owns its own DOM subtree instead and is wired in
 * with two one-line touch points:
 *   - `initSolidWorksSetup()` at bundle startup (app-level prompt listener);
 *   - `attachSolidWorksPanel(el)` as the `ref` of the SOLIDWORKS panel.
 *
 * It never touches the group-chat anchors (`nN`, `Iee`) or any other React tree.
 */

const STYLE_ID = 'maestro-solidworks-setup-style';
const CARD_ATTR = 'data-maestro-solidworks-setup-card';
const CLIENT_LABELS = { codex: 'Codex', antigravity: 'Antigravity' };
const STATE_LABELS = {
  unavailable: '未检测到安装',
  stopped: '未启动',
  starting: '正在启动',
  busy: '等待自动化接口就绪',
  running: '已连接',
};
const SOURCE_LABELS = {
  configured: '已配置路径',
  environment: '环境变量',
  'local-bundle': '本机安装目录',
  local: '本地目录',
  'local-known': '已知目录',
  cwd: '当前目录',
  bundled: '随包内置',
};
const STYLE_TEXT = `
.mss-overlay{position:fixed;inset:0;z-index:12000;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--mss-overlay,rgba(0,0,0,.55))}
.mss-modal{width:min(560px,100%);max-height:82vh;overflow:auto;border-radius:12px;padding:1.25rem 1.375rem;background:var(--mss-surface,var(--surface-elevated,var(--bg-main,var(--bg-sidebar,#1c1c20))));color:var(--mss-text,var(--text-main,#e8e8ec));box-shadow:var(--mss-shadow,0 18px 60px rgba(0,0,0,.55));border:1px solid var(--mss-border,var(--border,rgba(255,255,255,.12)));font-family:inherit;font-size:.875rem;line-height:1.55}
.mss-modal h2{margin:0 0 6px;font-size:1.0625rem;font-weight:650;color:var(--mss-text,var(--text-main,#e8e8ec))}
.mss-modal p{margin:8px 0;color:var(--mss-dim,var(--text-dim,#c9c9d1))}
.mss-list{margin:10px 0 4px;padding:0;list-style:none}
.mss-list li{padding:4px 0;color:var(--mss-text,var(--text-main,#e8e8ec))}
.mss-list li span{color:var(--mss-dim,var(--text-dim,#9a9aa6));margin-left:8px}
.mss-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.mss-btn{border:1px solid var(--mss-border-strong,var(--border,rgba(255,255,255,.16)));border-radius:8px;padding:.5rem .875rem;font:inherit;cursor:pointer;background:var(--mss-btn-bg,var(--bg-activity,#2a2a31));color:var(--mss-btn-text,var(--text-main,#f2f2f5))}
.mss-btn:hover{background:var(--mss-hover,var(--bg-hover,#3a3a42));color:var(--mss-hover-text,var(--text-main,#fff))}
.mss-btn:focus-visible{outline:2px solid var(--mss-accent-text,var(--accent-text,#3b82f6));outline-offset:2px}
.mss-btn:disabled{opacity:.55;cursor:default}
.mss-btn-primary{background:var(--mss-accent-bg,var(--accent-color,#3b82f6));border-color:var(--mss-accent-border,var(--accent-color,#3b82f6));color:var(--mss-accent-fg,var(--accent-fg,#fff))}
.mss-btn-primary:hover{background:var(--mss-accent-hover,var(--accent-hover,#2563eb));border-color:var(--mss-accent-hover-border,var(--accent-hover,#2563eb));color:var(--mss-accent-hover-fg,#fff)}
.mss-btn-warn{background:var(--mss-warn-bg,var(--warning,#b45309));border-color:var(--mss-warn-border,var(--warning,#b45309));color:var(--mss-warn-fg,#fff)}
.mss-btn-warn:hover{background:var(--mss-warn-hover,var(--warning,#b45309));border-color:var(--mss-warn-hover-border,var(--warning,#b45309));color:var(--mss-warn-hover-fg,#fff)}
.mss-btn-ghost{background:transparent;color:var(--mss-text,var(--text-main,#f2f2f5));border-color:var(--mss-border-strong,var(--border,rgba(255,255,255,.16)))}
.mss-btn-ghost:hover{background:var(--mss-hover,var(--bg-hover,#3a3a42));color:var(--mss-hover-text,var(--text-main,#fff))}
.mss-progress{margin-top:12px;color:var(--mss-accent-text,var(--accent-text,currentColor));min-height:20px;white-space:pre-wrap}
.mss-error{margin-top:10px;color:var(--mss-bad,var(--error,currentColor));white-space:pre-wrap}
.mss-ok{color:var(--mss-ok,var(--success,currentColor))}
.mss-warn{color:var(--mss-warn,var(--warning,currentColor))}
.mss-bad{color:var(--mss-bad,var(--error,currentColor))}
.mss-muted{color:var(--mss-dim,var(--text-dim,#9a9aa6))}
.mss-card{margin:0 0 .875rem;padding:.75rem .875rem;border:1px solid var(--mss-border,var(--border,rgba(255,255,255,.14)));border-radius:10px;background:var(--mss-surface,var(--surface-elevated,var(--bg-activity,var(--bg-main,rgba(255,255,255,.03)))));font-family:inherit;font-size:.75rem;line-height:1.5;color:var(--mss-text,var(--text-main,#e8e8ec))}
.mss-card-head{display:flex;align-items:center;gap:8px;font-weight:650;margin-bottom:8px}
.mss-card-row{display:flex;justify-content:space-between;gap:12px;padding:2px 0}
.mss-card-row span:first-child{color:var(--mss-dim,var(--text-dim,#9a9aa6));font-weight:500}
.mss-card-row span:last-child{font-weight:600;text-align:right;overflow-wrap:anywhere}
.mss-card-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.mss-card .mss-btn{padding:.3125rem .625rem;font-size:inherit}
.mss-badge{font-size:.6875rem;font-weight:600;border-radius:999px;padding:.125rem .5rem;background:var(--mss-badge-bg,var(--bg-hover,rgba(255,255,255,.1)));color:var(--mss-badge-text,var(--text-main,#f2f2f5));border:1px solid var(--mss-border,var(--border,transparent))}
.mss-toast{position:fixed;right:20px;bottom:20px;z-index:13000;max-width:420px;padding:.625rem .875rem;border-radius:10px;background:var(--mss-toast-bg,var(--surface-elevated,var(--bg-main,var(--bg-sidebar,#27272e))));color:var(--mss-toast-text,var(--text-main,#f2f2f5));border:1px solid var(--mss-border-strong,var(--border,rgba(255,255,255,.16)));box-shadow:var(--mss-shadow,0 10px 30px rgba(0,0,0,.45));font-family:inherit;font-size:.8125rem;line-height:1.5}
.mss-toast-ok{color:var(--mss-ok,var(--success,currentColor))}
.mss-toast-bad{color:var(--mss-bad,var(--error,currentColor))}
`;

const THEME_STYLE_ID = 'maestro-solidworks-theme-style';
const THEME_FALLBACKS = {
  light: {
    bgMain: '#ffffff',
    bgSidebar: '#f6f8fa',
    bgActivity: '#eff2f5',
    surfaceElevated: '#f6f8fa',
    bgHover: '#eaeef2',
    border: '#d0d7de',
    textMain: '#24292f',
    textDim: '#57606a',
    accent: '#0969da',
    accentText: '#0969da',
    accentForeground: '#ffffff',
    success: '#1a7f37',
    warning: '#9a6700',
    error: '#cf222e',
  },
  dark: {
    bgMain: '#282a36',
    bgSidebar: '#21222c',
    bgActivity: '#343746',
    surfaceElevated: '#343746',
    bgHover: '#44475a',
    border: '#44475a',
    textMain: '#f8f8f2',
    textDim: '#6272a4',
    accent: '#bd93f9',
    accentText: '#ff79c6',
    accentForeground: '#282a36',
    success: '#50fa7b',
    warning: '#ffb86c',
    error: '#ff5555',
  },
  vibe: {
    bgMain: '#1f1f26',
    bgSidebar: '#1a1a24',
    bgActivity: '#2b2735',
    surfaceElevated: '#2b2735',
    bgHover: '#3a3a46',
    border: '#3a3a46',
    textMain: '#f4f3f7',
    textDim: '#a09dab',
    accent: '#9146ff',
    accentText: '#c9a7ff',
    accentForeground: '#ffffff',
    success: '#3ecf8e',
    warning: '#f5b642',
    error: '#ff5c6a',
  },
};

function clampChannel(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(255, Math.round(number)));
}

function parseColor(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim().toLowerCase();
  if (!raw) return null;
  if (raw === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (raw.startsWith('#')) {
    const hex = raw.slice(1);
    if (![3, 4, 6, 8].includes(hex.length) || /[^0-9a-f]/.test(hex)) return null;
    const expand = (part) => (part.length === 1 ? part + part : part);
    if (hex.length <= 4) {
      return {
        r: parseInt(expand(hex[0]), 16),
        g: parseInt(expand(hex[1]), 16),
        b: parseInt(expand(hex[2]), 16),
        a: hex.length === 4 ? parseInt(expand(hex[3]), 16) / 255 : 1,
      };
    }
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
      a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
    };
  }
  const match = /^rgba?\(([^)]+)\)$/.exec(raw);
  if (!match) return null;
  const parts = match[1].replace(/\//g, ' ').split(/[,\s]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const channel = (part) => (
    part.endsWith('%') ? clampChannel(parseFloat(part) * 2.55) : clampChannel(parseFloat(part))
  );
  const alpha = parts[3] === undefined
    ? 1
    : (parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]));
  return {
    r: channel(parts[0]),
    g: channel(parts[1]),
    b: channel(parts[2]),
    a: Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1)),
  };
}

function toCss(color) {
  if (!color) return 'transparent';
  if (color.a >= 0.999) return `rgb(${clampChannel(color.r)}, ${clampChannel(color.g)}, ${clampChannel(color.b)})`;
  return `rgba(${clampChannel(color.r)}, ${clampChannel(color.g)}, ${clampChannel(color.b)}, ${Math.round(color.a * 1000) / 1000})`;
}

function composite(foreground, background) {
  if (!foreground) return background;
  if (!background) return foreground;
  const alpha = foreground.a === undefined ? 1 : foreground.a;
  return {
    r: foreground.r * alpha + background.r * (1 - alpha),
    g: foreground.g * alpha + background.g * (1 - alpha),
    b: foreground.b * alpha + background.b * (1 - alpha),
    a: 1,
  };
}

function flatten(color, background) {
  const parsed = typeof color === 'string' ? parseColor(color) : color;
  if (!parsed) return background;
  return parsed.a >= 0.999 ? { r: parsed.r, g: parsed.g, b: parsed.b, a: 1 } : composite(parsed, background);
}

function channelLuminance(value) {
  const channel = clampChannel(value) / 255;
  return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(color) {
  if (!color) return 0;
  return 0.2126 * channelLuminance(color.r) + 0.7152 * channelLuminance(color.g) + 0.0722 * channelLuminance(color.b);
}

function contrastRatio(foreground, background) {
  const a = typeof foreground === 'string' ? parseColor(foreground) : foreground;
  const b = typeof background === 'string' ? parseColor(background) : background;
  if (!a || !b) return 0;
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

function mixColors(from, to, amount) {
  const a = typeof from === 'string' ? parseColor(from) : from;
  const b = typeof to === 'string' ? parseColor(to) : to;
  if (!a || !b) return a || b;
  const t = Math.max(0, Math.min(1, amount));
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
    a: a.a + (b.a - a.a) * t,
  };
}

const BLACK = { r: 0, g: 0, b: 0, a: 1 };
const WHITE = { r: 255, g: 255, b: 255, a: 1 };

function roundedColor(value) {
  const parsed = typeof value === 'string' ? parseColor(value) : value;
  if (!parsed) return null;
  return parseColor(toCss(parsed));
}

/**
 * Nudge `foreground` toward black/white until the **8-bit CSS-rounded** color
 * clears the WCAG ratio against the **8-bit CSS-rounded** background. This
 * mirrors getComputedStyle and avoids 0.01–0.02 rounding misses in the browser.
 */
function ensureContrast(foreground, background, minRatio = 4.5) {
  const fg = roundedColor(foreground);
  const bg = roundedColor(background);
  if (!fg || !bg) return toCss(fg || WHITE);
  const targetRatio = minRatio + 0.02;
  if (contrastRatio(fg, bg) >= targetRatio) return toCss(fg);
  const target = contrastRatio(BLACK, bg) >= contrastRatio(WHITE, bg) ? BLACK : WHITE;
  if (contrastRatio(target, bg) < targetRatio) return toCss(target);
  for (let step = 1; step <= 100; step += 1) {
    const candidate = roundedColor(mixColors(fg, target, step / 100));
    if (candidate && contrastRatio(candidate, bg) >= targetRatio) return toCss(candidate);
  }
  return toCss(target);
}

function bestForeground(background, minRatio = 4.5) {
  const bg = roundedColor(background);
  if (!bg) return '#ffffff';
  const white = contrastRatio(WHITE, bg);
  const black = contrastRatio(BLACK, bg);
  const preferred = white >= black ? WHITE : BLACK;
  if (Math.max(white, black) >= minRatio) return toCss(preferred);
  return toCss(preferred);
}

function themeSurface(colors) {
  const bg = parseColor(colors.bgMain) || parseColor(THEME_FALLBACKS.dark.bgMain);
  const textMain = parseColor(colors.textMain) || parseColor(THEME_FALLBACKS.dark.textMain);
  const elevated = parseColor(colors.surfaceElevated);
  if (elevated) return flatten(elevated, bg);
  // Matches Maestro's elevatedSurface: mix(bgActivity, textMain, 0.05).
  const activity = parseColor(colors.bgActivity) || bg;
  return composite(mixColors(activity, textMain, 0.05), bg);
}

/**
 * Pure palette builder. Takes the raw Maestro theme colors (or CSS variables)
 * and returns contrast-safe component colors. Exported for the 20-theme tests.
 */
function buildThemePalette(rawColors = {}, mode = 'dark') {
  const fallback = THEME_FALLBACKS[mode] || THEME_FALLBACKS.dark;
  const colors = { ...fallback, ...rawColors };
  // A raw Yo theme has no surfaceElevated/bgHover/accentHover fields; let the
  // same mix formulas as Maestro's FC()/xo() derive them instead of inheriting
  // the generic fallback theme's surface.
  for (const derived of ['surfaceElevated', 'bgHover', 'accentHover']) {
    if (!Object.prototype.hasOwnProperty.call(rawColors, derived)) delete colors[derived];
  }
  const surface = roundedColor(themeSurface(colors));
  const textMain = parseColor(colors.textMain) || parseColor(fallback.textMain);
  const text = ensureContrast(textMain, surface, 4.5);
  const dim = ensureContrast(colors.textDim, surface, 4.5);
  const ok = ensureContrast(colors.success, surface, 4.5);
  const warn = ensureContrast(colors.warning, surface, 4.5);
  const bad = ensureContrast(colors.error, surface, 4.5);

  const accent = flatten(colors.accent, surface);
  const accentRounded = roundedColor(accent);
  const accentBg = toCss(accentRounded);
  const accentForeground = parseColor(colors.accentForeground);
  const accentFg = accentForeground && contrastRatio(roundedColor(accentForeground), accentRounded) >= 4.5
    ? toCss(accentForeground)
    : bestForeground(accentRounded, 4.5);
  const accentBorder = ensureContrast(accent, surface, 3.05);
  const accentHover = flatten(
    colors.accentHover || mixColors(accent, mode === 'light' ? BLACK : WHITE, 0.12),
    surface,
  );
  const accentHoverFg = bestForeground(accentHover, 4.5);
  const accentHoverBorder = ensureContrast(accentHover, surface, 3.05);
  const accentText = ensureContrast(colors.accentText || colors.accent, surface, 4.5);

  const warnBg = flatten(colors.warning, surface);
  const warnFg = bestForeground(warnBg, 4.5);
  const warnBorder = ensureContrast(warnBg, surface, 3.05);
  const warnHover = flatten(mixColors(warnBg, mode === 'light' ? BLACK : WHITE, 0.12), surface);
  const warnHoverFg = bestForeground(warnHover, 4.5);
  const warnHoverBorder = ensureContrast(warnHover, surface, 3.05);

  const border = ensureContrast(colors.border, surface, 3.0);
  const borderStrong = ensureContrast(colors.border, surface, 3.2);

  const hoverBg = flatten(
    colors.bgHover || mixColors(parseColor(colors.bgMain) || surface, textMain, 0.07),
    surface,
  );
  const hoverText = ensureContrast(textMain, hoverBg, 4.5);
  const btnBg = mixColors(surface, textMain, 0.06);
  const btnText = ensureContrast(textMain, btnBg, 4.5);

  const badgeBg = composite({ ...accent, a: 0.18 }, surface);
  const badgeText = ensureContrast(colors.accentText || colors.accent, badgeBg, 4.5);

  return {
    surface: toCss(surface),
    text,
    dim,
    ok,
    warn,
    bad,
    accentText,
    accentBg,
    accentFg,
    accentBorder,
    accentHover: toCss(accentHover),
    accentHoverFg,
    accentHoverBorder,
    warnBg: toCss(warnBg),
    warnFg,
    warnBorder,
    warnHover: toCss(warnHover),
    warnHoverFg,
    warnHoverBorder,
    border,
    borderStrong,
    hover: toCss(hoverBg),
    hoverText,
    btnBg: toCss(btnBg),
    btnText,
    badgeBg: toCss(badgeBg),
    badgeText,
    toastBg: toCss(surface),
    toastText: text,
    overlay: mode === 'light' ? 'rgba(15, 23, 42, 0.35)' : 'rgba(0, 0, 0, 0.6)',
    shadow: mode === 'light'
      ? '0 18px 60px rgba(15, 23, 42, 0.2)'
      : '0 18px 60px rgba(0, 0, 0, 0.55)',
  };
}

function paletteToCssVars(palette) {
  const kebab = (key) => key.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);
  return Object.entries(palette)
    .map(([key, value]) => `--mss-${kebab(key)}: ${value};`)
    .join('');
}

function readThemeColors(win, doc) {
  const root = doc && doc.documentElement;
  const mode = (root && root.dataset && root.dataset.themeMode) || 'dark';
  const fallback = THEME_FALLBACKS[mode] || THEME_FALLBACKS.dark;
  let computed = null;
  try {
    computed = win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle(root) : null;
  } catch {
    computed = null;
  }
  const read = (name, fallbackValue) => {
    try {
      const value = computed && computed.getPropertyValue ? computed.getPropertyValue(name) : '';
      return (value || '').trim() || fallbackValue;
    } catch {
      return fallbackValue;
    }
  };
  return {
    mode,
    colors: {
      bgMain: read('--bg-main', fallback.bgMain),
      bgSidebar: read('--bg-sidebar', fallback.bgSidebar),
      bgActivity: read('--bg-activity', fallback.bgActivity),
      surfaceElevated: read('--surface-elevated', fallback.surfaceElevated),
      bgHover: read('--bg-hover', fallback.bgHover),
      border: read('--border', fallback.border),
      textMain: read('--text-main', fallback.textMain),
      textDim: read('--text-dim', fallback.textDim),
      accent: read('--accent-color', fallback.accent),
      accentText: read('--accent-text', fallback.accentText),
      accentForeground: read('--accent-fg', fallback.accentForeground),
      accentHover: read('--accent-hover', ''),
      success: read('--success', fallback.success),
      warning: read('--warning', fallback.warning),
      error: read('--error', fallback.error),
    },
  };
}


function makeEl(doc, tag, options = {}) {
  const node = doc.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.style) Object.assign(node.style, options.style);
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) node.setAttribute(key, value);
  }
  if (options.onClick) node.addEventListener('click', options.onClick);
  return node;
}

function removeNode(node) {
  if (!node) return;
  if (typeof node.remove === 'function') node.remove();
  else if (node.parentNode) node.parentNode.removeChild(node);
}

function button(doc, label, className, onClick) {
  return makeEl(doc, 'button', {
    className: `mss-btn ${className}`.trim(),
    text: label,
    attrs: { type: 'button' },
    onClick,
  });
}

function ensureStyles(doc) {
  if (!doc || !doc.head) return;
  if (typeof doc.getElementById === 'function' && doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLE_TEXT;
  doc.head.appendChild(style);
}

function clientLabel(id) {
  return CLIENT_LABELS[id] || id;
}

function toneClass(tone) {
  return tone ? `mss-${tone}` : '';
}

/** Pure: the data the prompt dialog needs, also used by tests. */
function buildPromptSummary(prompt = {}, status = null) {
  const year = prompt.year || status?.solidworks?.year || null;
  const installed = new Map(
    (status?.clients || []).map((client) => [client.id, client]),
  );
  const ids = Array.isArray(prompt.unconfigured) && prompt.unconfigured.length
    ? prompt.unconfigured
    : (status?.clients || []).filter((client) => client.installed && !client.configured).map((client) => client.id);
  const clients = ids.map((id) => ({
    id,
    label: clientLabel(id),
    issues: installed.get(id)?.issues || [],
  }));
  const yearText = year ? `SolidWorks ${year}` : 'SolidWorks';
  return {
    year,
    clients,
    clientIds: ids,
    title: `配置 ${yearText} MCP 连接器`,
    message: `检测到 ${yearText}。以下客户端尚未配置本地 SolidWorks MCP 连接器：`,
    hint: '配置只写入用户级配置（Codex / Antigravity），不会修改 SolidWorks 安装目录；配置后需要新会话生效。',
  };
}

/** Pure: human-readable status rows for the panel card. */
function describeSetupRows(status = null) {
  if (!status) return [{ label: '状态', value: '正在检测…', tone: 'muted' }];
  const rows = [];
  const sw = status.solidworks || {};
  rows.push({
    label: 'SolidWorks',
    value: sw.year ? `${sw.year} · ${STATE_LABELS[sw.state] || sw.state || '未知'}` : '未检测到安装',
    tone: sw.state === 'running' ? 'ok' : sw.state === 'stopped' ? 'warn' : 'muted',
  });
  rows.push({
    label: 'MCP 运行时',
    value: status.server ? (SOURCE_LABELS[status.server.source] || status.server.source) : '未找到',
    tone: status.server ? 'ok' : 'bad',
  });
  const python = status.python || {};
  const pythonVersion = python.version && Number.isFinite(python.version.major)
    ? `${python.version.major}.${python.version.minor}`
    : null;
  rows.push({
    label: 'Python',
    value: python.ready ? (pythonVersion ? `${pythonVersion} · 就绪` : '就绪') : '不可用',
    tone: python.ready ? 'ok' : 'warn',
  });
  for (const client of status.clients || []) {
    const issues = (client.issues || []).filter((issue) => issue !== 'missing');
    const depsMissing = issues.includes('python-deps-missing');
    rows.push({
      label: clientLabel(client.id),
      value: !client.installed
        ? '未安装客户端'
        : client.configured
          ? '已配置'
          : depsMissing
            ? '需修复（依赖缺失）'
            : issues.length
              ? `异常（${issues.join('、')}）`
              : '未配置',
      tone: client.configured ? 'ok' : !client.installed ? 'muted' : 'warn',
    });
  }
  return rows;
}

function createSolidWorksUi(options = {}) {
  const win = options.win || (typeof window !== 'undefined' ? window : null);
  const doc = options.doc || (typeof document !== 'undefined' ? document : null);
  const api = options.engineering || (win && win.maestro ? win.maestro.engineering : null) || null;
  const setTimeoutFn = win && typeof win.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
  const clearTimeoutFn = win && typeof win.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
  const state = {
    api,
    win,
    doc,
    status: null,
    busy: false,
    started: false,
    promptModal: null,
    pythonModal: null,
    confirmModal: null,
    cardEl: null,
    panelEl: null,
    observer: null,
    progressText: '',
    timers: [],
    unsubscribers: [],
    toastEl: null,
    modalSession: false,
    previousFocus: null,
    layerBridge: null,
    layerId: null,
    layerRegistered: false,
    keydownHandler: null,
    focusinHandler: null,
    layerReadyHandler: null,
    themeStyleEl: null,
    themeVars: null,
    themeObserver: null,
    themeSyncInstalled: false,
    themeRefreshScheduled: false,
  };

  function setProgress(message) {
    state.progressText = message || '';
    if (state.promptModal && state.promptModal.progress) state.promptModal.progress.textContent = state.progressText;
    if (state.pythonModal && state.pythonModal.progress) state.pythonModal.progress.textContent = state.progressText;
    const inline = state.cardEl && state.cardEl.querySelector
      ? state.cardEl.querySelector('[data-mss-progress]')
      : null;
    if (inline) inline.textContent = state.progressText;
  }

  function toast(message, tone) {
    if (!doc || !doc.body) return;
    removeNode(state.toastEl);
    const node = makeEl(doc, 'div', {
      className: `mss-toast${tone ? ` mss-toast-${tone}` : ''}`,
      text: message,
    });
    doc.body.appendChild(node);
    state.toastEl = node;
    setTimeoutFn(() => {
      removeNode(node);
      if (state.toastEl === node) state.toastEl = null;
    }, 6000);
  }

  function ensureThemeStyle() {
    if (!doc || !doc.head) return null;
    if (state.themeStyleEl) return state.themeStyleEl;
    const style = makeEl(doc, 'style', { attrs: { id: THEME_STYLE_ID } });
    doc.head.appendChild(style);
    state.themeStyleEl = style;
    return style;
  }

  function applyThemeVars(palette) {
    const style = ensureThemeStyle();
    if (!style) return;
    style.textContent = `:root{${paletteToCssVars(palette)}}`;
  }

  function refreshTheme() {
    const { mode, colors } = readThemeColors(win, doc);
    const palette = buildThemePalette(colors, mode);
    state.themeVars = palette;
    applyThemeVars(palette);
    return palette;
  }

  function installThemeSync() {
    if (state.themeSyncInstalled) {
      refreshTheme();
      return;
    }
    state.themeSyncInstalled = true;
    refreshTheme();
    if (doc && doc.documentElement && win && typeof win.MutationObserver === 'function') {
      state.themeObserver = new win.MutationObserver(() => {
        if (state.themeRefreshScheduled) return;
        state.themeRefreshScheduled = true;
        setTimeoutFn(() => {
          state.themeRefreshScheduled = false;
          refreshTheme();
        }, 0);
      });
      state.themeObserver.observe(doc.documentElement, {
        attributes: true,
        attributeFilter: ['style', 'data-theme-mode', 'class'],
      });
    }
  }

  function topModalEl() {
    if (state.confirmModal) return state.confirmModal.modal;
    if (state.pythonModal) return state.pythonModal.modal;
    if (state.promptModal) return state.promptModal.modal;
    return null;
  }

  function focusablesWithin(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    try {
      return Array.from(root.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ));
    } catch {
      return [];
    }
  }

  function focusFirst(root) {
    if (!root) return;
    const items = focusablesWithin(root);
    const target = items[0] || root;
    if (target && typeof target.focus === 'function') target.focus();
  }

  function isWithin(root, node) {
    if (!root || !node) return false;
    if (root === node) return true;
    if (typeof root.contains === 'function') return root.contains(node);
    let current = node;
    while (current) {
      if (current === root) return true;
      current = current.parentNode;
    }
    return false;
  }

  function currentLayerBridge() {
    const bridge = state.win && state.win.__maestroLayerStack;
    return bridge && typeof bridge.registerLayer === 'function' ? bridge : null;
  }

  function layerOptions() {
    return {
      priority: 1065,
      type: 'modal',
      blocksLowerLayers: true,
      capturesFocus: true,
      blocksAppShortcuts: true,
      focusTrap: 'strict',
      ariaLabel: 'SolidWorks MCP setup',
      focusOrigin: state.previousFocus || undefined,
      onEscape: () => { closeTopModal(); },
    };
  }

  function unregisterLayer() {
    const bridge = state.layerBridge;
    const id = state.layerId;
    if (bridge && id && typeof bridge.unregisterLayer === 'function') {
      try {
        bridge.unregisterLayer(id);
      } catch {
        /* the provider may already be gone */
      }
    }
    state.layerBridge = null;
    state.layerId = null;
    state.layerRegistered = false;
  }

  function ensureLayerRegistration() {
    const bridge = currentLayerBridge();
    if (!bridge) return false;
    if (state.layerRegistered && state.layerBridge === bridge) return true;
    if (state.layerRegistered) unregisterLayer();
    try {
      const id = bridge.registerLayer(layerOptions());
      if (!id) return false;
      state.layerBridge = bridge;
      state.layerId = id;
      state.layerRegistered = true;
      return true;
    } catch {
      state.layerBridge = null;
      state.layerId = null;
      state.layerRegistered = false;
      return false;
    }
  }

  function closeTopModal() {
    if (state.confirmModal) {
      closeConfirmModal();
      return 'confirm';
    }
    if (state.pythonModal) {
      closePythonModal();
      return 'python';
    }
    if (state.promptModal) {
      closePromptModal();
      return 'prompt';
    }
    return null;
  }

  function handleKeydown(event) {
    const top = topModalEl();
    if (!top) return;
    if (event.key === 'Escape') {
      // When the Maestro LayerStack bridge is active it owns Escape and stops
      // propagation, so lower React modals never see it. Only fall back here.
      if (state.layerRegistered) return;
      if (typeof event.preventDefault === 'function') event.preventDefault();
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
      closeTopModal();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusablesWithin(top);
    if (typeof event.preventDefault === 'function') event.preventDefault();
    if (items.length === 0) {
      focusFirst(top);
      return;
    }
    const active = state.doc.activeElement;
    const index = items.indexOf(active);
    let next;
    if (event.shiftKey) next = index <= 0 ? items.length - 1 : index - 1;
    else next = index < 0 || index === items.length - 1 ? 0 : index + 1;
    if (items[next] && typeof items[next].focus === 'function') items[next].focus();
  }

  function handleFocusIn(event) {
    const top = topModalEl();
    if (!top) return;
    if (isWithin(top, event.target)) return;
    // A lower group-chat modal or a programmatic focus move must not steal focus.
    focusFirst(top);
  }

  function beginModalSession() {
    if (state.modalSession) {
      ensureLayerRegistration();
      return;
    }
    state.modalSession = true;
    const active = state.doc ? state.doc.activeElement : null;
    state.previousFocus = active && active !== state.doc.body ? active : null;
    state.keydownHandler = handleKeydown;
    state.focusinHandler = handleFocusIn;
    // Window capture matches Maestro's LayerStackProvider: when the bridge is
    // absent we are the only Escape handler; when it is present it stops
    // propagation before lower React modals see the key.
    if (state.win && typeof state.win.addEventListener === 'function') {
      state.win.addEventListener('keydown', state.keydownHandler, true);
    }
    if (state.doc && typeof state.doc.addEventListener === 'function') {
      state.doc.addEventListener('focusin', state.focusinHandler, true);
    }
    ensureLayerRegistration();
  }

  function endModalSession() {
    if (!state.modalSession) return;
    state.modalSession = false;
    if (state.win && typeof state.win.removeEventListener === 'function' && state.keydownHandler) {
      state.win.removeEventListener('keydown', state.keydownHandler, true);
    }
    if (state.doc && typeof state.doc.removeEventListener === 'function' && state.focusinHandler) {
      state.doc.removeEventListener('focusin', state.focusinHandler, true);
    }
    state.keydownHandler = null;
    state.focusinHandler = null;
    unregisterLayer();
    const origin = state.previousFocus;
    state.previousFocus = null;
    if (origin && origin.isConnected !== false && typeof origin.focus === 'function') {
      try {
        origin.focus();
      } catch {
        /* focus target may have been removed */
      }
    }
  }

  function afterModalClosed() {
    if (!state.promptModal && !state.pythonModal && !state.confirmModal) {
      endModalSession();
      return;
    }
    focusFirst(topModalEl());
  }

  function closePromptModal() {
    if (!state.promptModal) return;
    removeNode(state.promptModal.overlay);
    state.promptModal = null;
    if (!state.pythonModal && !state.confirmModal) setProgress('');
    afterModalClosed();
  }

  function closePythonModal() {
    if (!state.pythonModal) return;
    removeNode(state.pythonModal.overlay);
    state.pythonModal = null;
    if (!state.promptModal && !state.confirmModal) setProgress('');
    afterModalClosed();
  }

  function closeConfirmModal() {
    if (!state.confirmModal) return;
    removeNode(state.confirmModal.overlay);
    state.confirmModal = null;
    afterModalClosed();
  }

  async function notePrompt(action) {
    try {
      if (state.api && typeof state.api.setupPrompt === 'function') {
        await state.api.setupPrompt(action);
      }
    } catch {
      /* the dialog must still close */
    }
    closePromptModal();
  }

  async function configure(clientIds, { onDone } = {}) {
    if (state.busy || !state.api) return null;
    const ids = Array.isArray(clientIds) ? clientIds : [];
    if (ids.length === 0) {
      setProgress('没有需要配置的客户端。');
      return null;
    }
    state.busy = true;
    setProgress('正在配置 SolidWorks MCP 连接器…');
    try {
      const result = await state.api.setupConfigure(ids);
      if (result && result.ok) {
        setProgress('配置完成。新会话生效。');
        toast('SolidWorks MCP 配置完成，请开启新会话。');
        if (typeof onDone === 'function') onDone(result);
        setTimeoutFn(closePromptModal, 1200);
        void refreshCard(true);
        return result;
      }
      if (result && result.code === 'PYTHON_NOT_FOUND') {
        showPythonDialog(result.guidance, result.message);
        closePromptModal();
        return result;
      }
      setProgress(`配置失败：${(result && result.message) || '未知错误'}`);
      return result;
    } catch (error) {
      setProgress(`配置失败：${error.message}`);
      return { ok: false, message: error.message };
    } finally {
      state.busy = false;
      if (state.promptModal) state.promptModal.primary.disabled = false;
    }
  }

  function showPromptModal(prompt) {
    if (!state.api || !doc || !doc.body) return;
    if (state.promptModal || state.pythonModal || state.confirmModal) return;
    ensureStyles(doc);
    const summary = buildPromptSummary(prompt || {}, state.status);
    if (summary.clientIds.length === 0 && state.status) {
      const pending = (state.status.clients || []).filter((client) => client.installed && !client.configured);
      if (pending.length === 0) return;
      summary.clientIds = pending.map((client) => client.id);
      summary.clients = pending.map((client) => ({ id: client.id, label: clientLabel(client.id) }));
    }

    const overlay = makeEl(doc, 'div', { className: 'mss-overlay' });
    const modal = makeEl(doc, 'div', {
      className: 'mss-modal',
      attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': summary.title, tabindex: '-1' },
    });
    const title = makeEl(doc, 'h2', { text: summary.title });
    const message = makeEl(doc, 'p', { text: summary.message });
    const list = makeEl(doc, 'ul', { className: 'mss-list' });
    for (const client of summary.clients) {
      const item = makeEl(doc, 'li', { text: client.label });
      if (client.issues && client.issues.length) {
        item.appendChild(makeEl(doc, 'span', { text: `（${client.issues.join(', ')}）` }));
      }
      list.appendChild(item);
    }
    const hint = makeEl(doc, 'p', { className: 'mss-muted', text: summary.hint });
    const progress = makeEl(doc, 'div', { className: 'mss-progress', text: state.progressText });
    const actions = makeEl(doc, 'div', { className: 'mss-actions' });
    const primary = button(doc, '立即配置', 'mss-btn-primary', () => {
      primary.disabled = true;
      void configure(summary.clientIds);
    });
    const later = button(doc, '稍后提醒（7天）', 'mss-btn-ghost', () => void notePrompt('snooze'));
    const never = button(doc, '不再提示', 'mss-btn-ghost', () => void notePrompt('dismiss'));
    actions.appendChild(primary);
    actions.appendChild(later);
    actions.appendChild(never);
    modal.appendChild(title);
    modal.appendChild(message);
    modal.appendChild(list);
    modal.appendChild(hint);
    modal.appendChild(progress);
    modal.appendChild(actions);
    overlay.appendChild(modal);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) closePromptModal();
    });
    beginModalSession();
    doc.body.appendChild(overlay);
    state.promptModal = { overlay, modal, progress, primary };
    focusFirst(modal);
  }

  function showPythonDialog(guidance = {}, detail) {
    if (!state.api || !doc || !doc.body) return;
    if (state.pythonModal) closePythonModal();
    ensureStyles(doc);
    const overlay = makeEl(doc, 'div', { className: 'mss-overlay' });
    const modal = makeEl(doc, 'div', {
      className: 'mss-modal',
      attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': '需要 Python 3.10+', tabindex: '-1' },
    });
    const title = makeEl(doc, 'h2', { text: '需要 Python 3.10+' });
    const message = makeEl(doc, 'p', {
      text: guidance.message || detail || '未检测到可用的 Python 环境，SolidWorks MCP 需要 Python 3.10 或更高版本。',
    });
    const command = makeEl(doc, 'p', {
      className: 'mss-muted',
      text: guidance.wingetCommand || 'winget install --id Python.Python.3.12 -e',
    });
    const progress = makeEl(doc, 'div', { className: 'mss-progress', text: state.progressText });
    const actions = makeEl(doc, 'div', { className: 'mss-actions' });
    const install = button(doc, '自动安装 Python 3.12', 'mss-btn-primary', async () => {
      install.disabled = true;
      setProgress('正在通过 winget 安装 Python 3.12…');
      try {
        const result = await state.api.setupInstallPython();
        if (result && result.ok) {
          setProgress('安装完成，请重新检测环境（必要时重启 Maestro）。');
          toast('Python 3.12 安装完成，请重新检测。');
        } else {
          setProgress(`自动安装失败：${(result && result.message) || '请手动安装'}`);
        }
      } catch (error) {
        setProgress(`自动安装失败：${error.message}`);
      } finally {
        install.disabled = false;
      }
    });
    const close = button(doc, '关闭', 'mss-btn-ghost', closePythonModal);
    actions.appendChild(install);
    if (guidance.downloadUrl && state.win?.maestro?.shell?.openExternal) {
      actions.appendChild(button(doc, '打开下载页', 'mss-btn-ghost', () => {
        void state.win.maestro.shell.openExternal(guidance.downloadUrl);
      }));
    }
    actions.appendChild(close);
    modal.appendChild(title);
    modal.appendChild(message);
    modal.appendChild(command);
    modal.appendChild(progress);
    modal.appendChild(actions);
    overlay.appendChild(modal);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) closePythonModal();
    });
    beginModalSession();
    doc.body.appendChild(overlay);
    state.pythonModal = { overlay, modal, progress };
    focusFirst(modal);
  }

  function showConfirmDialog(message, onConfirm) {
    if (!doc || !doc.body) return;
    if (state.confirmModal) closeConfirmModal();
    ensureStyles(doc);
    const overlay = makeEl(doc, 'div', { className: 'mss-overlay' });
    const modal = makeEl(doc, 'div', {
      className: 'mss-modal',
      attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': '确认操作', tabindex: '-1' },
    });
    modal.appendChild(makeEl(doc, 'h2', { text: '确认操作' }));
    modal.appendChild(makeEl(doc, 'p', { text: message }));
    const actions = makeEl(doc, 'div', { className: 'mss-actions' });
    actions.appendChild(button(doc, '确认移除', 'mss-btn-warn', async () => {
      closeConfirmModal();
      try {
        await onConfirm();
      } catch (error) {
        toast(`移除失败：${error.message}`, 'bad');
      }
    }));
    actions.appendChild(button(doc, '取消', 'mss-btn-ghost', closeConfirmModal));
    modal.appendChild(actions);
    overlay.appendChild(modal);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) closeConfirmModal();
    });
    beginModalSession();
    doc.body.appendChild(overlay);
    state.confirmModal = { overlay, modal };
    focusFirst(modal);
  }

  function cardRow(label, value, tone) {
    const row = makeEl(doc, 'div', { className: 'mss-card-row' });
    row.appendChild(makeEl(doc, 'span', { text: label }));
    row.appendChild(makeEl(doc, 'span', { className: toneClass(tone), text: value }));
    return row;
  }

  function renderCard() {
    if (!state.cardEl) return;
    const card = state.cardEl;
    card.textContent = '';
    const head = makeEl(doc, 'div', { className: 'mss-card-head' });
    head.appendChild(makeEl(doc, 'span', { text: 'SolidWorks MCP 连接器' }));
    const status = state.status;
    const badgeTone = !status ? 'muted' : status.prompt?.shouldPrompt ? 'warn' : 'ok';
    const badgeText = !status ? '检测中' : status.prompt?.shouldPrompt ? '待配置' : '已就绪';
    head.appendChild(makeEl(doc, 'span', { className: `mss-badge ${toneClass(badgeTone)}`, text: badgeText }));
    card.appendChild(head);

    for (const row of describeSetupRows(status)) {
      card.appendChild(cardRow(row.label, row.value, row.tone));
    }
    if (state.progressText) {
      card.appendChild(makeEl(doc, 'div', {
        className: 'mss-progress',
        text: state.progressText,
        attrs: { 'data-mss-progress': '1' },
      }));
    }
    else {
      card.appendChild(makeEl(doc, 'div', {
        className: 'mss-progress',
        text: '',
        attrs: { 'data-mss-progress': '1' },
      }));
    }

    const actions = makeEl(doc, 'div', { className: 'mss-card-actions' });
    const clients = (status && status.clients) || [];
    const pending = clients.filter((client) => client.installed && !client.configured).map((client) => client.id);
    const configured = clients.filter((client) => client.installed && client.configured).map((client) => client.id);
    if (pending.length) {
      const needsRepair = clients.some((client) => (
        client.installed && !client.configured && (client.issues || []).includes('python-deps-missing')
      ));
      actions.appendChild(button(doc, needsRepair ? '修复 MCP 连接器' : '配置 MCP 连接器', 'mss-btn-primary', () => {
        void configure(pending);
      }));
    }
    if (status && status.python && !status.python.ready) {
      actions.appendChild(button(doc, '安装 Python', 'mss-btn-warn', () => {
        showPythonDialog({
          message: '未检测到可用的 Python 3.10+。可以自动安装 Python 3.12，或手动安装后重新检测。',
          wingetCommand: 'winget install --id Python.Python.3.12 -e',
          downloadUrl: 'https://www.python.org/downloads/windows/',
        });
      }));
    }
    actions.appendChild(button(doc, '重新检测', 'mss-btn-ghost', () => void refreshCard(true)));
    if (configured.length) {
      actions.appendChild(button(doc, '移除配置', 'mss-btn-ghost', () => {
        showConfirmDialog(
          `将从 ${configured.map(clientLabel).join('、')} 的用户配置中移除 solidworks MCP 条目（会保留 .bak 备份）。`,
          async () => {
            const result = await state.api.setupRemove(configured);
            toast(result && result.ok ? '已移除 SolidWorks MCP 配置。' : '移除未完全成功，请查看日志。', result && result.ok ? 'ok' : 'bad');
            await refreshCard(true);
          },
        );
      }));
    }
    card.appendChild(actions);
    if (status && configured.length && !status.prompt?.shouldPrompt) {
      card.appendChild(makeEl(doc, 'div', {
        className: 'mss-muted',
        text: '配置已写入用户级配置文件；当前会话不会热加载，请开启新会话。',
      }));
    }
  }

  async function refreshCard(force) {
    if (!state.api || !state.cardEl) return null;
    try {
      const status = await state.api.setupStatus(force ? { force: true } : undefined);
      state.status = status;
      renderCard();
      return status;
    } catch (error) {
      if (state.cardEl) {
        state.cardEl.textContent = '';
        state.cardEl.appendChild(makeEl(doc, 'div', { className: 'mss-error', text: `检测失败：${error.message}` }));
      }
      return null;
    }
  }

  async function checkPrompt({ active = false } = {}) {
    if (!state.api || state.promptModal || state.pythonModal || state.confirmModal || state.busy) return;
    try {
      const status = await state.api.setupStatus(active ? { claimPrompt: true } : undefined);
      state.status = status;
      if (!status || !status.prompt || !status.prompt.shouldPrompt) return;
      if (active && !status.prompt.claimed) return;
      showPromptModal(status.prompt);
    } catch {
      /* detection is best-effort; the panel surfaces errors */
    }
  }

  function attachPanel(section) {
    if (!state.api || !doc) return;
    if (!section) {
      if (state.observer) state.observer.disconnect();
      state.observer = null;
      removeNode(state.cardEl);
      state.cardEl = null;
      state.panelEl = null;
      return;
    }
    if (state.panelEl === section && state.cardEl && state.cardEl.parentNode === section) return;
    if (state.observer) state.observer.disconnect();
    state.panelEl = section;
    ensureStyles(doc);
    const card = makeEl(doc, 'div', { className: 'mss-card' });
    card.setAttribute(CARD_ATTR, '1');
    section.insertBefore(card, section.firstChild || null);
    state.cardEl = card;
    if (typeof state.win?.MutationObserver === 'function') {
      state.observer = new state.win.MutationObserver(() => {
        if (state.panelEl && state.cardEl && state.cardEl.parentNode !== state.panelEl) {
          state.panelEl.insertBefore(state.cardEl, state.panelEl.firstChild || null);
        }
      });
      state.observer.observe(section, { childList: true });
    }
    void refreshCard(false);
  }

  function onProgress(payload) {
    if (!payload) return;
    if (payload.message) setProgress(payload.message);
    if (payload.phase === 'done') {
      void refreshCard(true);
    }
  }

  function start() {
    if (state.started || !state.api || !doc) return;
    state.started = true;
    ensureStyles(doc);
    if (typeof state.api.onSetupPromptRequest === 'function') {
      state.unsubscribers.push(state.api.onSetupPromptRequest((payload) => {
        if (payload) showPromptModal(payload);
      }));
    }
    if (typeof state.api.onSetupProgress === 'function') {
      state.unsubscribers.push(state.api.onSetupProgress(onProgress));
    }
    if (state.win && typeof state.win.addEventListener === 'function') {
      state.layerReadyHandler = () => {
        if (!state.modalSession) return;
        if (state.layerRegistered && state.layerBridge !== currentLayerBridge()) unregisterLayer();
        ensureLayerRegistration();
      };
      state.win.addEventListener('maestro:layer-stack-ready', state.layerReadyHandler);
    }
    const kick = () => {
      void checkPrompt({ active: true });
    };
    if (doc.readyState === 'loading' && typeof doc.addEventListener === 'function') {
      doc.addEventListener('DOMContentLoaded', kick);
    }
    state.timers.push(setTimeoutFn(kick, 1500));
    // Second chance for slow starts; claimPrompt() in main keeps it single.
    state.timers.push(setTimeoutFn(kick, 5000));
  }

  installThemeSync();

  return {
    start,
    attachPanel,
    checkPrompt,
    configure,
    showPromptModal,
    showPythonDialog,
    showConfirmDialog,
    closeTopModal,
    refreshCard,
    refreshTheme,
    notePrompt,
    closePromptModal,
    onProgress,
    getState: () => state,
  };
}

function getController() {
  if (typeof window === 'undefined') return null;
  if (!window.__maestroSolidworksUi) {
    const controller = createSolidWorksUi();
    window.__maestroSolidworksUi = controller;
    controller.start();
  }
  return window.__maestroSolidworksUi;
}

export function initSolidWorksSetup() {
  return getController();
}

export function attachSolidWorksPanel(section) {
  const controller = getController();
  if (controller) controller.attachPanel(section);
}

export {
  CLIENT_LABELS,
  STATE_LABELS,
  SOURCE_LABELS,
  THEME_FALLBACKS,
  buildPromptSummary,
  describeSetupRows,
  createSolidWorksUi,
  buildThemePalette,
  parseColor,
  contrastRatio,
  ensureContrast,
  paletteToCssVars,
};
