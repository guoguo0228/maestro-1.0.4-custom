'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const root = path.resolve(__dirname, '../../..');
const assetsDir = path.join(root, 'work/dist/renderer/assets');

const SAMPLE_AGY_WIRE_IDS = [
  'gemini-4-neon-high',
  'gemini-4-neon-xhigh',
  'gemini-4-neon-medium',
  'gemini-4-neon-low',
  'gemini-4-carbon-medium',
  'gemini-4-carbon-high',
  'gemini-4-carbon-low',
  'gemini-4-hydrogen-high',
  'gemini-4-hydrogen-xhigh',
  'gemini-4-hydrogen-medium',
  'gemini-4-hydrogen-low',
  'gemini-pro-orchestrator-neon',
  'gemini-pro-orchestrator',
  'gemini-pro-orchestrator-argon',
  'claude-opus-5-5-low',
  'claude-opus-5-5-medium',
  'claude-opus-5-5-high',
  'claude-sonnet-5-5-low',
  'claude-sonnet-5-5-medium',
  'claude-sonnet-5-5-high',
];

let selectorColors;
let sharedGrouping;
test.before(async () => {
  const { contrastRatio, ensureContrast, parseColor } = await import('../security-review-ui.mjs');
  selectorColors = { _selectorRatio: contrastRatio, _selectorEnsure: ensureContrast, _selectorParse: parseColor };
  sharedGrouping = await import(pathToFileURL(path.join(root, 'work/dist/shared/antigravityModelGroups.mjs')).href);
});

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

function makeTheme() {
  return {
    id: 'midnight',
    mode: 'dark',
    colors: {
      bgMain: '#0f172a',
      bgSidebar: '#111827',
      bgActivity: '#1e293b',
      textMain: '#f8fafc',
      textDim: '#94a3b8',
      border: '#334155',
      accent: '#38bdf8',
      accentText: '#7dd3fc',
      accentDim: 'rgba(56,189,248,0.18)',
      accentForeground: '#0f172a',
      warning: '#f59e0b',
      error: '#ef4444',
      success: '#22c55e',
    },
  };
}

