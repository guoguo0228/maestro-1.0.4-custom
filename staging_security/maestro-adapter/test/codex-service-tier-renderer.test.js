'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../../..');
const assetsDir = path.join(root, 'work/dist/renderer/assets');

let selectorColors;
test.before(async () => {
  const { contrastRatio, ensureContrast, parseColor } = await import('../security-review-ui.mjs');
  selectorColors = { _selectorRatio: contrastRatio, _selectorEnsure: ensureContrast, _selectorParse: parseColor };
});

function rendererContext(globals) {
  return vm.createContext({ ...selectorColors, ...globals });
}

function readAsset(name) {
  return fs.readFileSync(path.join(assetsDir, name), 'utf8');
}

function sameRealm(val) {
  return val === undefined ? undefined : JSON.parse(JSON.stringify(val));
}

function extractFunctionSlice(source, marker, endMarker) {
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `Missing marker: ${marker}`);
  const end = source.indexOf(endMarker, start + marker.length);
  assert.ok(end > start, `Missing end marker after ${marker}: ${endMarker}`);
  return source.slice(start, end);
}

// Lightweight React & JSX runtime stub for executing extracted bundle components offline
function createReactHarness() {
  const stateValues = [];
  let hookCursor = 0;

  function makeVNode(type, props) {
    return { $$vnode: true, type, props: props || {} };
  }

  const jsxRuntime = {
    Fragment: Symbol.for('react.fragment'),
    jsx(type, props) {
      return makeVNode(type, props);
    },
    jsxs(type, props) {
      return makeVNode(type, props);
    },
  };

  const React = {
    useState(init) {
      const idx = hookCursor++;
      if (!(idx in stateValues)) {
        stateValues[idx] = typeof init === 'function' ? init() : init;
      }
      const setState = (updater) => {
        stateValues[idx] = typeof updater === 'function' ? updater(stateValues[idx]) : updater;
      };
      return [stateValues[idx], setState];
    },
    useRef(init) {
      const idx = hookCursor++;
      if (!(idx in stateValues)) {
        stateValues[idx] = { current: init };
      }
      return stateValues[idx];
    },
    useEffect() {},
    useMemo(fn) { return fn(); },
    useCallback(fn) { return fn; },
    memo(fn) { return fn; },
  };

  function resetHooks() {
    hookCursor = 0;
  }

  function renderTree(node) {
    if (node == null || typeof node === 'boolean') return null;
    if (Array.isArray(node)) return node.map(renderTree).filter((x) => x !== null);
    if (typeof node !== 'object' || !node.$$vnode) return node;
    if (typeof node.type === 'function') {
      return renderTree(node.type(node.props));
    }
    const { children, ...rest } = node.props || {};
    return {
      type: node.type,
      props: rest,
      children: renderTree(children),
    };
  }

  function findAll(tree, pred, acc = []) {
    if (!tree) return acc;
    if (Array.isArray(tree)) {
      for (const item of tree) findAll(item, pred, acc);
      return acc;
    }
    if (typeof tree === 'object' && tree.type !== undefined) {
      if (pred(tree)) acc.push(tree);
      if (tree.children !== undefined) findAll(tree.children, pred, acc);
    }
    return acc;
  }

  function collectText(tree) {
    if (tree == null || typeof tree === 'boolean') return '';
    if (typeof tree === 'string' || typeof tree === 'number') return String(tree);
    if (Array.isArray(tree)) return tree.map(collectText).join('');
    if (typeof tree === 'object') return collectText(tree.children);
    return '';
  }

  return { jsxRuntime, React, resetHooks, renderTree, findAll, collectText };
}

test('sessionStore normalization, precedence (tab > session > provider), turn settings, and providerSessions snapshot', () => {
  const ss = readAsset('sessionStore-BOfv1dld.js');
  const slice = extractFunctionSlice(ss, 'function _normCodexTier(', 'function ul(');
  const ctx = rendererContext({});
  vm.runInContext(`${slice}\nthis.exports = { _normCodexTier, tl, al, sl, cl, ll };`, ctx);
  const { _normCodexTier, tl, al, sl, cl, ll } = ctx.exports;

  // Alias normalization
  assert.equal(_normCodexTier('standard'), 'default');
  assert.equal(_normCodexTier('default'), 'default');
  assert.equal(_normCodexTier('FAST'), 'priority');
  assert.equal(_normCodexTier('priority'), 'priority');
  assert.equal(_normCodexTier('ultrafast'), 'ultrafast');
  assert.equal(_normCodexTier(''), undefined);
  assert.equal(_normCodexTier('bogus'), undefined);

  // Precedence: tab > session, explicit 'default' overrides session 'priority'
  const codexSess = { toolType: 'codex', customModel: 'gpt-5', customEffort: 'high', customServiceTier: 'fast' };
  assert.deepEqual(sameRealm(tl({}, codexSess)), { model: 'gpt-5', effort: 'high', serviceTier: 'priority' });
  assert.deepEqual(sameRealm(tl({ customServiceTier: 'standard' }, codexSess)), { model: 'gpt-5', effort: 'high', serviceTier: 'default' });
  assert.deepEqual(sameRealm(tl({ customServiceTier: 'ultrafast' }, codexSess)), { model: 'gpt-5', effort: 'high', serviceTier: 'ultrafast' });

  // Non-Codex never emits serviceTier
  assert.equal(tl({ customServiceTier: 'fast' }, { toolType: 'claude-code' }).serviceTier, undefined);

  // sl / cl / ll for queued turns
  assert.deepEqual(sameRealm(sl({ customServiceTier: 'fast' }, codexSess)), {
    turnProvider: 'codex',
    turnModel: 'gpt-5',
    turnEffort: 'high',
    turnServiceTier: 'priority',
  });
  assert.deepEqual(sameRealm(cl({ customServiceTier: 'standard' }, codexSess)), {
    model: 'gpt-5',
    effort: 'high',
    serviceTier: 'default',
  });
  assert.equal(ll({ turnSettings: { model: 'm2', effort: 'low', serviceTier: 'standard' } }, {}, codexSess).turnServiceTier, 'default');
  assert.equal(ll({ turnSettings: { model: 'm2', effort: 'low', serviceTier: 'fast' } }, {}, { toolType: 'claude-code' }).turnServiceTier, undefined);

  // providerSessions round trip
  const switchedToClaude = al({
    agentSessionId: 'sid-1',
    usageStats: { tokens: 10 },
    customModel: 'gpt-5',
    customEffort: 'high',
    customServiceTier: 'priority',
  }, 'codex', 'claude-code');
  assert.equal(switchedToClaude.customServiceTier, undefined);
  assert.equal(switchedToClaude.providerSessions.codex.customServiceTier, 'priority');

  const switchedBack = al(switchedToClaude, 'claude-code', 'codex');
  assert.equal(switchedBack.customServiceTier, 'priority');

  // All 3 process.spawn sites forward sessionCustomServiceTier & retry signature watches customServiceTier
  assert.ok(ss.includes('t.customServiceTier??``'));
  assert.equal((ss.match(/sessionCustomServiceTier:/g) || []).length, 3);
});

