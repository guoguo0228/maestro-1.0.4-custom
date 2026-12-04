/**
 * Maestro Security Review & Boundary UI (renderer-side, framework-free ESM).
 *
 * Conventions aligned with `solidworks-setup-ui.mjs` & `group-chat-members.mjs`:
 *  - Owns its own DOM subtrees via lightweight attach / modal controllers.
 *  - Uses `font-family: inherit`, `rem` font sizes, and `:root` theme CSS vars
 *    dynamically normalized for WCAG contrast across all 20 Maestro themes.
 *  - Integrates with `window.__maestroLayerStack` (`PERMISSION_PROMPT: 1008`,
 *    `SECURITY_SETTINGS: 455`) and restores focus on dismissal.
 */

const STYLE_ID = 'maestro-security-review-style';
const THEME_STYLE_ID = 'maestro-security-review-theme-style';
const LAYER_PRIORITIES = {
  PERMISSION_PROMPT: 1008,
  SECURITY_SETTINGS: 455,
};

const TIER_LABELS = {
  READ: '只读 (READ)',
  WRITE: '写入 (WRITE)',
  DESTRUCTIVE: '破坏性 (DESTRUCTIVE)',
  UNKNOWN: '未知 (UNKNOWN)',
};

const RISK_LABELS = {
  low: '低风险',
  medium: '中风险',
  high: '高风险',
  critical: '极高风险',
};

const ZONE_LABELS = {
  work_zone: '授权工作区',
  session_dir: '当前会话目录',
  soft_protected: '软保护资产区',
  hard_redline: '系统硬红线',
  outside: '工作区外路径',
};

const SANDBOX_LABELS = {
  ready: 'Windows 沙箱就绪',
  'elevation-required': '需提权配置沙箱',
  notConfigured: '未配置 Windows 沙箱（标准模式已启用告警降级）',
  updateRequired: '沙箱组件需更新或重配置（已降级运行）',
  unavailable: '沙箱不可用（降级策略模式）',
  unsupported: '当前平台不支持',
};

const OPTION_C_NOTICE_VERSION = '2026-c-v1';
const OPTION_C_NOTICE_TEXT =
  '供应商沙箱模式（方案 C）仅提供 Maestro 权限中继、Guardian 自动审查、规则白名单与审计能力，'
  + '不提供操作系统级动态红线保护（无法保证阻止读取启动后新建的 .env 等敏感文件）；'
  + '本地直起子进程与未接入 Maestro 中继的 MCP 工具存在绕过可能。';
const PROVIDER_SANDBOX_AGENTS_LIST = Object.freeze([
  'claude-code',
  'codex',
  'deepseek-harness',
  'antigravity',
]);
const VALID_RECONFIRM_CONTEXT_KINDS = Object.freeze([
  'desktop',
  'resume',
  'switch-provider',
  'cross-agent',
  'handoff',
  'group-chat',
  'cue',
  'maestro-cli',
]);
const VALID_RECONFIRM_MODES = Object.freeze(['standard', 'readonly']);
const PROVIDER_LABELS = {
  'claude-code': 'Claude Code',
  codex: 'Codex CLI',
  'deepseek-harness': 'DeepSeek Harness',
  antigravity: 'Antigravity',
};
const PROTECTION_LEVEL_LABELS = {
  host_isolated: '宿主隔离保护 (host_isolated)',
  provider_sandbox: '供应商沙箱托管 (provider_sandbox)',
  remote_ssh: '远端 SSH 会话 (remote_ssh)',
  unprotected_user_full: '用户全权无边界 (unprotected_user_full)',
};
const VALID_DEFAULT_PERMISSION_MODES = Object.freeze(['standard', 'full']);

function extractProtectionMeta(record = {}) {
  const ctx = record && typeof record.protectionContext === 'object' && record.protectionContext
    ? record.protectionContext
    : {};
  const protectionLevel = record?.protectionLevel || ctx.protectionLevel || '';
  const filesystemBoundary = typeof record?.filesystemBoundary === 'boolean'
    ? record.filesystemBoundary
    : (typeof ctx.filesystemBoundary === 'boolean' ? ctx.filesystemBoundary : undefined);
  const providerAgentId = record?.providerAgentId || ctx.providerAgentId || '';
  const coverageScope = record?.coverageScope || ctx.coverageScope || null;
  return { protectionLevel, filesystemBoundary, providerAgentId, coverageScope };
}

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
    bgSidebar: '#1a1a20',
    bgActivity: '#2b2735',
    surfaceElevated: '#2b2735',
    bgHover: '#3a3a46',
    border: '#3a3a46',
    textMain: '#f4f3f7',
    textDim: '#a09dab',
    accent: '#9146ff',
    accentText: '#b07cff',
    accentForeground: '#ffffff',
    success: '#3ecf8e',
    warning: '#f5b642',
    error: '#ff5c6a',
  },
};

const BLACK = { r: 0, g: 0, b: 0, a: 1 };
const WHITE = { r: 255, g: 255, b: 255, a: 1 };

function clampChannel(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(255, Math.round(num)));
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
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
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

function roundedColor(value) {
  const parsed = typeof value === 'string' ? parseColor(value) : value;
  if (!parsed) return null;
  return parseColor(toCss(parsed));
}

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
  return toCss(white >= black ? WHITE : BLACK);
}

function themeSurface(colors) {
  const bg = parseColor(colors.bgMain) || parseColor(THEME_FALLBACKS.dark.bgMain);
  const textMain = parseColor(colors.textMain) || parseColor(THEME_FALLBACKS.dark.textMain);
  const elevated = parseColor(colors.surfaceElevated);
  if (elevated) return flatten(elevated, bg);
  const activity = parseColor(colors.bgActivity) || bg;
  return composite(mixColors(activity, textMain, 0.05), bg);
}

function buildThemePalette(rawColors = {}, mode = 'dark') {
  const fallback = THEME_FALLBACKS[mode] || THEME_FALLBACKS.dark;
  const colors = { ...fallback, ...rawColors };
  for (const derived of ['surfaceElevated', 'bgHover', 'accentHover']) {
    if (!Object.prototype.hasOwnProperty.call(rawColors, derived)) delete colors[derived];
  }
  const surface = roundedColor(themeSurface(colors));
  const codeBg = roundedColor(flatten(colors.bgMain, surface));
  const textMain = parseColor(colors.textMain) || parseColor(fallback.textMain);
  const text = ensureContrast(textMain, surface, 4.5);
  const codeText = ensureContrast(textMain, codeBg, 4.5);
  const dim = ensureContrast(colors.textDim, surface, 4.5);
  const ok = ensureContrast(colors.success, surface, 4.5);
  const warn = ensureContrast(colors.warning, surface, 4.5);
  const bad = ensureContrast(colors.error, surface, 4.5);

  const accent = flatten(colors.accent, surface);
  const accentRounded = roundedColor(accent);
  const accentBg = toCss(accentRounded);
  const accentFgRaw = parseColor(colors.accentForeground);
  const accentFg = accentFgRaw && contrastRatio(roundedColor(accentFgRaw), accentRounded) >= 4.5
    ? toCss(accentFgRaw)
    : bestForeground(accentRounded, 4.5);
  const accentBorder = ensureContrast(accent, surface, 3.05);
  const accentHover = flatten(
    colors.accentHover || mixColors(accent, mode === 'light' ? BLACK : WHITE, 0.12),
    surface,
  );
  const accentHoverFg = bestForeground(accentHover, 4.5);
  const accentHoverBorder = ensureContrast(accentHover, surface, 3.05);
  const accentText = ensureContrast(colors.accentText || colors.accent, surface, 4.5);

  const dangerBg = flatten(colors.error, surface);
  const dangerFg = bestForeground(dangerBg, 4.5);
  const dangerBorder = ensureContrast(dangerBg, surface, 3.05);
  const dangerHover = flatten(mixColors(dangerBg, mode === 'light' ? BLACK : WHITE, 0.12), surface);
  const dangerHoverFg = bestForeground(dangerHover, 4.5);
  const dangerHoverBorder = ensureContrast(dangerHover, surface, 3.05);

  const border = ensureContrast(colors.border, surface, 3.05);
  const borderStrong = ensureContrast(colors.border, surface, 3.25);

  const hoverBg = flatten(
    colors.bgHover || mixColors(parseColor(colors.bgMain) || surface, textMain, 0.07),
    surface,
  );
  const hoverText = ensureContrast(textMain, hoverBg, 4.5);
  const btnBg = roundedColor(mixColors(surface, textMain, 0.06));
  const btnText = ensureContrast(textMain, btnBg, 4.5);
  const badgeBg = roundedColor(composite({ ...accent, a: 0.18 }, surface));
  const badgeText = ensureContrast(colors.accentText || colors.accent, badgeBg, 4.5);

  const warnCalloutBg = roundedColor(composite({ ...flatten(colors.warning, surface), a: 0.14 }, surface));
  const warnCalloutText = ensureContrast(colors.warning, warnCalloutBg, 4.5);
  const warnCalloutBorder = ensureContrast(colors.warning, surface, 3.05);

  const panelBg = roundedColor(flatten(colors.bgSidebar || colors.bgMain || fallback.bgSidebar, surface));
  const panelText = ensureContrast(textMain, panelBg, 4.5);
  const panelDim = ensureContrast(colors.textDim, panelBg, 4.5);
  const panelOk = ensureContrast(colors.success, panelBg, 4.5);
  const panelWarn = ensureContrast(colors.warning, panelBg, 4.5);
  const panelBad = ensureContrast(colors.error, panelBg, 4.5);
  const panelAccentText = ensureContrast(colors.accentText || colors.accent, panelBg, 4.5);
  const panelAccentBorder = ensureContrast(accent, panelBg, 3.05);
  const panelDivider = toCss(roundedColor(mixColors(panelBg, textMain, 0.11)));
  const panelInputBorder = ensureContrast(mixColors(panelBg, textMain, 0.18), panelBg, 3);
  const panelHoverBg = roundedColor(flatten(
    colors.bgHover || mixColors(panelBg, textMain, 0.06),
    panelBg,
  ));
  const panelHoverText = ensureContrast(textMain, panelHoverBg, 4.5);
  const panelBtnBg = roundedColor(mixColors(panelBg, textMain, 0.05));
  const panelBtnText = ensureContrast(textMain, panelBtnBg, 4.5);
  const panelSegActiveBg = roundedColor(composite({ ...accent, a: mode === 'light' ? 0.14 : 0.22 }, panelBg));
  const panelSegActiveText = ensureContrast(colors.accentText || colors.accent, panelSegActiveBg, 4.5);

  // The white thumb and the sidebar both touch the track. Check both interfaces.
  const trackColor = (base) => ensureContrast(ensureContrast(base, WHITE, 3.05), panelBg, 3.05);

  return {
    surface: toCss(surface),
    codeBg: toCss(codeBg),
    codeText,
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
    dangerBg: toCss(dangerBg),
    dangerFg,
    dangerBorder,
    dangerHover: toCss(dangerHover),
    dangerHoverFg,
    dangerHoverBorder,
    border,
    borderStrong,
    hover: toCss(hoverBg),
    hoverText,
    btnBg: toCss(btnBg),
    btnText,
    badgeBg: toCss(badgeBg),
    badgeText,
    warnCalloutBg: toCss(warnCalloutBg),
    warnCalloutText,
    warnCalloutBorder,
    panelBg: toCss(panelBg),
    panelText,
    panelDim,
    panelOk,
    panelWarn,
    panelBad,
    panelAccentText,
    panelAccentBorder,
    panelDivider,
    panelInputBorder,
    panelHover: toCss(panelHoverBg),
    panelHoverText,
    panelBtnBg: toCss(panelBtnBg),
    panelBtnText,
    panelSegActiveBg: toCss(panelSegActiveBg),
    panelSegActiveText,
    panelSwitchOffBg: trackColor(flatten(colors.bgActivity, panelBg)),
    panelSwitchOnBg: trackColor(accent),
    panelHoverBad: ensureContrast(colors.error, panelHoverBg, 4.5),
    panelHoverDim: ensureContrast(colors.textDim, panelHoverBg, 4.5),
    overlay: mode === 'light' ? 'rgba(15, 23, 42, 0.35)' : 'rgba(0, 0, 0, 0.6)',
    shadow: mode === 'light' ? '0 18px 60px rgba(15, 23, 42, 0.2)' : '0 18px 60px rgba(0, 0, 0, 0.55)',
  };
}