function createReactHarness() {
  const stateValues = [];
  const effectRecords = [];
  let hookCursor = 0;

  function makeVNode(type, props) {
    return { $$vnode: true, type, props: props || {} };
  }

  const jsxRuntime = {
    Fragment: Symbol.for('react.fragment'),
    jsx(type, props) { return makeVNode(type, props); },
    jsxs(type, props) { return makeVNode(type, props); },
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
    useEffect(fn, deps) {
      const idx = hookCursor++;
      const prev = effectRecords[idx];
      const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length
        || deps.some((d, i) => !Object.is(d, prev.deps[i]));
      if (changed) {
        if (prev && typeof prev.cleanup === 'function') prev.cleanup();
        const cleanup = fn();
        effectRecords[idx] = { deps, cleanup };
      }
    },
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
    if (typeof node.type === 'function') return renderTree(node.type(node.props));
    const { children, ...rest } = node.props || {};
    return { type: node.type, props: rest, children: renderTree(children) };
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

test('both index and Modal bundles match shared groupAntigravityModels parity and closest-effort snap / bare / custom semantics', () => {
  const idx = readAsset('index-Bvvul4zH.js');
  const modal = readAsset('Modal-MwE3lmzN.js');

  const idxHelpers = extractFunctionSlice(idx, 'const _CODEX_SPEED_NOTICE=', 'const __vite__mapDeps=');
  const modalHelpers = extractFunctionSlice(modal, 'const _AG_EFFORTS=', 'function LK(');

  const idxCtx = vm.createContext({ ...selectorColors });
  vm.runInContext(
    `${idxHelpers}\nthis.exports = { _agVariantOf, _groupAntigravityModels, _closestAgEffort, _resolveAntigravitySelection };`,
    idxCtx,
  );
  const modalCtx = vm.createContext({});
  vm.runInContext(
    `${modalHelpers}\nthis.exports = { _agVariantOf, _groupAntigravityModels, _closestAgEffort, _resolveAntigravitySelection };`,
    modalCtx,
  );

  const expectedGroups = sharedGrouping.groupAntigravityModels(SAMPLE_AGY_WIRE_IDS);
  const idxGroups = sameRealm(idxCtx.exports._groupAntigravityModels(SAMPLE_AGY_WIRE_IDS));
  const modalGroups = sameRealm(modalCtx.exports._groupAntigravityModels(SAMPLE_AGY_WIRE_IDS));

  assert.equal(idxGroups.length, 8);
  assert.deepEqual(
    idxGroups.map(({ displayName: _dn, ...rest }) => rest),
    expectedGroups,
  );
  assert.deepEqual(modalGroups, idxGroups);
  assert.equal(SAMPLE_AGY_WIRE_IDS.length, 20);
  assert.deepEqual(idxGroups.find(g => g.baseModelId === 'gemini-4-carbon').efforts, ['low','medium','high']);
  assert.equal(idxGroups.filter(g => g.baseModelId.startsWith('gemini-pro-orchestrator')).length, 3);
  const edgeRows = [
    {id:'family-xhigh',displayName:'Family (XHigh)'}, {id:'family-High',displayName:'Private (High)'},
    {id:'other-low',displayName:'Other (Neon)'}, {id:'hybrid-low',displayName:'Hybrid (Low)'},
    {id:'hybrid',displayName:'Hybrid (Carbon)'}, {id:'invalid id',displayName:'Invalid'}
  ];
  for (const helpers of [idxCtx.exports, modalCtx.exports]) {
    assert.deepEqual(sameRealm(helpers._groupAntigravityModels(edgeRows)), sharedGrouping.groupAntigravityModels(edgeRows));
    const unknown = helpers._resolveAntigravitySelection({groups:idxGroups,currentModel:'gemini-4-neon-HIGH'});
    assert.equal(unknown.displayModel,'gemini-4-neon-HIGH');
  }
  assert.equal(
    idxCtx.exports._groupAntigravityModels([{ id: 'gemini-4-neon-high', displayName: 'Gemini 4 Neon (High)' }])[0].displayName,
    'Gemini 4 Neon',
  );

  // Closest-effort snap across models with different ladders & conservative tie-break
  assert.equal(idxCtx.exports._closestAgEffort('xhigh', ['low', 'medium', 'high'], 'medium'), 'high');
  assert.equal(idxCtx.exports._closestAgEffort('minimal', ['low', 'medium', 'high'], 'medium'), 'low');
  assert.equal(idxCtx.exports._closestAgEffort('medium', ['low', 'high'], 'high'), 'low');

  // 1) Variant-only group: hideDefaultEffort = true, no empty option, commits canonical wire ID + clears effort
  const neonSel = idxCtx.exports._resolveAntigravitySelection({
    groups: idxGroups,
    currentModel: 'gemini-4-neon-xhigh',
    currentEffort: '',
  });
  assert.equal(neonSel.displayModel, 'gemini-4-neon');
  assert.equal(neonSel.effectiveEffort, 'xhigh');
  assert.equal(neonSel.hideDefaultEffort, true);
  assert.deepEqual(sameRealm(neonSel.availableEfforts), ['low', 'medium', 'high', 'xhigh']);
  // Switch to claude-opus-5-5 -> snaps xhigh to high
  assert.deepEqual(sameRealm(neonSel.commitModel('claude-opus-5-5')), {
    model: 'claude-opus-5-5-high',
    effort: '',
  });
  // Reset to "" clears both
  assert.deepEqual(sameRealm(neonSel.commitModel('')), { model: '', effort: '' });

  // 2) Inheriting global default variant model + dragging ONLY effort slider
  const inheritSel = idxCtx.exports._resolveAntigravitySelection({
    groups: idxGroups,
    currentModel: '',
    defaultModel: 'gemini-4-neon-medium',
    currentEffort: '',
  });
  assert.equal(inheritSel.displayModel, '');
  assert.equal(inheritSel.defaultBaseModel, 'gemini-4-neon');
  assert.equal(inheritSel.hideDefaultEffort, true);
  assert.equal(inheritSel.effectiveEffort, 'medium');
  assert.deepEqual(sameRealm(inheritSel.commitEffort('high')), {
    model: 'gemini-4-neon-high',
    effort: '',
  });

  // 3) Dual bare + variants group
  const dualGroups = idxCtx.exports._groupAntigravityModels([
    'gemini-hybrid',
    'gemini-hybrid-low',
    'gemini-hybrid-high',
  ]);
  const dualSel = idxCtx.exports._resolveAntigravitySelection({
    groups: dualGroups,
    currentModel: 'gemini-hybrid-low',
  });
  assert.equal(dualSel.hideDefaultEffort, false);
  assert.deepEqual(sameRealm(dualSel.availableEfforts), ['low', 'high']);
  assert.deepEqual(sameRealm(dualSel.commitEffort('')), { model: 'gemini-hybrid', effort: '' });
  assert.deepEqual(sameRealm(dualSel.commitEffort('high')), { model: 'gemini-hybrid-high', effort: '' });

  // 4) Bare-only group (gemini-pro-orchestrator) preserves raw ID + fallback efforts
  const bareSel = idxCtx.exports._resolveAntigravitySelection({
    groups: idxGroups,
    currentModel: 'gemini-pro-orchestrator',
    currentEffort: 'high',
    fallbackEfforts: ['', 'low', 'medium', 'high'],
  });
  assert.equal(bareSel.displayModel, 'gemini-pro-orchestrator');
  assert.equal(bareSel.hideDefaultEffort, false);
  assert.deepEqual(sameRealm(bareSel.commitEffort('medium')), {
    model: 'gemini-pro-orchestrator',
    effort: 'medium',
  });

  // 5) Unlisted custom historical model (even ending with -high!) is preserved verbatim & never mis-split
  const customSel = idxCtx.exports._resolveAntigravitySelection({
    groups: idxGroups,
    currentModel: 'legacy-private-model-high',
    currentEffort: 'medium',
    fallbackEfforts: ['low', 'medium', 'high'],
  });
  assert.equal(customSel.displayModel, 'legacy-private-model-high');
  assert.equal(customSel.hideDefaultEffort, false);
  assert.deepEqual(sameRealm(customSel.commitEffort('high')), {
    model: 'legacy-private-model-high',
    effort: 'high',
  });
});

test('ZS guards SSH remote races for Antigravity catalog and updates cleanly on onModelsRefreshed and refreshModels', async () => {
  const idx = readAsset('index-Bvvul4zH.js');
  const agHelpers = extractFunctionSlice(idx, 'const _CODEX_SPEED_NOTICE=', 'const __vite__mapDeps=');
  const zsSlice = extractFunctionSlice(idx, 'function ZS(', 'var $S=');

  const harness = createReactHarness();
  let resolveEast;
  let resolveWest;
  let refreshListener;
  const catalogCalls = [];

  const ctx = vm.createContext({
    ...selectorColors,
    Q: harness.React,
    XS: (_e, _t, n) => n,
    Ot: () => '',
    _normCodexTier: (v) => v,
    JS: (a, b) => ({ added: b.length - a.length }),
    YS: () => '',
    rt: () => {},
    WH: () => 'Alt', FK: () => null,
    window: {
      maestro: {
        agents: {
          getModels: async (_a, _f, remote) => remote === 'east' ? ['east-model-low', 'east-model-high'] : ['west-model-medium', 'west-model-xhigh'],
          getAntigravityModelCatalog: async (force, remote) => {
            catalogCalls.push({ force, remote });
            if (remote === 'east') {
              return new Promise((r) => { resolveEast = r; });
            }
            if (remote === 'west') {
              return new Promise((r) => { resolveWest = r; });
            }
            return { models: ['local-high'], groups: sharedGrouping.groupAntigravityModels(['local-high']) };
          },
          get: async () => ({ configOptions: [] }),
          getConfigOptions: async () => [],
          getConfig: async () => ({ model: '' }),
          onModelsRefreshed: (cb) => {
            refreshListener = cb;
            return () => {};
          },
        },
      },
    },
  });

  vm.runInContext(
    `${agHelpers}\n${zsSlice}\nthis.exports = { ZS };`,
    ctx,
  );
  const { ZS } = ctx.exports;

  // Render for SSH host 'east'
  harness.resetHooks();
  let state = ZS('antigravity', '', 'east');
  // Switch to SSH host 'west' before 'east' finishes resolving
  harness.resetHooks();
  state = ZS('antigravity', '', 'west');

  resolveWest({
    models: ['west-model-medium', 'west-model-xhigh'],
    groups: sharedGrouping.groupAntigravityModels(['west-model-medium', 'west-model-xhigh']),
  });
  await new Promise((r) => setTimeout(r, 0));

  // Late 'east' response resolves after host already switched to 'west'
  resolveEast({
    models: ['east-model-low', 'east-model-high'],
    groups: sharedGrouping.groupAntigravityModels(['east-model-low', 'east-model-high']),
  });
  await new Promise((r) => setTimeout(r, 0));

  harness.resetHooks();
  state = ZS('antigravity', '', 'west');
  assert.deepEqual(sameRealm(state.antigravityGroups.map((g) => g.baseModelId)), ['west-model']);
  assert.deepEqual(sameRealm(state.antigravityGroups[0].efforts), ['medium', 'xhigh']);

  // Stale onModelsRefreshed for 'east' must be ignored while active remote is 'west'
  refreshListener({ agentId: 'antigravity', sshRemoteId: 'east', models: ['east-stale-high'] });
  harness.resetHooks();
  state = ZS('antigravity', '', 'west');
  assert.deepEqual(sameRealm(state.antigravityGroups.map((g) => g.baseModelId)), ['west-model']);

  // Matching onModelsRefreshed updates 'west' catalog immediately
  refreshListener({ agentId: 'antigravity', sshRemoteId: 'west', models: ['west-v2-low', 'west-v2-high'] });
  harness.resetHooks();
  state = ZS('antigravity', '', 'west');
  assert.deepEqual(sameRealm(state.antigravityGroups.map((g) => g.baseModelId)), ['west-v2']);
  assert.ok(catalogCalls.some((c) => c.remote === 'west'));
});

test('Ej, $3, Oj, and Aee render deduplicated base models, omit empty effort on variant-only models, keep legacy sessions clean, and commit canonical wire IDs', async () => {
  const idx = readAsset('index-Bvvul4zH.js');
  const agHelpers = extractFunctionSlice(idx, 'const _CODEX_SPEED_NOTICE=', 'const __vite__mapDeps=');
  const cardAndEjSlice = extractFunctionSlice(idx, 'var _CODEX_SPARKLES=', 'function Oj(');
  const sheetSlice = extractFunctionSlice(idx, 'var Q3={', ',e6=(0,Q.memo)(');
  const ojSlice = extractFunctionSlice(idx, 'function Oj(', 'var kj=');
  const aeeSlice = extractFunctionSlice(idx, 'function Aee(', 'function jee(');

  const harness = createReactHarness();
  const theme = makeTheme();
  const icon = (p) => harness.jsxRuntime.jsx('svg', p);
  const groups = sharedGrouping.groupAntigravityModels(SAMPLE_AGY_WIRE_IDS);

  let savedParticipantArgs = null;
  let zsReturn = {
    models: SAMPLE_AGY_WIRE_IDS,
    efforts: ['', 'low', 'medium', 'high', 'xhigh'],
    defaultModel: 'gemini-4-neon-medium',
    defaultEffort: '',
    defaultServiceTier: '',
    modelCapabilities: { models: {}, source: 'fallback' },
    antigravityGroups: groups,
    loaded: true,
    refreshModels: () => {},
    refreshingModels: false,
  };

  const ctx = vm.createContext({
    ...selectorColors,
    Q: harness.React,
    $: harness.jsxRuntime,
    Ax: { createPortal: (node) => node },
    document: { body: {} },
    Y: (sel) => sel({
      sessions: [{ id: 's-ag', name: 'AG', toolType: 'antigravity', customModel: 'gemini-4-neon-medium', customEffort: '' }],
    }),
    Dr: () => ({ id: 's-ag', name: 'AG', toolType: 'antigravity', customModel: 'gemini-4-neon-medium', customEffort: '' }),
    Kn: (id) => (st) => st.sessions.find((s) => s.id === id),
    Gr: () => undefined,
    we: () => ({ hasCapability: () => true }),
    ZS: () => zsReturn,
    Dj: () => ({
      modelMenuOpen: false, setModelMenuOpen: () => {}, modelMenuRef: { current: null },
      effortMenuOpen: false, setEffortMenuOpen: () => {}, effortMenuRef: { current: null },
      serviceTierMenuOpen: false, setServiceTierMenuOpen: () => {}, serviceTierMenuRef: { current: null },
    }),
    Sd: () => () => {},
    q: () => [],
    jd: () => ({ isShortcut: () => false }),
    ca: () => ({ style: {} }),
    qi: () => {},
    l: () => {},
    Li: { QUEUED_ITEM_EDIT: 10 },
    lp: ({ children, footer }) => harness.jsxRuntime.jsxs('div', { children: [children, footer] }),
    wd: () => null,
    je: () => ({ turnModel: undefined, turnEffort: undefined }),
    f1: ({ children }) => harness.jsxRuntime.jsx('div', { children }),
    Y3: () => null,
    X3: () => null,
    Ir: () => 'standard',
    pi: ['off', 'on', 'sticky'],
    Qo: icon, Dd: icon, bc: icon, ag: icon, rb: icon, Xi: icon, Vi: icon, Np: icon, Kv: icon, hm: icon, zi: icon,
    xj: (s) => s,
    mD: () => '',
    ug: () => ({}),
    document: { body: {} },
    WH: () => 'Alt', FK: () => null,
    window: {
      maestro: {
        agents: { getCapabilities: async () => ({ supportsModelSelection: true }) },
        groupChat: {
          setParticipantModelSettings: async (...args) => { savedParticipantArgs = args; },
        },
      },
    },
  });

  vm.runInContext(
    `${agHelpers}\n${cardAndEjSlice}\n${sheetSlice}\n${ojSlice}\n${aeeSlice}\nthis.exports = { _CodexModelCard, Ej, $3, Oj, Aee, _resolveAntigravitySelection };`,
    ctx,
  );
  const { _CodexModelCard, $3, Oj, Aee, _resolveAntigravitySelection } = ctx.exports;

  // Check _CodexModelCard with variant-only Antigravity group (legacy 'gemini-4-neon-high')
  harness.resetHooks();
  const selLegacy = _resolveAntigravitySelection({
    groups,
    currentModel: 'gemini-4-neon-high',
    currentEffort: '',
  });
  let committed = null;
  let tree = harness.renderTree(
    harness.jsxRuntime.jsx(_CodexModelCard, {
      theme,
      agentId: 'antigravity',
      currentModel: selLegacy.displayModel,
      availableModels: selLegacy.availableModels,
      allowCustomModel: true,
      onModelChange: (m) => { committed = selLegacy.commitModel(m); },
      currentEffort: selLegacy.effectiveEffort,
      availableEfforts: selLegacy.availableEfforts,
      hideDefaultEffort: selLegacy.hideDefaultEffort,
      onEffortChange: (e) => { committed = selLegacy.commitEffort(e); },
    }),
  );

  // Trigger shows base model 'gemini-4-neon', effort label shows 'High'
  const trigger = harness.findAll(tree, (n) => n.props?.['data-testid'] === 'unified-model-trigger')[0];
  assert.ok(harness.collectText(trigger).includes('gemini-4-neon'));
  assert.ok(!harness.collectText(trigger).includes('gemini-4-neon-high'));
  const effortLbl = harness.findAll(tree, (n) => n.props?.['data-testid'] === 'unified-effort-label')[0];
  assert.equal(harness.collectText(effortLbl), 'High');

  // Slider range for gemini-4-neon has ONLY ['low','medium','high','xhigh'] -> min=0, max=3, value=2 ('high')
  const range = harness.findAll(tree, (n) => n.type === 'input' && n.props?.type === 'range')[0];
  assert.equal(range.props.min, 0);
  assert.equal(range.props.max, 3);
  assert.equal(range.props.value, 2);

  // Open model list & check NO variant suffixes appear
  trigger.props.onClick();
  harness.resetHooks();
  tree = harness.renderTree(
    harness.jsxRuntime.jsx(_CodexModelCard, {
      theme,
      agentId: 'antigravity',
      currentModel: selLegacy.displayModel,
      availableModels: selLegacy.availableModels,
      allowCustomModel: true,
      onModelChange: (m) => { committed = selLegacy.commitModel(m); },
      currentEffort: selLegacy.effectiveEffort,
      availableEfforts: selLegacy.availableEfforts,
      hideDefaultEffort: selLegacy.hideDefaultEffort,
      onEffortChange: (e) => { committed = selLegacy.commitEffort(e); },
    }),
  );
  const options = harness.findAll(tree, (n) => n.props?.role === 'option');
  const optionVals = options.map((n) => n.props['data-model-option']);
  assert.ok(optionVals.includes('__default__'));
  assert.ok(optionVals.includes('gemini-4-neon'));
  assert.ok(optionVals.includes('claude-opus-5-5'));
  assert.ok(!optionVals.some((v) => /-(minimal|low|medium|high|xhigh|max)$/.test(v)));

  // Switch model to claude-opus-5-5 -> preserves high (or snaps closest) and clears effort
  options.find((n) => n.props['data-model-option'] === 'claude-opus-5-5').props.onClick();
  assert.deepEqual(sameRealm(committed), { model: 'claude-opus-5-5-high', effort: '' });

  // $3 forwards hideDefaultEffort to embedded _CodexModelCard
  const s3Harness = createReactHarness();
  const s3Tree = s3Harness.renderTree(
    s3Harness.jsxRuntime.jsx($3, {
      open: true,
      onClose: () => {},
      theme,
      agentId: 'antigravity',
      currentModel: 'gemini-4-neon',
      availableModels: selLegacy.availableModels,
      onModelChange: () => {},
      currentEffort: 'medium',
      availableEfforts: ['low', 'medium', 'high', 'xhigh'],
      hideDefaultEffort: true,
      onEffortChange: () => {},
    }),
  );
  const s3Range = s3Harness.findAll(s3Tree, (n) => n.type === 'input' && n.props?.type === 'range')[0];
  assert.equal(s3Range.props.max, 3);

  // Oj resolves Antigravity model + effort and commits atomically on change
  const ojHarness = createReactHarness();
  const ctx2 = vm.createContext({
    ...Object.fromEntries(Object.entries(ctx).filter(([k]) => k !== 'Q' && k !== '$')),
    ...selectorColors,
    Q: ojHarness.React,
    $: ojHarness.jsxRuntime,
    window: ctx.window,
  });
  vm.runInContext(
    `${agHelpers}\n${cardAndEjSlice}\n${ojSlice}\n${aeeSlice}\nthis.exports = { Oj, Aee };`,
    ctx2,
  );
  ojHarness.resetHooks();
  let ojTree = ojHarness.renderTree(
    ojHarness.jsxRuntime.jsx(ctx2.exports.Oj, {
      item: { text: 'hi', images: [], turnSettings: { model: 'gemini-4-neon-xhigh', effort: '' } },
      theme,
      sessionId: 's-ag',
      onClose: () => {},
      onSave: () => {},
    }),
  );
  const ojPill = ojHarness.findAll(ojTree, (n) => n.props?.['data-testid'] === 'unified-model-selector')[0];
  const ojPillText = ojHarness.collectText(ojPill);
  assert.ok(ojPillText.includes('gemini-4-neon'));
  assert.ok(!ojPillText.includes('gemini-4-neon-xhigh'));
  assert.ok(ojPillText.includes('Extra High'));

  // Aee renders legacy customModel='gemini-4-neon-high', updates effort -> 'xhigh', saves wire ID + ''
  const aeeHarness = createReactHarness();
  ctx2.Q = aeeHarness.React;
  ctx2.$ = aeeHarness.jsxRuntime;
  const ctxAee = vm.createContext({
    ...selectorColors,
    ...ctx,
    Q: aeeHarness.React,
    $: aeeHarness.jsxRuntime,
  });
  vm.runInContext(`${agHelpers}\n${cardAndEjSlice}\n${aeeSlice}\nthis.exports = { Aee };`, ctxAee);
  aeeHarness.resetHooks();
  let aeeTree = aeeHarness.renderTree(
    aeeHarness.jsxRuntime.jsx(ctxAee.exports.Aee, {
      groupChatId: 'gc-1',
      participant: { name: 'AG', agentId: 'antigravity', sessionId: 's-ag', customModel: 'gemini-4-neon-high', customEffort: '' },
      theme,
      onClose: () => {},
    }),
  );
  const aeeSlider = aeeHarness.findAll(aeeTree, (n) => n.type === 'input' && n.props?.type === 'range')[0];
  assert.equal(aeeSlider.props.max, 3);
  assert.equal(aeeSlider.props.value, 2);
  aeeSlider.props.onChange({ target: { value: '3' } });

  aeeHarness.resetHooks();
  aeeTree = aeeHarness.renderTree(
    aeeHarness.jsxRuntime.jsx(ctxAee.exports.Aee, {
      groupChatId: 'gc-1',
      participant: { name: 'AG', agentId: 'antigravity', sessionId: 's-ag', customModel: 'gemini-4-neon-high', customEffort: '' },
      theme,
      onClose: () => {},
    }),
  );
  const saveBtn = aeeHarness.findAll(aeeTree, (n) => n.type === 'button' && aeeHarness.collectText(n) === '保存')[0];
  await saveBtn.props.onClick();
  assert.deepEqual(savedParticipantArgs, ['gc-1', 'AG', 's-ag', 'gemini-4-neon-xhigh', '']);
});

test('qA shortcut modal shows base models in wheel, model-scoped effort stops, snaps across models, and commits canonical wire ID', () => {
  const idx = readAsset('index-Bvvul4zH.js');
  const agHelpers = extractFunctionSlice(idx, 'const _CODEX_SPEED_NOTICE=', 'const __vite__mapDeps=');
  const qaSlice = extractFunctionSlice(idx, 'function qA(', 'var JA={');

  const harness = createReactHarness();
  const theme = makeTheme();
  const icon = (p) => harness.jsxRuntime.jsx('svg', p);
  const groups = sharedGrouping.groupAntigravityModels(SAMPLE_AGY_WIRE_IDS);
  const storeCalls = [];

  const ctx = vm.createContext({
    ...selectorColors,
    Q: harness.React,
    $: harness.jsxRuntime,
    Ax: { createPortal: (node) => node },
    document: { body: {} },
    Y: (sel) => sel({
      activeSession: {
        id: 's-ag',
        toolType: 'antigravity',
        aiTabs: [{ id: 'tab-1', customModel: 'gemini-4-neon-xhigh', customEffort: '' }],
      },
    }),
    Gr: (s) => s.activeSession,
    ZS: () => ({
      models: SAMPLE_AGY_WIRE_IDS,
      efforts: ['', 'low', 'medium', 'high', 'xhigh'],
      defaultModel: 'gemini-4-neon-medium',
      defaultEffort: '',
      antigravityGroups: groups,
      loaded: true,
      refreshModels: () => {},
      refreshingModels: false,
    }),
    QS: () => ({ model: 'gemini-4-neon-xhigh', effort: '' }),
    wa: {
      getState: () => ({
        setTabModel: (id, m) => storeCalls.push(['model', id, m]),
        setTabEffort: (id, e) => storeCalls.push(['effort', id, e]),
        setTabModelEffort: (id, pair) => storeCalls.push([id, sameRealm(pair)]),
      }),
    },
    T_: () => {},
    Hi: () => {},
    Li: { MODEL_EFFORT: 1 },
    VA: 500, KA: () => -1, BA: 40, RA: 8, LA: 36, IA: '默认',
    zA: [{ scale: 1, opacity: 1, fontSize: 16, fontWeight: 600 }, { scale: 0.9, opacity: 0.6, fontSize: 14, fontWeight: 400 }],
    FA: (m) => m,
    hn: () => 'Tab 1',
    Yr: () => 'Antigravity',
    cg: () => '#000',
    Ii: () => false,
    UA: () => false,
    WA: () => false,
    zp: () => '',
    HA: 'R',
    rb: icon, Vi: icon, Ag: icon, rg: icon, Fv: icon,
  });

  vm.runInContext(`${agHelpers}\n${qaSlice}\nthis.exports = { qA };`, ctx);
  const { qA } = ctx.exports;

  harness.resetHooks();
  let tree = harness.renderTree(harness.jsxRuntime.jsx(qA, { theme, tabId: 'tab-1', onClose: () => {} }));

  // Wheel displays base models (no gemini-4-neon-xhigh!) and effort stops exclude blank default
  const wheelBtns = harness.findAll(tree, (n) => n.props?.className?.includes('maestro-wheel-row'));
  assert.ok(wheelBtns.some((b) => harness.collectText(b) === 'gemini-4-neon'));
  assert.ok(!wheelBtns.some((b) => /-(minimal|low|medium|high|xhigh|max)$/.test(harness.collectText(b))));

  const stopBtns = harness.findAll(tree, (n) => n.props?.className?.includes('maestro-effort-stop'));
  assert.deepEqual(stopBtns.map((b) => harness.collectText(b)), ['low', 'medium', 'high', 'xhigh']);

  // Zero store writes happened merely by opening
  assert.equal(storeCalls.length, 0);

  // A keyboard-only edit changes the displayed draft, then Enter writes one complete pair.
  stopBtns.find(btn => harness.collectText(btn) === 'medium').props.onClick();
  harness.resetHooks();
  tree = harness.renderTree(harness.jsxRuntime.jsx(qA, { theme, tabId: 'tab-1', onClose() {} }));
  const stops = harness.findAll(tree, node => node.props?.className?.includes('maestro-effort-stop'));
  assert.equal(harness.collectText(stops.find(btn => btn.props['aria-current'])), 'medium');
  assert.deepEqual(storeCalls, []);
  const surface = harness.findAll(tree, n => n.props?.['data-testid'] === 'model-effort-surface')[0];
  surface.props.onKeyDown({key:'Enter',preventDefault(){},stopPropagation(){}});
  assert.deepEqual(storeCalls.shift(), ['tab-1', {model:'gemini-4-neon-medium',effort:''}]);

  // Use the original xhigh draft to switch to the three-stop Carbon model.
  wheelBtns.find(btn => harness.collectText(btn) === 'gemini-4-carbon').props.onDoubleClick();
  assert.deepEqual(storeCalls, [['tab-1', {model:'gemini-4-carbon-high',effort:''}]]);
});

test('iw AgentConfigPanel & LK BatchRunnerModal render grouped base models + scoped efforts and flush canonical wire IDs atomically', async () => {
  const idx = readAsset('index-Bvvul4zH.js');
  const agHelpers = extractFunctionSlice(idx, 'const _CODEX_SPEED_NOTICE=', 'const __vite__mapDeps=');
  const iwSlice = extractFunctionSlice(idx, 'function iw(', 'function ow(');

  const iwHarness = createReactHarness();
  const theme = makeTheme();
  const icon = (p) => iwHarness.jsxRuntime.jsx('svg', p);
  const groups = sharedGrouping.groupAntigravityModels(SAMPLE_AGY_WIRE_IDS);

  let cfg = { model: 'gemini-4-neon-high', effort: '' };
  const persisted = [];
  const iwCtx = vm.createContext({
    ...selectorColors,
    Q: iwHarness.React,
    $: iwHarness.jsxRuntime,
    XS: (_id, _m, e) => e,
    _normCodexTier: (v) => v,
    _evalCodexCaps: () => ({ options: [''], unsupported: false }),
    aC: () => ({ available: true, isProbing: false, refresh: () => {} }),
    cC: () => ({ claudeConfigDirs: [], codexHomes: [] }),
    I: () => 'api',
    ew: [],
    XC: () => false,
    Gc: () => ({ value: false, setValue: () => {} }),
    HC: 'hc',
    $C: 0,
    QC: '__custom__',
    SC: (o) => o,
    rw: () => null,
    uC: () => null,
    X: { error: () => {} },
    Vi: icon, Np: icon, Fm: icon, th: icon, nh: icon, rh: icon, Qi: icon, Xp: icon, Dp: icon, Tp: icon, Hp: icon, Wp: icon, Rp: icon, Bp: icon, Up: icon, Gp: icon, zi: icon, ag: icon, $m: icon, om: icon, sm: icon, lm: icon, um: icon, dr: icon, yC: icon, bC: icon, WC: icon,
    WH: () => 'Alt', FK: () => null,
    window: {
      maestro: {
        agents: {
          getAntigravityModelCatalog: async () => ({ models: SAMPLE_AGY_WIRE_IDS, groups }),
          onModelsRefreshed: () => () => {},
        },
      },
    },
  });

  vm.runInContext(`${agHelpers}\n${iwSlice}\nthis.exports = { iw };`, iwCtx);
  const agAgent = {
    id: 'antigravity',
    name: 'Antigravity CLI',
    binaryName: 'agy',
    path: '/usr/bin/agy',
    allPaths: ['/usr/bin/agy'],
    capabilities: { supportsModelSelection: true },
    configOptions: [
      { key: 'model', type: 'select', label: '模型', options: [''], default: '' },
      { key: 'effort', type: 'select', label: '思考强度', options: ['', 'low', 'medium', 'high', 'xhigh', 'max'], default: '' },
    ],
  };

  iwHarness.resetHooks();
  let iwTree = iwHarness.renderTree(
    iwHarness.jsxRuntime.jsx(iwCtx.exports.iw, {
      theme,
      agent: agAgent,
      customPath: '',
      onCustomPathChange: () => {},
      onCustomPathBlur: () => {},
      customArgs: '',
      onCustomArgsChange: () => {},
      onCustomArgsBlur: () => {},
      customEnvVars: {},
      agentConfig: cfg,
      onConfigChange: (k, v) => { cfg = { ...cfg, [k]: v }; },
      onConfigBlur: (k, v) => { persisted.push([k, { ...cfg, [k]: v }]); },
      availableModels: SAMPLE_AGY_WIRE_IDS,
    }),
  );

  const selects = iwHarness.findAll(iwTree, (n) => n.type === 'select');
  const modelSelect = selects.find((s) => s.props['aria-label'] === '模型');
  const effortSelect = selects.find((s) => s.props['aria-label'] === '思考强度');
  assert.equal(modelSelect.props.value, 'gemini-4-neon');
  assert.equal(effortSelect.props.value, 'high');

  const modelOptVals = modelSelect.children.map((o) => o.props.value);
  assert.ok(!modelOptVals.some((v) => /-(minimal|low|medium|high|xhigh|max)$/.test(v)));
  const effOptVals = effortSelect.children.map((o) => o.props.value);
  assert.deepEqual(sameRealm(effOptVals), ['low', 'medium', 'high', 'xhigh']);

  // Switching effort to xhigh updates model wire ID AND clears effort atomically
  effortSelect.props.onChange({ target: { value: 'xhigh' } });
  assert.deepEqual(cfg, { model: 'gemini-4-neon-xhigh', effort: '' });
  assert.equal(persisted[0][1].model, 'gemini-4-neon-xhigh');
  assert.equal(persisted[0][1].effort, '');

  // Unknown custom ID stays verbatim in iw
  cfg = { model: 'custom-legacy-ag-high', effort: 'medium' };
  iwHarness.resetHooks();
  iwTree = iwHarness.renderTree(
    iwHarness.jsxRuntime.jsx(iwCtx.exports.iw, {
      theme,
      agent: agAgent,
      customPath: '',
      onCustomPathChange: () => {},
      onCustomPathBlur: () => {},
      customArgs: '',
      onCustomArgsChange: () => {},
      onCustomArgsBlur: () => {},
      customEnvVars: {},
      agentConfig: cfg,
      onConfigChange: (k, v) => { cfg = { ...cfg, [k]: v }; },
      onConfigBlur: () => {},
      availableModels: SAMPLE_AGY_WIRE_IDS,
    }),
  );
  const customSelect = iwHarness.findAll(iwTree, (n) => n.type === 'select' && n.props['aria-label'] === '模型')[0];
  assert.equal(customSelect.props.value, 'custom-legacy-ag-high');

  // LK BatchRunnerModal (Modal-MwE3lmzN.js)
  const modal = readAsset('Modal-MwE3lmzN.js');
  const lkSlice = extractFunctionSlice(modal, 'const _AG_EFFORTS=', 'var RK=null,zK=!1;');
  const lkHarness = createReactHarness();
  const lkIcon = (p) => lkHarness.jsxRuntime.jsx('svg', p);
  let goPayload = null;

  const lkCtx = vm.createContext({
    Y: lkHarness.React,
    Z: lkHarness.jsxRuntime,
    IK: ['spec', 'goal'],
    V: (s) => s({ autoFollowEnabled: true, setAutoFollowEnabled: () => {} }),
    H: (s) => typeof s === 'function'
      ? s({ sessions: [{ id: 's-ag', toolType: 'antigravity', customModel: 'gemini-4-neon-medium', customEffort: '', sessionSshRemoteConfig: { enabled: true, remoteId: 'east' } }] })
      : undefined,
    fr: (id) => (st) => st.sessions.find((x) => x.id === id),
    GT: () => ({ worktreeTarget: null, setWorktreeTarget: () => {}, isPreparingWorktree: false, setIsPreparingWorktree: () => {}, worktreeParentSession: null, worktreeChildren: [], handleOpenWorktreeConfig: () => {} }),
    WT: () => ({ documents: [{ filename: 'plan.md', isMissing: false }], setDocuments: () => {}, initialDocumentsRef: { current: ['plan.md'] }, taskCounts: {}, loadingTaskCounts: false, loopEnabled: false, setLoopEnabled: () => {}, maxLoops: null, setMaxLoops: () => {}, initialLoopEnabledRef: { current: false }, initialMaxLoopsRef: { current: null }, totalTaskCount: 1, hasNoTasks: false, missingDocCount: 0 }),
    HT: () => ({ autoRunMode: 'spec', setAutoRunMode: () => {}, goal: '', setGoal: () => {}, exitCriteria: '', setExitCriteria: () => {}, maxIterations: 5, setMaxIterations: () => {}, flushGoalConfig: () => {} }),
    UT: () => ({ prompt: 'run tasks', setPrompt: () => {}, variablesExpanded: false, setVariablesExpanded: () => {}, promptComposerOpen: false, setPromptComposerOpen: () => {}, textareaRef: { current: null }, initialPromptRef: { current: 'run tasks' }, handleReset: () => {}, handleSave: () => {}, isModified: false, hasUnsavedChanges: false }),
    zT: () => ({ playbooks: [], loadedPlaybook: null, loadingPlaybooks: false, savingPlaybook: false, isPlaybookModified: false, showPlaybookDropdown: false, setShowPlaybookDropdown: () => {}, showSavePlaybookModal: false, setShowSavePlaybookModal: () => {}, showDeleteConfirmModal: false, playbookToDelete: null, playbackDropdownRef: { current: null }, handleLoadPlaybook: () => {}, handleDeletePlaybook: () => {}, handleConfirmDeletePlaybook: () => {}, handleCancelDeletePlaybook: () => {}, handleExportPlaybook: () => {}, handleImportPlaybook: () => {}, handleSaveAsPlaybook: () => {}, handleSaveUpdate: () => {}, handleDiscardChanges: () => {} }),
    VT: () => ({ handleTaskSelectionModeChange: () => {}, showRecommendationWarning: false, recommendationExplanation: '', queueItemNoun: 'task' }),
    Nm: () => true,
    Ql: () => false,
    ca: () => {},
    ta: { BATCH_RUNNER: 1 },
    dW: () => {},
    _a: () => ({ modalRef: { current: null }, style: {}, onResizeStart: () => {}, onResetSize: () => {}, canReset: false }),
    Jh: (x) => x, Yh: (x) => x,
    _normCodexTier: (v) => v,
    _evalCodexCaps: () => ({ options: [''], unsupported: false }),
    Sa: () => null, uW: () => null, mW: () => null, fW: () => null, gW: () => null, PK: () => null,
    Ks: lkIcon, Os: lkIcon, ha: lkIcon,
    St: () => {},
    G: { info: () => {} },
    RT: () => 'pb',
    WH: () => 'Alt', FK: () => null,
    window: {
      maestro: {
        logger: { log: () => {} },
        agents: {
          getAntigravityModelCatalog: async (_f, remote) => remote === 'east' ? { models: SAMPLE_AGY_WIRE_IDS, groups } : { models: [] },
          getModels: async () => SAMPLE_AGY_WIRE_IDS,
          getConfigOptions: async () => ['', 'low', 'medium', 'high', 'xhigh'],
          onModelsRefreshed: () => () => {},
        },
      },
    },
  });
  // Fill unused modal JSX helpers referenced elsewhere inside LK render
  for (const sym of ['Ks', 'Os', 'ha', 'cs', 'ec', 'ia', 'tG', 'Ca', 'ga', '_s', 'tc', 'Is', 'ss', 'Ys', 'Xs', '$W', 'YW', 'jK', 'va', 'ya', 'Bs', 'zs', 'ac']) {
    if (!(sym in lkCtx)) lkCtx[sym] = lkIcon;
  }

  vm.runInContext(`${lkSlice}\nthis.exports = { LK };`, lkCtx);
  const { LK } = lkCtx.exports;

  lkHarness.resetHooks();
  let lkTree = lkHarness.renderTree(
    lkHarness.jsxRuntime.jsx(LK, {
      theme,
      onClose: () => {},
      onGo: (payload) => { goPayload = payload; },
      onSave: () => {},
      initialPrompt: 'run tasks',
      showConfirmation: () => {},
      folderPath: 'D:/work',
      presetDocuments: [],
      allDocuments: [],
      documentTree: [],
      getDocumentTaskCount: () => 1,
      sessionId: 's-ag',
    }),
  );
  await new Promise((r) => setTimeout(r, 0));

  lkHarness.resetHooks();
  lkTree = lkHarness.renderTree(
    lkHarness.jsxRuntime.jsx(LK, {
      theme,
      onClose: () => {},
      onGo: (payload) => { goPayload = payload; },
      onSave: () => {},
      initialPrompt: 'run tasks',
      showConfirmation: () => {},
      folderPath: 'D:/work',
      presetDocuments: [],
      allDocuments: [],
      documentTree: [],
      getDocumentTaskCount: () => 1,
      sessionId: 's-ag',
    }),
  );

  const lkModelSel = lkHarness.findAll(lkTree, (n) => n.type === 'select' && n.props['aria-label'] === '本次运行的模型')[0];
  const lkEffortSel = lkHarness.findAll(lkTree, (n) => n.type === 'select' && n.props['aria-label'] === '本次运行的推理工作量')[0];
  assert.ok(lkModelSel);
  assert.ok(lkEffortSel);
  const lkModelVals = lkModelSel.children.flat().filter(Boolean).map((o) => o.props.value);
  assert.ok(lkModelVals.includes('gemini-4-neon'));
  assert.ok(!lkModelVals.some((v) => /-(minimal|low|medium|high|xhigh|max)$/.test(v)));

  // While inheriting agent default gemini-4-neon-medium, selecting effort 'high' commits wire ID 'gemini-4-neon-high'
  lkEffortSel.props.onChange({ target: { value: 'high' } });

  lkHarness.resetHooks();
  lkTree = lkHarness.renderTree(
    lkHarness.jsxRuntime.jsx(LK, {
      theme,
      onClose: () => {},
      onGo: (payload) => { goPayload = payload; },
      onSave: () => {},
      initialPrompt: 'run tasks',
      showConfirmation: () => {},
      folderPath: 'D:/work',
      presetDocuments: [],
      allDocuments: [],
      documentTree: [],
      getDocumentTaskCount: () => 1,
      sessionId: 's-ag',
    }),
  );
  const goBtn = lkHarness.findAll(lkTree, (n) => n.type === 'button' && lkHarness.collectText(n).includes('开始执行'))[0];
  assert.ok(goBtn);
  await goBtn.props.onClick();
  assert.equal(goPayload.model, 'gemini-4-neon-high');
  assert.equal(goPayload.effort, undefined);
});

test('variant slider aligns every stop, tracks and releases a pointer, and renders a fixed level without a range', () => {
  const source=readAsset('index-Bvvul4zH.js'), h=createReactHarness();
  const ctx=vm.createContext({...selectorColors,Q:h.React,$:h.jsxRuntime,ug:()=>({}),Vi:()=>null,ag:()=>null,Np:()=>null});
  const code=extractFunctionSlice(source,'const _CODEX_SPEED_NOTICE=','const __vite__mapDeps=')
    +extractFunctionSlice(source,'var _CODEX_SPARKLES=','var Ej=');
  vm.runInContext(code+'\nthis.card=_CodexModelCard; this.selection=_resolveAntigravitySelection;',ctx);
  const groups=sharedGrouping.groupAntigravityModels([...SAMPLE_AGY_WIRE_IDS,'single-high']);
  let stored={model:'gemini-4-neon-high',effort:''};
  const writes=[];
  const save=pair=>{stored=sameRealm(pair);writes.push(stored)};
  const render=()=>{
    h.resetHooks();
    const sel=ctx.selection({groups,currentModel:stored.model,currentEffort:stored.effort});
    return h.renderTree(ctx.card({agentId:'antigravity',theme:makeTheme(),currentModel:sel.displayModel,
      availableModels:sel.availableModels,currentEffort:sel.effectiveEffort,availableEfforts:sel.availableEfforts,
      hideDefaultEffort:sel.hideDefaultEffort,onModelChange:v=>save(sel.commitModel(v)),onEffortChange:v=>save(sel.commitEffort(v))}));
  };
  const byId=(tree,id)=>h.findAll(tree,node=>node.props['data-testid']===id)[0];
  const range=tree=>h.findAll(tree,node=>node.props.type==='range')[0]?.props;
  let tree=render();
  assert.deepEqual(writes,[]);
  assert.equal(byId(tree,'unified-effort-slider').props['data-slider-pct'],'66.7');
  const track={getBoundingClientRect:()=>({left:10,width:330})};
  byId(tree,'unified-effort-slider').props.ref.current=track;
  const pointer={pointerId:4,button:0,preventDefault(){},currentTarget:{focus(){},setPointerCapture(){},releasePointerCapture(){}}};
  range(tree).onPointerDown({...pointer,clientX:25});
  range(render()).onPointerMove({...pointer,clientX:280});
  tree=render();
  assert.equal(byId(tree,'unified-effort-slider').props['data-slider-pct'],'85.0');
  assert.equal(byId(tree,'unified-effort-thumb-track').props.style.transition,'none');
  range(tree).onPointerUp({...pointer,type:'pointerup',clientX:400});
  tree=render();
  assert.equal(range(tree).value,3);
  assert.equal(byId(tree,'unified-effort-slider').props['data-slider-pct'],'100.0');
  assert.match(byId(tree,'unified-effort-thumb-track').props.style.transition,/220ms/);
  function choose(model) {
    byId(render(),'unified-model-trigger').props.onClick();
    h.findAll(render(),node=>node.props['data-model-option']===model)[0].props.onClick();
  }
  const before=writes.length;
  choose('gemini-4-carbon');
  assert.deepEqual(writes.slice(before),[{model:'gemini-4-carbon-high',effort:''}]);
  assert.equal(range(render()).max,2);
  for(const [index,pct] of [[0,'0.0'],[1,'50.0'],[2,'100.0']]){
    range(render()).onChange({target:{value:String(index)}});
    assert.equal(byId(render(),'unified-effort-slider').props['data-slider-pct'],pct);
  }
  choose('single');
  assert.equal(range(render()),undefined);
  assert.equal(h.collectText(byId(render(),'unified-effort-label')),'High');
  choose('gemini-pro-orchestrator-neon');
  assert.equal(stored.model,'gemini-pro-orchestrator-neon');
});

test('one tab store update changes the active session and tab together, including explicit inherit', () => {
  const mod=readAsset('Modal-MwE3lmzN.js'), idx=readAsset('index-Bvvul4zH.js');
  const update=vm.runInNewContext('('+extractFunctionSlice(readAsset('sessionStore-BOfv1dld.js'),'function nl(','function rl(')+')');
  let state={customModel:'old',customEffort:'low',aiTabs:[{id:'here'},{id:'other',customModel:'keep'}]};
  const observed=[];
  const store=vm.runInNewContext('({'+extractFunctionSlice(mod,'setTabModelEffort:',',setTabServiceTier:')+'})',{hf(id,pair){state=update(state,id,pair);observed.push(sameRealm(state));}});
  assert.match(idx,/setTabModelEffort\(vn\.id,next\)/);
  store.setTabModelEffort('here',{model:'gemini-4-carbon-high',effort:''});
  store.setTabModelEffort('here',{model:'',effort:''});
  assert.equal(observed.length,2);
  for(const [i,model] of ['gemini-4-carbon-high',''].entries()){
    assert.equal(observed[i].customModel,model);
    assert.equal(observed[i].customEffort,'');
    assert.deepEqual(observed[i].aiTabs,[{id:'here',customModel:model,customEffort:''},{id:'other',customModel:'keep'}]);
  }
});

test('desktop document processor matches shared Auto Run for discovered variants, inherited defaults and unavailable levels', async () => {
  const source=readAsset('Modal-MwE3lmzN.js');
  const {resolveTurnSettings}=require(path.join(root,'work/dist/shared/autorunTurnSettings'));
  const groups=sharedGrouping.groupAntigravityModels(SAMPLE_AGY_WIRE_IDS), calls=[];
  const ctx=vm.createContext({Ip:()=>undefined,window:{maestro:{agents:{
    getConfig:async()=>({model:'gemini-4-neon-high',effort:'low'}),
    getAntigravityModelCatalog:async(force,remote)=>{calls.push(remote);return {groups}}
  }}}});
  const code=extractFunctionSlice(source,'const _AG_EFFORTS=','function LK(')
    +extractFunctionSlice(source,'var Rp=','var Jp=')
    +extractFunctionSlice(source,'function _agHintTarget(','var Jm=')
    +extractFunctionSlice(source,'function nm(','function rm(');
  vm.runInContext(code+'\nthis.api={qm,nm,_agDocumentBaseline}',ctx);
  const {qm,nm,_agDocumentBaseline}=ctx.api;
  const baseline=await _agDocumentBaseline({sessionSshRemoteConfig:{enabled:true,remoteId:'east'}},{});
  assert.deepEqual(calls,['east']); assert.equal(baseline.model,'gemini-4-neon-high');
  assert.equal(baseline.effort,'low');
  for(const model of ['gemini-4-neon-high','gemini-4-carbon-medium','gemini-pro-orchestrator','retired-high']){
    for(const effort of ['low','medium','high']){
      const desktop=qm('antigravity',{effort},model,undefined,undefined,groups);
      const shared=resolveTurnSettings('antigravity',{effort},model);
      assert.equal(desktop.model,shared.model); assert.equal(desktop.effort||undefined,shared.effort);
      assert.deepEqual(sameRealm(desktop.warnings),shared.warnings);
      assert.equal(nm('antigravity',{effort},model,undefined,groups),(desktop.model||'')+'\u0000'+(desktop.effort||''));
    }
  }
  const picked=await _agDocumentBaseline({customModel:'gemini-4-neon-low',customEffort:'low'}, {modelOverride:'gemini-4-carbon-high'});
  assert.equal(picked.model,'gemini-4-carbon-high');assert.equal(picked.effort,'');
});

test('group chat participant card I9 displays base model + effort after exiting Aee and cleans redundant legacy effort on save', async () => {
  const idx = readAsset('index-Bvvul4zH.js');
  const agHelpers = extractFunctionSlice(idx, 'const _CODEX_SPEED_NOTICE=', 'const __vite__mapDeps=');
  const cardAndEjSlice = extractFunctionSlice(idx, 'var _CODEX_SPARKLES=', 'function Oj(');
  const aeeAndI9Slice = extractFunctionSlice(idx, 'function Aee(', 'var L9=[');

  const harness = createReactHarness();
  const theme = makeTheme();
  const icon = (p) => harness.jsxRuntime.jsx('svg', p);
  const groups = sharedGrouping.groupAntigravityModels(SAMPLE_AGY_WIRE_IDS);
  const savedCalls = [];
  let refreshListener = null;

  const ctx = vm.createContext({
    ...selectorColors,
    Q: harness.React,
    $: harness.jsxRuntime,
    Ax: { createPortal: (node) => node },
    document: { body: {} },
    Y: (sel) => sel({
      sessions: [{ id: 's-ag', name: 'Antigravity', toolType: 'antigravity', customModel: 'gemini-4-neon-medium', customEffort: '' }],
    }),
    Dr: (p, sessions) => sessions.find((s) => s.id === p.sessionId),
    ZS: () => ({
      models: SAMPLE_AGY_WIRE_IDS,
      efforts: ['', 'low', 'medium', 'high', 'xhigh'],
      defaultModel: 'gemini-4-neon-medium',
      defaultEffort: '',
      defaultServiceTier: '',
      modelCapabilities: { models: {}, source: 'fallback' },
      antigravityGroups: groups,
      loaded: true,
      refreshModels: () => {},
      refreshingModels: false,
    }),
    kee: (s) => s,
    M9: (s) => s,
    pl: async () => {},
    rd: () => '#22c55e',
    o6: icon, Np: icon, fc: icon, cy: icon, gv: icon, Tm: icon, vb: icon, Hh: icon, Qo: icon,
    ag: icon, rb: icon, Xi: icon, Vi: icon, Dd: icon, bc: icon, Kv: icon, hm: icon, zi: icon,
    lr: (v) => `$${v}`,
    mr: () => '1m',
    rn: () => '19:35',
    h: { hour: 3600000 },
    X: { error: () => {} },
    rr: () => {},
    ug: () => ({}),
    mD: () => '',
    xj: (s) => s,
    WH: () => 'Alt',
    FK: () => null,
    window: {
      maestro: {
        agents: {
          getCapabilities: async () => ({ supportsModelSelection: true }),
          getAntigravityModelCatalog: async (_force, remote) => (
            remote === 'west'
              ? { models: ['west-only-low', 'west-only-high'], groups: sharedGrouping.groupAntigravityModels(['west-only-low', 'west-only-high']) }
              : { models: SAMPLE_AGY_WIRE_IDS, groups }
          ),
          onModelsRefreshed: (cb) => {
            refreshListener = cb;
            return () => {};
          },
        },
        groupChat: {
          setParticipantModelSettings: async (...args) => { savedCalls.push(args); },
        },
      },
    },
  });

  vm.runInContext(
    `${agHelpers}\n${cardAndEjSlice}\n${aeeAndI9Slice}\nthis.exports = { I9, Aee, _formatParticipantModelSummary };`,
    ctx,
  );
  const { I9, _formatParticipantModelSummary } = ctx.exports;

  // Unit checks for _formatParticipantModelSummary
  assert.equal(_formatParticipantModelSummary({ agentId: 'antigravity', customModel: 'gemini-4-hydrogen-high', customEffort: 'high' }, groups), 'gemini-4-hydrogen · high');
  assert.equal(_formatParticipantModelSummary({ agentId: 'antigravity', customModel: 'gemini-4-hydrogen-xhigh', customEffort: '' }, groups), 'gemini-4-hydrogen · xhigh');
  assert.equal(_formatParticipantModelSummary({ agentId: 'antigravity', customModel: 'gemini-4-hydrogen-high', customEffort: 'low' }, groups), 'gemini-4-hydrogen · high');
  assert.equal(_formatParticipantModelSummary({ agentId: 'antigravity', customModel: 'gemini-pro-orchestrator-neon', customEffort: '' }, groups), 'gemini-pro-orchestrator-neon · 强度沿用');
  assert.equal(_formatParticipantModelSummary({ agentId: 'antigravity', customModel: 'legacy-private-model-high', customEffort: 'medium' }, groups), 'legacy-private-model-high · medium');
  assert.equal(_formatParticipantModelSummary({ agentId: 'antigravity', customModel: '', customEffort: '' }, groups), '沿用智能体设置');
  assert.equal(_formatParticipantModelSummary({ agentId: 'codex', customModel: 'gpt-5.4', customEffort: 'high', customServiceTier: 'priority' }, groups), 'gpt-5.4 · high · 速度:快速');

  // Render I9 collapsed with legacy participant (screenshot reproduction: gemini-4-hydrogen-high + high)
  let participant = {
    name: 'Antigravity',
    agentId: 'antigravity',
    sessionId: 's-ag',
    agentSessionId: 'e0bbb62d-1234',
    customModel: 'gemini-4-hydrogen-high',
    customEffort: 'high',
  };
  const renderI9 = () => {
    harness.resetHooks();
    return harness.renderTree(
      harness.jsxRuntime.jsx(I9, {
        theme,
        participant,
        state: 'idle',
        color: '#b45309',
        groupChatId: 'gc-1',
      }),
    );
  };

  renderI9();
  await new Promise((r) => setTimeout(r, 0));
  let tree = renderI9();
  const collapsedText = harness.collectText(tree);
  assert.ok(collapsedText.includes('gemini-4-hydrogen · high'), `Expected split summary, got: ${collapsedText}`);
  assert.ok(!collapsedText.includes('gemini-4-hydrogen-high'), `Summary must not contain variant suffix: ${collapsedText}`);

  // Expand Aee via 模型与思考强度 button, save without changing anything -> cleans legacy customEffort & closes
  const toggleBtn = harness.findAll(tree, (n) => n.type === 'button' && harness.collectText(n) === '模型与思考强度')[0];
  assert.ok(toggleBtn);
  toggleBtn.props.onClick();
  tree = renderI9();
  const saveBtn = harness.findAll(tree, (n) => n.type === 'button' && harness.collectText(n) === '保存')[0];
  assert.ok(saveBtn);
  await saveBtn.props.onClick();
  assert.deepEqual(savedCalls, [['gc-1', 'Antigravity', 's-ag', 'gemini-4-hydrogen-high', '']]);

  // After exiting Aee with canonical wire ID + empty effort, collapsed card still shows base model + effort
  participant = { ...participant, customModel: 'gemini-4-hydrogen-xhigh', customEffort: undefined };
  tree = renderI9();
  const afterSaveText = harness.collectText(tree);
  assert.ok(afterSaveText.includes('gemini-4-hydrogen · xhigh'), `Expected split summary after save, got: ${afterSaveText}`);
  assert.ok(!afterSaveText.includes('gemini-4-hydrogen-xhigh'));
  assert.ok(!afterSaveText.includes('强度沿用'));

  // Stale refresh event for another SSH remote must not overwrite local catalog
  refreshListener({ agentId: 'antigravity', sshRemoteId: 'west', models: ['west-only-low'] });
  tree = renderI9();
  assert.ok(harness.collectText(tree).includes('gemini-4-hydrogen · xhigh'));
});
