'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const catalog = require('../../../work/dist/main/security/guardian/codex-model-catalog');

function fixtureHome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-codex-models-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeCatalog(home, models) {
  fs.writeFileSync(path.join(home, 'models_cache.json'), '\uFEFF' + JSON.stringify({ models }));
}

// Only the model cache and packaged detector run. No Electron, provider CLI,
// settings store or account service is needed for this IPC.
function loadIsolated(filename, deps) {
  const file = require.resolve('../../../work/dist/main/' + filename);
  const mod = new Module(file, module);
  mod.require = name => Module.isBuiltin(name) ? require(name) : (deps[name] || {});
  mod._compile(fs.readFileSync(file, 'utf8'), file);
  return mod.exports;
}

test('Codex model capabilities are model-specific, normalized, ordered, and expose only tier metadata', t => {
  const codexHome = fixtureHome(t);
  writeCatalog(codexHome, [
    { slug: 'eligible', service_tiers: [
      { id: 'fast', name: 'Fast', description: 'Priority processing', extra: 'not public' },
      { id: 'priority', name: 'Duplicate' }, null, { id: 'flex' }, { id: 'ultrafast' },
    ] },
    { slug: 'basic', service_tiers: [], additional_speed_tiers: ['ultrafast'] },
    { slug: 'legacy', additional_speed_tiers: ['fast'] },
    { slug: 'hidden', visibility: 'hide', service_tiers: [{ id: 'ultrafast' }] },
    null, { slug: 4 }, { missingSlug: true },
  ]);
  const result = catalog.getCodexModelCapabilities('codex', { codexHome });
  assert.deepEqual(result, {
    models: {
      eligible: { serviceTiers: [
        { id: 'priority', name: 'Fast', description: 'Priority processing' },
        { id: 'ultrafast', name: 'ultrafast', description: '' },
      ] },
      basic: { serviceTiers: [] },
      legacy: { serviceTiers: [{ id: 'priority', name: 'priority', description: '' }] },
    },
    source: 'cache',
  });
  assert.equal(catalog.supportsCodexUltrafast('eligible', { codexHome }), true);
  for (const model of ['basic', 'legacy', 'hidden', 'unknown', 'toString', null]) {
    assert.equal(catalog.supportsCodexUltrafast(model, { codexHome }), false);
  }
  assert.equal(catalog.supportsCodexUltrafast('eligible', { codexHome, sshRemoteId: 'remote' }), false);
  for (const [agent, sshRemoteId] of [['codex', 'remote'], ['claude-code', undefined]]) {
    assert.deepEqual(catalog.getCodexModelCapabilities(agent, { codexHome, sshRemoteId }), { models: {}, source: 'fallback' });
  }
});

test('missing or malformed Codex cache falls back; a valid empty catalog is known', t => {
  const codexHome = fixtureHome(t);
  for (const text of [undefined, '<broken>', 'null', '{"models":{}}']) {
    if (text !== undefined) fs.writeFileSync(path.join(codexHome, 'models_cache.json'), text);
    assert.deepEqual(catalog.getCodexModelCapabilities('codex', { codexHome }), { models: {}, source: 'fallback' });
  }
  writeCatalog(codexHome, []);
  assert.deepEqual(catalog.getCodexModelCapabilities('codex', { codexHome }), { models: {}, source: 'cache' });
});

test('agents IPC exposes local Codex cache metadata while existing model discovery returns strings', async t => {
  const home = fixtureHome(t);
  const previousHome = process.env.CODEX_HOME;
  t.after(() => {
    if (previousHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previousHome;
  });
  process.env.CODEX_HOME = home;
  writeCatalog(home, [
    { slug: 'm1', service_tiers: [{ id: 'fast', name: 'Fast' }] },
    { slug: 'm2', service_tiers: [] },
  ]);
  const { AgentDetector } = loadIsolated('agents/detector', {
    '../security/guardian/codex-model-catalog': catalog,
    './path-prober': { getExpandedEnv: () => ({}) },
  });
  const detector = new AgentDetector();
  detector.getAgent = async () => ({ available: true, command: 'fixture', capabilities: { supportsModelSelection: true } });
  const handlers = new Map();
  const { registerAgentsHandlers } = loadIsolated('ipc/handlers/agents', {
    electron: { ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) } },
    '../../utils/ipcHandler': { requireDependency: fn => fn(), withIpcErrorLogging: (_opts, fn) => fn },
  });
  registerAgentsHandlers({ getAgentDetector: () => detector });
  const getCaps = handlers.get('agents:getModelCapabilities');
  assert.deepEqual(await getCaps('codex', '/fixture/custom-codex'), {
    models: { m1: { serviceTiers: [{ id: 'priority', name: 'Fast', description: '' }] }, m2: { serviceTiers: [] } },
    source: 'cache',
  });
  assert.deepEqual(await getCaps('codex', undefined, 'remote'), { models: {}, source: 'fallback' });
  assert.deepEqual(await detector.discoverModels('codex'), ['m1', 'm2']);
});
