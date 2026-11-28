'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { createSolidWorksSetup, createMemorySettingsStore } = require('../lib/solidworks-setup');

async function tempDir(prefix = 'maestro-f1-facade-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function write(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, 'utf8');
}

function ok(stdout = '') {
  return { ok: true, code: 0, stdout, stderr: '' };
}

function makeExec(paths, state) {
  return async (command, args = []) => {
    state.calls.push([command, ...args].join(' '));
    const codeIndex = args.indexOf('-c');
    if (codeIndex >= 0) {
      const code = String(args[codeIndex + 1]);
      if (code.includes('version_info')) return ok('3.12');
      if (code.startsWith('import mcp')) return ok();
    }
    if (args[0] === 'mcp' && args[1] === 'list' && args[2] === '--json') {
      return ok(JSON.stringify([{
        name: 'solidworks',
        transport: { command: paths.pythonPath, args: [paths.serverPath] },
      }]));
    }
    if (args[0] === 'mcp' && args[1] === 'list') {
      return ok('solidworks  stdio  enabled  fake');
    }
    if (args[0] === 'where.exe') return { ok: false, code: 1, stdout: '', stderr: '' };
    return ok();
  };
}

async function makeFixture() {
  const root = await tempDir();
  const home = path.join(root, 'home');
  const localAppData = path.join(root, 'local');
  const appData = path.join(root, 'roaming');
  const resourcesPath = path.join(root, 'resources');
  const serverPath = path.join(resourcesPath, 'solidworks-mcp', 'mcp-server', 'server.py');
  const requirementsPath = path.join(resourcesPath, 'solidworks-mcp', 'mcp-server', 'requirements.txt');
  const pythonPath = path.join(root, 'venv', 'Scripts', 'python.exe');
  const cliPath = path.join(appData, 'npm', 'codex.cmd');
  await write(serverPath, '# bundled server');
  await write(requirementsPath, 'mcp>=1.27,<2\n');
  await write(pythonPath, 'fake');
  await write(cliPath, '@echo off');
  await fs.mkdir(path.join(home, '.codex'), { recursive: true });

  let clock = Date.parse('2026-11-28T10:00:00Z');
  const settingsStore = createMemorySettingsStore();
  const state = { calls: [], inspections: 0 };
  const exec = makeExec({ pythonPath, serverPath }, state);
  const setup = createSolidWorksSetup({
    inspectSolidWorks: async () => {
      state.inspections += 1;
      return { state: 'stopped', year: 2025, revision: '33.5.0.0053' };
    },
    homeDir: home,
    env: { APPDATA: appData, LOCALAPPDATA: localAppData },
    localAppData,
    resourcesPath,
    settingsStore,
    exec,
    now: () => clock,
    knownPythons: [pythonPath],
    cacheTtlMs: 45000,
  });

  return {
    root,
    home,
    localAppData,
    appData,
    resourcesPath,
    serverPath,
    pythonPath,
    cliPath,
    settingsStore,
    state,
    setup,
    advance: (ms) => {
      clock += ms;
    },
  };
}

test('status detects SolidWorks, bundled runtime, python and Codex, then prompts', async () => {
  const fixture = await makeFixture();
  const status = await fixture.setup.getStatus();

  assert.equal(status.solidworks.state, 'stopped');
  assert.equal(status.solidworks.year, 2025);
  assert.equal(status.server.source, 'bundled');
  assert.equal(status.server.path, fixture.serverPath);
  assert.equal(status.python.path, fixture.pythonPath);
  assert.equal(status.python.ready, true);

  const codex = status.clients.find((client) => client.id === 'codex');
  assert.equal(codex.installed, true);
  assert.equal(codex.configured, false);
  assert.equal(codex.cliPath, fixture.cliPath);

  assert.equal(status.prompt.shouldPrompt, true);
  assert.equal(status.prompt.reason, 'first-run');
});

test('snooze => silent; after 8 days => prompts again', async () => {
  const fixture = await makeFixture();
  await fixture.setup.getStatus();
  await fixture.setup.notePrompt('snooze');

  const snoozed = await fixture.setup.getStatus({ force: true });
  assert.equal(snoozed.prompt.shouldPrompt, false);
  assert.equal(snoozed.prompt.reason, 'snoozed');

  fixture.advance(8 * 24 * 60 * 60 * 1000);
  const expired = await fixture.setup.getStatus({ force: true });
  assert.equal(expired.prompt.shouldPrompt, true);
  assert.equal(expired.prompt.reason, 'snooze-expired');
});