function paletteToCssVars(palette) {
  const kebab = (key) => key.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);
  return Object.entries(palette)
    .map(([key, value]) => `--msr-${kebab(key)}: ${value};`)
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

const STYLE_TEXT = `
.msr-overlay{position:fixed;inset:0;z-index:12050;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--msr-overlay,rgba(0,0,0,.6))}
.msr-modal{width:min(620px,100%);max-height:86vh;overflow:auto;border-radius:12px;padding:1.25rem 1.375rem;background:var(--msr-surface,#1c1c20);color:var(--msr-text,#f2f2f5);box-shadow:var(--msr-shadow,0 18px 60px rgba(0,0,0,.55));border:1px solid var(--msr-border-strong,rgba(255,255,255,.2));font-family:inherit;font-size:.875rem;line-height:1.55}
.msr-modal-wide{width:min(840px,100%)}
.msr-header{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:.75rem}
.msr-title{margin:0;font-size:1.0625rem;font-weight:650;color:var(--msr-text)}
.msr-subtitle{margin:.25rem 0 0;font-size:.75rem;color:var(--msr-dim)}
.msr-badges{display:flex;flex-wrap:wrap;gap:6px;margin:.5rem 0}
.msr-badge{font-size:.6875rem;font-weight:600;border-radius:999px;padding:.125rem .5625rem;background:var(--msr-badge-bg,rgba(255,255,255,.1));color:var(--msr-badge-text,#f2f2f5);border:1px solid var(--msr-border,transparent)}
.msr-badge-ok{color:var(--msr-ok);border-color:var(--msr-ok)}
.msr-badge-warn{color:var(--msr-warn);border-color:var(--msr-warn)}
.msr-badge-bad{color:var(--msr-bad);border-color:var(--msr-bad)}
.msr-grid{display:grid;grid-template-columns:120px 1fr;gap:.375rem .75rem;margin:.625rem 0;font-size:.8125rem}
.msr-grid-label{color:var(--msr-dim);font-weight:500}
.msr-grid-val{color:var(--msr-text);overflow-wrap:anywhere}
.msr-code{margin:.625rem 0;padding:.625rem .75rem;border-radius:8px;max-height:180px;overflow:auto;background:var(--msr-code-bg,#121216);color:var(--msr-code-text,#f2f2f5);border:1px solid var(--msr-border);font-family:monospace;font-size:.75rem;white-space:pre-wrap;word-break:break-word;user-select:text}
.msr-callout{margin:.625rem 0;padding:.625rem .75rem;border-radius:8px;background:var(--msr-warn-callout-bg);color:var(--msr-warn-callout-text);border:1px solid var(--msr-warn-callout-border);font-size:.75rem;line-height:1.5}
.msr-input,.msr-select{width:100%;box-sizing:border-box;border-radius:8px;padding:.4375rem .625rem;border:1px solid var(--msr-border-strong);background:var(--msr-code-bg);color:var(--msr-code-text);font:inherit;font-size:.8125rem}
.msr-input:focus-visible,.msr-select:focus-visible,.msr-btn:focus-visible,.msr-switch:focus-visible{outline:2px solid var(--msr-accent-text);outline-offset:2px}
.msr-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:1rem}
.msr-btn{border:1px solid var(--msr-border-strong);border-radius:8px;padding:.4375rem .8125rem;font:inherit;font-size:.8125rem;font-weight:550;cursor:pointer;background:var(--msr-btn-bg);color:var(--msr-btn-text)}
.msr-btn:hover{background:var(--msr-hover);color:var(--msr-hover-text)}
.msr-btn:disabled{opacity:.55;cursor:default}
.msr-btn-primary{background:var(--msr-accent-bg);border-color:var(--msr-accent-border);color:var(--msr-accent-fg)}
.msr-btn-primary:hover{background:var(--msr-accent-hover);border-color:var(--msr-accent-hover-border);color:var(--msr-accent-hover-fg)}
.msr-btn-danger{background:var(--msr-danger-bg);border-color:var(--msr-danger-border);color:var(--msr-danger-fg)}
.msr-btn-danger:hover{background:var(--msr-danger-hover);border-color:var(--msr-danger-hover-border);color:var(--msr-danger-hover-fg)}
.msr-panel{padding:.875rem 1rem;border-radius:10px;border:1px solid var(--msr-border);background:var(--msr-surface);color:var(--msr-text);font-family:inherit;font-size:.8125rem;line-height:1.5}
.msr-section{margin-bottom:1.125rem;padding-bottom:.875rem;border-bottom:1px solid var(--msr-border)}
.msr-section:last-child{margin-bottom:0;padding-bottom:0;border-bottom:none}
.msr-section-title{margin:0 0 .5rem;font-size:.875rem;font-weight:650;color:var(--msr-text)}
.msr-row{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:.375rem 0}
.msr-chip-list{list-style:none;margin:.375rem 0;padding:0;display:flex;flex-direction:column;gap:4px}
.msr-chip-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:.3125rem .5rem;border-radius:6px;border:1px solid var(--msr-border);background:var(--msr-code-bg);color:var(--msr-code-text);font-size:.75rem}
.msr-table{width:100%;border-collapse:collapse;font-size:.75rem;margin-top:.5rem}
.msr-table th,.msr-table td{padding:.375rem .5rem;text-align:left;border-bottom:1px solid var(--msr-border);vertical-align:top;overflow-wrap:anywhere}
.msr-table th{color:var(--msr-dim);font-weight:600}
.msr-switch-row{display:flex;align-items:flex-start;gap:10px}
.msr-switch{position:relative;display:inline-flex;align-items:center;width:36px;height:20px;border-radius:999px;border:1px solid var(--msr-border-strong);background:var(--msr-btn-bg);cursor:pointer;flex-shrink:0;padding:0}
.msr-switch[aria-checked="true"]{background:var(--msr-accent-bg);border-color:var(--msr-accent-border)}
.msr-switch-thumb{display:block;width:14px;height:14px;border-radius:999px;background:var(--msr-btn-text);transform:translateX(2px);transition:transform .15s ease}
.msr-switch[aria-checked="true"] .msr-switch-thumb{background:var(--msr-accent-fg);transform:translateX(18px)}
.msr-seg{display:inline-flex;align-items:center;gap:4px;padding:3px;border-radius:999px;border:1px solid var(--msr-border-strong);background:var(--msr-code-bg)}
.msr-seg-btn{border:1px solid transparent;border-radius:999px;padding:.25rem .75rem;font:inherit;font-size:.75rem;font-weight:550;cursor:pointer;background:transparent;color:var(--msr-text)}
.msr-seg-btn:hover{background:var(--msr-hover);color:var(--msr-hover-text)}
.msr-seg-btn[aria-pressed="true"]{background:var(--msr-accent-bg);border-color:var(--msr-accent-border);color:var(--msr-accent-fg)}
.msr-details{margin-top:.875rem;border:1px solid var(--msr-border);border-radius:8px;padding:.5rem .75rem;background:var(--msr-surface)}
.msr-details-summary{cursor:pointer;font-size:.8125rem;font-weight:600;color:var(--msr-dim);user-select:none;list-style:none}
.msr-details-summary:hover{color:var(--msr-text)}
.msr-details[open] .msr-details-summary{margin-bottom:.75rem;color:var(--msr-text)}
.msr-settings-host .msr-panel{padding:0;border:none;border-radius:0;background:transparent;box-shadow:none;color:var(--msr-panel-text,var(--msr-text));font-family:inherit;font-size:.8125rem;line-height:1.5}
.msr-settings-host .msr-panel .msr-subtitle{margin:.25rem 0 0;font-size:.75rem;color:var(--msr-panel-dim,var(--msr-dim))}
.msr-settings-host .msr-panel .msr-section{margin:0 0 1.25rem;padding:0;border-bottom:none}
.msr-settings-host .msr-panel .msr-section:last-child{margin-bottom:0}
.msr-settings-host .msr-panel .msr-section-title{margin:0 0 .25rem;font-size:.875rem;font-weight:600;color:var(--msr-panel-text,var(--msr-text))}
.msr-settings-host .msr-panel .msr-row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:.5rem 0 0}
.msr-settings-host .msr-panel .msr-seg{display:inline-flex;align-items:center;gap:.5rem;padding:0;border:none;border-radius:0;background:transparent;flex-shrink:0}
.msr-settings-host .msr-panel .msr-seg-btn{border:1px solid transparent;border-radius:6px;padding:.3125rem .75rem;font:inherit;font-size:.75rem;font-weight:550;cursor:pointer;background:transparent;color:var(--msr-panel-text,var(--msr-text));transition:background-color .15s ease,border-color .15s ease,color .15s ease}
.msr-settings-host .msr-panel .msr-seg-btn:hover{background:var(--msr-panel-hover,var(--msr-hover));color:var(--msr-panel-hover-text,var(--msr-hover-text))}
.msr-settings-host .msr-panel .msr-seg-btn[aria-pressed="true"]{background:var(--msr-panel-seg-active-bg,var(--msr-badge-bg));border-color:var(--msr-panel-accent-border,var(--msr-accent-border));color:var(--msr-panel-seg-active-text,var(--msr-panel-accent-text))}
.msr-settings-host .msr-panel .msr-seg-btn:focus-visible,.msr-settings-host .msr-panel .msr-details-summary:focus-visible{outline:2px solid var(--msr-panel-accent-text,var(--msr-accent-text));outline-offset:2px}
.msr-settings-host .msr-panel .msr-chip-list{list-style:none;margin:.5rem 0;padding:0;display:flex;flex-direction:column;gap:2px}
.msr-settings-host .msr-panel .msr-chip-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:.375rem .5rem;border-radius:6px;border:none;background:transparent;color:var(--msr-panel-text,var(--msr-text));font-size:.75rem;transition:background-color .15s ease}
.msr-settings-host .msr-panel .msr-chip-item:hover{background:var(--msr-panel-hover,var(--msr-hover));color:var(--msr-panel-hover-text,var(--msr-hover-text))}
.msr-settings-host .msr-panel .msr-chip-item-empty{color:var(--msr-panel-dim,var(--msr-dim))}
.msr-settings-host .msr-panel .msr-chip-item-empty:hover{background:transparent;color:var(--msr-panel-dim,var(--msr-dim))}
.msr-settings-host .msr-panel .msr-input,.msr-settings-host .msr-panel .msr-select{border-radius:6px;padding:.375rem .625rem;border:1px solid var(--msr-panel-input-border,var(--msr-border));background:transparent;color:var(--msr-panel-text,var(--msr-text));font:inherit;font-size:.8125rem}
.msr-settings-host .msr-panel .msr-input{flex:1;min-width:0;width:auto}
.msr-settings-host .msr-panel .msr-select{width:auto;min-width:120px}
.msr-settings-host .msr-panel .msr-input:focus-visible,.msr-settings-host .msr-panel .msr-select:focus-visible{border-color:var(--msr-panel-accent-text,var(--msr-accent-text));outline:2px solid var(--msr-panel-accent-text,var(--msr-accent-text));outline-offset:1px}
.msr-settings-host .msr-panel .msr-btn{border:none;border-radius:6px;padding:.375rem .6875rem;font:inherit;font-size:.75rem;font-weight:550;cursor:pointer;background:var(--msr-panel-btn-bg,transparent);color:var(--msr-panel-btn-text,var(--msr-panel-text));flex-shrink:0;transition:background-color .15s ease,color .15s ease}
.msr-settings-host .msr-panel .msr-btn:hover{background:var(--msr-panel-hover,var(--msr-hover));color:var(--msr-panel-hover-text,var(--msr-hover-text))}
.msr-settings-host .msr-panel .msr-btn:disabled{opacity:.45;cursor:default}
.msr-settings-host .msr-panel .msr-btn:disabled:hover{background:var(--msr-panel-btn-bg,transparent);color:var(--msr-panel-btn-text,var(--msr-panel-text))}
.msr-settings-host .msr-panel .msr-btn-ghost{background:transparent;border:none;color:var(--msr-panel-dim,var(--msr-dim));padding:.25rem .5rem}
.msr-settings-host .msr-panel .msr-chip-item:hover .msr-btn-ghost,.msr-settings-host .msr-panel .msr-table tr:hover .msr-btn-ghost{color:var(--msr-panel-hover-dim)}
.msr-settings-host .msr-panel .msr-btn-ghost:hover{background:var(--msr-panel-hover);color:var(--msr-panel-hover-text)}
.msr-settings-host .msr-panel .msr-btn-primary{background:var(--msr-accent-bg);border:none;color:var(--msr-accent-fg)}
.msr-settings-host .msr-panel .msr-btn-primary:hover{background:var(--msr-accent-hover);color:var(--msr-accent-hover-fg)}
.msr-settings-host .msr-panel .msr-btn-danger{background:transparent;border:none;color:var(--msr-panel-bad,var(--msr-bad))}
.msr-settings-host .msr-panel .msr-btn-danger:hover{background:var(--msr-panel-hover);color:var(--msr-panel-hover-bad)}
.msr-settings-host .msr-panel .msr-switch{width:40px;height:20px;border:none;border-radius:9999px;background:var(--msr-panel-switch-off-bg,var(--msr-btn-bg));padding:0;transition:background-color .15s ease}
.msr-settings-host .msr-panel .msr-switch[aria-checked="true"]{background:var(--msr-panel-switch-on-bg);border:none}
.msr-settings-host .msr-panel .msr-switch-thumb{width:16px;height:16px;background:#ffffff;box-shadow:0 1px 2px rgba(0,0,0,.28);transform:translateX(2px)}
.msr-settings-host .msr-panel .msr-switch[aria-checked="true"] .msr-switch-thumb{background:#ffffff;transform:translateX(22px)}
.msr-settings-host .msr-panel .msr-callout{margin:.625rem 0 0;padding:.375rem 0 .375rem .75rem;border:none;border-left:2px solid var(--msr-panel-warn,var(--msr-warn));border-radius:0;background:transparent;color:var(--msr-panel-warn,var(--msr-warn));font-size:.75rem;line-height:1.5}
.msr-settings-host .msr-panel .msr-callout[data-msr-config-error="true"],.msr-settings-host .msr-panel .msr-callout[data-msr-rule-status="true"]{border-left-color:var(--msr-panel-bad,var(--msr-bad));color:var(--msr-panel-bad,var(--msr-bad))}
.msr-settings-host .msr-panel .msr-details{margin-top:1.5rem;padding:1rem 0 0;border:none;border-top:1px solid var(--msr-panel-divider,var(--msr-border));border-radius:0;background:transparent}
.msr-settings-host .msr-panel .msr-details-summary{cursor:pointer;font-size:.8125rem;font-weight:600;color:var(--msr-panel-dim,var(--msr-dim));user-select:none;list-style:none}
.msr-settings-host .msr-panel .msr-details-summary:hover,.msr-settings-host .msr-panel .msr-details[open] .msr-details-summary{color:var(--msr-panel-text,var(--msr-text))}
.msr-settings-host .msr-panel .msr-details[open] .msr-details-summary{margin-bottom:1rem}
.msr-settings-host .msr-panel .msr-table{margin-top:.5rem}
.msr-settings-host .msr-panel .msr-table th{color:var(--msr-panel-dim,var(--msr-dim));border-bottom:1px solid var(--msr-panel-divider,var(--msr-border))}
.msr-settings-host .msr-panel .msr-table td{color:var(--msr-panel-text,var(--msr-text));border-bottom:1px solid var(--msr-panel-divider,var(--msr-border))}
.msr-settings-host .msr-panel .msr-table tbody tr:hover{background:var(--msr-panel-hover)}
.msr-settings-host .msr-panel .msr-table tbody tr:hover td{color:var(--msr-panel-hover-text)}
.msr-settings-host .msr-panel .msr-input::placeholder{color:var(--msr-panel-dim);opacity:1}
.msr-settings-host .msr-panel .msr-select option{color:var(--msr-panel-text);background:var(--msr-panel-bg)}
`;

