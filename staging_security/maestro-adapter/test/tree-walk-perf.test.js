'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { walkGuardedFileTree } = require('../tree-walk-guard');
const { createTreeReadEvaluator, evaluateFileOperation, securityPolicyPath } = require('../../policy/path-boundary');
const { createApprovalLedger } = require('../../policy/approval-ledger');
const { createAuditLog } = require('../../policy/audit-log');
const main = path.resolve(__dirname, '../../../work/dist/main');
const { createFileTreeRequestHandler, walkLocalFileTree } = require(path.join(main, 'utils/file-tree-walk'));

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-tree-regression-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function allPaths(nodes) {
  return nodes.flatMap(node => [node.path, ...allPaths(node.children || [])]);
}

test('expanded directories remain visible, protected names and junctions are pruned, and a new scan rechecks targets', async t => {
  const base = fixture(t);
  const project = path.join(base, 'project');
  const blocked = path.join(base, 'blocked');
  const target = path.join(base, 'allowed');
  const alias = path.join(project, 'link');
  for (const dir of [path.join(project, 'a/b'), blocked, target]) fs.mkdirSync(dir, { recursive: true });
  for (const name of ['a/b/leaf', '.env', 'ordinary']) fs.writeFileSync(path.join(project, name), '');
  fs.writeFileSync(path.join(target, 'permitted'), '');
  fs.symlinkSync(blocked, alias, 'junction');
  fs.symlinkSync(project, path.join(project, 'loop'), 'junction');
  const policyConfig = { dataDir: path.join(base, 'data'), workDirs: [project, target], hardRedlineDirs: [blocked] };
  const options = { maxDepth: 1, expandedPaths: ['a', 'a/b', 'link'], policyConfig };
  const scan = () => walkGuardedFileTree(project, { ...options, createReadEvaluator: createTreeReadEvaluator });
  const first = await scan();
  const paths = allPaths(first.tree).sort();
  assert.deepEqual(paths, ['a', 'a/b', 'a/b/leaf', 'ordinary']);
  const pruned = result => result.prunedPaths.map(entry => path.basename(entry.path)).sort();
  assert.deepEqual(pruned(first), ['.env', 'link', 'loop']);
  const live = await walkGuardedFileTree(project, { ...options,
    evaluateFileOperation: spec => evaluateFileOperation({ ...spec, policyConfig }) });
  assert.deepEqual(allPaths(live.tree).sort(), paths);
  assert.deepEqual(pruned(live), pruned(first));
  fs.unlinkSync(alias);
  fs.symlinkSync(target, alias, 'junction');
  const next = await scan();
  assert.ok(allPaths(next.tree).includes('link/permitted'));
  assert.equal(next.tree.find(node => node.name === 'link').children[0].fullPath, path.join(alias, 'permitted'));
  const shallow = await walkGuardedFileTree(project, { ...options, expandedPaths: [], createReadEvaluator: createTreeReadEvaluator });
  assert.ok(!allPaths(shallow.tree).includes('a/b'));
});

test('production entry loads the selected data directory once per scan', async t => {
  const dataDir = fixture(t);
  const project = fixture(t);
  const previous = process.env.MAESTRO_USER_DATA;
  process.env.MAESTRO_USER_DATA = dataDir;
  t.after(() => {
    if (previous === undefined) delete process.env.MAESTRO_USER_DATA;
    else process.env.MAESTRO_USER_DATA = previous;
  });
  fs.writeFileSync(path.join(project, 'ordinary'), '');
  fs.writeFileSync(path.join(project, '.env'), '');
  const read = fs.readFileSync;
  let policyReads = 0;
  t.mock.method(fs, 'readFileSync', function (file, ...args) {
    if (file === securityPolicyPath(dataDir)) policyReads++;
    return read.call(this, file, ...args);
  });
  const visible = await walkLocalFileTree(project);
  assert.equal(policyReads, 1);
  assert.deepEqual(allPaths(visible.tree), ['ordinary']);
  await assert.rejects(walkLocalFileTree(dataDir), { code: 'MAESTRO_POLICY_DENIED' });
});

