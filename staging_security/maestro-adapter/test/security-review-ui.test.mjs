import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import {
  THEME_FALLBACKS,
  LAYER_PRIORITIES,
  contrastRatio,
  buildThemePalette,
  paletteToCssVars,
  createSecurityReviewUi,
} from '../security-review-ui.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORK_SESSION_STORE = path.resolve(__dirname, '../../../work/dist/renderer/assets/sessionStore-BOfv1dld.js');

function loadYoThemesFromWork() {
  const src = fs.readFileSync(WORK_SESSION_STORE, 'utf8');
  const yoStart = src.indexOf('Yo={dracula:');
  const noStart = src.lastIndexOf('var No=', yoStart);
  const end = src.indexOf('},Xo=', yoStart);
  if (noStart < 0 || yoStart < 0 || end < 0) return [];
  const snippet = `${src.slice(noStart, end + 1)}; return Yo;`;
  const yoObj = vm.runInNewContext(`(function(){ ${snippet} })()`, {});
  return Object.values(yoObj);
}

function createFakeDom() {
  class FakeElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'div').toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.dataset = {};
      this.style = {};
      this.listeners = new Map();
      this._textContent = '';
      this.value = '';
      this.disabled = false;
      this.id = '';
      this.className = '';
      this.isConnected = true;
      this.focused = false;
    }

    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this.children.map((c) => c.textContent).join('');
    }

    set textContent(val) {
      this._textContent = String(val ?? '');
      this.children = [];
    }

    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }

    removeChild(child) {
      this.children = this.children.filter((c) => c !== child);
      child.parentNode = null;
      return child;
    }

    setAttribute(k, v) {
      this.attributes.set(String(k), String(v));
      if (k === 'id') this.id = String(v);
    }

    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }

    addEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }

    click() {
      for (const fn of this.listeners.get('click') || []) {
        fn({ target: this, preventDefault() {}, stopPropagation() {} });
      }
    }

    focus() {
      this.focused = true;
      doc.activeElement = this;
    }
  }

  function walkFind(root, pred) {
    if (!root) return null;
    if (pred(root)) return root;
    for (const child of root.children || []) {
      const found = walkFind(child, pred);
      if (found) return found;
    }
    return null;
  }

  const html = new FakeElement('html');
  html.dataset.themeMode = 'dark';
  const head = new FakeElement('head');
  const body = new FakeElement('body');
  html.appendChild(head);
  html.appendChild(body);

  const doc = {
    documentElement: html,
    head,
    body,
    activeElement: body,
    createElement: (tag) => new FakeElement(tag),
    getElementById: (id) => walkFind(html, (n) => n.id === id),
    findByAttr: (attr, val) => walkFind(html, (n) => n.getAttribute(attr) === val),
    findAllTags: (tagName) => {
      const out = [];
      const upper = tagName.toUpperCase();
      (function scan(n) {
        if (n.tagName === upper) out.push(n);
        for (const c of n.children || []) scan(c);
      }(html));
      return out;
    },
  };

  const listeners = new Map();
  const win = {
    __maestroLayerStack: null,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    addEventListener: (t, fn) => listeners.set(t, fn),
    removeEventListener: (t) => listeners.delete(t),
    dispatchCustom: (t) => listeners.get(t)?.({}),
  };

  return { doc, win };
}

test('buildThemePalette meets WCAG contrast (>=4.5 text, >=3.0 borders) across all 20 Yo themes and fallbacks', () => {
  const yoThemes = loadYoThemesFromWork();
  assert.equal(yoThemes.length, 20, `Expected all 20 Yo themes, found ${yoThemes.length}`);

  const candidates = [
    ...yoThemes,
    ...Object.entries(THEME_FALLBACKS).map(([id, colors]) => ({
      id: `fallback-${id}`,
      mode: id === 'light' ? 'light' : 'dark',
      colors,
    })),
  ];

  for (const theme of candidates) {
    const palette = buildThemePalette(theme.colors, theme.mode);
    const cssVars = paletteToCssVars(palette);
    assert.ok(cssVars.includes('--msr-surface:'), `Missing --msr-surface for ${theme.id}`);

    const textPairs = [
      ['text/surface', palette.text, palette.surface],
      ['dim/surface', palette.dim, palette.surface],
      ['ok/surface', palette.ok, palette.surface],
      ['warn/surface', palette.warn, palette.surface],
      ['bad/surface', palette.bad, palette.surface],
      ['accentText/surface', palette.accentText, palette.surface],
      ['accentFg/accentBg', palette.accentFg, palette.accentBg],
      ['accentHoverFg/accentHover', palette.accentHoverFg, palette.accentHover],
      ['dangerFg/dangerBg', palette.dangerFg, palette.dangerBg],
      ['btnText/btnBg', palette.btnText, palette.btnBg],
      ['hoverText/hover', palette.hoverText, palette.hover],
      ['badgeText/badgeBg', palette.badgeText, palette.badgeBg],
      ['codeText/codeBg', palette.codeText, palette.codeBg],
      ['warnCalloutText/warnCalloutBg', palette.warnCalloutText, palette.warnCalloutBg],
    ];
    for (const [label, fg, bg] of textPairs) {
      const ratio = contrastRatio(fg, bg);
      assert.ok(ratio >= 4.5, `${theme.id} ${label} ratio ${ratio.toFixed(2)} < 4.5`);
    }

    const borderPairs = [
      ['border/surface', palette.border, palette.surface],
      ['borderStrong/surface', palette.borderStrong, palette.surface],
      ['accentBorder/surface', palette.accentBorder, palette.surface],
      ['dangerBorder/surface', palette.dangerBorder, palette.surface],
      ['warnCalloutBorder/surface', palette.warnCalloutBorder, palette.surface],
    ];
    for (const [label, bdr, bg] of borderPairs) {
      const ratio = contrastRatio(bdr, bg);
      assert.ok(ratio >= 3.0, `${theme.id} ${label} ratio ${ratio.toFixed(2)} < 3.0`);
    }
  }
});

