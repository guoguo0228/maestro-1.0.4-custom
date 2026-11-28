import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createSolidWorksUi,
  buildPromptSummary,
  describeSetupRows,
  contrastRatio,
} from '../../work/dist/renderer/assets/solidworks-setup-ui.mjs';

/* ------------------------------------------------------------------ */
/* Minimal DOM shim (only the surface the UI module uses)              */
/* ------------------------------------------------------------------ */

class FakeNode {
  constructor(doc, tag) {
    this.doc = doc;
    this.tagName = tag;
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this.attrs = {};
    this.listeners = {};
    this._text = '';
    this.className = '';
    this.id = '';
    this.disabled = false;
  }

  get firstChild() {
    return this.children[0] || null;
  }

  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }

  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join('');
  }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore(child, reference) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const index = reference ? this.children.indexOf(reference) : -1;
    if (index < 0) this.children.push(child);
    else this.children.splice(index, 0, child);
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentNode = null;
    return child;
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }

  getAttribute(name) {
    return this.attrs[name] ?? null;
  }

  addEventListener(type, handler) {
    (this.listeners[type] ||= []).push(handler);
  }

  removeEventListener(type, handler) {
    this.listeners[type] = (this.listeners[type] || []).filter((item) => item !== handler);
  }

  dispatchEvent(event) {
    const payload = event || {};
    payload.target ||= this;
    for (const handler of [...(this.listeners[payload.type] || [])]) handler(payload);
  }

  click() {
    this.dispatchEvent({ type: 'click', target: this });
  }

  focus() {
    this.doc.activeElement = this;
  }

  get isConnected() {
    let node = this;
    while (node) {
      if (node === this.doc.body) return true;
      node = node.parentNode;
    }
    return false;
  }

  contains(node) {
    let current = node;
    while (current) {
      if (current === this) return true;
      current = current.parentNode;
    }
    return false;
  }

  querySelectorAll(selector) {
    if (!selector || !selector.includes('button')) return [];
    return walk(this).filter((node) => (
      node !== this
      && ['button', 'input', 'select', 'textarea', 'a'].includes(node.tagName)
      && !node.disabled
      && node.attrs.tabindex !== '-1'
    ));
  }

  querySelector(selector) {
    if (selector === '[data-mss-progress]') {
      return walk(this).find((node) => node.attrs['data-mss-progress'] === '1') || null;
    }
    return null;
  }
}

class FakeDocument {
  constructor() {
    this.head = new FakeNode(this, 'head');
    this.body = new FakeNode(this, 'body');
    this.documentElement = new FakeNode(this, 'html');
    this.documentElement.dataset = {};
    this.documentElement.style = {};
    this.activeElement = this.body;
    this.readyState = 'complete';
    this.listeners = {};
  }

  createElement(tag) {
    return new FakeNode(this, tag);
  }

  getElementById(id) {
    return walk(this.head)
      .concat(walk(this.body))
      .find((node) => node.id === id || node.attrs.id === id) || null;
  }

  addEventListener(type, handler) {
    (this.listeners[type] ||= []).push(handler);
  }

  removeEventListener(type, handler) {
    this.listeners[type] = (this.listeners[type] || []).filter((item) => item !== handler);
  }

  emit(type, event = {}) {
    const payload = { ...event, type, target: event.target || this.body };
    for (const handler of [...(this.listeners[type] || [])]) handler(payload);
  }
}

function walk(node, output = []) {
  output.push(node);
  for (const child of node.children) walk(child, output);
  return output;
}

function byTagText(root, tag, text) {
  return walk(root).find((node) => node.tagName === tag && node.textContent.includes(text)) || null;
}

