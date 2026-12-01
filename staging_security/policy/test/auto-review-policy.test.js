'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const policy = require('../path-boundary');
const { createSecurityIpcHandlers } = require('../../maestro-adapter/security-ipc-handlers');
const sync = require('../../../work/dist/shared/syncPath');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-auto-scope-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dirs = { root, data: path.join(root, 'profile'), store: path.join(root, 'store'),
    desktop: path.join(root, 'desktop'), workspace: path.join(root, 'projects') };
  for (const dir of [dirs.data, dirs.store, dirs.desktop, dirs.workspace]) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dirs.data, 'maestro-bootstrap.json'), JSON.stringify({ customSyncPath: dirs.store }));
  return dirs;
}

test('IPC exposes trusted metadata and only persists validated settings', async t => {
  const { data, store, desktop, workspace } = fixture(t);
  const { handlers } = createSecurityIpcHandlers({ dataDir: data, getDesktopPath: () => desktop,
    loadSecurityPolicy: policy.loadSecurityPolicy, saveSecurityPolicy: policy.saveSecurityPolicy });
  const get = () => handlers['security:getPolicy']({});
  const save = patch => handlers['security:savePolicy']({}, patch);
  const original = await get();
  assert.equal(original.protectedStoragePath, store);
  assert.equal(original.desktopPath, desktop);
  assert.equal(original.dshRelaxWorkspaceSandbox, false);
  const saved = await save({ workZones: [workspace, desktop, desktop], dshRelaxWorkspaceSandbox: true,
    protectedStoragePath: workspace, desktopPath: workspace });
  assert.deepEqual(saved.workZones, [workspace, desktop]);
  assert.equal(saved.desktopPath, desktop);
  assert.equal(saved.protectedStoragePath, store);
  assert.equal((await get()).dshRelaxWorkspaceSandbox, true);
  const file = policy.securityPolicyPath(data);
  const bytes = fs.readFileSync(file);
  const raw = JSON.parse(bytes);
  assert.equal(Object.hasOwn(raw, 'protectedStoragePath'), false);
  assert.equal(Object.hasOwn(raw, 'desktopPath'), false);
  assert.equal(raw.hardRedlineDirs.includes(store), false);
  const echoed = await save({ hardRedlineDirs: saved.hardRedlineDirs });
  assert.equal(echoed.protectedStoragePath, store);
  assert.deepEqual(fs.readFileSync(file), bytes);
  const alias = path.join(path.dirname(data), 'junction');
  fs.symlinkSync(store, alias, process.platform === 'win32' ? 'junction' : 'dir');
  for (const invalid of [[store], [alias], [data], ['relative'], null, [123]]) {
    await assert.rejects(save({ workDirs: invalid, dshRelaxWorkspaceSandbox: false }), /目录/);
    assert.deepEqual(fs.readFileSync(file), bytes);
  }
  await assert.rejects(save({ workZones: [desktop], workDirs: [store] }), /目录/);
  assert.deepEqual(fs.readFileSync(file), bytes);
  if (process.platform === 'win32') {
    const system = path.parse(process.env.SystemRoot).root;
    await assert.rejects(save({ workZones: [system] }), /系统盘根目录/);
    assert.deepEqual(fs.readFileSync(file), bytes);
    if (system.toLowerCase() !== 'd:\\' && fs.existsSync('D:\\')) {
      assert.deepEqual((await save({ workZones: ['D:\\', desktop] })).workZones, ['D:\\', desktop]);
    }
  }
  await assert.rejects(save({ dshRelaxWorkspaceSandbox: 1 }), /布尔/);
});

test('protected store and all descendants remain denied with a writable ancestor, while host can reopen it', t => {
  const { root, data, store, workspace } = fixture(t);
  const checked = sync.validateSyncPathGuarded(store, undefined, {
    policyConfig: policy.loadStorageSelectionPolicy(data), verifyWritable: false,
  });
  assert.equal(checked.valid, true);
  assert.equal(checked.resolvedPath, store);
  const agent = policy.saveSecurityPolicy(data, { workDirs: [root] });
  assert.equal(agent.protectedStoragePath, store);
  const decide = (target, config) => policy.evaluateFileOperation({
    dataDir: data, cwd: store, operation: 'write', path: target, policyConfig: config,
  }).decision;
  for (const target of [store, path.join(store, 'maestro-sessions.json'), path.join(store, 'group-chats', 'x')]) {
    assert.equal(decide(target, agent), 'deny');
    assert.equal(decide(target), 'deny');
  }
  assert.equal(decide(path.join(workspace, 'notes.txt')), 'allow');
  assert.equal(decide(path.join(workspace, '.env')), 'deny');
  const legacy = policy.loadSecurityPolicy(data);
  assert.equal(decide(store, legacy), 'ask');
  assert.equal(decide(path.join(store, 'maestro-sessions.json'), legacy), 'deny');
  for (const options of [
    { operation: 'write', path: store, overwrite: true },
    { operation: 'delete', path: store },
    { operation: 'delete', path: root },
    { operation: 'rename', path: root, destPath: workspace },
    { operation: 'move', path: workspace, destPath: root },
    { operation: 'move', path: store, destPath: workspace },
    { operation: 'move', path: workspace, destPath: store },
  ]) {
    assert.equal(policy.evaluateFileOperation({ ...options, policyConfig: legacy }).decision, 'deny');
  }
  const old = process.env.MAESTRO_USER_DATA;
  process.env.MAESTRO_USER_DATA = data;
  try {
    assert.equal(sync.resolveStoredSyncPath(store, undefined, false), store);
    assert.equal(sync.resolveSyncDir(data), store);
  } finally {
    if (old === undefined) delete process.env.MAESTRO_USER_DATA;
    else process.env.MAESTRO_USER_DATA = old;
  }
});

test('loading historical grants filters protected roots and newly redirected directories without writing', t => {
  const { data, desktop, store, workspace } = fixture(t);
  const alias = path.join(path.dirname(data), 'redirected-project');
  fs.symlinkSync(store, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const systemRoot = path.parse(process.env.SystemRoot || '/').root;
  const file = policy.securityPolicyPath(data);
  const previous = JSON.stringify({ version: 2, workDirs: [systemRoot, alias, store, desktop, workspace] });
  fs.writeFileSync(file, previous);
  assert.deepEqual(policy.loadAgentSecurityPolicy(data).workDirs, [desktop, workspace]);
  assert.equal(fs.readFileSync(file, 'utf8'), previous);
});
