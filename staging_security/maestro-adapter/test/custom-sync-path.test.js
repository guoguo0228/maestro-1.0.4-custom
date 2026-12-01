'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { describe, it, before, after } = require('node:test');

const dist = path.resolve(__dirname, '../../../work/dist');

function forbidWrites(t) {
  const attempts = [];
  function reject(method) {
    attempts.push(method);
    throw new Error('Unexpected filesystem mutation: ' + method);
  }
  for (const method of ['mkdirSync', 'writeFileSync', 'unlinkSync', 'copyFileSync', 'rmdirSync']) {
    t.mock.method(fs, method, () => reject(method));
  }
  const open = fs.openSync;
  t.mock.method(fs, 'openSync', function (file, flags, ...args) {
    const writeFlags = fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_TRUNC;
    if (typeof flags === 'string' ? /[wa+]/.test(flags) : flags & writeFlags) reject('openSync');
    return open.call(fs, file, flags, ...args);
  });
  return attempts;
}

function loadHeadlessModule(relativeFile, substitutes) {
  const file = path.join(dist, relativeFile);
  const localRequire = createRequire(file);
  const load = name => Object.hasOwn(substitutes, name) ? substitutes[name] : localRequire(name);
  const exports = {};
  vm.compileFunction(fs.readFileSync(file, 'utf8'), ['require', 'exports'], { filename: file })(load, exports);
  return exports;
}

function settingsHandler(userData, installDir, bootstrapStore) {
  const handlers = new Map();
  const inertDeps = Object.fromEntries([
    '../../utils/execFile', '../../runtime/getShellPath', '../../../shared/fontDetection',
    '../../utils/shellDetector', './solidworks', '../../engineering/python-env',
    '../../utils/cliDetection', '../../update-checker', '../../checkin', '../../auto-updater',
    '../../web-server/live-mode', '../../power-manager', '../../app-menu', '../../utils/sentry',
    '../../utils/safe-send',
  ].map(name => [name, {}]));
  const { registerSystemHandlers } = loadHeadlessModule('main/ipc/handlers/system.js', {
    ...inertDeps,
    electron: { ipcMain: { handle: (name, handler) => handlers.set(name, handler), on() {} } },
    './keil': { registerKeilHandlers() {} },
    '../../engineering/solidworks-setup': { createSolidWorksSetup: () => ({}) },
    '../../utils/logger': { logger: { info() {}, warn() {}, error() {} } },
  });
  registerSystemHandlers({
    bootstrapStore, settingsStore: new Map(),
    app: { getPath: name => name === 'exe' ? path.join(installDir, 'app.exe') : userData },
    getMainWindow: () => ({
      isDestroyed: () => false,
      webContents: { isLoadingMainFrame: () => true, once() {} },
    }),
  });
  return handlers.get('sync:setCustomPath');
}

function initializeDesktop(userData) {
  class ReadOnlyStore extends Map {
    constructor({ name, cwd }) {
      const file = path.join(cwd || userData, name + '.json');
      super(fs.existsSync(file) ? Object.entries(JSON.parse(fs.readFileSync(file, 'utf8'))) : []);
    }
  }
  const instances = loadHeadlessModule('main/stores/instances.js', {
    electron: { app: { getPath: () => userData } },
    'electron-store': ReadOnlyStore,
    './defaults': {},
    './corrupt-store-recovery': { createStoreDeserializer: () => JSON.parse },
    './write-tracker': { trackStoreWrites: store => store },
    './deferred-writes': { deferStoreWrites: store => ({ store }) },
    './migrations/multi-window-state': { migrateWindowStateToMultiWindow() {} },
    '../window-state-persistence': { readExistingAgentIds: () => [] },
  });
  const { syncPath } = instances.initializeStores({ productionDataPath: userData });
  return { syncPath, sessions: instances.getStoreInstances().sessionsStore.get('sessions') };
}