test('index bundle capability evaluation covers all 4 catalog cases, ZS fallback, and QS precedence', async () => {
  const idx = readAsset('index-Bvvul4zH.js');
  const helperSlice = extractFunctionSlice(idx, 'const _CODEX_SPEED_NOTICE=', 'const __vite__mapDeps=');
  const ss = readAsset('sessionStore-BOfv1dld.js');
  const tlSlice = extractFunctionSlice(ss, 'function _normCodexTier(', 'function nl(');
  const zsSlice = extractFunctionSlice(idx, 'function ZS(', 'var $S=');

  // Use simple synchronous useEffect runner to exercise ZS + QS in memory
  const effects = [];
  const state = [];
  let cursor = 0;
  const Q = {
    useState: (init) => {
      const i = cursor++;
      if (!(i in state)) state[i] = typeof init === 'function' ? init() : init;
      return [state[i], (v) => { state[i] = typeof v === 'function' ? v(state[i]) : v; }];
    },
    useRef: (init) => {
      const i = cursor++;
      if (!(i in state)) state[i] = { current: init };
      return state[i];
    },
    useEffect: (fn) => { effects.push(fn); },
    useCallback: (fn) => fn,
  };

  let capMode = 'ok';
  const capCalls = [];
  const windowStub = {
    maestro: {
      agents: {
        get: async () => ({ configOptions: [] }),
        getModels: async () => ['m-ultra', 'm-std', 'm-nospeed'],
        getConfigOptions: async () => [],
        getConfig: async () => ({ model: 'm-ultra', reasoningEffort: 'high', serviceTier: 'fast' }),
        getModelCapabilities: async (agentId, customPath, sshRemoteId) => {
          capCalls.push({ agentId, customPath, sshRemoteId });
          if (capMode === 'reject') throw new Error('boom');
          return {
            models: {
              'm-ultra': { serviceTiers: [{ id: 'priority', name: 'Fast' }, { id: 'ultrafast', name: 'Ultrafast' }] },
              'm-std': { serviceTiers: [{ id: 'priority', name: 'Fast' }] },
              'm-nospeed': { serviceTiers: [] },
            },
            source: 'cache',
          };
        },
        onModelsRefreshed: () => () => {},
      },
    },
  };

  const ctx = rendererContext({
    Q,
    window: windowStub,
    Promise,
    Object,
    Array,
    Set,
    XS: () => ['low', 'medium', 'high'],
    Ot: (c) => c?.reasoningEffort,
    rt: () => {},
    JS: () => ({}),
    YS: () => '',
  });

  vm.runInContext(
    `${helperSlice}\n${tlSlice}\nconst se = tl;\n${zsSlice}\nthis.exports = { _evalCodexCaps, _formatCodexTierLabel, ZS, QS };`,
    ctx
  );
  const { _evalCodexCaps, _formatCodexTierLabel, ZS, QS } = ctx.exports;
  const arr = (a) => sameRealm(a);

  // Run ZS & flush its async effect
  ZS('codex', 'm-ultra', undefined, 'C:/custom/codex.exe');
  assert.equal(effects.length, 2);
  effects[0](); // invoke main loader effect
  await new Promise((r) => setTimeout(r, 15));
  cursor = 0;
  const res = ZS('codex', 'm-ultra', undefined, 'C:/custom/codex.exe');
  assert.deepEqual(capCalls[0], { agentId: 'codex', customPath: 'C:/custom/codex.exe', sshRemoteId: undefined });
  assert.equal(res.defaultServiceTier, 'priority');
  assert.equal(res.modelCapabilities.source, 'cache');

  // QS inherits defaultServiceTier when tab/session do not override
  assert.equal(QS({}, { toolType: 'codex' }, res).serviceTier, 'priority');
  assert.equal(QS({ customServiceTier: 'standard' }, { toolType: 'codex', customServiceTier: 'fast' }, res).serviceTier, 'default');

  // Rejecting capabilities falls back gracefully without throwing
  capMode = 'reject';
  cursor = 0;
  effects.length = 0;
  ZS('codex', 'm-ultra', 'ssh-1', undefined);
  effects[0]();
  await new Promise((r) => setTimeout(r, 15));
  cursor = 0;
  const fallbackRes = ZS('codex', 'm-ultra', 'ssh-1', undefined);
  assert.deepEqual(sameRealm(fallbackRes.modelCapabilities), { models: {}, source: 'fallback' });

  // All 4 capability cases via _evalCodexCaps
  const cached = res.modelCapabilities;
  const c1 = _evalCodexCaps(cached, 'm-ultra', '');
  assert.deepEqual(arr(c1.options), ['', 'default', 'priority', 'ultrafast']);
  assert.equal(c1.unsupported, false);

  const c2 = _evalCodexCaps(cached, 'm-std', '');
  assert.deepEqual(arr(c2.options), ['', 'default', 'priority']);
  assert.equal(c2.supportsUltrafast, false);
  const c2SelectedUltra = _evalCodexCaps(cached, 'm-std', 'ultrafast');
  assert.deepEqual(arr(c2SelectedUltra.options), ['', 'default', 'priority', 'ultrafast']);

  const c3 = _evalCodexCaps(cached, 'm-nospeed', '');
  assert.equal(c3.unsupported, true);

  const c4 = _evalCodexCaps({ models: {}, source: 'fallback' }, 'unknown-model', '');
  assert.equal(c4.unsupported, false);
  assert.deepEqual(arr(c4.options), ['', 'default', 'priority']);

  assert.equal(_formatCodexTierLabel('default'), '标准');
  assert.equal(_formatCodexTierLabel('priority'), '快速');
  assert.equal(_formatCodexTierLabel('ultrafast'), '超快');
});

