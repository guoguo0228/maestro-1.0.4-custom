'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const SRC_UI = path.resolve(__dirname, '..', 'security-review-ui.mjs');
const DIST_UI = path.resolve(__dirname, '..', '..', '..', 'work', 'dist', 'renderer', 'assets', 'security-review-ui.mjs');
const SESSION_STORE = path.resolve(__dirname, '..', '..', '..', 'work', 'dist', 'renderer', 'assets', 'sessionStore-BOfv1dld.js');

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'div').toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.listeners = new Map();
      this.dataset = {};
      this.className = '';
      this.id = '';
      this.type = '';
      this.value = '';
      this.disabled = false;
      this._textContent = '';
    }

    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.body || cur === doc.head || cur === doc.documentElement) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map((c) => c.textContent).join('');
    }

    set textContent(val) {
      this._textContent = val == null ? '' : String(val);
      if (this._textContent === '') {
        for (const child of this.children) child.parentNode = null;
        this.children = [];
      }
    }

    appendChild(child) {
      if (!child) return child;
      child.parentNode = this;
      this.children.push(child);
      return child;
    }

    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }

    setAttribute(name, value) {
      this.attributes.set(String(name), String(value));
    }

    getAttribute(name) {
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    removeAttribute(name) {
      this.attributes.delete(String(name));
    }

    addEventListener(event, handler) {
      if (!this.listeners.has(event)) this.listeners.set(event, []);
      this.listeners.get(event).push(handler);
    }

    click() {
      if (this.disabled) return;
      for (const fn of this.listeners.get('click') || []) {
        fn({ type: 'click', target: this });
      }
    }

    focus() {}

    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const child of this.children) {
        if (child instanceof MockElement) child.findAll(pred, out);
      }
      return out;
    }

    findOne(pred) {
      if (pred(this)) return this;
      for (const child of this.children) {
        if (child instanceof MockElement) {
          const hit = child.findOne(pred);
          if (hit) return hit;
        }
      }
      return null;
    }
  }

  const html = new MockElement('html');
  const head = new MockElement('head');
  const body = new MockElement('body');
  html.appendChild(head);
  html.appendChild(body);
  const doc = {
    documentElement: html,
    head,
    body,
    activeElement: body,
    createElement: (tag) => new MockElement(tag),
    getElementById: (id) => html.findOne((n) => n.id === id),
  };
  return doc;
}