describe('custom storage under an empty workspace policy', () => {
  let root, userData, syncDir, installDir, policy, sync, desktop, cli;
  const savedEnv = new Map();
  let originalHome;

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-custom-sync-'));
    userData = path.join(root, 'profile');
    syncDir = path.join(root, 'old-store');
    installDir = path.join(root, 'app');
    for (const dir of [userData, syncDir, installDir]) fs.mkdirSync(dir);
    for (const [name, value] of Object.entries({
      MAESTRO_USER_DATA: userData, APPDATA: path.join(root, 'roaming'),
      LOCALAPPDATA: path.join(root, 'local'), ProgramFiles: installDir,
      'ProgramFiles(x86)': path.join(root, 'apps-x86'),
    })) {
      savedEnv.set(name, process.env[name]);
      process.env[name] = value;
    }
    originalHome = os.homedir;
    os.homedir = () => path.join(root, 'home');
    policy = require(path.join(dist, 'main/security/policy'));
    sync = require(path.join(dist, 'shared/syncPath'));
    desktop = loadHeadlessModule('main/stores/utils.js', { 'electron-store': {}, './defaults': {} });
    cli = require(path.join(dist, 'cli/services/storage'));
    const alias = path.join(root, 'saved-junction');
    fs.symlinkSync(syncDir, alias, process.platform === 'win32' ? 'junction' : 'dir');
    fs.writeFileSync(path.join(userData, 'maestro-bootstrap.json'), JSON.stringify({ customSyncPath: alias }));
    fs.writeFileSync(path.join(userData, 'maestro-sessions.json'), '{"sessions":[{"id":"fallback"}]}');
    fs.writeFileSync(path.join(syncDir, 'maestro-sessions.json'), '{"sessions":[{"id":"custom"}]}');
  });

  after(() => {
    if (originalHome) os.homedir = originalHome;
    for (const [name, value] of savedEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  it('desktop and external CLI select the existing custom sessions without write probes', t => {
    const originalPolicy = policy.loadSecurityPolicy(userData);
    assert.deepEqual(originalPolicy.workDirs, []);
    const outsideWrite = () => policy.evaluateFileOperation({
      operation: 'write', targetPath: path.join(syncDir, 'ordinary.txt'), dataDir: userData,
    });
    assert.equal(outsideWrite().decision, 'deny');
    const source = fs.readFileSync(path.join(dist, 'cli/maestro-cli.js'), 'utf8');
    const bridge = source.match(/^function resolveSyncDir\(userDataDir\) \{[\s\S]*?^\}/m);
    assert.ok(bridge, 'external CLI must expose its sync directory resolver');
    const externalResolve = vm.compileFunction(bridge[0] + '\nreturn resolveSyncDir;', ['cliMainModule'])(name => {
      assert.equal(name, '../shared/syncPath');
      return sync;
    });
    const writes = forbidWrites(t);
    const store = new Map([['customSyncPath', syncDir]]);
    assert.equal(desktop.getCustomSyncPath(store), syncDir);
    assert.deepEqual(initializeDesktop(userData), { syncPath: syncDir, sessions: [{ id: 'custom' }] });
    assert.equal(externalResolve(userData), syncDir);
    assert.deepEqual(cli.readSessions().map(session => session.id), ['custom']);
    assert.deepEqual(writes, []);
    assert.equal(outsideWrite().decision, 'deny');
    assert.deepEqual(policy.loadSecurityPolicy(userData), originalPolicy);
  });

  it('Settings can create a new storage folder beneath a valid junction without granting agent write access', async () => {
    const parent = path.join(root, 'destination');
    const alias = path.join(root, 'destination-alias');
    fs.mkdirSync(parent);
    fs.symlinkSync(parent, alias, process.platform === 'win32' ? 'junction' : 'dir');
    const selected = path.join(alias, 'new', 'storage');
    const expected = path.join(fs.realpathSync(parent), 'new', 'storage');
    const bootstrap = new Map();
    const select = settingsHandler(userData, installDir, bootstrap);
    const result = await select(null, selected);
    assert.equal(result.success, true, result.error);
    assert.equal(bootstrap.get('customSyncPath'), expected);
    const migrated = JSON.parse(fs.readFileSync(path.join(expected, 'maestro-sessions.json'), 'utf8'));
    assert.deepEqual(migrated.sessions, [{ id: 'fallback' }]);
    assert.deepEqual(policy.loadSecurityPolicy(userData).workDirs, []);
    assert.equal(policy.evaluateFileOperation({ operation: 'write', targetPath: expected, dataDir: userData }).decision, 'ask');
  });

  it('Settings refuses protected locations, non-directories and broken junctions before migration or probing', async t => {
    const credential = path.join(os.homedir(), '.ssh');
    fs.mkdirSync(credential, { recursive: true });
    const soft = path.join(root, 'private-documents');
    fs.mkdirSync(soft);
    fs.writeFileSync(path.join(userData, 'security-policy.json'), JSON.stringify({ softProtectedDirs: [soft] }));
    const alias = path.join(root, 'protected-alias');
    const broken = path.join(root, 'broken');
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    fs.symlinkSync(credential, alias, linkType);
    fs.symlinkSync(path.join(root, 'absent'), broken, linkType);
    const systemPath = process.platform === 'win32' ? 'C:\\Windows\\System32' : '/etc';
    const systemAlias = path.join(root, 'system-alias');
    fs.symlinkSync(systemPath, systemAlias, linkType);
    t.after(() => fs.promises.unlink(systemAlias));
    const bootstrap = new Map([['customSyncPath', syncDir]]);
    const select = settingsHandler(userData, installDir, bootstrap);
    const blocked = [installDir, credential, soft, alias, path.join(alias, 'new'), broken, path.join(broken, 'new'),
      path.join(syncDir, 'maestro-sessions.json'), path.parse(root).root,
      systemPath, systemAlias];
    const writes = forbidWrites(t);
    // This must fail on the physical target itself, before a generic policy decision.
    assert.match(sync.validateSyncPathGuarded(systemAlias, installDir).reason, /reserved|system/i);
    for (const target of blocked) {
      const result = await select(null, target);
      assert.equal(result.success, false, target);
      assert.equal(bootstrap.get('customSyncPath'), syncDir);
    }
    assert.deepEqual(writes, []);
  });

  it('a linked destination store leaves its target and the previous bootstrap choice intact', async () => {
    const destination = path.join(root, 'existing-target');
    const sentinel = path.join(root, 'sentinel.txt');
    fs.mkdirSync(destination);
    fs.writeFileSync(sentinel, 'before');
    fs.linkSync(sentinel, path.join(destination, 'maestro-sessions.json'));
    const bootstrap = new Map([['customSyncPath', syncDir]]);
    const result = await settingsHandler(userData, installDir, bootstrap)(null, destination);
    assert.equal(result.success, false);
    assert.equal(bootstrap.get('customSyncPath'), syncDir);
    assert.equal(fs.readFileSync(sentinel, 'utf8'), 'before');
  });

  it('a malformed security policy rejects startup and Settings without writes', async t => {
    fs.writeFileSync(path.join(userData, 'security-policy.json'), '{');
    const bootstrap = new Map([['customSyncPath', syncDir]]);
    const select = settingsHandler(userData, installDir, bootstrap);
    const writes = forbidWrites(t);
    assert.equal(desktop.getCustomSyncPath(bootstrap), undefined);
    assert.deepEqual(initializeDesktop(userData), { syncPath: userData, sessions: [{ id: 'fallback' }] });
    assert.equal(sync.resolveSyncDir(userData), userData);
    const result = await select(null, path.join(root, 'new-target'));
    assert.equal(result.success, false);
    assert.match(result.error, /policy/i);
    assert.equal(bootstrap.get('customSyncPath'), syncDir);
    assert.deepEqual(writes, []);
  });
});