test('Ej unified Codex-style selector renders model list, effort slider, and one-click fast toggle, and C8 forwards all serviceTier props', () => {
  const idx = readAsset('index-Bvvul4zH.js');
  const helperSlice = extractFunctionSlice(idx, 'const _CODEX_SPEED_NOTICE=', 'const __vite__mapDeps=');
  const ejSlice = extractFunctionSlice(idx, 'var _CODEX_SPARKLES=', 'function Oj(');
  const xeSlice = extractFunctionSlice(idx, 'var XE=(0,Q.memo)(', ',ZE=[');

  // Verify C8 forwards serviceTier props all the way to the single-agent chat input box
  assert.ok(idx.includes('currentServiceTier:_c8Cst,defaultServiceTier:_c8Dst,isServiceTierOverride:_c8IsOvr,modelCapabilities:_c8Mcap,onServiceTierChange:_c8OnSvc'));

  const h = createReactHarness();
  const Icon = (name) => (props) => h.jsxRuntime.jsx('svg', { 'data-icon': name, ...props });
  const theme = {
    colors: {
      bgMain: '#111', bgSidebar: '#222', border: '#333',
      textMain: '#fff', textDim: '#888', accent: '#3b82f6', warning: '#eab308',
    },
  };

  const ctx = rendererContext({
    $: h.jsxRuntime,
    Q: h.React,
    rb: Icon('model'),
    Fv: Icon('effort'),
    ag: Icon('zap'),
    Vi: Icon('refresh'),
    Yi: Icon('chevRight'),
    Xi: Icon('chevDown'),
    Np: Icon('check'),
    ug: () => ({}),
    mD: () => '',
    pD: () => null,
    qi: () => {},
    document: undefined,
  });

  vm.runInContext(`${helperSlice}\n${xeSlice}\n${ejSlice}\nthis.exports = { Ej, XE, _CodexModelCard };`, ctx);
  const { Ej, XE } = ctx.exports;

  // Non-Codex: unified selector & effort slider render, top-left fast toggle hidden
  let pickedModel = null;
  let pickedEffort = null;
  h.resetHooks();
  const nonCodex = h.renderTree(Ej({
    isVisible: true, theme, agentId: 'claude-code',
    currentModel: 'sonnet', currentEffort: 'medium',
    availableModels: ['sonnet', 'opus'], availableEfforts: ['low', 'medium', 'high'],
    onModelChange: (m) => { pickedModel = m; }, onEffortChange: (e) => { pickedEffort = e; }, onServiceTierChange: () => {},
    modelMenuOpen: true, setModelMenuOpen: () => {},
    effortMenuOpen: false, setEffortMenuOpen: () => {},
  }));
  assert.equal(h.findAll(nonCodex, (n) => n.props['data-testid'] === 'codex-model-card').length, 1);
  assert.equal(h.findAll(nonCodex, (n) => n.props['data-testid'] === 'service-tier-toggle').length, 0);
  const sliderNonCodex = h.findAll(nonCodex, (n) => n.type === 'input' && n.props.type === 'range')[0];
  assert.ok(sliderNonCodex);
  assert.equal(sliderNonCodex.props.value, 2); // ['', 'low', 'medium', 'high'] -> index 2 = medium
  sliderNonCodex.props.onChange({ target: { value: '3' } });
  assert.equal(pickedEffort, 'high');

  // Open model dropdown list via top model button and select 'opus'
  const modelTrigger = h.findAll(nonCodex, (n) => n.props['data-testid'] === 'unified-model-trigger')[0];
  modelTrigger.props.onClick();
  h.resetHooks();
  const nonCodexList = h.renderTree(Ej({
    isVisible: true, theme, agentId: 'claude-code',
    currentModel: 'sonnet', currentEffort: 'medium',
    availableModels: ['sonnet', 'opus'], availableEfforts: ['low', 'medium', 'high'],
    onModelChange: (m) => { pickedModel = m; }, onEffortChange: (e) => { pickedEffort = e; }, onServiceTierChange: () => {},
    modelMenuOpen: true, setModelMenuOpen: () => {},
    effortMenuOpen: false, setEffortMenuOpen: () => {},
  }));
  const opusBtn = h.findAll(nonCodexList, (n) => n.props['data-model-option'] === 'opus')[0];
  assert.ok(opusBtn);
  opusBtn.props.onClick();
  assert.equal(pickedModel, 'opus');

  // Codex inheriting global 'priority' with ultrafast support: top-left ⚡ active, clicking steps to ultrafast
  let selectedTier = null;
  let refreshed = false;
  h.resetHooks();
  const codexInherit = h.renderTree(Ej({
    isVisible: true, theme, agentId: 'codex',
    currentModel: 'gpt-5.5', currentEffort: 'high',
    availableModels: ['gpt-5.5'], availableEfforts: ['low', 'high'],
    currentServiceTier: 'priority', defaultServiceTier: 'priority', isServiceTierOverride: false,
    modelCapabilities: { models: { 'gpt-5.5': { serviceTiers: [{ id: 'priority' }, { id: 'ultrafast' }] } }, source: 'cache' },
    onModelChange: () => {}, onEffortChange: () => {},
    onServiceTierChange: (val) => { selectedTier = val; },
    onRefreshModels: () => { refreshed = true; },
    modelMenuOpen: true, setModelMenuOpen: () => {},
    effortMenuOpen: false, setEffortMenuOpen: () => {},
  }));
  const fastToggle = h.findAll(codexInherit, (n) => n.props['data-testid'] === 'service-tier-toggle')[0];
  assert.ok(fastToggle);
  assert.equal(fastToggle.props['aria-pressed'], true);
  assert.equal(fastToggle.props['data-service-tier-state'], 'inherit');
  assert.match(fastToggle.props.title, /exec resume/);
  fastToggle.props.onClick();
  assert.equal(selectedTier, 'ultrafast');

  // Refresh button works
  const refreshBtn = h.findAll(codexInherit, (n) => n.props['data-testid'] === 'unified-refresh-models')[0];
  assert.ok(refreshBtn);
  refreshBtn.props.onClick();
  assert.equal(refreshed, true);

  // Standard Codex (without ultrafast): clicking ⚡ when off turns on priority; clicking when on sets explicit default
  h.resetHooks();
  const codexOff = h.renderTree(Ej({
    isVisible: true, theme, agentId: 'codex',
    currentModel: 'gpt-5.4', currentEffort: 'high',
    availableModels: ['gpt-5.4'], availableEfforts: ['low', 'high'],
    currentServiceTier: 'default', defaultServiceTier: 'priority', isServiceTierOverride: true,
    modelCapabilities: { models: { 'gpt-5.4': { serviceTiers: [{ id: 'priority' }] } }, source: 'cache' },
    onModelChange: () => {}, onEffortChange: () => {},
    onServiceTierChange: (val) => { selectedTier = val; },
    modelMenuOpen: true, setModelMenuOpen: () => {},
    effortMenuOpen: false, setEffortMenuOpen: () => {},
  }));
  const toggleOff = h.findAll(codexOff, (n) => n.props['data-testid'] === 'service-tier-toggle')[0];
  assert.equal(toggleOff.props['aria-pressed'], false);
  toggleOff.props.onClick();
  assert.equal(selectedTier, 'priority');

  // Unsupported model disables top-left ⚡ when not overridden
  h.resetHooks();
  const codexUnsupported = h.renderTree(Ej({
    isVisible: true, theme, agentId: 'codex',
    currentModel: 'legacy-mini', currentEffort: 'high',
    availableModels: ['legacy-mini'], availableEfforts: ['high'],
    currentServiceTier: '', defaultServiceTier: '', isServiceTierOverride: false,
    modelCapabilities: { models: { 'legacy-mini': { serviceTiers: [] } }, source: 'cache' },
    onModelChange: () => {}, onEffortChange: () => {}, onServiceTierChange: () => {},
    modelMenuOpen: true, setModelMenuOpen: () => {},
    effortMenuOpen: false, setEffortMenuOpen: () => {},
  }));
  const toggleDisabled = h.findAll(codexUnsupported, (n) => n.props['data-testid'] === 'service-tier-toggle')[0];
  assert.equal(toggleDisabled.props.disabled, true);
  assert.match(toggleDisabled.props.title, /不支持快速模式/);

  // Queue / turn pill XE renders speed pill cleanly
  const pills = h.renderTree(XE({ theme, model: 'gpt-5', effort: 'high', serviceTier: 'priority' }));
  assert.equal(h.findAll(pills, (n) => n.props['data-testid'] === 'turn-service-tier-pill').length, 1);
});