function el(doc, tag, opts = {}, children = []) {
  const node = doc.createElement(tag);
  if (opts.className) node.className = opts.className;
  if (opts.text !== undefined) node.textContent = String(opts.text);
  if (opts.type) node.setAttribute('type', opts.type);
  if (opts.attrs) {
    for (const [k, v] of Object.entries(opts.attrs)) {
      if (v !== undefined && v !== null) node.setAttribute(k, String(v));
    }
  }
  if (opts.value !== undefined) node.value = String(opts.value);
  if (opts.disabled !== undefined) node.disabled = Boolean(opts.disabled);
  if (opts.onClick) node.addEventListener('click', opts.onClick);
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child !== null && child !== undefined) node.appendChild(child);
  }
  return node;
}

function deriveRulePattern(request) {
  if (request.rulePattern) return request.rulePattern;
  if (Array.isArray(request.paths) && request.paths.length > 0 && request.paths[0]) {
    return request.paths[0];
  }
  const input = request.input || {};
  if (typeof input.command === 'string' && input.command.trim()) {
    return input.command.trim().split(/\s+/).slice(0, 2).join(' ');
  }
  if (typeof input.file_path === 'string') return input.file_path;
  if (typeof input.path === 'string') return input.path;
  return request.toolName || '*';
}

function formatInputPreview(request) {
  const input = request?.input;
  if (typeof input === 'string') return input;
  if (input && typeof input === 'object') {
    if (typeof input.command === 'string' && input.command.trim()) return input.command;
    if (typeof input.file_path === 'string') return input.file_path;
    if (typeof input.path === 'string') return input.path;
    try {
      return JSON.stringify(input, null, 2);
    } catch {
      return '(unserializable tool input)';
    }
  }
  return request?.summary || '(no parameters)';
}

function normalizeWorkZonesList(cfg) {
  const raw = Array.isArray(cfg?.workZones)
    ? cfg.workZones
    : (Array.isArray(cfg?.workDirs) ? cfg.workDirs : []);
  return raw
    .filter((entry) => typeof entry === 'string' && entry.trim())
    .map((entry) => entry.trim());
}