function button(root, text) {
  return byTagText(root, 'button', text);
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

function makeStatus(overrides = {}) {
  return {
    solidworks: { state: 'stopped', year: 2025, revision: '33.5.0.0053' },
    server: { path: 'C:/bundle/mcp-server/server.py', source: 'bundled' },
    python: { path: 'C:/venv/python.exe', version: { major: 3, minor: 12 }, ready: true },
    clients: [
      { id: 'codex', name: 'Codex', installed: true, configured: false, issues: [] },
      { id: 'antigravity', name: 'Antigravity', installed: false, configured: false, issues: [] },
    ],
    prompt: {
      shouldPrompt: true,
      reason: 'first-run',
      unconfigured: ['codex'],
      claimed: true,
      year: 2025,
    },
    settings: {},
    ...overrides,
  };
}

function makeApi({ status = makeStatus(), configureResult = { ok: true } } = {}) {
  const calls = [];
  const promptHandlers = [];
  const progressHandlers = [];
  const api = {
    setupStatus: async (options) => {
      calls.push({ type: 'status', options });
      return status;
    },
    setupConfigure: async (clientIds) => {
      calls.push({ type: 'configure', clientIds });
      return configureResult;
    },
    setupPrompt: async (action) => {
      calls.push({ type: 'prompt', action });
      return { ok: true };
    },
    setupRemove: async (clientIds) => {
      calls.push({ type: 'remove', clientIds });
      return { ok: true };
    },
    setupInstallPython: async () => {
      calls.push({ type: 'installPython' });
      return { ok: true };
    },
    onSetupPromptRequest: (handler) => {
      promptHandlers.push(handler);
      return () => {};
    },
    onSetupProgress: (handler) => {
      progressHandlers.push(handler);
      return () => {};
    },
  };
  return { api, calls, promptHandlers, progressHandlers };
}

function makeController(api, { bridge, themeVars = {} } = {}) {
  const doc = new FakeDocument();
  const timers = [];
  const listeners = {};
  const win = {
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimeout: () => {},
    getComputedStyle: () => ({
      getPropertyValue: (name) => themeVars[name] || '',
    }),
    addEventListener: (type, handler) => {
      (listeners[type] ||= []).push(handler);
    },
    removeEventListener: (type, handler) => {
      listeners[type] = (listeners[type] || []).filter((item) => item !== handler);
    },
    dispatchEvent: (event) => {
      for (const handler of [...(listeners[event.type] || [])]) handler(event);
    },
    maestro: { engineering: api, shell: { openExternal: async () => {} } },
  };
  if (bridge) win.__maestroLayerStack = bridge;
  const ui = createSolidWorksUi({ win, doc, engineering: api });
  return { ui, doc, win, timers, listeners };
}

function makeBridge() {
  const calls = { register: [], unregister: [] };
  let nextId = 0;
  return {
    calls,
    registerLayer: (options) => {
      calls.register.push(options);
      nextId += 1;
      return `layer-${nextId}`;
    },
    unregisterLayer: (id) => {
      calls.unregister.push(id);
    },
    updateLayerHandler: () => {},
    getTopLayer: () => null,
  };
}

/* ------------------------------------------------------------------ */
/* Pure helpers                                                        */
/* ------------------------------------------------------------------ */

test('buildPromptSummary: year, client labels and unconfigured ids', () => {
  const summary = buildPromptSummary({ year: 2025, unconfigured: ['codex'] }, makeStatus());
  assert.match(summary.title, /2025/);
  assert.match(summary.message, /2025/);
  assert.deepEqual(summary.clientIds, ['codex']);
  assert.deepEqual(summary.clients.map((client) => client.label), ['Codex']);
});

test('describeSetupRows: SolidWorks, runtime, python and clients', () => {
  const rows = describeSetupRows(makeStatus());
  const labels = rows.map((row) => row.label);
  assert.ok(labels.includes('SolidWorks'));
  assert.ok(labels.includes('MCP 运行时'));
  assert.ok(labels.includes('Python'));
  assert.ok(labels.includes('Codex'));
  const solidworks = rows.find((row) => row.label === 'SolidWorks');
  assert.match(solidworks.value, /2025/);
  const codex = rows.find((row) => row.label === 'Codex');
  assert.equal(codex.value, '未配置');
  assert.equal(codex.tone, 'warn');
  const antigravity = rows.find((row) => row.label === 'Antigravity');
  assert.equal(antigravity.value, '未安装客户端');

  const broken = describeSetupRows(makeStatus({
    clients: [{ id: 'codex', installed: true, configured: false, issues: ['python-deps-missing'] }],
  }));
  assert.equal(broken.find((row) => row.label === 'Codex').value, '需修复（依赖缺失）');
});

/* ------------------------------------------------------------------ */
/* Global prompt                                                       */
/* ------------------------------------------------------------------ */

test('active query shows the global dialog with year and clients', async () => {
  const { api, calls } = makeApi();
  const { ui, doc } = makeController(api);
  ui.start();
  await ui.checkPrompt({ active: true });

  assert.ok(byTagText(doc.body, 'h2', '2025'), 'dialog title contains the SolidWorks year');
  assert.ok(byTagText(doc.body, 'li', 'Codex'));
  assert.ok(button(doc.body, '立即配置'));
  assert.ok(button(doc.body, '稍后提醒（7天）'));
  assert.ok(button(doc.body, '不再提示'));
  assert.equal(calls[0].type, 'status');
  assert.deepEqual(calls[0].options, { claimPrompt: true });
});

test('claimed=false from another window suppresses the dialog', async () => {
  const { api } = makeApi({ status: makeStatus({ prompt: { shouldPrompt: true, claimed: false, unconfigured: ['codex'] } }) });
  const { ui, doc } = makeController(api);
  ui.start();
  await ui.checkPrompt({ active: true });
  assert.equal(byTagText(doc.body, 'h2', 'SolidWorks'), null);
});

test('snooze and dismiss call setupPrompt and close the dialog', async () => {
  for (const [label, action] of [['稍后提醒（7天）', 'snooze'], ['不再提示', 'dismiss']]) {
    const { api, calls } = makeApi();
    const { ui, doc } = makeController(api);
    ui.showPromptModal(makeStatus().prompt);
    button(doc.body, label).click();
    await flush();
    assert.ok(calls.some((call) => call.type === 'prompt' && call.action === action), action);
    assert.equal(byTagText(doc.body, 'h2', '2025'), null);
  }
});

test('immediate configure sends the unconfigured client ids and reports success', async () => {
  const { api, calls } = makeApi();
  const { ui, doc } = makeController(api);
  ui.showPromptModal(makeStatus().prompt);
  button(doc.body, '立即配置').click();
  await flush();

  const configure = calls.find((call) => call.type === 'configure');
  assert.deepEqual(configure.clientIds, ['codex']);
  assert.match(doc.body.textContent, /配置完成/);
});

test('missing Python shows guidance and the explicit winget action', async () => {
  const { api, calls } = makeApi({
    configureResult: {
      ok: false,
      code: 'PYTHON_NOT_FOUND',
      message: '未检测到 Python',
      guidance: {
        message: '未检测到 Python 3.10+',
        wingetCommand: 'winget install --id Python.Python.3.12 -e',
        downloadUrl: 'https://www.python.org/downloads/windows/',
      },
    },
  });
  const { ui, doc } = makeController(api);
  ui.showPromptModal(makeStatus().prompt);
  button(doc.body, '立即配置').click();
  await flush();

  assert.ok(byTagText(doc.body, 'h2', '需要 Python 3.10+'));
  assert.ok(byTagText(doc.body, 'p', 'winget install --id Python.Python.3.12 -e'));
  button(doc.body, '自动安装 Python 3.12').click();
  await flush();
  assert.ok(calls.some((call) => call.type === 'installPython'));
});

test('promptRequest event from main shows the dialog without an extra status call', async () => {
  const { api, promptHandlers } = makeApi();
  const { ui, doc } = makeController(api);
  ui.start();
  assert.equal(promptHandlers.length, 1);
  promptHandlers[0]({ year: 2025, unconfigured: ['codex'], claimed: true });
  assert.ok(byTagText(doc.body, 'h2', '2025'));
});

/* ------------------------------------------------------------------ */
/* Engineering panel card                                              */
/* ------------------------------------------------------------------ */

test('attachPanel renders statuses and the configure/recheck actions', async () => {
  const { api, calls } = makeApi();
  const { ui, doc } = makeController(api);
  const section = doc.createElement('section');
  doc.body.appendChild(section);

  ui.attachPanel(section);
  await flush();

  assert.ok(byTagText(section, 'div', 'SolidWorks MCP 连接器'));
  assert.ok(byTagText(section, 'div', 'Codex'));
  assert.ok(byTagText(section, 'div', '未配置'));
  assert.ok(byTagText(section, 'div', '未安装客户端'));
  assert.ok(button(section, '重新检测'));
  assert.ok(button(section, '配置 MCP 连接器'));

  button(section, '重新检测').click();
  await flush();
  assert.ok(calls.some((call) => call.type === 'status' && call.options && call.options.force === true));

  button(section, '配置 MCP 连接器').click();
  await flush();
  assert.ok(calls.some((call) => call.type === 'configure' && call.clientIds[0] === 'codex'));
});

test('panel shows the Python install action when the runtime is not ready', async () => {
  const status = makeStatus({ python: { ready: false, path: null, version: null } });
  const { api } = makeApi({ status });
  const { ui, doc } = makeController(api);
  const section = doc.createElement('section');
  doc.body.appendChild(section);
  ui.attachPanel(section);
  await flush();

  const install = button(section, '安装 Python');
  assert.ok(install);
  install.click();
  await flush();
  assert.ok(byTagText(doc.body, 'h2', '需要 Python 3.10+'));
});

test('panel removal asks for confirmation and calls setupRemove', async () => {
  const status = makeStatus({
    clients: [{ id: 'codex', name: 'Codex', installed: true, configured: true, issues: [] }],
    prompt: { shouldPrompt: false, reason: 'all-configured', unconfigured: [], claimed: false, year: 2025 },
  });
  const { api, calls } = makeApi({ status });
  const { ui, doc } = makeController(api);
  const section = doc.createElement('section');
  doc.body.appendChild(section);
  ui.attachPanel(section);
  await flush();

  button(section, '移除配置').click();
  await flush();
  assert.ok(byTagText(doc.body, 'h2', '确认操作'));
  button(doc.body, '确认移除').click();
  await flush();
  assert.ok(calls.some((call) => call.type === 'remove' && call.clientIds.includes('codex')));
});

test('progress events update the panel and a done phase refreshes status', async () => {
  const { api, calls, progressHandlers } = makeApi();
  const { ui, doc } = makeController(api);
  const section = doc.createElement('section');
  doc.body.appendChild(section);
  ui.start();
  ui.attachPanel(section);
  await flush();
  const before = calls.filter((call) => call.type === 'status').length;

  assert.equal(progressHandlers.length, 1);
  progressHandlers[0]({ phase: 'pip-install', message: '正在安装依赖…' });
  assert.match(section.textContent, /正在安装依赖/);

  progressHandlers[0]({ phase: 'done', message: '完成' });
  await flush();
  assert.ok(calls.filter((call) => call.type === 'status').length > before);
});

/* ------------------------------------------------------------------ */
/* LayerStack / Escape / focus isolation                              */
/* ------------------------------------------------------------------ */

test('LayerStack bridge registers priority 1065 and owns Escape', () => {
  const bridge = makeBridge();
  const { api, calls } = makeApi();
  const { ui, doc, win } = makeController(api, { bridge });

  ui.showPromptModal(makeStatus().prompt);
  assert.equal(bridge.calls.register.length, 1);
  const options = bridge.calls.register[0];
  assert.equal(options.priority, 1065);
  assert.equal(options.type, 'modal');
  assert.equal(options.blocksLowerLayers, true);
  assert.equal(options.capturesFocus, true);
  assert.equal(options.blocksAppShortcuts, true);
  assert.equal(options.focusTrap, 'strict');
  assert.equal(typeof options.onEscape, 'function');

  // Fallback handler must not act while the provider owns Escape.
  win.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.ok(byTagText(doc.body, 'h2', '2025'));

  options.onEscape();
  assert.equal(byTagText(doc.body, 'h2', '2025'), null);
  assert.deepEqual(bridge.calls.unregister, ['layer-1']);
  assert.equal(calls.some((call) => call.type === 'prompt'), false);
});

test('Escape closes the topmost SW modal in order: confirm -> python -> prompt', () => {
  const { api } = makeApi();
  const { ui, doc } = makeController(api);

  ui.showPromptModal(makeStatus().prompt);
  ui.showPythonDialog({ message: 'python' });
  ui.showConfirmDialog('remove?', async () => {});
  assert.ok(byTagText(doc.body, 'h2', '确认操作'));
  assert.ok(byTagText(doc.body, 'h2', '需要 Python 3.10+'));
  assert.ok(byTagText(doc.body, 'h2', '2025'));

  assert.equal(ui.closeTopModal(), 'confirm');
  assert.equal(byTagText(doc.body, 'h2', '确认操作'), null);
  assert.ok(byTagText(doc.body, 'h2', '需要 Python 3.10+'));

  assert.equal(ui.closeTopModal(), 'python');
  assert.equal(byTagText(doc.body, 'h2', '需要 Python 3.10+'), null);
  assert.ok(byTagText(doc.body, 'h2', '2025'));

  assert.equal(ui.closeTopModal(), 'prompt');
  assert.equal(byTagText(doc.body, 'h2', '2025'), null);
  assert.equal(ui.closeTopModal(), null);
});

test('fallback Escape closes only the top SW modal, never the lower group-chat layer', () => {
  const { api, calls } = makeApi();
  const { ui, doc, win } = makeController(api);
  ui.showPromptModal(makeStatus().prompt);
  ui.showPythonDialog({ message: 'python' });

  const prevented = [];
  win.dispatchEvent({
    type: 'keydown',
    key: 'Escape',
    preventDefault: () => prevented.push(true),
    stopPropagation: () => {},
  });
  assert.equal(prevented.length, 1);
  assert.equal(byTagText(doc.body, 'h2', '需要 Python 3.10+'), null);
  assert.ok(byTagText(doc.body, 'h2', '2025'), 'prompt must stay open');
  assert.equal(calls.some((call) => call.type === 'prompt'), false);

  win.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(byTagText(doc.body, 'h2', '2025'), null);
  assert.equal(calls.some((call) => call.type === 'prompt'), false);
});

test('late LayerStack readiness re-registers an already-open modal', () => {
  const { api } = makeApi();
  const { ui, doc, win } = makeController(api);
  ui.start();
  ui.showPromptModal(makeStatus().prompt);
  assert.equal(win.__maestroLayerStack, undefined);

  const bridge = makeBridge();
  win.__maestroLayerStack = bridge;
  win.dispatchEvent({ type: 'maestro:layer-stack-ready' });
  assert.equal(bridge.calls.register.length, 1);
  assert.equal(bridge.calls.register[0].priority, 1065);
  assert.ok(byTagText(doc.body, 'h2', '2025'));
});

test('a remounted LayerStack bridge replaces the previous registration', () => {
  const first = makeBridge();
  const second = makeBridge();
  const { api } = makeApi();
  const { ui, win } = makeController(api, { bridge: first });
  ui.start();
  ui.showPromptModal(makeStatus().prompt);
  assert.deepEqual(first.calls.unregister, []);

  win.__maestroLayerStack = second;
  win.dispatchEvent({ type: 'maestro:layer-stack-ready' });
  assert.deepEqual(first.calls.unregister, ['layer-1']);
  assert.equal(second.calls.register.length, 1);
  assert.equal(second.calls.register[0].priority, 1065);
});

test('focus is trapped in the top modal, and restored after the last one closes', () => {
  const { api } = makeApi();
  const { ui, doc, win } = makeController(api);
  const trigger = doc.createElement('button');
  trigger.textContent = 'open';
  doc.body.appendChild(trigger);
  trigger.focus();
  assert.equal(doc.activeElement, trigger);

  ui.showPromptModal(makeStatus().prompt);
  const state = ui.getState();
  assert.ok(state.promptModal.modal.contains(doc.activeElement));

  const outside = doc.createElement('button');
  doc.body.appendChild(outside);
  outside.focus();
  doc.emit('focusin', { target: outside });
  assert.ok(state.promptModal.modal.contains(doc.activeElement), 'focus guard pulls focus back');

  const buttons = state.promptModal.modal.querySelectorAll('button');
  const last = buttons[buttons.length - 1];
  last.focus();
  const tabEvent = { type: 'keydown', key: 'Tab', shiftKey: false, preventDefault() {} };
  win.dispatchEvent(tabEvent);
  assert.equal(doc.activeElement, buttons[0]);

  buttons[0].focus();
  win.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: true, preventDefault() {} });
  assert.equal(doc.activeElement, last);

  ui.closeTopModal();
  assert.equal(doc.activeElement, trigger, 'focus returns to the opener');
});