test('identical scans share work; superseding a window or destroying its last subscriber releases only its work', async () => {
  const scans = [];
  const handle = createFileTreeRequestHandler((root, { signal }) => new Promise((resolve, reject) => {
    scans.push({ root, signal, resolve });
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const sender = id => Object.assign(new EventEmitter(), { id });
  const a = sender(1), b = sender(2);
  const first = handle({ sender: a }, 'alpha');
  assert.equal(handle({ sender: a }, 'alpha'), first);
  const shared = handle({ sender: b }, 'alpha');
  const superseded = assert.rejects(first, { name: 'AbortError' });
  await Promise.resolve();
  assert.equal(scans.length, 1);
  const fresh = handle({ sender: a }, 'beta');
  const destroyed = assert.rejects(fresh, { name: 'AbortError' });
  await superseded;
  assert.equal(scans.length, 2);
  assert.equal(scans[0].signal.aborted, false);
  a.emit('destroyed');
  await destroyed;
  assert.equal(scans[1].signal.aborted, true);
  scans[0].resolve('alpha result');
  assert.equal(await shared, 'alpha result');
  assert.equal(a.listenerCount('destroyed') + b.listenerCount('destroyed'), 0);
});

test('audit pages reuse projections, isolate returned data and invalidate on local and external writes and clear', async t => {
  const file = path.join(fixture(t), 'audit.jsonl');
  const log = createAuditLog(file);
  let projections = 0;
  function page(rows) { projections++; return rows.map(row => row.event); }
  await log.appendAuditEntry({ event: 'one' });
  const result = await log.readAuditPage('newest', true, page);
  result.pop();
  assert.deepEqual(await log.readAuditPage('newest', true, page), ['one']);
  assert.equal(projections, 1);
  await log.appendAuditEntry({ event: 'two' });
  assert.deepEqual(await log.readAuditPage('newest', true, page), ['two', 'one']);
  await createAuditLog(file).appendAuditEntry({ event: 'three' });
  assert.deepEqual(await log.readAuditPage('oldest', false, page), ['one', 'two', 'three']);
  assert.deepEqual(await log.readAuditPage('newest', true, page), ['three', 'two', 'one']);
  await log.clearAuditLog();
  assert.deepEqual(await log.readAuditPage('newest', true, page), []);
});

test('ledger defers initialization and concurrent first users share signed records', async t => {
  const dataDir = fixture(t);
  const ledger = createApprovalLedger({ dataDir });
  assert.equal(fs.existsSync(path.join(dataDir, 'approvals')), false);
  const input = { toolName: 'unit-tool', subject: 'unit-session', args: { fixture: true } };
  const [one, two] = await Promise.all([ledger.request(input), ledger.request(input), ledger.listPending()]);
  assert.equal(one.id, two.id);
  const pending = await createApprovalLedger({ dataDir }).listPending();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].id, one.id);
});

// Load the production argument builder with explicit offline collaborators.
// Only the patch writer and Maestro's actual session matcher need real modules.
function offlineModule(file, dependencies) {
  const exports = {};
  const load = id => Object.hasOwn(dependencies, id) ? dependencies[id] : {};
  vm.compileFunction(fs.readFileSync(file, 'utf8'), ['require', 'exports', '__dirname'],
    { filename: file })(load, exports, path.dirname(file));
  return exports;
}

test('DeepSeek produces normal and moderator patches for local sessions only', () => {
  const model = offlineModule(path.join(main, 'agents/deepseek-harness-models.js'),
    { fs, os, path, crypto: require('node:crypto'), 'js-yaml': { CORE_SCHEMA: { extend() {} }, Type: class {} } });
  const constants = require(path.join(main, 'constants.js'));
  const { ChildProcessSpawner } = offlineModule(path.join(main, 'process-manager/spawners/ChildProcessSpawner.js'), {
    '../../agents/deepseek-harness-models': model,
    '../../constants': constants, '../../agents': { getAgentCapabilities: () => ({}) },
    '../utils/envBuilder': { buildChildProcessEnv: () => ({}) },
    '../utils/argvNulBytes': { stripNulBytesFromArgs: args => ({ args, stripped: 0 }) },
  });
  const ordinary = { sessionId: 'normal', toolType: 'deepseek-harness', args: ['--session-id', 'offline'] };
  const moderator = { ...ordinary, sessionId: 'group-chat-00000000-0000-4000-8000-000000000001-moderator-1' };
  const argv = cfg => ChildProcessSpawner.prototype._prepareSpawnInputs(cfg).finalArgs;
  const run = model.dshPatch('run'), mod = model.dshPatch('moderator');
  assert.match(fs.readFileSync(run, 'utf8'), /maestro-dsh-run/);
  assert.match(fs.readFileSync(mod, 'utf8'), /goal-round-driver\s+disabled: true\s+- id: tool-goal\s+disabled: true/);
  assert.deepEqual(argv(ordinary), ['--patch', run, ...ordinary.args]);
  assert.deepEqual(argv(moderator), ['--patch', run, '--patch', mod, ...ordinary.args]);
  for (const key of ['sshRemoteId', 'sshRemoteCommand', 'sshStdinScript']) {
    assert.deepEqual(argv({ ...moderator, [key]: 'offline' }), ordinary.args);
  }
});