function normalizePathForCompare(rawPath) {
  const cleaned = String(rawPath || '').trim().replace(/\//g, '\\');
  if (/^[A-Za-z]:\\*$/.test(cleaned)) return `${cleaned.slice(0, 2).toUpperCase()}\\`;
  return cleaned.replace(/\\+$/, '').toLowerCase();
}

function syncSecurityPolicyGlobals(winObj, cfg) {
  if (!winObj || !cfg || typeof cfg !== 'object') return;
  const zones = normalizeWorkZonesList(cfg);
  winObj.__maestroSecurityWorkZones = [...zones];
  winObj.__maestroSecurityPolicyMeta = {
    dshRelaxWorkspaceSandbox: Boolean(cfg.dshRelaxWorkspaceSandbox),
    desktopPath: typeof cfg.desktopPath === 'string' ? cfg.desktopPath.trim() : '',
    protectedStoragePath: typeof cfg.protectedStoragePath === 'string' ? cfg.protectedStoragePath.trim() : '',
  };
}

/**
 * Create the Security Review UI controller managing:
 * 1) Enhanced permission confirmation modal queue (`showPermissionModal`)
 * 2) Boundary / Guardian / Rules / Audit settings panel (`attachSecuritySettingsPanel`, `openSecuritySettingsModal`)
 * 3) Group chat per-room moderator write toggle (`attachGroupChatModeratorToggle`)
 */
function createSecurityReviewUi(deps = {}) {
  const win = deps.window || (typeof window !== 'undefined' ? window : null);
  const doc = deps.document || (typeof document !== 'undefined' ? document : null);
  const securityApi = deps.securityApi || win?.maestro?.security || null;
  const processApi = deps.processApi || win?.maestro?.process || null;

  const state = {
    started: false,
    modal: null,
    queue: [],
    layerId: null,
    layerBridge: null,
    focusOrigin: null,
    themeObserver: null,
    themeRefreshPending: false,
    lastThemeSignature: null,
    lastPalette: null,
    unsubscribers: [],
    reconfirmSeq: 0,
    activeReconfirmation: null,
    activeInstance: null,
  };

  function ensureStyles() {
    if (!doc || !doc.head) return;
    if (!doc.getElementById(STYLE_ID)) {
      const style = doc.createElement('style');
      style.id = STYLE_ID;
      style.textContent = STYLE_TEXT;
      doc.head.appendChild(style);
    }
    refreshTheme();
    installThemeSync();
  }

  function refreshTheme(options = {}) {
    if (!doc || !doc.head) return null;
    installThemeSync();
    const { mode, colors } = readThemeColors(win, doc);
    const themeSignature = JSON.stringify([mode, colors]);
    let themeStyle = doc.getElementById(THEME_STYLE_ID);
    if (!options.force && themeStyle && state.lastThemeSignature === themeSignature && state.lastPalette) {
      return state.lastPalette;
    }
    const palette = buildThemePalette(colors, mode);
    if (!themeStyle) {
      themeStyle = doc.createElement('style');
      themeStyle.id = THEME_STYLE_ID;
      doc.head.appendChild(themeStyle);
    }
    themeStyle.textContent = `:root{${paletteToCssVars(palette)}}`;
    state.lastThemeSignature = themeSignature;
    state.lastPalette = palette;
    return palette;
  }

  function scheduleThemeRefresh() {
    if (state.themeRefreshPending) return;
    state.themeRefreshPending = true;
    const flush = () => {
      state.themeRefreshPending = false;
      if (!state.themeObserver && !state.modal && !doc?.getElementById?.(THEME_STYLE_ID)) return;
      refreshTheme();
    };
    const raf = deps.requestAnimationFrame || win?.requestAnimationFrame;
    if (typeof raf === 'function') {
      raf(flush);
      return;
    }
    const timer = deps.setTimeout || win?.setTimeout || setTimeout;
    timer(flush, 0);
  }

  function installThemeSync() {
    if (!doc || !doc.documentElement || state.themeObserver) return;
    const Obs = deps.MutationObserver || win?.MutationObserver || globalThis.MutationObserver;
    if (typeof Obs !== 'function') return;
    state.themeObserver = new Obs(() => scheduleThemeRefresh());
    state.themeObserver.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-theme-mode'],
    });
  }

  function currentLayerBridge() {
    return deps.layerStack || win?.__maestroLayerStack || null;
  }

  function unregisterLayer() {
    if (state.layerBridge && state.layerId) {
      try {
        state.layerBridge.unregisterLayer(state.layerId);
      } catch {
        // Ignore stale bridge failures
      }
    }
    state.layerId = null;
    state.layerBridge = null;
  }

  function registerLayer(priority, ariaLabel, onEscape) {
    unregisterLayer();
    const bridge = currentLayerBridge();
    if (!bridge || typeof bridge.registerLayer !== 'function') return;
    try {
      state.layerId = bridge.registerLayer({
        type: 'modal',
        priority,
        blocksLowerLayers: true,
        capturesFocus: true,
        blocksAppShortcuts: true,
        focusTrap: 'strict',
        ariaLabel,
        focusOrigin: state.focusOrigin,
        onEscape,
      });
      state.layerBridge = bridge;
    } catch {
      state.layerId = null;
    }
  }

  function restoreFocus() {
    const target = state.focusOrigin;
    state.focusOrigin = null;
    if (target && target.isConnected && typeof target.focus === 'function') {
      try {
        target.focus();
      } catch {
        // Ignore focus error
      }
    }
  }

  function closeCurrentModal() {
    const closing = state.modal;
    state.modal = null;
    if (closing && typeof closing.onDismiss === 'function') {
      const dismiss = closing.onDismiss;
      closing.onDismiss = null;
      try {
        dismiss();
      } catch {
        // Ignore dismiss failures
      }
    }
    if (closing && closing.overlay && closing.overlay.parentNode) {
      closing.overlay.parentNode.removeChild(closing.overlay);
    }
    unregisterLayer();
    restoreFocus();
  }

  function openModalShell(opts, buildBodyFn) {
    if (!doc || !doc.body) return null;
    ensureStyles();
    closeCurrentModal();

    state.focusOrigin = doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : null;
    const overlay = el(doc, 'div', { className: 'msr-overlay' });
    const dialog = el(doc, 'div', {
      className: `msr-modal${opts.wide ? ' msr-modal-wide' : ''}`,
      attrs: {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': opts.ariaLabel || '安全确认',
      },
    });
    buildBodyFn(dialog);
    overlay.appendChild(dialog);
    doc.body.appendChild(overlay);

    const onEscape = () => {
      if (typeof opts.onEscape === 'function') {
        opts.onEscape();
      } else {
        closeCurrentModal();
      }
    };

    state.modal = {
      overlay,
      dialog,
      priority: opts.priority || LAYER_PRIORITIES.SECURITY_SETTINGS,
      ariaLabel: opts.ariaLabel || '安全确认',
      kind: opts.kind || 'generic',
      reconfirmToken: opts.reconfirmToken ?? null,
      reconfirmTarget: opts.reconfirmTarget || null,
      onDismiss: typeof opts.onDismiss === 'function' ? opts.onDismiss : null,
      onEscape,
    };

    registerLayer(state.modal.priority, state.modal.ariaLabel, onEscape);
    return { overlay, dialog };
  }

  function respondToRequest(request, response) {
    const responder = request.respond || (processApi?.respondPermission
      ? (reqId, payload) => processApi.respondPermission(reqId, payload)
      : null);
    if (typeof responder === 'function') {
      responder(request.requestId, response);
    }
    state.queue = state.queue.filter((item) => item.requestId !== request.requestId);
    closeCurrentModal();
    if (state.queue.length > 0) {
      renderPermissionDialog(state.queue[0]);
    }
  }

  function renderPermissionDialog(request) {
    const agentLabel = request.agentName || request.agentId || 'Agent';
    const paths = Array.isArray(request.paths) && request.paths.length > 0
      ? request.paths.join('\n')
      : '';
    const reasonText = request.guardianReason || request.reason || request.summary || '';

    openModalShell({
      priority: LAYER_PRIORITIES.PERMISSION_PROMPT,
      ariaLabel: '高危操作确认',
      onEscape: () => respondToRequest(request, { behavior: 'deny', message: 'Denied by user (Escape).' }),
    }, (dialog) => {
      const header = el(doc, 'div', { className: 'msr-header' }, [
        el(doc, 'div', {}, [
          el(doc, 'h2', { className: 'msr-title', text: '高危操作确认' }),
          el(doc, 'p', {
            className: 'msr-subtitle',
            text: `${agentLabel} 请求执行 ${request.toolName || '高危操作'}`,
          }),
        ]),
      ]);

      const gridItems = [];
      if (paths) {
        gridItems.push(
          el(doc, 'div', { className: 'msr-grid-label', text: '目标路径' }),
          el(doc, 'div', { className: 'msr-grid-val', text: paths }),
        );
      }
      gridItems.push(
        el(doc, 'div', { className: 'msr-grid-label', text: '操作内容' }),
        el(doc, 'div', { className: 'msr-grid-val' }, [
          el(doc, 'pre', { className: 'msr-code', text: formatInputPreview(request) }),
        ]),
      );
      const grid = el(doc, 'div', { className: 'msr-grid' }, gridItems);

      const reasonBox = reasonText
        ? el(doc, 'div', { className: 'msr-callout' }, [
            el(doc, 'strong', { text: '风险原因：' }),
            el(doc, 'span', { text: reasonText }),
          ])
        : null;

      const denyBtn = el(doc, 'button', {
        className: 'msr-btn msr-btn-danger',
        type: 'button',
        text: '拒绝',
        attrs: { 'data-msr-action': 'deny' },
        onClick: () => respondToRequest(request, { behavior: 'deny', message: 'Denied by user.' }),
      });

      const allowOnceBtn = el(doc, 'button', {
        className: 'msr-btn',
        type: 'button',
        text: '本次允许',
        attrs: { 'data-msr-action': 'allow-once' },
        onClick: () => respondToRequest(request, { behavior: 'allow' }),
      });

      const canAllowSession = request.canAllowSession !== false;
      const allowSessionBtn = canAllowSession
        ? el(doc, 'button', {
            className: 'msr-btn msr-btn-primary',
            type: 'button',
            text: '本会话放行同类操作',
            attrs: { 'data-msr-action': 'allow-session' },
            onClick: () => respondToRequest(request, {
              behavior: 'allow',
              addRule: true,
              rulePattern: deriveRulePattern(request),
              scope: 'session',
            }),
          })
        : null;

      dialog.appendChild(header);
      dialog.appendChild(grid);
      if (reasonBox) dialog.appendChild(reasonBox);
      dialog.appendChild(el(doc, 'div', { className: 'msr-actions' }, [
        denyBtn,
        allowOnceBtn,
        ...(allowSessionBtn ? [allowSessionBtn] : []),
      ]));

      setTimeout(() => denyBtn.focus(), 0);
    });
  }

  function showPermissionModal(request, respondFn) {
    if (!request || !request.requestId) return;
    const queued = { ...request, ...(respondFn ? { respond: respondFn } : {}) };
    if (!state.queue.some((item) => item.requestId === queued.requestId)) {
      state.queue.push(queued);
    }
    if (!state.modal) {
      renderPermissionDialog(state.queue[0]);
    }
  }

  function isValidLaunchString(value) {
    return typeof value === 'string' &&
      value.length > 0 &&
      value.length <= 512 &&
      value.trim() === value &&
      !/[\x00-\x1f\x7f]/.test(value);
  }

  function isValidAgentSessionId(value) {
    return value === null || (typeof value === 'string' && /^[\w][\w.:-]{0,255}$/.test(value));
  }

  function hasValidInstanceAttribution(target) {
    if (!target || typeof target !== 'object' || Array.isArray(target)) return false;
    if (!Object.hasOwn(target, 'maestroSessionId') || !isValidLaunchString(target.maestroSessionId)) {
      return false;
    }
    if (!Object.hasOwn(target, 'agentSessionId') || !isValidAgentSessionId(target.agentSessionId)) {
      return false;
    }
    if (!Object.hasOwn(target, 'effectiveModelId') ||
      (target.effectiveModelId !== null && !isValidLaunchString(target.effectiveModelId))) {
      return false;
    }
    return true;
  }

  function snapshotReconfirmationTarget(target) {
    return Object.freeze({
      agentId: target.agentId,
      mode: target.mode,
      workDir: target.workDir,
      contextKind: target.contextKind,
      noticeVersion: target.noticeVersion,
      maestroSessionId: target.maestroSessionId,
      agentSessionId: target.agentSessionId,
      effectiveModelId: target.effectiveModelId,
    });
  }

  function isSameReconfirmationTarget(a, b) {
    if (!a || !b) return false;
    return a.agentId === b.agentId &&
      a.mode === b.mode &&
      a.workDir === b.workDir &&
      a.contextKind === b.contextKind &&
      a.noticeVersion === b.noticeVersion &&
      a.maestroSessionId === b.maestroSessionId &&
      a.agentSessionId === b.agentSessionId &&
      a.effectiveModelId === b.effectiveModelId;
  }

  function matchesActiveInstance(target, active) {
    if (!active) return true;
    if (Object.hasOwn(active, 'agentId') && active.agentId !== undefined && active.agentId !== target.agentId) return false;
    if (Object.hasOwn(active, 'maestroSessionId') && active.maestroSessionId !== undefined && active.maestroSessionId !== target.maestroSessionId) return false;
    if (Object.hasOwn(active, 'agentSessionId') && active.agentSessionId !== undefined && active.agentSessionId !== target.agentSessionId) return false;
    if (Object.hasOwn(active, 'effectiveModelId') && active.effectiveModelId !== undefined && active.effectiveModelId !== target.effectiveModelId) return false;
    return true;
  }

  function formatNullableInstanceValue(value, nullLabel) {
    return value === null ? nullLabel : String(value);
  }

  function cancelPendingReconfirmation() {
    const active = state.activeReconfirmation;
    if (active && typeof active.cancel === 'function') {
      active.cancel();
    }
  }

  function setActiveInstance(instanceContext) {
    if (instanceContext === null || instanceContext === undefined) {
      state.activeInstance = null;
      cancelPendingReconfirmation();
      return null;
    }
    if (typeof instanceContext !== 'object' || Array.isArray(instanceContext)) {
      throw new TypeError('setActiveInstance expects a plain object or null');
    }
    const next = Object.freeze({
      ...(Object.hasOwn(instanceContext, 'agentId') ? { agentId: instanceContext.agentId } : {}),
      ...(Object.hasOwn(instanceContext, 'maestroSessionId') ? { maestroSessionId: instanceContext.maestroSessionId } : {}),
      ...(Object.hasOwn(instanceContext, 'agentSessionId') ? { agentSessionId: instanceContext.agentSessionId } : {}),
      ...(Object.hasOwn(instanceContext, 'effectiveModelId') ? { effectiveModelId: instanceContext.effectiveModelId } : {}),
    });
    state.activeInstance = next;
    if (state.activeReconfirmation && !matchesActiveInstance(state.activeReconfirmation.target, next)) {
      cancelPendingReconfirmation();
    }
    return next;
  }

  function showProviderSandboxConfirmModal() {
    return Promise.resolve(true);
  }

  async function requestProviderSandboxReconfirmation() {
    return null;
  }

  function syncDefaultPermissionModeGlobal(mode, broadcast = false) {
    const normalized = mode === 'full' ? 'full' : 'standard';
    if (win) {
      win.__maestroDefaultPermissionMode = normalized;
      if (broadcast && typeof win.dispatchEvent === 'function') {
        try {
          const Evt = win.CustomEvent || globalThis.CustomEvent;
          if (typeof Evt === 'function') {
            win.dispatchEvent(new Evt('maestro:default-permission-mode-changed', { detail: { mode: normalized, source: 'user' } }));
          }
        } catch {
          // Ignore environments without CustomEvent
        }
      }
    }
    return normalized;
  }

  function renderSettingsPanel(rootContainer) {
    if (!doc || !rootContainer) return null;
    ensureStyles();
    rootContainer.textContent = '';

    const initialDefaultMode = win?.__maestroDefaultPermissionMode === 'full' ? 'full' : 'standard';
    const cachedZones = Array.isArray(win?.__maestroSecurityWorkZones) ? [...win.__maestroSecurityWorkZones] : [];
    const cachedMeta = win?.__maestroSecurityPolicyMeta || {};
    const localState = {
      config: {
        defaultPermissionMode: initialDefaultMode,
        workZones: cachedZones,
        highRiskConfirmEnabled: true,
        autoReviewEnabled: true,
        guardianEnabled: true,
        dshRelaxWorkspaceSandbox: Boolean(cachedMeta.dshRelaxWorkspaceSandbox),
        desktopPath: typeof cachedMeta.desktopPath === 'string' ? cachedMeta.desktopPath : '',
        protectedStoragePath: typeof cachedMeta.protectedStoragePath === 'string' ? cachedMeta.protectedStoragePath : '',
      },
      configStatusText: '',
      rules: [],
      ruleStatusText: '',
      audit: { items: [], total: 0, page: 1, pageSize: 10 },
      auditFilter: { decision: 'all', query: '' },
      auditLoaded: false,
      auditLoading: false,
      advancedOpen: false,
    };

    const panel = el(doc, 'div', {
      className: 'msr-panel',
      attrs: { 'data-msr-settings-panel': 'true' },
    });
    rootContainer.appendChild(panel);

    panel.appendChild(el(doc, 'div', { className: 'msr-section' }, [
      el(doc, 'h3', { className: 'msr-section-title', text: '安全与自动审核' }),
      el(doc, 'p', {
        className: 'msr-subtitle',
        text: '开箱即用，正常工作区读写与常用命令自动静默放行，仅高危操作轻量确认。',
      }),
    ]));

    const basicHost = el(doc, 'div', { attrs: { 'data-msr-basic-host': 'true' } });
    panel.appendChild(basicHost);

    const summaryEl = el(doc, 'summary', {
      className: 'msr-details-summary',
      text: '高级（规则与记录 · 0 条规则 / 展开查看记录）',
    });
    const rulesSectionEl = el(doc, 'div', { className: 'msr-section', attrs: { 'data-msr-rules-host': 'true' } });

    const auditCountHeading = el(doc, 'h4', { className: 'msr-section-title', text: '安全记录 (共 0 条)' });
    const filterSelect = el(doc, 'select', {
      className: 'msr-select',
      attrs: { 'aria-label': '按决策筛选记录' },
    }, [
      el(doc, 'option', { value: 'all', text: '全部记录' }),
      el(doc, 'option', { value: 'allow', text: '已放行' }),
      el(doc, 'option', { value: 'ask', text: '曾确认' }),
      el(doc, 'option', { value: 'deny', text: '已拒绝' }),
    ]);
    filterSelect.value = localState.auditFilter.decision;
    filterSelect.addEventListener('change', () => {
      localState.auditFilter.decision = filterSelect.value;
      localState.audit.page = 1;
      void refreshAudit();
    });
    const clearAuditBtn = el(doc, 'button', {
      className: 'msr-btn msr-btn-danger',
      type: 'button',
      text: '清空记录',
      attrs: { 'data-msr-action': 'clear-audit' },
      onClick: async () => {
        const clearer = securityApi?.clearAuditLog || securityApi?.clearAuditLogs;
        if (typeof clearer === 'function') {
          await clearer();
        }
        await refreshAudit();
      },
    });
    const auditTbody = el(doc, 'tbody', {});
    const auditPaginationEl = el(doc, 'div', { className: 'msr-actions' });
    const auditSectionEl = el(doc, 'div', { className: 'msr-section', attrs: { 'data-msr-audit-host': 'true' } }, [
      el(doc, 'div', { className: 'msr-row' }, [auditCountHeading, filterSelect, clearAuditBtn]),
      el(doc, 'table', { className: 'msr-table' }, [
        el(doc, 'thead', {}, [
          el(doc, 'tr', {}, [
            el(doc, 'th', { text: '时间' }),
            el(doc, 'th', { text: '来源 / 工具' }),
            el(doc, 'th', { text: '决策' }),
            el(doc, 'th', { text: '说明' }),
          ]),
        ]),
        auditTbody,
      ]),
      auditPaginationEl,
    ]);

    const advancedDetails = el(doc, 'details', {
      className: 'msr-details',
      attrs: { 'data-msr-advanced': 'true' },
    }, [summaryEl, rulesSectionEl, auditSectionEl]);
    panel.appendChild(advancedDetails);

    function syncDetailsOpenState(nextOpen) {
      localState.advancedOpen = Boolean(nextOpen);
      if (localState.advancedOpen && !localState.auditLoaded && !localState.auditLoading) {
        void refreshAudit();
      }
    }

    summaryEl.addEventListener('click', () => {
      if (typeof advancedDetails.open === 'boolean') return;
      const next = !localState.advancedOpen;
      if (next) {
        advancedDetails.setAttribute('open', 'true');
      } else if (typeof advancedDetails.removeAttribute === 'function') {
        advancedDetails.removeAttribute('open');
      } else {
        advancedDetails.attributes?.delete?.('open');
      }
      syncDetailsOpenState(next);
    });

    advancedDetails.addEventListener('toggle', () => {
      if (typeof advancedDetails.open === 'boolean') {
        syncDetailsOpenState(advancedDetails.open);
      }
    });

    function buildSwitchButton(checked, ariaLabel, dataAction, onToggle) {
      const button=el(doc, 'button', {
        className: 'msr-switch',
        type: 'button',
        attrs: {
          role: 'switch',
          'aria-checked': checked ? 'true' : 'false',
          'aria-label': ariaLabel,
          ...(dataAction ? { 'data-msr-action': dataAction } : {}),
        },
        onClick: () => onToggle(button.getAttribute("aria-checked")!=="true"),
      }, [el(doc, 'span', { className: 'msr-switch-thumb' })]);
      return button;
    }

    function updateSummaryText() {
      const auditLabel = localState.auditLoaded
        ? `${localState.audit.total || 0} 条记录`
        : (localState.auditLoading ? '记录加载中...' : '展开查看记录');
      summaryEl.textContent = `高级（规则与记录 · ${localState.rules.length} 条规则 / ${auditLabel}）`;
    }

    let lastZones,lastStorage,warningShell,confirmedRelaxed=Boolean(localState.config.dshRelaxWorkspaceSandbox);
    let saveTail=Promise.resolve(), editRevision=0;
    const pendingEdits=[];
    function saveConfigPatch(patch,options={}){
      ++editRevision;
      pendingEdits.push(patch);
      renderBasicSection();
      const attempt=saveTail.then(()=>persistConfigPatch(patch,options));
      const result=attempt.finally(()=>{
        pendingEdits.splice(pendingEdits.indexOf(patch),1);
        confirmedRelaxed=Boolean(localState.config.dshRelaxWorkspaceSandbox);
        renderBasicSection();
      });
      saveTail=result.catch(()=>{});
      return result;
    }
    async function persistConfigPatch(patch, options = {}) {
      const broadcastMode = Boolean(options.broadcastMode) && Boolean(patch.defaultPermissionMode);
      const prevConfig = {
        ...localState.config,
        workZones: [...(Array.isArray(localState.config.workZones) ? localState.config.workZones : [])],
      };
      localState.configStatusText = '';
      localState.config = { ...localState.config, ...patch };
      const saver = securityApi?.savePolicy || securityApi?.updateConfig;
      if (typeof saver === 'function') {
        try {
          const updated = await saver(patch);
          if (updated && updated.ok === false) {
            throw new Error(updated.error || updated.message || '保存安全配置失败');
          }
          if (updated && typeof updated === 'object') {
            localState.config = {
              ...localState.config,
              ...updated,
              workZones: Array.isArray(updated.workZones)
                ? updated.workZones
                : (Array.isArray(updated.workDirs) ? updated.workDirs : localState.config.workZones),
              dshRelaxWorkspaceSandbox: typeof updated.dshRelaxWorkspaceSandbox === 'boolean'
                ? updated.dshRelaxWorkspaceSandbox
                : localState.config.dshRelaxWorkspaceSandbox,
              desktopPath: typeof updated.desktopPath === 'string'
                ? updated.desktopPath.trim()
                : localState.config.desktopPath,
              protectedStoragePath: typeof updated.protectedStoragePath === 'string'
                ? updated.protectedStoragePath.trim()
                : localState.config.protectedStoragePath,
            };
          }
        } catch (err) {
          localState.config = prevConfig;
          localState.configStatusText = err instanceof Error && err.message
            ? err.message
            : (typeof err === 'string' && err ? err : '保存安全配置失败');
          syncSecurityPolicyGlobals(win, localState.config);
          renderBasicSection();
          return false;
        }
      }
      syncSecurityPolicyGlobals(win, localState.config);
      if (broadcastMode) {
        syncDefaultPermissionModeGlobal(localState.config.defaultPermissionMode, true);
      }
      renderBasicSection();
      return true;
    }

    function renderBasicSection() {
      const config=Object.assign({},localState.config,...pendingEdits);

      const defaultMode = config.defaultPermissionMode === 'full' ? 'full' : 'standard';
      const workZones = Array.isArray(config.workZones) ? config.workZones : [];
      const highRiskEnabled = typeof config.highRiskConfirmEnabled === 'boolean'
        ? config.highRiskConfirmEnabled
        : (typeof config.autoReviewEnabled === 'boolean'
          ? config.autoReviewEnabled
          : Boolean(config.guardianEnabled ?? true));
      const dshRelaxed = Boolean(config.dshRelaxWorkspaceSandbox);
      const desktopPath = typeof config.desktopPath === 'string' ? config.desktopPath.trim() : '';
      const protectedStoragePath = typeof config.protectedStoragePath === 'string'
        ? config.protectedStoragePath.trim()
        : '';
      const desktopAlreadyAdded = Boolean(desktopPath) &&
        workZones.some((entry) => normalizePathForCompare(entry) === normalizePathForCompare(desktopPath));

      const storageNote = protectedStoragePath
        ? `Maestro 存储目录（${protectedStoragePath}）`
        : 'Maestro 存储目录';
      if (!basicHost.querySelector(".msr-seg")) {
      const modeGroup = el(doc, 'div', {
        className: 'msr-seg msr-slide',
        attrs: { role: 'group', 'aria-label': '默认访问模式' },
      }, [
        el(doc, 'button', {
          className: 'msr-seg-btn',
          type: 'button',
          text: '自动审核',
          attrs: {
            'aria-pressed': defaultMode === 'standard' ? 'true' : 'false',
            'data-msr-default-mode': 'standard',
          },
          onClick: () => { void saveConfigPatch({ defaultPermissionMode: 'standard' }, { broadcastMode: true }); },
        }),
        el(doc, 'button', {
          className: 'msr-seg-btn',
          type: 'button',
          text: '完全访问',
          attrs: {
            'aria-pressed': defaultMode === 'full' ? 'true' : 'false',
            'data-msr-default-mode': 'full',
          },
          onClick: () => { void saveConfigPatch({ defaultPermissionMode: 'full' }, { broadcastMode: true }); },
        }),
      ]);

      basicHost.appendChild(el(doc, 'div', {
        className: 'msr-section',
        attrs: { 'data-msr-setting': 'default-permission-mode' },
      }, [
        el(doc, 'div', { className: 'msr-row' }, [
          el(doc, 'div', {}, [
            el(doc, 'div', { className: 'msr-section-title', text: '默认访问模式' }),
            el(doc, 'div', {
              className: 'msr-subtitle',
              text: '新会话与新群聊默认使用的访问模式；也可在输入框随时切换。',
            }),
          ]),
          modeGroup,
        ]),
      ]));

      }
      const zoneKey=JSON.stringify([workZones,desktopPath,protectedStoragePath,localState.configStatusText]);
      if(zoneKey!==lastZones){
      const zoneInput = el(doc, 'input', {
        className: 'msr-input',
        type: 'text',
        attrs: {
          placeholder: '添加全局自动审核可写目录（如 D:\\ 或项目文件夹）...',
          'aria-label': '新增自动审核工作区目录',
          'data-msr-input': 'work-zone',
        },
      });
      async function addZonePath(rawPath) {
        const val = typeof rawPath === 'string' ? rawPath.trim() : '';
        if (!val) return false;
        const valKey = normalizePathForCompare(val);
        if (workZones.some((entry) => normalizePathForCompare(entry) === valKey)) return false;
        return saveConfigPatch({ workZones: [...workZones, val] });
      }
      const addZoneBtn = el(doc, 'button', {
        className: 'msr-btn',
        type: 'button',
        text: '添加',
        attrs: { 'data-msr-action': 'add-work-zone' },
        onClick: async () => {
          const submitted=zoneInput.value;
          const ok=await addZonePath(submitted);
          const input=basicHost.querySelector("[data-msr-input=work-zone]");
          if(ok && input?.value===submitted) input.value="";
        },
      });
      const browseZoneBtn = el(doc, 'button', {
        className: 'msr-btn',
        type: 'button',
        text: '选择文件夹',
        attrs: { 'data-msr-action': 'browse-work-zone' },
        onClick: async () => {
          const picker = deps.dialogApi?.selectFolder || win?.maestro?.dialog?.selectFolder;
          if (typeof picker !== 'function') return;
          const picked = await picker();
          if (typeof picked === 'string' && picked.trim()) {
            await addZonePath(picked);
          }
        },
      });
      const addDesktopBtn = desktopPath
        ? el(doc, 'button', {
            className: 'msr-btn',
            type: 'button',
            text: desktopAlreadyAdded ? '桌面已添加' : '添加桌面',
            disabled: desktopAlreadyAdded,
            attrs: {
              'data-msr-action': 'add-desktop-zone',
              title: desktopPath,
            },
            onClick: async () => {
              if (!desktopPath || desktopAlreadyAdded) return;
              await addZonePath(desktopPath);
            },
          })
        : null;
      const zoneList = el(doc, 'ul', { className: 'msr-chip-list' },
        workZones.length > 0
          ? workZones.map((entry) => el(doc, 'li', { className: 'msr-chip-item' }, [
              el(doc, 'span', { text: entry }),
              el(doc, 'button', {
                className: 'msr-btn msr-btn-ghost',
                type: 'button',
                text: '移除',
                attrs: { 'data-msr-action': 'remove-work-zone' },
                onClick: () => saveConfigPatch({ workZones: workZones.filter((x) => x !== entry) }),
              }),
            ]))
          : [el(doc, 'li', { className: 'msr-chip-item msr-chip-item-empty', text: '暂未添加全局扩展目录（当前仅在各自工作区与群聊目录内直接修改）' })],
      );

      const zoneSection=el(doc, 'div', {
        className: 'msr-section',
        attrs: { 'data-msr-setting': 'work-zones' },
      }, [
        el(doc, 'h3', { className: 'msr-section-title', text: '自动审核工作区范围' }),
        el(doc, 'p', {
          className: 'msr-subtitle',
          text: `智能体各自工作区（当前会话与群聊目录已自动纳入，无需手动添加）仅用于保存对话、历史与 Playbook；下方目录在自动审核模式下全局可读写。系统目录、凭据目录及${storageNote}受硬红线保护，启动沙箱时会自动隔离排除；系统盘根 C:\\ 不允许添加。`,
        }),
        ...(localState.configStatusText
          ? [el(doc, 'div', {
              className: 'msr-callout',
              attrs: { role: 'alert', 'data-msr-config-error': 'true' },
              text: localState.configStatusText,
            })]
          : []),
        zoneList,
        el(doc, 'div', { className: 'msr-row' }, [
          zoneInput,
          addZoneBtn,
          browseZoneBtn,
          ...(addDesktopBtn ? [addDesktopBtn] : []),
        ]),
      ]);
        const old=basicHost.querySelector("[data-msr-setting=work-zones]");
        if(old){const previous=old.querySelector("input");const focus=doc.activeElement===previous;zoneInput.value=previous.value;old.replaceWith(zoneSection);if(focus)zoneInput.focus({preventScroll:true});}else basicHost.appendChild(zoneSection);lastZones=zoneKey;
      }
      if(!warningShell){
        warningShell=el(doc,"div",{className:"msr-warning-reveal"},[el(doc,"div",{},[el(doc, 'div', {
            className: 'msr-callout',
            attrs: {
              'data-msr-dsh-relax-warning': 'true',
              role: 'alert',
            },
          }, [
            el(doc, 'strong', { text: '风险提示：已开启放宽沙箱模式（danger-full-access）' }),
            el(doc, 'div', {
              text: `Windows 下 DeepSeek Harness / DSH GPT 当前未启用操作系统级文件系统与终端沙箱隔离；系统目录、凭据目录与 ${storageNote} 仅依靠提示词与 Maestro 规则约束，无 OS 级沙箱兜底，建议仅在需要跨工作区修改时临时开启。`,
            }),
          ])])]);
      basicHost.appendChild(el(doc, 'div', {
        className: 'msr-section',
        attrs: { 'data-msr-setting': 'high-risk-confirm' },
      }, [
        el(doc, 'div', { className: 'msr-row' }, [
          el(doc, 'div', {}, [
            el(doc, 'div', { className: 'msr-section-title', text: '高危操作确认' }),
            el(doc, 'div', {
              className: 'msr-subtitle',
              text: '默认开启，仅保护系统目录破坏、危险批量删除与敏感凭据外泄。',
            }),
          ]),
          buildSwitchButton(
            highRiskEnabled,
            '高危操作确认',
            'toggle-high-risk',
            (next) => saveConfigPatch({
              highRiskConfirmEnabled: next,
              autoReviewEnabled: next,
              guardianEnabled: next,
            }),
          ),
        ]),
      ]));

      basicHost.appendChild(el(doc, 'div', {
        className: 'msr-section',
        attrs: { 'data-msr-option': 'dsh-relax-sandbox' },
      }, [
        el(doc, 'div', { className: 'msr-row' }, [
          el(doc, 'div', {}, [
            el(doc, 'div', { className: 'msr-section-title', text: '允许 DeepSeek Harness / DSH GPT 在自动审核下跨工作区修改（放宽 Windows 沙箱）' }),
            el(doc, 'div', {
              className: 'msr-subtitle',
              text: 'Windows 下 DSH 的 workspace-write 沙箱不支持同时附加额外目录与执行终端命令；默认关闭以保持沙箱保护，开启后 Windows DSH 将切换为放宽沙箱模式（danger-full-access）并可跨工作区读写上述自动审核目录。',
            }),
          ]),
          buildSwitchButton(
            dshRelaxed,
            '允许 DeepSeek Harness / DSH GPT 在自动审核下跨工作区修改（放宽 Windows 沙箱）',
            'toggle-dsh-relax-sandbox',
            (next) => saveConfigPatch({ dshRelaxWorkspaceSandbox: next }),
          ),
        ]),
        warningShell,
      ]));
      }
      for(const button of basicHost.querySelectorAll("[data-msr-default-mode]"))button.setAttribute("aria-pressed",String(button.dataset.msrDefaultMode===defaultMode));
      basicHost.querySelector("[data-msr-action=toggle-high-risk]").setAttribute("aria-checked",String(highRiskEnabled));
      basicHost.querySelector("[data-msr-action=toggle-dsh-relax-sandbox]").setAttribute("aria-checked",String(dshRelaxed));
      const showWarning=dshRelaxed || Boolean(confirmedRelaxed);
      warningShell.dataset.visible=String(showWarning);warningShell.inert=!showWarning;warningShell.setAttribute("aria-hidden",String(!showWarning));
      warningShell.querySelector(".msr-callout").dataset.msrDshRelaxWarning=String(showWarning);
      if(lastStorage!==storageNote){warningShell.querySelector(".msr-callout > div").textContent=`Windows 下 DeepSeek Harness / DSH GPT 当前未启用操作系统级文件系统与终端沙箱隔离；系统目录、凭据目录与 ${storageNote} 仅依靠提示词与 Maestro 规则约束，无 OS 级沙箱兜底，建议仅在需要跨工作区修改时临时开启。`;lastStorage=storageNote;}
    }

    function renderRulesSection() {
      rulesSectionEl.textContent = '';
      const rulesRows = localState.rules.length > 0
        ? localState.rules.map((rule) => {
            const isDefaultReadOnly = rule.scope === 'default' || rule.readOnly === true;
            const scopeLabel = isDefaultReadOnly
              ? '默认 · 只读'
              : (rule.scope === 'session' ? '当前会话' : '持久');
            return el(doc, 'tr', {}, [
              el(doc, 'td', { text: rule.pattern || rule.rulePattern || '*' }),
              el(doc, 'td', { text: rule.action || rule.decision || 'allow' }),
              el(doc, 'td', { text: scopeLabel }),
              el(doc, 'td', {}, [
                isDefaultReadOnly
                  ? el(doc, 'span', { className: 'msr-subtitle', text: '系统只读' })
                  : el(doc, 'button', {
                      className: 'msr-btn msr-btn-ghost',
                      type: 'button',
                      text: '删除',
                      attrs: { 'data-msr-action': 'remove-rule' },
                      onClick: async () => {
                        if (typeof securityApi?.removeRule === 'function') {
                          const res = await securityApi.removeRule(rule.id);
                          const removedOk = res === true || res?.removed === true;
                          if (!removedOk) {
                            localState.ruleStatusText = '未能删除该规则（可能为只读默认规则或已失效）';
                            renderRulesSection();
                            return;
                          }
                        }
                        localState.ruleStatusText = '';
                        await refreshData({ includeAudit: localState.advancedOpen });
                      },
                    }),
              ]),
            ]);
          })
        : [el(doc, 'tr', {}, [el(doc, 'td', { text: '暂无已保存规则', attrs: { colspan: '4' } })])];

      rulesSectionEl.appendChild(el(doc, 'h4', { className: 'msr-section-title', text: `已保存信任规则 (${localState.rules.length})` }));
      if (localState.ruleStatusText) {
        rulesSectionEl.appendChild(el(doc, 'div', {
          className: 'msr-callout',
          attrs: { role: 'status', 'data-msr-rule-status': 'true' },
          text: localState.ruleStatusText,
        }));
      }
      rulesSectionEl.appendChild(el(doc, 'table', { className: 'msr-table' }, [
        el(doc, 'thead', {}, [
          el(doc, 'tr', {}, [
            el(doc, 'th', { text: '模式' }),
            el(doc, 'th', { text: '策略' }),
            el(doc, 'th', { text: '作用域' }),
            el(doc, 'th', { text: '操作' }),
          ]),
        ]),
        el(doc, 'tbody', {}, rulesRows),
      ]));
      updateSummaryText();
    }

    function renderAuditSection() {
      auditCountHeading.textContent = `安全记录 (共 ${localState.audit.total || 0} 条)`;
      auditTbody.textContent = '';
      if (!localState.auditLoaded && localState.audit.items.length === 0) {
        const msg = localState.auditLoading ? '正在加载记录...' : '展开高级区后自动加载安全记录';
        auditTbody.appendChild(el(doc, 'tr', {}, [el(doc, 'td', { text: msg, attrs: { colspan: '4' } })]));
      } else if (localState.audit.items.length > 0) {
        for (const item of localState.audit.items) {
          auditTbody.appendChild(el(doc, 'tr', {}, [
            el(doc, 'td', { text: item.timestamp || item.ts || '' }),
            el(doc, 'td', { text: `${item.agentId || item.subject || '-'} / ${item.toolName || '-'}` }),
            el(doc, 'td', { text: item.decision || '-' }),
            el(doc, 'td', { text: item.reason || item.summary || '' }),
          ]));
        }
      } else {
        auditTbody.appendChild(el(doc, 'tr', {}, [el(doc, 'td', { text: '暂无记录', attrs: { colspan: '4' } })]));
      }

      const totalPages = Math.max(1, Math.ceil((localState.audit.total || 0) / (localState.audit.pageSize || 10)));
      auditPaginationEl.textContent = '';
      auditPaginationEl.appendChild(el(doc, 'span', {
        className: 'msr-subtitle',
        text: `第 ${localState.audit.page} / ${totalPages} 页`,
      }));
      auditPaginationEl.appendChild(el(doc, 'button', {
        className: 'msr-btn',
        type: 'button',
        text: '上一页',
        disabled: localState.audit.page <= 1,
        onClick: () => {
          localState.audit.page = Math.max(1, localState.audit.page - 1);
          void refreshAudit();
        },
      }));
      auditPaginationEl.appendChild(el(doc, 'button', {
        className: 'msr-btn',
        type: 'button',
        text: '下一页',
        disabled: localState.audit.page >= totalPages,
        onClick: () => {
          localState.audit.page += 1;
          void refreshAudit();
        },
      }));
      updateSummaryText();
    }

    async function refreshAudit() {
      localState.auditLoading = true;
      updateSummaryText();
      try {
        const fetchAudit = securityApi?.getAuditLog || securityApi?.listAuditLogs;
        if (typeof fetchAudit === 'function') {
          const res = await fetchAudit({
            page: localState.audit.page,
            pageSize: localState.audit.pageSize,
            decision: localState.auditFilter.decision === 'all' ? undefined : localState.auditFilter.decision,
            query: localState.auditFilter.query || undefined,
          });
          if (res) {
            localState.audit.items = Array.isArray(res.items) ? res.items : (Array.isArray(res.entries) ? res.entries : []);
            localState.audit.total = Number.isFinite(res.total) ? res.total : localState.audit.items.length;
          }
        }
        localState.auditLoaded = true;
      } finally {
        localState.auditLoading = false;
      }
      renderAuditSection();
    }

    async function refreshData(options = {}) {
      const revision=editRevision;
      const includeAudit = options.includeAudit !== undefined ? Boolean(options.includeAudit) : true;
      const fetchPolicy = securityApi?.getPolicy || securityApi?.getConfig;
      const [cfg, rules] = await Promise.all([
        typeof fetchPolicy === 'function' ? fetchPolicy() : null,
        typeof securityApi?.listRules === 'function' ? securityApi.listRules() : null,
      ]);
      if (cfg && revision===editRevision && !pendingEdits.length) {
        const zones = Array.isArray(cfg.workZones)
          ? cfg.workZones
          : (Array.isArray(cfg.workDirs) ? cfg.workDirs : []);
        const mode = VALID_DEFAULT_PERMISSION_MODES.includes(cfg.defaultPermissionMode)
          ? cfg.defaultPermissionMode
          : 'standard';
        const highRisk = typeof cfg.highRiskConfirmEnabled === 'boolean'
          ? cfg.highRiskConfirmEnabled
          : (typeof cfg.autoReviewEnabled === 'boolean'
            ? cfg.autoReviewEnabled
            : (typeof cfg.guardianEnabled === 'boolean' ? cfg.guardianEnabled : true));
        localState.config = {
          ...localState.config,
          ...cfg,
          defaultPermissionMode: mode,
          workZones: zones,
          highRiskConfirmEnabled: highRisk,
          dshRelaxWorkspaceSandbox: Boolean(cfg.dshRelaxWorkspaceSandbox),
          desktopPath: typeof cfg.desktopPath === 'string' ? cfg.desktopPath.trim() : '',
          protectedStoragePath: typeof cfg.protectedStoragePath === 'string' ? cfg.protectedStoragePath.trim() : '',
        };
        localState.configStatusText = '';
        confirmedRelaxed=Boolean(localState.config.dshRelaxWorkspaceSandbox);
        syncDefaultPermissionModeGlobal(mode, false);
        syncSecurityPolicyGlobals(win, localState.config);
      }
      if (Array.isArray(rules)) localState.rules = rules;
      localState.ruleStatusText = '';
      renderBasicSection();
      renderRulesSection();
      if (includeAudit) {
        await refreshAudit();
      } else {
        updateSummaryText();
      }
    }

    renderBasicSection();
    renderRulesSection();
    renderAuditSection();
    void refreshData({ includeAudit: false });
    return { refreshData, refreshAudit };
  }

  function openSecuritySettingsModal() {
    openModalShell({
      priority: LAYER_PRIORITIES.SECURITY_SETTINGS,
      ariaLabel: '安全边界与自动审查',
      wide: true,
    }, (dialog) => {
      const mountPoint = el(doc, 'div');
      dialog.appendChild(mountPoint);
      renderSettingsPanel(mountPoint);
      dialog.appendChild(el(doc, 'div', { className: 'msr-actions' }, [
        el(doc, 'button', {
          className: 'msr-btn msr-btn-primary',
          type: 'button',
          text: '关闭',
          onClick: () => closeCurrentModal(),
        }),
      ]));
    });
  }

  /**
   * Render or attach per-room group chat moderator direct file-edit toggle inside
   * `nN` ("新建群聊" / "编辑群聊").
   */
  function attachGroupChatModeratorToggle(container, options = {}) {
    if (!doc || !container) return null;
    ensureStyles();

    let checked = Boolean(options.checked ?? false);
    const onChange = typeof options.onChange === 'function' ? options.onChange : null;

    container.textContent = '';
    container.dataset.allowModeratorDirectEdits = checked ? 'true' : 'false';

    const wrap = el(doc, 'div', {
      className: 'msr-section',
      attrs: { 'data-msr-group-moderator-toggle': 'true' },
    });

    const title = el(doc, 'div', {
      className: 'msr-section-title',
      text: '群聊主持人文件修改权限',
    });

    const switchBtn = el(doc, 'button', {
      className: 'msr-switch',
      type: 'button',
      attrs: {
        role: 'switch',
        'aria-checked': checked ? 'true' : 'false',
        'aria-label': '允许主持人直接修改文件（受边界与自动审查约束）',
      },
    }, [el(doc, 'span', { className: 'msr-switch-thumb' })]);

    const warningBanner = el(doc, 'div', {
      className: 'msr-callout',
      attrs: { role: 'alert' },
      text: '开启后，当前群聊的主持人可直接修改授权工作区内的文件；但仍严格受 Schema A 目录边界、系统硬红线与 Guardian 自动审查约束。',
    });

    function syncVisual() {
      switchBtn.setAttribute('aria-checked', checked ? 'true' : 'false');
      container.dataset.allowModeratorDirectEdits = checked ? 'true' : 'false';
      warningBanner.style.display = checked ? 'block' : 'none';
    }

    switchBtn.addEventListener('click', () => {
      checked = !checked;
      syncVisual();
      if (onChange) onChange(checked);
    });

    wrap.appendChild(title);
    wrap.appendChild(el(doc, 'div', { className: 'msr-switch-row' }, [
      switchBtn,
      el(doc, 'div', {}, [
        el(doc, 'div', { text: '允许主持人直接修改文件（受边界与自动审查约束）' }),
        el(doc, 'div', {
          className: 'msr-subtitle',
          text: '默认关闭时，主持人仅负责协调与指派参与者改写文件，不直接写入磁盘。',
        }),
      ]),
    ]));
    wrap.appendChild(warningBanner);
    container.appendChild(wrap);
    syncVisual();

    return {
      getChecked: () => checked,
      setChecked: (next) => {
        checked = Boolean(next);
        syncVisual();
      },
    };
  }

  function start(startOptions = {}) {
    if (state.started || !doc) return;
    state.started = true;
    if (startOptions.eagerStyles === true) {
      ensureStyles();
    }

    if (startOptions.listenPermissionRequests && typeof processApi?.onPermissionRequest === 'function') {
      state.unsubscribers.push(processApi.onPermissionRequest((req) => showPermissionModal(req)));
    }
    if (typeof processApi?.onExit === 'function') {
      state.unsubscribers.push(processApi.onExit((sessionId) => {
        state.queue = state.queue.filter((item) => item.sessionId !== sessionId);
        if (state.modal?.kind === 'provider-confirm') {
          if (state.modal.reconfirmTarget?.maestroSessionId === sessionId) {
            closeCurrentModal();
          }
          return;
        }
        if (state.modal && !state.queue.length) closeCurrentModal();
      }));
    }
    if (win && typeof win.addEventListener === 'function') {
      const handler = () => {
        if (!state.modal) return;
        registerLayer(state.modal.priority, state.modal.ariaLabel, state.modal.onEscape);
      };
      win.addEventListener('maestro:layer-stack-ready', handler);
      state.unsubscribers.push(() => win.removeEventListener('maestro:layer-stack-ready', handler));
    }
  }

  function stop() {
    closeCurrentModal();
    state.themeRefreshPending = false;
    state.lastThemeSignature = null;
    state.lastPalette = null;
    if (state.themeObserver) {
      state.themeObserver.disconnect();
      state.themeObserver = null;
    }
    for (const unsub of state.unsubscribers.splice(0)) {
      try {
        unsub();
      } catch {
        // Ignore cleanup failures
      }
    }
    state.started = false;
  }

  return {
    start,
    stop,
    refreshTheme,
    showPermissionModal,
    showProviderSandboxConfirmModal,
    requestProviderSandboxReconfirmation,
    setActiveInstance,
    cancelPendingReconfirmation,
    closeCurrentModal,
    attachSecuritySettingsPanel: renderSettingsPanel,
    openSecuritySettingsModal,
    attachGroupChatModeratorToggle,
    getState: () => state,
  };
}