test('Agent config modals, Group Chat moderator/participant, BatchRunnerModal, and Cue UI wire Codex speed safely', async () => {
  const idx = readAsset('index-Bvvul4zH.js');
  const modal = readAsset('Modal-MwE3lmzN.js');
  const cueModal = readAsset('CueModal-BhPLXHv6.js');
  const cueYaml = readAsset('CueYamlEditor-DalNmLEq.js');

  // New/Edit Agent modals isolate serviceTier to session/tab without writing to global agents.setConfig
  assert.ok(idx.includes('if(t===`serviceTier`)return;let{serviceTier:_igSvc,...r}'));
  assert.ok(idx.includes('e===`serviceTier`&&(x.current.customServiceTier=_normCodexTier(t)??``)'));
  assert.ok(idx.includes('if(e===`model`||e===`contextWindow`||e===n||e===`serviceTier`)return;let{model:r,contextWindow:i,[n]:a,serviceTier:_igSvc,...o}'));
  assert.ok(modal.includes('..._svcTier!==void 0&&{customServiceTier:k?_normCodexTier(_svcTier):void 0}'));
  assert.ok(modal.includes('customServiceTier:e===`codex`?_normCodexTier(_svcTier):void 0'));

  // Group Chat nN keeps zero _msrHostRef and handles customServiceTier + null clearing
  assert.equal(/_msrHostRef\b/.test(idx), false);
  const nnStart = idx.indexOf('function nN(');
  const nnSlice = idx.slice(nnStart, nnStart + 12000);
  assert.ok(nnSlice.includes('!V&&B'));
  assert.ok(idx.includes('function tN(e){return e===`model`||e===`effort`||e===`reasoningEffort`||e===`serviceTier`}'));
  assert.ok(nnSlice.includes('_clrSvc?{customServiceTier:null}:{}'));

  // Group Chat participant sidebar (Aee + I9) embeds unified Codex model card and forwards 6th arg for Codex
  const aeeSlice = extractFunctionSlice(idx, 'function Aee(', 'function jee(');
  const cardSlice = extractFunctionSlice(idx, 'var _CODEX_SPARKLES=', 'var Ej=(0,Q.memo)(');
  assert.ok(aeeSlice.includes('t.agentId==="codex"?[_normCodexTier(_svc)||""]:[]'));
  assert.ok(aeeSlice.includes('_CodexModelCard'));
  assert.ok(idx.includes('t.customModel||t.customEffort||t.customServiceTier'));

  // Interactive Aee test: unified card model switch live updates fast capabilities, slider updates effort, Save sends 6 args
  const helperSlice = extractFunctionSlice(idx, 'const _CODEX_SPEED_NOTICE=', 'const __vite__mapDeps=');
  const ha = createReactHarness();
  const IconAee = (name) => (props) => ha.jsxRuntime.jsx('svg', { 'data-icon': name, ...props });
  let savedArgs = null;
  const aeeCtx = rendererContext({
    $: ha.jsxRuntime,
    Q: ha.React,
    ag: IconAee('zap'),
    Vi: IconAee('refresh'),
    Yi: IconAee('chevRight'),
    Np: IconAee('check'),
    ug: () => ({}),
    Y: (sel) => sel({ sessions: [{ id: 'sess-1', customModel: 'm-std', customEffort: 'high', customServiceTier: '' }] }),
    Dr: (participant, sessions) => sessions.find((s) => s.id === participant.sessionId),
    ZS: () => ({
      loaded: true,
      models: ['m-std', 'm-ultra', 'm-nospeed'],
      efforts: ['low', 'high'],
      defaultModel: 'm-std',
      defaultEffort: 'high',
      defaultServiceTier: '',
      refreshModels: () => {},
      refreshingModels: false,
      modelCapabilities: {
        models: {
          'm-std': { serviceTiers: [{ id: 'priority', name: 'Fast' }] },
          'm-ultra': { serviceTiers: [{ id: 'priority', name: 'Fast' }, { id: 'ultrafast', name: 'Ultrafast' }] },
          'm-nospeed': { serviceTiers: [] },
        },
        source: 'cache',
      },
    }),
    window: {
      maestro: {
        agents: { getCapabilities: async () => ({ supportsModelSelection: true }) },
        groupChat: { setParticipantModelSettings: async (...args) => { savedArgs = args; } },
      },
    },
  });
  vm.runInContext(`${helperSlice}\n${cardSlice}\n${aeeSlice}\nthis.exports = { Aee };`, aeeCtx);
  const aeeTheme = { colors: { textMain: '#fff', textDim: '#888', bgMain: '#111', bgSidebar: '#222', border: '#333', warning: '#eab308', error: '#ef4444', accent: '#3b82f6' } };
  const aeeProps = {
    groupChatId: 'gc-1',
    participant: { name: 'Codex', agentId: 'codex', sessionId: 'sess-1', customModel: '', customEffort: '', customServiceTier: '' },
    theme: aeeTheme,
    onClose: () => {},
  };

  ha.resetHooks();
  const aeeInit = ha.renderTree(aeeCtx.exports.Aee(aeeProps));
  const initFastBtn = ha.findAll(aeeInit, (n) => n.props['data-testid'] === 'service-tier-toggle')[0];
  assert.ok(initFastBtn);
  assert.equal(initFastBtn.props.disabled, false);
  assert.equal(initFastBtn.props['aria-pressed'], false);

  // Open model list and pick m-ultra
  ha.findAll(aeeInit, (n) => n.props['data-testid'] === 'unified-model-trigger')[0].props.onClick();
  ha.resetHooks();
  const aeeList1 = ha.renderTree(aeeCtx.exports.Aee(aeeProps));
  ha.findAll(aeeList1, (n) => n.props['data-model-option'] === 'm-ultra')[0].props.onClick();

  // Click fast toggle twice: priority -> ultrafast (proves live capability refresh on m-ultra)
  ha.resetHooks();
  const aeeUltra1 = ha.renderTree(aeeCtx.exports.Aee(aeeProps));
  ha.findAll(aeeUltra1, (n) => n.props['data-testid'] === 'service-tier-toggle')[0].props.onClick();
  ha.resetHooks();
  const aeeUltra2 = ha.renderTree(aeeCtx.exports.Aee(aeeProps));
  assert.equal(ha.findAll(aeeUltra2, (n) => n.props['data-testid'] === 'service-tier-toggle')[0].props['data-service-tier-value'], 'priority');
  ha.findAll(aeeUltra2, (n) => n.props['data-testid'] === 'service-tier-toggle')[0].props.onClick();
  ha.resetHooks();
  const aeeUltra3 = ha.renderTree(aeeCtx.exports.Aee(aeeProps));
  assert.equal(ha.findAll(aeeUltra3, (n) => n.props['data-testid'] === 'service-tier-toggle')[0].props['data-service-tier-value'], 'ultrafast');

  // Slide effort to 'low' (index 1) and click Save -> sends 6 args with ultrafast
  ha.findAll(aeeUltra3, (n) => n.type === 'input' && n.props.type === 'range')[0].props.onChange({ target: { value: '1' } });
  ha.resetHooks();
  const aeeReadySave = ha.renderTree(aeeCtx.exports.Aee(aeeProps));
  const saveBtn = ha.findAll(aeeReadySave, (n) => n.type === 'button' && ha.collectText(n) === '保存')[0];
  assert.ok(saveBtn);
  await saveBtn.props.onClick();
  assert.deepEqual(savedArgs, ['gc-1', 'Codex', 'sess-1', 'm-ultra', 'low', 'ultrafast']);

  // Switch model to m-nospeed and clear override -> fast toggle becomes disabled immediately
  ha.resetHooks();
  const aeePreNoSpeed = ha.renderTree(aeeCtx.exports.Aee(aeeProps));
  ha.findAll(aeePreNoSpeed, (n) => n.props['data-testid'] === 'unified-model-trigger')[0].props.onClick();
  ha.resetHooks();
  const aeeList2 = ha.renderTree(aeeCtx.exports.Aee(aeeProps));
  ha.findAll(aeeList2, (n) => n.props['data-model-option'] === 'm-nospeed')[0].props.onClick();
  ha.resetHooks();
  const aeeNoSpeedOvr = ha.renderTree(aeeCtx.exports.Aee(aeeProps));
  // Click ⚡ once to clear lingering ultrafast override on unsupported model
  ha.findAll(aeeNoSpeedOvr, (n) => n.props['data-testid'] === 'service-tier-toggle')[0].props.onClick();
  ha.resetHooks();
  const aeeNoSpeedCleared = ha.renderTree(aeeCtx.exports.Aee(aeeProps));
  assert.equal(ha.findAll(aeeNoSpeedCleared, (n) => n.props['data-testid'] === 'service-tier-toggle')[0].props.disabled, true);

  // BatchRunnerModal & Autorun spawn forward serviceTier
  assert.ok(modal.includes('本次运行的 Codex 速度'));
  assert.ok(modal.includes('serviceTierOverride:T.serviceTier'));
  assert.ok(modal.includes('sessionCustomServiceTier:s.toolType===`codex`?(o?.serviceTierOverride??s.customServiceTier):void 0'));

  // CueModal turnSettings helpers & component execute cleanly
  const cueHelperSlice = extractFunctionSlice(cueModal, 'function _normCodexTier(', 'var $={');
  const ctx = rendererContext({});
  vm.runInContext(`${cueHelperSlice}\nthis.exports = { Xs, Zs, Qs };`, ctx);
  const { Xs, Zs, Qs } = ctx.exports;
  assert.deepEqual(sameRealm(Xs({ tier: 'high', serviceTier: 'fast' })), { tier: 'high', serviceTier: 'priority' });
  assert.equal(Zs({ serviceTier: 'fast' }, { serviceTier: 'priority' }), true);
  assert.equal(Zs({ serviceTier: 'fast' }, { serviceTier: 'default' }), false);
  assert.equal(Qs({ model: 'gpt-5', serviceTier: 'standard' }), 'model gpt-5, serviceTier default');
  assert.ok(cueModal.includes('serviceTier:_normCodexTier(S.serviceTier)??null'));
  assert.ok(cueYaml.includes('sessionCustomServiceTier:y.toolType===`codex`?y.customServiceTier:void 0'));
});