test('bridge registration uses the opener as focusOrigin and unregisters only after the last modal', () => {
  const bridge = makeBridge();
  const { api } = makeApi();
  const { ui, doc } = makeController(api, { bridge });
  const trigger = doc.createElement('button');
  doc.body.appendChild(trigger);
  trigger.focus();

  ui.showPromptModal(makeStatus().prompt);
  assert.equal(bridge.calls.register[0].focusOrigin, trigger);

  ui.showPythonDialog({ message: 'python' });
  ui.showConfirmDialog('remove?', async () => {});
  ui.closeTopModal();
  ui.closeTopModal();
  assert.deepEqual(bridge.calls.unregister, [], 'still one modal open');

  ui.closeTopModal();
  assert.deepEqual(bridge.calls.unregister, ['layer-1']);
});

test('python and confirm overlays close on backdrop click', () => {
  const { api } = makeApi();
  const { ui, doc } = makeController(api);

  ui.showPythonDialog({ message: 'python' });
  let state = ui.getState();
  state.pythonModal.overlay.dispatchEvent({ type: 'click', target: state.pythonModal.overlay });
  assert.equal(byTagText(doc.body, 'h2', '需要 Python 3.10+'), null);

  ui.showConfirmDialog('remove?', async () => {});
  state = ui.getState();
  state.confirmModal.overlay.dispatchEvent({ type: 'click', target: state.confirmModal.overlay });
  assert.equal(byTagText(doc.body, 'h2', '确认操作'), null);
});