test('configure writes Codex, records state, and removes the prompt', async () => {
  const fixture = await makeFixture();
  const result = await fixture.setup.configure({ clientIds: ['codex'] });

  assert.equal(result.ok, true, result.message);
  assert.equal(result.results[0].clientId, 'codex');
  assert.equal(result.results[0].ok, true, result.results[0].error);

  const configPath = path.join(fixture.home, '.codex', 'config.toml');
  const text = await fs.readFile(configPath, 'utf8');
  assert.match(text, /\[mcp_servers\.solidworks\]/);
  assert.match(text, /startup_timeout_sec = 60/);
  assert.match(text, /tool_timeout_sec = 300/);

  const persisted = fixture.settingsStore.get('solidworksSetup');
  assert.equal(persisted.decision, 'configured');
  assert.deepEqual(persisted.configuredClients, ['codex']);

  const status = await fixture.setup.getStatus({ force: true });
  assert.equal(status.prompt.shouldPrompt, false);
  assert.equal(status.prompt.reason, 'all-configured');
});

test('remove unconfigures Codex and re-enables the prompt', async () => {
  const fixture = await makeFixture();
  await fixture.setup.configure({ clientIds: ['codex'] });

  const removed = await fixture.setup.remove({ clientIds: ['codex'] });
  assert.equal(removed.ok, true);
  const text = await fs.readFile(path.join(fixture.home, '.codex', 'config.toml'), 'utf8');
  assert.doesNotMatch(text, /mcp_servers\.solidworks/);

  const persisted = fixture.settingsStore.get('solidworksSetup');
  assert.equal(persisted.decision, null);
  assert.deepEqual(persisted.configuredClients, []);

  const status = await fixture.setup.getStatus({ force: true });
  assert.equal(status.prompt.shouldPrompt, true);
  assert.equal(status.prompt.reason, 'first-run');
});

test('status is cached between calls and invalidated by configure/remove', async () => {
  const fixture = await makeFixture();
  await fixture.setup.getStatus();
  const afterFirst = fixture.state.inspections;
  await fixture.setup.getStatus();
  assert.equal(fixture.state.inspections, afterFirst, 'second getStatus must hit the cache');

  await fixture.setup.configure({ clientIds: ['codex'] });
  const afterConfigure = fixture.state.inspections;
  assert.ok(afterConfigure > afterFirst, 'configure must force a fresh detection');

  await fixture.setup.getStatus();
  assert.equal(fixture.state.inspections, afterConfigure + 1, 'configure invalidates the cache');
  await fixture.setup.getStatus();
  assert.equal(fixture.state.inspections, afterConfigure + 1, 'subsequent calls hit the cache');
});

test('claimPrompt is single-flight within 30s and resets after a decision', async () => {
  const fixture = await makeFixture();
  assert.equal(fixture.setup.claimPrompt(), true);
  assert.equal(fixture.setup.claimPrompt(), false, 'second window must not stack a prompt');
  fixture.advance(30001);
  assert.equal(fixture.setup.claimPrompt(), true);
  await fixture.setup.notePrompt('snooze');
  assert.equal(fixture.setup.claimPrompt(), true, 'a decision resets the claim window');
});

test('missing runtime returns SERVER_NOT_FOUND instead of throwing', async () => {
  const root = await tempDir();
  const setup = createSolidWorksSetup({
    inspectSolidWorks: async () => ({ state: 'stopped', year: 2025 }),
    homeDir: path.join(root, 'home'),
    env: { APPDATA: path.join(root, 'roaming'), LOCALAPPDATA: path.join(root, 'local') },
    localAppData: path.join(root, 'local'),
    resourcesPath: path.join(root, 'resources'),
    settingsStore: createMemorySettingsStore(),
    exec: async () => ({ ok: false, code: 1, stdout: '', stderr: '' }),
    knownPythons: [],
    cacheTtlMs: 45000,
  });
  const result = await setup.configure({ clientIds: ['codex'] });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'SERVER_NOT_FOUND');
});
