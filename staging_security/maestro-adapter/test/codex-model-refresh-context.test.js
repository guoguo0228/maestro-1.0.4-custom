'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const bundle = fs.readFileSync(path.resolve(__dirname, '../../../work/dist/renderer/assets/index-Bvvul4zH.js'), 'utf8');
const begin = bundle.indexOf('function ZS(');
const end = bundle.indexOf('function QS(', begin);
assert.ok(begin >= 0 && end > begin);

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { resolve, promise };
}

function modelHook(agents) {
  const cells = [];
  let cursor = 0;
  let effects = [];
  const Q = {
    useState(initial) {
      const at = cursor++;
      if (!(at in cells)) cells[at] = initial;
      return [cells[at], value => { cells[at] = value; }];
    },
    useRef(initial) {
      const at = cursor++;
      return cells[at] ??= { current: initial };
    },
    useEffect(effect, deps) {
      const at = cursor++;
      if (!cells[at] || deps.some((v, i) => v !== cells[at].deps[i])) {
        effects.push(() => {
          cells[at]?.cleanup?.();
          cells[at] = { deps, cleanup: effect() };
        });
      }
    },
    useCallback(fn) { return fn; },
  };
  const discover = vm.runInNewContext(bundle.slice(begin, end) + '\nZS', {
    Q, window: { maestro: { agents } }, XS: () => [], Ot: () => undefined,
    rt() {}, JS: () => ({}), YS: () => '', _normCodexTier: () => undefined,
  });
  return (remoteId, executable) => {
    cursor = 0;
    effects = [];
    const snapshot = discover('codex', 'model', remoteId, executable);
    for (const effect of effects) effect();
    return snapshot;
  };
}

for (const [description, remoteId, executable] of [
  ['SSH target', 'ssh-machine', 'local-codex'],
  ['executable', undefined, 'other-codex'],
]) {
  test('late manual and broadcast model refresh cannot restore old capabilities after a change of ' + description, async () => {
    const local = { source: 'cache', models: { model: { serviceTiers: [{ id: 'ultrafast' }] } } };
    const fallback = { source: 'fallback', models: {} };
    const requests = [];
    let broadcast;
    const render = modelHook({
      getModels: async (_agent, _force, dest) => [dest || 'local'],
      get: async () => ({ configOptions: [] }),
      getConfigOptions: async () => [],
      getConfig: async () => ({}),
      getModelCapabilities() {
        const request = deferred();
        requests.push(request);
        return request.promise;
      },
      onModelsRefreshed(fn) {
        broadcast = fn;
        return () => { broadcast = undefined; };
      },
    });
    const settle = () => new Promise(done => setImmediate(done));
    render(undefined, 'local-codex');
    requests[0].resolve(local);
    await settle();
    const original = render(undefined, 'local-codex');
    assert.equal(original.modelCapabilities, local);
    const manual = original.refreshModels();
    broadcast({ agentId: 'codex', sshRemoteId: null, models: ['local'] });
    assert.equal(requests.length, 3);
    const firstRender = render(remoteId, executable);
    assert.equal(firstRender.modelCapabilities.source, 'fallback');
    requests[3].resolve(fallback);
    await settle();
    requests[1].resolve(local);
    requests[2].resolve(local);
    await manual;
    await settle();
    const latest = render(remoteId, executable);
    assert.equal(latest.modelCapabilities, fallback);
    assert.deepEqual(Array.from(latest.models), [remoteId || 'local']);
  });
}