test('theme palette follows :root variable changes with live contrast', () => {
  const light = {
    '--bg-main': '#ffffff',
    '--surface-elevated': '#f6f8fa',
    '--bg-activity': '#eff2f5',
    '--bg-hover': '#eaeef2',
    '--border': '#d0d7de',
    '--text-main': '#24292f',
    '--text-dim': '#57606a',
    '--accent-color': '#0969da',
    '--accent-text': '#0969da',
    '--accent-fg': '#ffffff',
    '--success': '#1a7f37',
    '--warning': '#9a6700',
    '--error': '#cf222e',
  };
  const dark = {
    '--bg-main': '#282a36',
    '--surface-elevated': '#343746',
    '--bg-activity': '#343746',
    '--bg-hover': '#44475a',
    '--border': '#44475a',
    '--text-main': '#f8f8f2',
    '--text-dim': '#6272a4',
    '--accent-color': '#bd93f9',
    '--accent-text': '#ff79c6',
    '--accent-fg': '#282a36',
    '--success': '#50fa7b',
    '--warning': '#ffb86c',
    '--error': '#ff5555',
  };
  const vars = { ...light };
  const { api } = makeApi();
  const { ui, doc } = makeController(api, { themeVars: vars });
  doc.documentElement.dataset.themeMode = 'light';
  const lightPalette = ui.refreshTheme();
  assert.ok(contrastRatio(lightPalette.text, lightPalette.surface) >= 4.5);
  assert.ok(contrastRatio(lightPalette.dim, lightPalette.surface) >= 4.5);
  assert.ok(lightPalette.overlay.startsWith('rgba'), 'overlay is translucent');

  const style = doc.getElementById('maestro-solidworks-theme-style');
  assert.ok(style && style.textContent.includes('--mss-text'));
  const lightCss = style.textContent;

  Object.assign(vars, dark);
  doc.documentElement.dataset.themeMode = 'dark';
  const darkPalette = ui.refreshTheme();
  assert.notEqual(darkPalette.text, lightPalette.text);
  assert.ok(contrastRatio(darkPalette.text, darkPalette.surface) >= 4.5);
  assert.ok(contrastRatio(darkPalette.dim, darkPalette.surface) >= 4.5);
  assert.notEqual(style.textContent, lightCss);
  assert.ok(style.textContent.includes('--mss-surface'));
});