test('showPermissionModal renders metadata safely without XSS, integrates LayerStack, and emits rule payload', () => {
  const { doc, win } = createFakeDom();
  const layers = [];
  win.__maestroLayerStack = {
    registerLayer: (layer) => {
      layers.push(layer);
      return `layer-${layers.length}`;
    },
    unregisterLayer: () => {
      layers.pop();
    },
  };

  const ui = createSecurityReviewUi({ window: win, document: doc });
  let reply = null;
  ui.showPermissionModal({
    requestId: 'req-1',
    toolName: 'Write',
    agentId: 'codex',
    agentName: '<img src=x onerror=alert(1)>',
    tier: 'WRITE',
    risk: 'high',
    zone: 'soft_protected',
    decisionSource: 'guardian',
    guardianReason: 'Soft-protected folder requires explicit confirmation <script>bad()</script>',
    paths: ['D:\\Projects\\maestro_104_custom\\work\\test.js'],
    input: { file_path: 'D:\\Projects\\maestro_104_custom\\work\\test.js' },
  }, (id, payload) => {
    reply = { id, payload };
  });

  assert.equal(layers.length, 1);
  assert.equal(layers[0].priority, LAYER_PRIORITIES.PERMISSION_PROMPT);
  // Ensure XSS payloads never inject <img> or <script> tags into DOM
  assert.equal(doc.findAllTags('img').length, 0);
  assert.equal(doc.findAllTags('script').length, 0);

  const allowSessionBtn = doc.findByAttr('data-msr-action', 'allow-session');
  assert.ok(allowSessionBtn);
  allowSessionBtn.click();

  assert.equal(reply.id, 'req-1');
  assert.equal(reply.payload.behavior, 'allow');
  assert.equal(reply.payload.addRule, true);
  assert.equal(reply.payload.scope, 'session');
  assert.equal(reply.payload.rulePattern, 'D:\\Projects\\maestro_104_custom\\work\\test.js');
  assert.equal(layers.length, 0);
});

test('attachSecuritySettingsPanel and attachGroupChatModeratorToggle wire controls cleanly', async () => {
  const { doc, win } = createFakeDom();
  let auditCleared = false;
  const savedPatches = [];
  const api = {
    getConfig: async () => ({
      defaultPermissionMode: 'standard',
      workZones: [],
      highRiskConfirmEnabled: true,
    }),
    savePolicy: async (patch) => {
      savedPatches.push(patch);
      return patch;
    },
    listRules: async () => [{ id: 'r1', pattern: 'git status', action: 'allow', scope: 'persistent' }],
    removeRule: async () => true,
    listAuditLogs: async () => ({
      items: [{ timestamp: '2026-11-29T00:00:00Z', agentId: 'codex', toolName: 'Bash', decision: 'allow', stage: 'execpolicy', reason: 'safe prefix' }],
      total: 1,
    }),
    clearAuditLogs: async () => {
      auditCleared = true;
    },
  };

  const ui = createSecurityReviewUi({ window: win, document: doc, securityApi: api });
  const settingsHost = doc.createElement('div');
  doc.body.appendChild(settingsHost);
  const ctrl = ui.attachSecuritySettingsPanel(settingsHost);
  await ctrl.refreshData();

  assert.ok(settingsHost.textContent.includes('默认访问模式'));
  assert.ok(settingsHost.textContent.includes('自动审核工作区范围'));
  assert.ok(settingsHost.textContent.includes('高危操作确认'));
  assert.ok(settingsHost.textContent.includes('高级（规则与记录'));
  assert.ok(settingsHost.textContent.includes('git status'));
  assert.ok(settingsHost.textContent.includes('safe prefix'));

  const advDetails = doc.findByAttr('data-msr-advanced', 'true');
  assert.ok(advDetails);
  assert.equal(advDetails.getAttribute('open'), null);

  const fullModeBtn = doc.findByAttr('data-msr-default-mode', 'full');
  assert.ok(fullModeBtn);
  fullModeBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(savedPatches[0], { defaultPermissionMode: 'full' });

  const clearBtn = doc.findByAttr('data-msr-action', 'clear-audit');
  await clearBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(auditCleared, true);

  const groupHost = doc.createElement('div');
  doc.body.appendChild(groupHost);
  let toggledState = false;
  const toggleCtrl = ui.attachGroupChatModeratorToggle(groupHost, {
    checked: false,
    onChange: (next) => {
      toggledState = next;
    },
  });
  assert.equal(groupHost.dataset.allowModeratorDirectEdits, 'false');
  const findWithin = (node, attr, val) => {
    if (node.getAttribute(attr) === val) return node;
    for (const c of node.children || []) {
      const hit = findWithin(c, attr, val);
      if (hit) return hit;
    }
    return null;
  };
  const sw = findWithin(groupHost, 'role', 'switch');
  assert.ok(sw);
  sw.click();
  assert.equal(toggledState, true);
  assert.equal(toggleCtrl.getChecked(), true);
  assert.equal(groupHost.dataset.allowModeratorDirectEdits, 'true');
});