test('$3 narrow composer sheet embeds unified Codex model card and Cue kf panel renders Codex speed controls interactively', async () => {
  const idx = readAsset('index-Bvvul4zH.js');
  const helperSlice = extractFunctionSlice(idx, 'const _CODEX_SPEED_NOTICE=', 'const __vite__mapDeps=');
  const cardSlice = extractFunctionSlice(idx, 'var _CODEX_SPARKLES=', 'var Ej=(0,Q.memo)(');
  const s3Slice = extractFunctionSlice(idx, 'var Q3={', ',e6=(0,Q.memo)(');
  const yxSlice = extractFunctionSlice(idx, 'function Y3(', 'function Z3(');
  const h = createReactHarness();
  const Icon = (name) => (props) => h.jsxRuntime.jsx('svg', { 'data-icon': name, ...props });
  const theme = {
    colors: {
      bgMain: '#111', bgSidebar: '#222', border: '#333',
      textMain: '#fff', textDim: '#888', accent: '#3b82f6', accentText: '#60a5fa',
      warning: '#eab308', error: '#ef4444',
    },
  };
  const ctx = rendererContext({
    $: h.jsxRuntime,
    Q: h.React,
    f1: ({ children }) => h.jsxRuntime.jsx('div', { 'data-testid': 'sheet-root', children }),
    bc: Icon('hist'), Qo: Icon('shield'), Dd: Icon('think'), Fv: Icon('effort'),
    rb: Icon('model'), Np: Icon('check'), ag: Icon('zap'), Yi: Icon('chev'), Xi: Icon('chevDown'), Vi: Icon('refresh'),
    ug: () => ({}),
    Ir: (m) => m,
    pi: ['off', 'on'],
  });
  vm.runInContext(`${helperSlice}\n${cardSlice}\n${yxSlice}\n${s3Slice};\nthis.exports = { $3 };`, ctx);
  const { $3 } = ctx.exports;

  // Render narrow sheet with unified Codex model card and toggle ⚡ fast -> ultrafast
  let changed = null;
  let effChanged = null;
  h.resetHooks();
  const sheetTree = h.renderTree($3({
    open: true, onClose: () => {}, theme, agentId: 'codex',
    currentModel: 'gpt-5.5', availableModels: ['gpt-5.5'], onModelChange: () => {},
    currentEffort: 'high', availableEfforts: ['low', 'high'], onEffortChange: (v) => { effChanged = v; },
    currentServiceTier: 'fast', defaultServiceTier: '', isServiceTierOverride: true,
    modelCapabilities: { models: { 'gpt-5.5': { serviceTiers: [{ id: 'priority' }, { id: 'ultrafast' }] } }, source: 'cache' },
    onServiceTierChange: (v) => { changed = v; },
  }));
  const cardWrap = h.findAll(sheetTree, (n) => n.props['data-testid'] === 'composer-options-model-card')[0];
  assert.ok(cardWrap);
  const fastBtn = h.findAll(cardWrap, (n) => n.props['data-testid'] === 'service-tier-toggle')[0];
  assert.ok(fastBtn);
  assert.equal(fastBtn.props['aria-pressed'], true);
  fastBtn.props.onClick();
  assert.equal(changed, 'ultrafast');
  const rangeInput = h.findAll(cardWrap, (n) => n.type === 'input' && n.props.type === 'range')[0];
  assert.ok(rangeInput);
  rangeInput.props.onChange({ target: { value: '1' } });
  assert.equal(effChanged, 'low');

  // CueModal kf turn settings panel renders 速度 for Codex and hides for non-Codex
  const cueModal = readAsset('CueModal-BhPLXHv6.js');
  const cueHelperSlice = extractFunctionSlice(cueModal, 'function _normCodexTier(', 'var $={');
  const kfSlice = extractFunctionSlice(cueModal, 'function kf(', 'function Af(');
  const hc = createReactHarness();
  const cueCtx = rendererContext({
    J: hc.jsxRuntime,
    q: hc.React,
    Df: 'exact',
    Of: { low: 'Low', medium: 'Medium', high: 'High' },
    pe: ['low', 'medium', 'high'],
    ue: () => 'gpt-5.5',
    G: () => 'medium',
    ve: () => true,
    Se: (v) => v || undefined,
    mf: () => ({}),
    pf: () => ({}),
    _t: ({ value, options, onChange, ...rest }) => hc.jsxRuntime.jsx('select', { value, options, onChange, ...rest }),
    window: { maestro: { agents: { getModelCapabilities: async () => ({ models: {}, source: 'fallback' }) } } },
  });
  vm.runInContext(`${cueHelperSlice}\n${kfSlice}\nthis.exports = { kf };`, cueCtx);

  hc.resetHooks();
  const codexKf = hc.renderTree(cueCtx.exports.kf({
    data: { toolType: 'codex', serviceTier: 'fast' },
    theme,
    onChange: (patch) => { changed = patch; },
  }));
  const stSelect = hc.findAll(codexKf, (n) => n.props['aria-label'] === '速度')[0];
  assert.ok(stSelect);
  assert.equal(stSelect.props.value, 'priority');
  stSelect.props.onChange('standard');
  assert.deepEqual(sameRealm(changed), { serviceTier: 'default' });

  hc.resetHooks();
  const claudeKf = hc.renderTree(cueCtx.exports.kf({
    data: { toolType: 'claude-code' },
    theme,
    onChange: () => {},
  }));
  assert.equal(hc.findAll(claudeKf, (n) => n.props['aria-label'] === '速度').length, 0);
});