test('security-review-ui.mjs mirrors cleanly and supports folder picker, add-desktop shortcut, 2A DSH toggle, error rollback, and global cache sync', async () => {
  const srcBytes = fs.readFileSync(SRC_UI);
  const distBytes = fs.readFileSync(DIST_UI);
  assert.equal(srcBytes.equals(distBytes), true, 'security-review-ui.mjs source and work/dist mirror must be byte-identical');

  const uiMod = await import(pathToFileURL(SRC_UI).href);

  // 1) initSecurityReviewUi caches workZones + policy metadata globally
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  try {
    globalThis.document = createMockDom();
    globalThis.window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
      maestro: {
        security: {
          getPolicy: async () => ({
            defaultPermissionMode: 'standard',
            workZones: ['D:\\'],
            dshRelaxWorkspaceSandbox: true,
            desktopPath: 'C:\\Users\\DemoUser\\Desktop',
            protectedStoragePath: 'D:\\MaestroData',
          }),
        },
      },
    };
    const initCtrl = uiMod.initSecurityReviewUi();
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(globalThis.window.__maestroSecurityWorkZones, ['D:\\']);
    assert.deepEqual(globalThis.window.__maestroSecurityPolicyMeta, {
      dshRelaxWorkspaceSandbox: true,
      desktopPath: 'C:\\Users\\DemoUser\\Desktop',
      protectedStoragePath: 'D:\\MaestroData',
    });
    initCtrl.stop();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }

  // 2) Settings UI actions: browse folder, add desktop, 2A toggle, and rollback on rejection
  const doc = createMockDom();
  let policyState = {
    defaultPermissionMode: 'standard',
    workZones: [],
    highRiskConfirmEnabled: true,
    dshRelaxWorkspaceSandbox: false,
    desktopPath: 'C:\\Users\\DemoUser\\Desktop',
    protectedStoragePath: 'D:\\MaestroData',
  };
  const winMock = {
    maestro: {
      dialog: {
        selectFolder: async () => 'D:\\Projects',
      },
    },
    dispatchEvent: () => {},
  };

  let rejectReason = '';
  const controller = uiMod.createSecurityReviewUi({
    document: doc,
    window: winMock,
    securityApi: {
      getPolicy: async () => ({ ...policyState, workZones: [...policyState.workZones] }),
      savePolicy: async (patch) => {
        if (rejectReason === 'throw') {
          throw new Error('不允许添加系统盘根目录 C:\\');
        }
        if (rejectReason === 'false') {
          return { ok: false, error: '不允许添加 Maestro 存储目录 D:\\MaestroData' };
        }
        policyState = {
          ...policyState,
          ...patch,
          workZones: Array.isArray(patch.workZones) ? [...patch.workZones] : [...policyState.workZones],
        };
        return { ...policyState, workZones: [...policyState.workZones] };
      },
      listRules: async () => [],
      getAuditLog: async () => ({ items: [], total: 0 }),
    },
  });

  const mount = doc.createElement('div');
  doc.body.appendChild(mount);
  controller.attachSecuritySettingsPanel(mount);
  await new Promise((r) => setTimeout(r, 15));

  assert.match(mount.textContent, /仅用于保存对话、历史与 Playbook/);
  assert.match(mount.textContent, /D:\\MaestroData/);
  assert.match(mount.textContent, /允许 DeepSeek Harness \/ DSH GPT/);

  // Browse folder adds D:\Projects and updates global cache
  const browseBtn = mount.findOne((n) => n.getAttribute('data-msr-action') === 'browse-work-zone');
  assert.ok(browseBtn);
  browseBtn.click();
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(policyState.workZones, ['D:\\Projects']);
  assert.deepEqual(winMock.__maestroSecurityWorkZones, ['D:\\Projects']);

  // Add desktop shortcut adds C:\Users\DemoUser\Desktop and disables button once added
  const desktopBtnBefore = mount.findOne((n) => n.getAttribute('data-msr-action') === 'add-desktop-zone');
  assert.ok(desktopBtnBefore);
  assert.equal(desktopBtnBefore.disabled, false);
  desktopBtnBefore.click();
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(policyState.workZones, ['D:\\Projects', 'C:\\Users\\DemoUser\\Desktop']);
  assert.deepEqual(winMock.__maestroSecurityWorkZones, ['D:\\Projects', 'C:\\Users\\DemoUser\\Desktop']);
  const desktopBtnAfter = mount.findOne((n) => n.getAttribute('data-msr-action') === 'add-desktop-zone');
  assert.equal(desktopBtnAfter.disabled, true);
  assert.equal(desktopBtnAfter.textContent, '桌面已添加');

  // Decision 2A switch toggles dshRelaxWorkspaceSandbox and renders warning banner only when enabled
  const dshToggle = mount.findOne((n) => n.getAttribute('data-msr-action') === 'toggle-dsh-relax-sandbox');
  assert.ok(dshToggle);
  assert.equal(dshToggle.getAttribute('aria-checked'), 'false');
  assert.equal(mount.findOne((n) => n.getAttribute('data-msr-dsh-relax-warning') === 'true'), null);
  dshToggle.click();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(policyState.dshRelaxWorkspaceSandbox, true);
  assert.equal(winMock.__maestroSecurityPolicyMeta.dshRelaxWorkspaceSandbox, true);
  assert.equal(
    mount.findOne((n) => n.getAttribute('data-msr-action') === 'toggle-dsh-relax-sandbox').getAttribute('aria-checked'),
    'true',
  );
  const dshWarnBanner = mount.findOne((n) => n.getAttribute('data-msr-dsh-relax-warning') === 'true');
  assert.ok(dshWarnBanner, 'DSH relaxed sandbox warning callout must render when enabled');
  assert.match(dshWarnBanner.textContent, /danger-full-access/);
  assert.match(dshWarnBanner.textContent, /D:\\MaestroData/);
  assert.match(dshWarnBanner.textContent, /无 OS 级沙箱兜底/);

  // Thrown savePolicy error rolls back localState + global cache and shows .msr-callout error
  rejectReason = 'throw';
  const inputEl = mount.findOne((n) => n.getAttribute('data-msr-input') === 'work-zone');
  inputEl.value = 'C:\\';
  mount.findOne((n) => n.getAttribute('data-msr-action') === 'add-work-zone').click();
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(winMock.__maestroSecurityWorkZones, ['D:\\Projects', 'C:\\Users\\DemoUser\\Desktop']);
  const errCallout1 = mount.findOne((n) => n.getAttribute('data-msr-config-error') === 'true');
  assert.ok(errCallout1);
  assert.match(errCallout1.textContent, /C:\\/);

  // Returned { ok: false, error } also rolls back and renders callout
  rejectReason = 'false';
  const inputEl2 = mount.findOne((n) => n.getAttribute('data-msr-input') === 'work-zone');
  inputEl2.value = 'D:\\MaestroData';
  mount.findOne((n) => n.getAttribute('data-msr-action') === 'add-work-zone').click();
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(winMock.__maestroSecurityWorkZones, ['D:\\Projects', 'C:\\Users\\DemoUser\\Desktop']);
  const errCallout2 = mount.findOne((n) => n.getAttribute('data-msr-config-error') === 'true');
  assert.ok(errCallout2);
  assert.match(errCallout2.textContent, /D:\\MaestroData/);
});

