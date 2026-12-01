'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { createSecurityIpcHandlers } = require('../../maestro-adapter/security-ipc-handlers');
const { createFsGuard } = require('../../maestro-adapter/fs-guard-wrapper');
const { createSecurityRuntime } = require('../../runtime');
const { NATIVE_PERMISSION_MODES } = require('../protection-level');

async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'maestro-low-friction-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('fresh settings and legacy aliases round-trip, including clearing all optional work zones', async t => {
  const dataDir = await temporary(t);
  const workDir = await temporary(t);
  const { handlers } = createSecurityIpcHandlers({ dataDir });
  const read = () => handlers['security:getPolicy']({});
  const save = value => handlers['security:savePolicy']({}, value);
  const defaults = await read();
  assert.equal(defaults.defaultPermissionMode, 'standard');
  assert.equal(defaults.highRiskConfirmEnabled, true);
  assert.deepEqual(defaults.workZones, []);
  await save({ defaultPermissionMode: 'full', workZones: [workDir], highRiskConfirmEnabled: false });
  assert.deepEqual((await read()).workDirs, [workDir]);
  assert.equal((await read()).defaultPermissionMode, 'full');
  await save({ workZones: [], autoReviewEnabled: true });
  assert.deepEqual((await read()).workZones, []);
  assert.equal((await read()).highRiskConfirmEnabled, true);
  for (const modes of Object.values(NATIVE_PERMISSION_MODES)) {
    assert.ok(modes.includes('standard') && modes.includes('full'));
  }
  assert.equal(NATIVE_PERMISSION_MODES.antigravity.includes('readonly'), false);
});

test('desktop sidebar edit, cross-directory read, archive and recycle do not enter agent approval', async t => {
  const dir = await temporary(t);
  const runtime = createSecurityRuntime({ dataDir: path.join(dir, 'data'),
    approvalHandler() { assert.fail('manual operation requested agent approval'); } });
  const file = path.join(dir, 'ref.txt');
  const edited = runtime.fsGuard.wrapHandler('fs:writeFile', (_event, at, value) => fs.writeFile(at, value));
  await edited({}, file, 'edited');
  assert.equal(await fs.readFile(file, 'utf8'), 'edited');
  const reads = runtime.fsGuard.wrapHandler('fs:readFile', (_event, at) => fs.readFile(at, 'utf8'));
  assert.equal(await reads({}, file), 'edited');
  const folder = path.join(dir, 'project');
  await fs.mkdir(folder);
  const sample = path.join(folder, '.env.sample');
  await fs.writeFile(sample, 'fixture only');
  const recycled = [];
  const wrapper = createFsGuard({ manualFileManager: true,
    evaluateFileOperation() { assert.fail('manual IPC requested policy'); },
    trashItem: async item => recycled.push(item),
    createArchive() {
      const archive = new PassThrough();
      archive.directory = (source, name) => {
        assert.equal(source, folder);
        assert.equal(name, 'project');
      };
      archive.finalize = async () => archive.end(await fs.readFile(sample));
      return archive;
    },
  });
  const zip = wrapper.wrapHandler('fs:compressFolder', () => assert.fail());
  const [one, two] = await Promise.all([zip({}, folder), zip({}, folder)]);
  assert.notEqual(one.path, two.path);
  assert.equal(await fs.readFile(one.path, 'utf8'), 'fixture only');
  await wrapper.wrapHandler('fs:delete', () => assert.fail())({}, file);
  assert.deepEqual(recycled, [file]);
});

test('known v1 defaults are removed on migration while other configured roots stay editable', { skip: process.platform !== 'win32' }, async t => {
  const dataDir = await temporary(t);
  const root = path.parse(dataDir).root;
  const extra = await temporary(t);
  const legacy = path.join(root, 'fixture', 'Maestro-Workspace');
  await fs.writeFile(path.join(dataDir, 'security-policy.json'), JSON.stringify({
    version: 1, providerSandboxConsents: {}, workDirs: ['D:\\', path.join(os.homedir(), 'Desktop'), extra],
    softProtectedDirs: [path.join(legacy, 'maestro_104_custom'), path.join(legacy, 'maestro-1.0.4-custom'), extra],
  }));
  const { handlers } = createSecurityIpcHandlers({ dataDir });
  const migrated = await handlers['security:getPolicy']({});
  assert.deepEqual(migrated.workZones, [extra]);
  assert.deepEqual(migrated.softProtectedPaths, [extra]);
  const saved = await handlers['security:savePolicy']({}, {workZones: ['D:\\']});
  assert.equal(saved.version, 2);
  assert.deepEqual(saved.workZones, ['D:\\']);
});