test('speed switch handles legacy providers, standard-only and ultrafast-only catalogs, and inheritance reset', () => {
  const index = readAsset('index-Bvvul4zH.js');
  const helpers = extractFunctionSlice(index, 'const _CODEX_SPEED_NOTICE=', 'const __vite__mapDeps=');
  const code = extractFunctionSlice(index, 'var _CODEX_SPARKLES=', 'function Oj(');
  const h = createReactHarness();
  const icon = props => h.jsxRuntime.jsx('svg', props);
  const ctx = rendererContext({ $: h.jsxRuntime, Q: h.React, ag: icon, rb: icon, Xi: icon, Np: icon, ug: () => ({}), mD: () => '' });
  vm.runInContext(helpers + '\n' + code + '\nthis.card = _CodexModelCard; this.picker = Ej;', ctx);
  const theme = { colors: { textMain: '#eee', textDim: '#aaa', accent: '#07f', bgMain: '#111', bgSidebar: '#222', border: '#444' } };
  const byId = (tree, id) => h.findAll(tree, node => node.props['data-testid'] === id)[0];
  let picked;
  const catalog = { source: 'cache', models: {
    std: { serviceTiers: [{ id: 'default' }] }, ultra: { serviceTiers: [{ id: 'ultrafast' }] }, fast: { serviceTiers: [{ id: 'priority' }] },
  } };
  const base = { theme, agentId: 'codex', currentModel: 'fast', availableModels: [], currentServiceTier: 'priority',
    defaultServiceTier: '', isServiceTierOverride: true, inlineInheritClear: true, modelCapabilities: catalog, onServiceTierChange(value) { picked = value; } };
  const render = overrides => { h.resetHooks(); return h.renderTree(ctx.card({ ...base, ...overrides })); };
  let card = render({});
  byId(card, 'service-tier-toggle').props.onClick();
  assert.equal(picked, 'default');
  byId(card, 'inherit-service-tier').props.onClick();
  assert.equal(picked, '');
  assert.equal(byId(render({ agentId: 'claude-code' }), 'service-tier-toggle'), undefined);
  card = render({ currentModel: 'std', currentServiceTier: '', defaultServiceTier: 'priority', isServiceTierOverride: false });
  const disabled = byId(card, 'service-tier-toggle');
  assert.equal(disabled.props.disabled, true);
  assert.equal(disabled.props['aria-pressed'], false);
  assert.equal(byId(card, 'unified-effort-slider'), undefined);
  byId(render({ currentModel: 'ultra', currentServiceTier: 'default' }), 'service-tier-toggle').props.onClick();
  assert.equal(picked, 'ultrafast');

  const composer = { isVisible: true, modelMenuOpen: true, setModelMenuOpen() {}, availableEfforts: [],
    availableModels: [], onModelChange: value => { picked = value; }, theme, agentId: 'opencode' };
  const openComposer = () => { h.resetHooks(); return h.renderTree(ctx.picker(composer)); };
  byId(openComposer(), 'unified-model-trigger').props.onClick();
  let tree = openComposer();
  const field = () => h.findAll(tree, node => node.type === 'input' && node.props.type === 'text')[0];
  field().props.onChange({ target: { value: ' custom-local ' } });
  tree = openComposer();
  field().props.onKeyDown({ key: 'Enter', stopPropagation() {}, preventDefault() {}, nativeEvent: { isComposing: false } });
  assert.equal(picked, 'custom-local');
  assert.equal(byId(openComposer(), 'unified-model-list'), undefined);

  const sliders = { currentModel: 'a', availableModels: ['a', 'b'], onModelChange() {}, availableEfforts: ['low', 'high'], onEffortChange() {} };
  byId(render(sliders), 'unified-model-trigger').props.onClick();
  card = render(sliders);
  const list = h.findAll(card, node => node.props.role === 'listbox')[0];
  let focused;
  const options = [0, 1, 2].map(i => ({ focus: () => { focused = i; } }));
  list.props.onKeyDown({ key: 'End', target: options[0], currentTarget: { querySelectorAll: () => options }, preventDefault() {}, stopPropagation() {} });
  assert.equal(focused, 2);
  h.findAll(card, node => node.type === 'input' && node.props.type === 'range')[0].props.onFocus();
  assert.match(byId(render(sliders), 'unified-effort-slider').props.style.outline, /solid/);
});