test('sessionStore-BOfv1dld.js Af/vf merges global workZones into ADDITIONAL_DIRECTORIES with dedup, session precedence, and 2A DSH guard', async () => {
  const ssText = fs.readFileSync(SESSION_STORE, 'utf8');

  const capsStart = ssText.indexOf('var hc={');
  const capsEnd = ssText.indexOf('function gc(', capsStart);
  assert.ok(capsStart > 0 && capsEnd > capsStart);

  const idStart = ssText.indexOf('function defaultPermissionMode_(');
  const idEnd = ssText.indexOf('var Ld=', idStart);
  assert.ok(idStart > 0 && idEnd > idStart);

  const pfStart = ssText.indexOf('function uf(');
  const pfEnd = ssText.indexOf('function mf(', pfStart);
  assert.ok(pfStart > 0 && pfEnd > pfStart);

  const vfStart = ssText.indexOf('function vf(');
  const vfEnd = ssText.indexOf('function yf(', vfStart);
  assert.ok(vfStart > 0 && vfEnd > vfStart);

  const afStart = ssText.indexOf('async function Af(');
  const afEnd = ssText.indexOf('var jf=3e4', afStart);
  assert.ok(afStart > 0 && afEnd > afStart);

  let getPolicyInvocations = 0;
  const winObj = {
    __maestroDefaultPermissionMode: 'standard',
    maestro: {
      prompts: {
        get: async (id) => ({ success: true, content: id === 'maestro-system-prompt' ? 'SYS\n{{ADDITIONAL_DIRECTORIES}}' : '' }),
      },
      history: {
        getFilePath: async () => 'D:\\Projects\\history.jsonl',
      },
      security: {
        getPolicy: async () => {
          getPolicyInvocations += 1;
          return {
            workZones: ['D:\\', 'C:\\Users\\DemoUser\\Desktop'],
            dshRelaxWorkspaceSandbox: false,
            desktopPath: 'C:\\Users\\DemoUser\\Desktop',
            protectedStoragePath: 'D:\\MaestroData',
          };
        },
      },
    },
  };

  const snippet = [
    'var J = new Map();',
    ssText.slice(capsStart, capsEnd),
    ssText.slice(idStart, idEnd),
    ssText.slice(pfStart, pfEnd),
    'var gf = [];',
    ssText.slice(vfStart, vfEnd),
    'var kf = { getStatus: async () => ({ branch: "main" }) };',
    'var z = { getState: () => ({ conductorProfile: "" }) };',
    ssText.slice(afStart, afEnd),
  ].join('\n');

  const ctx = vm.createContext({
    window: winObj,
    Map,
    Set,
    Array,
    Object,
    String,
    Boolean,
    Promise,
    Date,
    RegExp,
    gf: [],
    nf: (a, b) => `maestro://agent/${a}${b ? `/${b}` : ''}`,
    rf: (g) => `maestro://group/${g}`,
    hf: () => 'node "maestro-cli.js"',
  });
  vm.runInContext(snippet, ctx);

  // 1) Af lazily fetches security.getPolicy once, and injects D:\ + Desktop into Codex prompt (session rule wins on dedup)
  const codexSession = {
    id: 'codex-1',
    name: 'Codex',
    toolType: 'codex',
    cwd: 'D:\\Projects\\Codex',
    additionalDirectories: [
      { path: 'D:\\', read: true, write: false, description: 'Session explicit read-only override' },
    ],
    aiTabs: [{ id: 'tab-1', permissionMode: 'standard' }],
  };
  const codexPrompt1 = await ctx.Af({ session: codexSession, activeTabId: 'tab-1' });
  const codexPrompt2 = await ctx.Af({ session: codexSession, activeTabId: 'tab-1' });
  assert.equal(getPolicyInvocations, 1, 'Af must reuse cached __maestroSecurityWorkZones after lazy hydration');
  assert.equal(codexPrompt1, codexPrompt2);
  assert.match(codexPrompt1, /## Additional Directories/);
  assert.match(codexPrompt1, /\| `D:\\` \| Read only \| Session explicit read-only override \|/);
  assert.match(codexPrompt1, /\| `C:\\Users\\DemoUser\\Desktop` \| Read \+ Write \|/);
  assert.match(codexPrompt1, /auto-review/i);

  // 2) Readonly session must NOT receive global writable workZones
  const roSession = {
    ...codexSession,
    additionalDirectories: [],
    aiTabs: [{ id: 'tab-ro', permissionMode: 'readonly' }],
  };
  const roPrompt = await ctx.Af({ session: roSession, activeTabId: 'tab-ro' });
  assert.equal(roPrompt.includes('C:\\Users\\DemoUser\\Desktop'), false);

  // 3) SSH session must NOT receive local Windows workZones
  const sshSession = {
    ...codexSession,
    additionalDirectories: [],
    sshRemoteId: 'ssh-box',
  };
  const sshPrompt = await ctx.Af({ session: sshSession, activeTabId: 'tab-1' });
  assert.equal(sshPrompt.includes('C:\\Users\\DemoUser\\Desktop'), false);

  // 4) Decision 2A: DSH in standard mode skips global workZones when dshRelaxWorkspaceSandbox === false
  const dshSession = {
    id: 'dsh-1',
    name: 'DSH GPT',
    toolType: 'deepseek-harness',
    cwd: 'D:\\Projects\\DSH GPT',
    aiTabs: [{ id: 'tab-dsh', permissionMode: 'standard' }],
  };
  const dshStrictPrompt = await ctx.Af({ session: dshSession, activeTabId: 'tab-dsh' });
  assert.equal(dshStrictPrompt.includes('C:\\Users\\DemoUser\\Desktop'), false);

  // Enabling dshRelaxWorkspaceSandbox allows global workZones injection in standard mode with explicit hard-redline reminder
  winObj.__maestroSecurityPolicyMeta.dshRelaxWorkspaceSandbox = true;
  const dshRelaxedPrompt = await ctx.Af({ session: dshSession, activeTabId: 'tab-dsh' });
  assert.match(dshRelaxedPrompt, /\| `D:\\` \| Read \+ Write \|/);
  assert.match(dshRelaxedPrompt, /\| `C:\\Users\\DemoUser\\Desktop` \| Read \+ Write \|/);
  assert.match(dshRelaxedPrompt, /D:\\MaestroData/);
  assert.match(dshRelaxedPrompt, /system directories, credential directories, and Maestro storage \(`D:\\MaestroData`\) are strict hard redlines and must never be modified/);

  // Full mode also receives global workZones even when dshRelaxWorkspaceSandbox is false
  winObj.__maestroSecurityPolicyMeta.dshRelaxWorkspaceSandbox = false;
  const dshFullSession = {
    ...dshSession,
    aiTabs: [{ id: 'tab-dsh-full', permissionMode: 'full' }],
  };
  const dshFullPrompt = await ctx.Af({ session: dshFullSession, activeTabId: 'tab-dsh-full' });
  assert.match(dshFullPrompt, /\| `C:\\Users\\DemoUser\\Desktop` \| Read \+ Write \|/);
});