function getSecurityUiController() {
  if (typeof window === 'undefined') return null;
  if (!window.__maestroSecurityReviewUi) {
    const controller = createSecurityReviewUi();
    window.__maestroSecurityReviewUi = controller;
    controller.start();
  }
  return window.__maestroSecurityReviewUi;
}

export function initSecurityReviewUi() {
  const controller = getSecurityUiController();
  if (
    controller &&
    typeof window !== 'undefined' &&
    typeof window.maestro?.security?.getPolicy === 'function'
  ) {
    Promise.resolve(window.maestro.security.getPolicy())
      .then((cfg) => {
        const mode = cfg?.defaultPermissionMode === 'full' ? 'full' : 'standard';
        window.__maestroDefaultPermissionMode = mode;
        syncSecurityPolicyGlobals(window, cfg);
        if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent('maestro:default-permission-mode-changed', { detail: { mode } }));
        }
      })
      .catch(() => {});
  }
  return controller;
}

export function attachSecuritySettingsPanel(section) {
  const controller = getSecurityUiController();
  return controller ? controller.attachSecuritySettingsPanel(section) : null;
}

export function attachGroupChatModeratorToggle(container, options) {
  const controller = getSecurityUiController();
  return controller ? controller.attachGroupChatModeratorToggle(container, options) : null;
}

export {
  STYLE_ID,
  THEME_STYLE_ID,
  LAYER_PRIORITIES,
  THEME_FALLBACKS,
  TIER_LABELS,
  RISK_LABELS,
  ZONE_LABELS,
  SANDBOX_LABELS,
  OPTION_C_NOTICE_VERSION,
  OPTION_C_NOTICE_TEXT,
  PROVIDER_SANDBOX_AGENTS_LIST,
  VALID_RECONFIRM_CONTEXT_KINDS,
  VALID_RECONFIRM_MODES,
  PROVIDER_LABELS,
  PROTECTION_LEVEL_LABELS,
  parseColor,
  contrastRatio,
  ensureContrast,
  buildThemePalette,
  paletteToCssVars,
  createSecurityReviewUi,
  deriveRulePattern,
  formatInputPreview,
};