test('unified model selector uses Maestro theme tokens across dark/light themes with zero hardcoded blue/purple/white colors and supports smooth pointer drag + eased snap slider animation', () => {
  const index = readAsset('index-Bvvul4zH.js');
  const helpers = extractFunctionSlice(index, 'const _CODEX_SPEED_NOTICE=', 'const __vite__mapDeps=');
  const selectorCode = extractFunctionSlice(index, 'var _CODEX_SPARKLES=', 'function Oj(');
  const s3Code = extractFunctionSlice(index, 'var Q3={', ',e6=(0,Q.memo)(');
  const aeeCode = extractFunctionSlice(index, 'function Aee(', 'function jee(');

  // 1) Zero hardcoded blue/purple/pure-white colors or dark-only hover:bg-white/10 in selector sources
  const forbiddenColors = [
    /#9d6bff/i, /#c084fc/i, /#e9d5ff/i, /#a855f7/i, /#60a5fa/i, /#818cf8/i,
    /#a78bfa/i, /#2563eb/i, /#5b6cf9/i, /#9b5cff/i, /#b47cff/i, /#ffffff/i,
    /rgba\(\s*157\s*,\s*107\s*,\s*255/i,
    /rgba\(\s*192\s*,\s*132\s*,\s*252/i,
    /rgba\(\s*128\s*,\s*128\s*,\s*152/i,
    /rgba\(\s*255\s*,\s*255\s*,\s*255/i,
    /rgba\(\s*0\s*,\s*0\s*,\s*0/i,
    /hover:bg-white\/10/,
  ];
  const combinedSources = [helpers, selectorCode, s3Code, aeeCode].join('\n');
  for (const rx of forbiddenColors) {
    assert.equal(rx.test(combinedSources), false, `Unexpected hardcoded color or dark-only utility matched ${rx}`);
  }

  // 2) Verify theme-derived colors across dark and light Maestro themes
  const h = createReactHarness();
  const icon = (props) => h.jsxRuntime.jsx('svg', props);
  const ctx = rendererContext({
    $: h.jsxRuntime,
    Q: h.React,
    ag: icon, rb: icon, Xi: icon, Vi: icon, Np: icon,
    ug: () => ({}),
    mD: () => '',
  });
  vm.runInContext(`${helpers}\n${selectorCode}\nthis.exports = { _effortTone, _codexPalette, _CodexModelCard, Ej };`, ctx);
  const { _effortTone, _CodexModelCard, Ej } = ctx.exports;

  const darkTheme = {
    id: 'monokai',
    mode: 'dark',
    colors: {
      bgMain: '#272822', bgSidebar: '#1e1f1c', bgActivity: '#3e3d32',
      border: '#49483e', textMain: '#f8f8f2', textDim: '#8f908a',
      accent: '#fd971f', accentDim: 'rgba(253, 151, 31, 0.2)',
      accentText: '#fdbf6f', accentForeground: '#1e1f1c', warning: '#e6db74',
    },
  };
  const lightTheme = {
    id: 'github-light',
    mode: 'light',
    colors: {
      bgMain: '#ffffff', bgSidebar: '#f6f8fa', bgActivity: '#eaeef2',
      border: '#d0d7de', textMain: '#24292f', textDim: '#57606a',
      accent: '#0969da', accentDim: 'rgba(9, 105, 218, 0.14)',
      accentText: '#0550ae', accentForeground: '#f6f8fa', warning: '#9a6700',
    },
  };

  const byId = (tree, id) => h.findAll(tree, (node) => node.props['data-testid'] === id)[0];
  const catalog = {
    source: 'cache',
    models: { 'gpt-5.5': { serviceTiers: [{ id: 'priority' }, { id: 'ultrafast' }] } },
  };

  for (const theme of [darkTheme, lightTheme]) {
    assert.equal(_effortTone(0, 4, theme), theme.colors.textMain);
    assert.ok(_effortTone(1, 4, theme).includes(theme.colors.accent));
    assert.ok(_effortTone(3, 4, theme).includes(theme.colors.accentText));

    h.resetHooks();
    const card = h.renderTree(_CodexModelCard({
      theme,
      agentId: 'codex',
      currentModel: 'gpt-5.5',
      availableModels: ['gpt-5.5', 'gpt-5.4'],
      onModelChange: () => {},
      currentEffort: 'high',
      availableEfforts: ['low', 'medium', 'high'],
      onEffortChange: () => {},
      currentServiceTier: 'ultrafast',
      isServiceTierOverride: true,
      modelCapabilities: catalog,
      onServiceTierChange: () => {},
      popover: true,
    }));

    const rootCard = byId(card, 'codex-model-card');
    assert.equal(rootCard.props.style.backgroundColor, theme.colors.bgSidebar);
    assert.equal(rootCard.props.style.border, `1px solid ${theme.colors.border}`);
    assert.ok(rootCard.props.style.boxShadow.includes(theme.mode === 'light' ? theme.colors.textMain : theme.colors.bgSidebar));

    const toggle = byId(card, 'service-tier-toggle');
    assert.ok(toggle.props.className.includes('row-hover'));
    assert.ok(toggle.props.style.backgroundColor.includes(theme.colors.accentText));

    const slider = byId(card, 'unified-effort-slider');
    assert.equal(slider.props.style.backgroundColor, theme.colors.bgActivity);
    const fill = byId(card, 'unified-effort-fill');
    assert.ok(fill.props.style.background.includes(ctx.exports._codexPalette(theme).trackAccent));
    assert.ok(fill.props.style.background.includes(ctx.exports._codexPalette(theme).trackTip));
    assert.match(fill.props.style.transform, /^translate3d\(/);
    assert.match(fill.props.style.transition, /cubic-bezier\(0\.22, 1, 0\.36, 1\)/);

    const thumbTrack = byId(card, 'unified-effort-thumb-track');
    assert.match(thumbTrack.props.style.transform, /^translate3d\(/);
    assert.match(thumbTrack.props.style.transition, /cubic-bezier\(0\.22, 1, 0\.36, 1\)/);

    const thumb = byId(card, 'unified-effort-thumb');
    if (theme.mode === 'light') {
      assert.equal(thumb.props.style.backgroundColor, theme.colors.bgMain);
    } else {
      assert.ok(thumb.props.style.backgroundColor.includes(theme.colors.textMain));
    }

    // Ej trigger pill uses theme tokens when fast mode is active
    h.resetHooks();
    const ejTree = h.renderTree(Ej({
      isVisible: true,
      theme,
      agentId: 'codex',
      currentModel: 'gpt-5.5',
      currentEffort: 'high',
      availableModels: ['gpt-5.5'],
      availableEfforts: ['low', 'high'],
      currentServiceTier: 'priority',
      isServiceTierOverride: true,
      modelCapabilities: catalog,
      onModelChange: () => {},
      onEffortChange: () => {},
      onServiceTierChange: () => {},
      modelMenuOpen: false,
      setModelMenuOpen: () => {},
    }));
    const ejBtn = h.findAll(ejTree, (n) => n.type === 'button' && n.props['aria-label'] === '模型与思考强度')[0];
    assert.equal(ejBtn.props.style.backgroundColor, theme.colors.accentDim);
    assert.equal(ejBtn.props.style.color, ctx.exports._codexPalette(theme).accentInk);
  }

  // 3) Verify smooth pointer drag (zero-lag 1:1 tracking) -> release (eased snap) + track click + keyboard change
  const hDrag = createReactHarness();
  const dragCtx = rendererContext({
    $: hDrag.jsxRuntime,
    Q: hDrag.React,
    ag: (p) => hDrag.jsxRuntime.jsx('svg', p),
    rb: (p) => hDrag.jsxRuntime.jsx('svg', p),
    Xi: (p) => hDrag.jsxRuntime.jsx('svg', p),
    Vi: (p) => hDrag.jsxRuntime.jsx('svg', p),
    Np: (p) => hDrag.jsxRuntime.jsx('svg', p),
    ug: () => ({}),
    mD: () => '',
  });
  vm.runInContext(`${helpers}\n${selectorCode}\nthis.exports = { _CodexModelCard };`, dragCtx);

  let currentEffort = '';
  const emitted = [];
  const renderCard = () => {
    hDrag.resetHooks();
    return hDrag.renderTree(dragCtx.exports._CodexModelCard({
      theme: darkTheme,
      agentId: 'codex',
      currentModel: 'gpt-5.5',
      availableModels: ['gpt-5.5'],
      onModelChange: () => {},
      currentEffort,
      availableEfforts: ['low', 'medium', 'high'],
      onEffortChange: (val) => { currentEffort = val; emitted.push(val); },
    }));
  };

  let tree = renderCard();
  const getSlider = (t) => hDrag.findAll(t, (n) => n.props['data-testid'] === 'unified-effort-slider')[0];
  const getRange = (t) => hDrag.findAll(t, (n) => n.type === 'input' && n.props.type === 'range')[0];
  const getThumbTrack = (t) => hDrag.findAll(t, (n) => n.props['data-testid'] === 'unified-effort-thumb-track')[0];
  const getThumb = (t) => hDrag.findAll(t, (n) => n.props['data-testid'] === 'unified-effort-thumb')[0];

  // Attach mock bounding rect (left=0, width=230 -> usable width=200, center inset=15)
  getSlider(tree).props.ref.current = { getBoundingClientRect: () => ({ left: 0, width: 230 }) };

  let capturedId = null;
  let releasedId = null;
  const mockTarget = {
    focus: () => {},
    setPointerCapture: (id) => { capturedId = id; },
    releasePointerCapture: (id) => { releasedId = id; },
  };

  // Pointer down at 33% (clientX = 15 + 66 = 81 -> stop 1 = 'low'), then drag smoothly to 75% (clientX = 15 + 150 = 165 -> stop 2 = 'medium')
  getRange(tree).props.onPointerDown({ button: 0, pointerId: 7, clientX: 81, preventDefault: () => {}, currentTarget: mockTarget });
  assert.equal(capturedId, 7);
  assert.equal(currentEffort, 'low');

  tree = renderCard();
  getRange(tree).props.onPointerMove({ pointerId: 7, clientX: 165, currentTarget: mockTarget });
  tree = renderCard();
  assert.equal(getSlider(tree).props['data-slider-dragging'], 'true');
  assert.equal(getSlider(tree).props['data-slider-pct'], '75.0');
  assert.equal(getThumbTrack(tree).props.style.transition, 'none');
  assert.equal(byId(tree, 'unified-effort-fill').props.style.transition, 'none');
  assert.equal(getThumbTrack(tree).props.style.transform, 'translate3d(75.000%, 0, 0)');
  assert.equal(getThumb(tree).props.style.transform, 'scale(1.08)');
  assert.equal(currentEffort, 'medium');

  // Pointer up at 95% (clientX = 15 + 190 = 205 -> stop 3 = 'high'): releases drag & restores eased snap transition
  getRange(tree).props.onPointerUp({ pointerId: 7, clientX: 205, currentTarget: mockTarget });
  assert.equal(releasedId, 7);
  assert.equal(currentEffort, 'high');
  tree = renderCard();
  assert.equal(getSlider(tree).props['data-slider-dragging'], 'false');
  assert.equal(getSlider(tree).props['data-slider-pct'], '100.0');
  assert.match(getThumbTrack(tree).props.style.transition, /220ms cubic-bezier\(0\.22, 1, 0\.36, 1\)/);
  assert.equal(getThumb(tree).props.style.transform, 'scale(1)');

  // Keyboard / range input change still works cleanly
  getRange(tree).props.onChange({ target: { value: '1' } });
  assert.equal(currentEffort, 'low');
  assert.deepEqual(emitted, ['low', 'medium', 'high', 'low']);

  // A second pointer cannot take over a captured drag, and cancellation carries no usable position.
  tree = renderCard();
  const range = getRange(tree).props;
  range.onPointerDown({button:0, pointerId:9, clientX:165, currentTarget:mockTarget});
  range.onPointerDown({button:0, pointerId:10, clientX:15, currentTarget:mockTarget});
  range.onPointerMove({pointerId:10, clientX:15, currentTarget:mockTarget});
  range.onPointerUp({type:'pointerup', pointerId:10, clientX:15, currentTarget:mockTarget});
  assert.equal(capturedId,9);
  assert.equal(currentEffort,'medium');
  range.onPointerCancel({type:'pointercancel',pointerId:9,clientX:0,currentTarget:mockTarget});
  range.onLostPointerCapture({type:'lostpointercapture',pointerId:9,clientX:0,currentTarget:mockTarget});
  assert.equal(releasedId,9);
  assert.equal(currentEffort,'medium');
  assert.equal(getSlider(renderCard()).props['data-slider-dragging'],'false');
});

test('every shipped theme keeps picker text, fast-state badges and the slider handle legible', () => {
  const source = readAsset('sessionStore-BOfv1dld.js');
  const themesStart = source.indexOf('Yo={dracula:');
  const themesEnd = source.indexOf('},Xo=', themesStart);
  const declaration = source.lastIndexOf('var No=', themesStart);
  assert.ok(declaration >= 0 && themesEnd > themesStart);
  const themes = Object.values(vm.runInNewContext(source.slice(declaration, themesEnd + 1) + ';Yo'));
  assert.ok(themes.length >= 20);
  const helpers = extractFunctionSlice(readAsset('index-Bvvul4zH.js'), 'const _CODEX_SPEED_NOTICE=', 'const __vite__mapDeps=');
  const context = rendererContext({});
  const { palette, overlay } = vm.runInContext(helpers + ';({palette:_codexPalette,overlay:_codexOverlay})', context);
  for (const theme of themes) {
    const p = palette(theme), c = theme.colors;
    const check = (fg, bg, min, label) => assert.ok(selectorColors._selectorRatio(fg, bg) >= min, theme.id + ' ' + label);
    for (const surface of [c.bgMain, c.bgSidebar]) {
      check(p.accentInk, overlay(surface, c.accentDim), 4.5, 'selected model');
      check(p.ultraInk, overlay(surface, c.accentText, 0.2), 4.5, 'ultrafast');
      check(p.titleAccent, surface, 4.5, 'effort');
      check(p.titleTip, surface, 4.5, 'inherit');
      check(p.warningInk, surface, 4.5, 'unsupported model');
      check(p.dimInk, surface, 4.5, 'placeholder');
    }
    check(p.badgeInk, c.accentText, 4.5, 'ultrafast badge');
    check(p.buttonInk, c.accent, 4.5, 'save');
    check(p.thumbEdge, c.bgActivity, 3, 'handle');
  }
});
