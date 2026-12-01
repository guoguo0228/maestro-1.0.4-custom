'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const clients = require('../lib/clients');

async function tempHome() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'maestro-f1-clients-'));
}

async function write(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, 'utf8');
}

function fakeExec({ depsOk = true, calls = [] } = {}) {
  return async (command, args = []) => {
    calls.push([command, ...args]);
    if (args[0] === '-B' && args[1] === '-c' && String(args[2]).startsWith('import mcp')) {
      return { ok: depsOk, code: depsOk ? 0 : 1, stdout: '', stderr: depsOk ? '' : 'missing deps' };
    }
    if (args[0] === 'where.exe') return { ok: false, code: 1, stdout: '', stderr: '' };
    return { ok: true, code: 0, stdout: '', stderr: '' };
  };
}

async function makeRuntime(root) {
  const pythonPath = path.join(root, 'venv', 'Scripts', 'python.exe');
  const serverPath = path.join(root, 'solidworks-mcp', 'mcp-server', 'server.py');
  await write(pythonPath, 'fake-python');
  await write(serverPath, '# fake server');
  return { pythonPath, serverPath };
}

test('codex: fresh config is created, verified and has no backup', async () => {
  const home = await tempHome();
  const root = await tempHome();
  const { pythonPath, serverPath } = await makeRuntime(root);
  const exec = fakeExec();

  const result = await clients.configureClient('codex', {
    homeDir: home,
    pythonPath,
    serverPath,
    exec,
    verifyWithCli: false,
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.backupPath, null);

  const configPath = path.join(home, '.codex', 'config.toml');
  const text = await fs.readFile(configPath, 'utf8');
  assert.match(text, /\[mcp_servers\.solidworks\]/);
  assert.match(text, /startup_timeout_sec = 60/);
  assert.match(text, /tool_timeout_sec = 300/);
  assert.match(text, /PYTHONUTF8 = "1"/);

  const entry = await clients.readEntry(clients.getClientDef('codex'), home);
  assert.equal(entry.entry.command, pythonPath);
  assert.deepEqual(entry.entry.args, [serverPath]);
});

test('codex: existing manual table is merged in place with a .bak and timings preserved', async () => {
  const home = await tempHome();
  const root = await tempHome();
  const { pythonPath, serverPath } = await makeRuntime(root);
  const configPath = path.join(home, '.codex', 'config.toml');
  const original = [
    '# keep me',
    'model = "o3"',
    '',
    '[mcp_servers.solidworks]',
    "command = 'C:\\old\\python.exe'",
    "args = ['C:\\old\\server.py']",
    'startup_timeout_sec = 90',
    'tool_timeout_sec = 600',
    '',
    '[mcp_servers.solidworks.env]',
    'PYTHONUTF8 = "1"',
    '',
    '[profiles.work]',
    'x = 1',
  ].join('\n');
  await write(configPath, original);

  const result = await clients.configureClient('codex', {
    homeDir: home,
    pythonPath,
    serverPath,
    exec: fakeExec(),
    verifyWithCli: false,
  });
  assert.equal(result.ok, true, result.error);
  assert.ok(result.backupPath.endsWith('.bak'));
  assert.equal(await fs.readFile(result.backupPath, 'utf8'), original);

  const text = await fs.readFile(configPath, 'utf8');
  assert.match(text, /# keep me/);
  assert.match(text, /\[profiles\.work\]/);
  assert.equal((text.match(/\[mcp_servers\.solidworks\]/g) || []).length, 1);
  assert.match(text, /startup_timeout_sec = 90/);
  assert.match(text, /tool_timeout_sec = 600/);
});

test('codex: verification failure rolls the file back to its previous bytes', async () => {
  const home = await tempHome();
  const root = await tempHome();
  const { serverPath } = await makeRuntime(root);
  const configPath = path.join(home, '.codex', 'config.toml');
  const original = '# original\n[profiles]\nx = 1\n';
  await write(configPath, original);

  const missingPython = path.join(root, 'missing', 'python.exe');
  const result = await clients.configureClient('codex', {
    homeDir: home,
    pythonPath: missingPython,
    serverPath,
    exec: fakeExec(),
    verifyWithCli: false,
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /command-not-found|校验失败/);
  assert.equal(await fs.readFile(configPath, 'utf8'), original);
});

test('antigravity: JSON merge preserves other servers and .bak, remove restores shape', async () => {
  const home = await tempHome();
  const root = await tempHome();
  const { pythonPath, serverPath } = await makeRuntime(root);
  const configPath = path.join(home, '.gemini', 'config', 'mcp_config.json');
  const original = JSON.stringify({ mcpServers: { other: { command: 'x', args: [] } }, theme: 'dark' }, null, 2);
  await write(configPath, original);

  const result = await clients.configureClient('antigravity', {
    homeDir: home,
    pythonPath,
    serverPath,
    exec: fakeExec(),
    verifyWithCli: false,
  });
  assert.equal(result.ok, true, result.error);
  assert.ok(result.backupPath.endsWith('.bak'));

  const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
  assert.equal(config.theme, 'dark');
  assert.equal(config.mcpServers.other.command, 'x');
  assert.equal(config.mcpServers.solidworks.command, pythonPath);
  assert.deepEqual(config.mcpServers.solidworks.args, [serverPath]);
  assert.deepEqual(config.mcpServers.solidworks.env, {
    PYTHONUTF8: '1',
    PYTHONDONTWRITEBYTECODE: '1',
  });
  assert.equal(config.mcpServers.solidworks.disabled, false);

  const removed = await clients.removeClient('antigravity', { homeDir: home });
  assert.equal(removed.ok, true);
  assert.equal(removed.removed, true);
  const after = JSON.parse(await fs.readFile(configPath, 'utf8'));
  assert.equal(after.mcpServers.solidworks, undefined);
  assert.equal(after.mcpServers.other.command, 'x');
});

test('antigravity: invalid JSON root is rejected without writing', async () => {
  const home = await tempHome();
  const root = await tempHome();
  const { pythonPath, serverPath } = await makeRuntime(root);
  const configPath = path.join(home, '.gemini', 'config', 'mcp_config.json');
  await write(configPath, '[]');

  const result = await clients.configureClient('antigravity', {
    homeDir: home,
    pythonPath,
    serverPath,
    exec: fakeExec(),
    verifyWithCli: false,
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /根节点不是对象/);
  assert.equal(await fs.readFile(configPath, 'utf8'), '[]');
});

test('antigravity: verification failure restores the previous JSON bytes', async () => {
  const home = await tempHome();
  const root = await tempHome();
  const { serverPath } = await makeRuntime(root);
  const configPath = path.join(home, '.gemini', 'config', 'mcp_config.json');
  const original = JSON.stringify({ mcpServers: { other: { command: 'x' } } }, null, 2);
  await write(configPath, original);

  const result = await clients.configureClient('antigravity', {
    homeDir: home,
    pythonPath: path.join(root, 'missing', 'python.exe'),
    serverPath,
    exec: fakeExec(),
    verifyWithCli: false,
  });
  assert.equal(result.ok, false);
  assert.equal(await fs.readFile(configPath, 'utf8'), original);
});

test('codex: inline table is reported as an error instead of throwing', async () => {
  const home = await tempHome();
  const root = await tempHome();
  const { pythonPath, serverPath } = await makeRuntime(root);
  const configPath = path.join(home, '.codex', 'config.toml');
  const original = 'mcp_servers.solidworks = { command = "x", args = [] }\n';
  await write(configPath, original);

  const result = await clients.configureClient('codex', {
    homeDir: home,
    pythonPath,
    serverPath,
    exec: fakeExec(),
    verifyWithCli: false,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'TOML_INLINE_TABLE_UNSUPPORTED');
  assert.equal(await fs.readFile(configPath, 'utf8'), original);
});

test('detectClients: config + known CLI path => installed/configured', async () => {
  const home = await tempHome();
  const root = await tempHome();
  const { pythonPath, serverPath } = await makeRuntime(root);
  const configPath = path.join(home, '.codex', 'config.toml');
  await clients.configureClient('codex', {
    homeDir: home,
    pythonPath,
    serverPath,
    exec: fakeExec(),
    verifyWithCli: false,
  });

  const appData = path.join(root, 'roaming');
  const cliPath = path.join(appData, 'npm', 'codex.cmd');
  await write(cliPath, '@echo off');

  const detected = await clients.detectClients({
    homeDir: home,
    env: { APPDATA: appData, LOCALAPPDATA: path.join(root, 'local') },
    exec: fakeExec(),
  });
  const codex = detected.find((client) => client.id === 'codex');
  const antigravity = detected.find((client) => client.id === 'antigravity');
  assert.equal(codex.installed, true);
  assert.equal(codex.configured, true);
  assert.equal(codex.cliPath, cliPath);
  assert.equal(antigravity.installed, false);
  assert.equal(antigravity.configured, false);
});

test('codex: CLI detection prefers the desktop .exe over the npm .cmd shim', async () => {
  const root = await tempHome();
  const localAppData = path.join(root, 'local');
  const appData = path.join(root, 'roaming');
  const exe = path.join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe');
  const cmd = path.join(appData, 'npm', 'codex.cmd');
  await write(exe, 'fake');
  await write(cmd, '@echo off');

  const resolved = await clients.resolveCliPath(clients.getClientDef('codex'), {
    env: { LOCALAPPDATA: localAppData, APPDATA: appData },
    exec: fakeExec(),
  });
  assert.equal(resolved, exe);
});

test('codex: existing healthy config without PYTHONDONTWRITEBYTECODE is still configured', async () => {
  const home = await tempHome();
  const root = await tempHome();
  const { pythonPath, serverPath } = await makeRuntime(root);
  const configPath = path.join(home, '.codex', 'config.toml');
  await write(configPath, [
    '[mcp_servers.solidworks]',
    `command = '${pythonPath}'`,
    `args = ['${serverPath}']`,
    '',
    '[mcp_servers.solidworks.env]',
    'PYTHONUTF8 = "1"',
  ].join('\n'));

  const detected = await clients.detectClients({
    homeDir: home,
    env: { APPDATA: path.join(root, 'roaming'), LOCALAPPDATA: path.join(root, 'local') },
    exec: fakeExec(),
  });
  const codex = detected.find((client) => client.id === 'codex');
  assert.equal(codex.configured, true);
  assert.deepEqual(codex.issues, []);
});

test('codex: configure through a space-path .cmd with CLI verification succeeds', async (t) => {
  if (process.platform !== 'win32') {
    t.skip('Windows-only cmd shim');
    return;
  }
  const home = await tempHome();
  const root = await tempHome();
  const pythonPath = process.env.SOLIDWORKS_MCP_PYTHON ||
    path.join(process.env.LOCALAPPDATA || home, 'Maestro', 'solidworks-mcp-venv', 'Scripts', 'python.exe');
  const serverPath = path.resolve(__dirname, '../../release/resources/solidworks-mcp/mcp-server/server.py');
  if (!require('node:fs').existsSync(pythonPath) || !require('node:fs').existsSync(serverPath)) {
    t.skip('audit runtime not available');
    return;
  }
  const spaceDir = path.join(root, 'space dir');
  await fs.mkdir(spaceDir, { recursive: true });
  const fakeCli = path.join(spaceDir, 'fake-codex.js');
  await write(fakeCli, `console.log(JSON.stringify([{name:"solidworks",transport:{command:${JSON.stringify(pythonPath)},args:[${JSON.stringify(serverPath)}]}}]));\n`);
  const cliPath = path.join(spaceDir, 'codex.cmd');
  await write(cliPath, '@echo off\r\nnode "%~dp0fake-codex.js"\r\n');

  const result = await clients.configureClient('codex', {
    homeDir: home,
    pythonPath,
    serverPath,
    cliPath,
    exec: require('../lib/exec').run,
    verifyWithCli: true,
  });
  assert.equal(result.ok, true, result.error);

  const text = await fs.readFile(path.join(home, '.codex', 'config.toml'), 'utf8');
  assert.match(text, /PYTHONDONTWRITEBYTECODE = "1"/);
});

test('remove codex: deletes only the solidworks tables', async () => {
  const home = await tempHome();
  const root = await tempHome();
  const { pythonPath, serverPath } = await makeRuntime(root);
  const configPath = path.join(home, '.codex', 'config.toml');
  await write(configPath, '# top\n[profiles]\nx = 1\n');
  await clients.configureClient('codex', {
    homeDir: home,
    pythonPath,
    serverPath,
    exec: fakeExec(),
    verifyWithCli: false,
  });

  const result = await clients.removeClient('codex', { homeDir: home });
  assert.equal(result.ok, true);
  assert.equal(result.removed, true);
  const text = await fs.readFile(configPath, 'utf8');
  assert.doesNotMatch(text, /mcp_servers\.solidworks/);
  assert.match(text, /\[profiles\]/);
  assert.match(text, /# top/);
});
