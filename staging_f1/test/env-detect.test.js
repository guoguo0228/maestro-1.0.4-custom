'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');

const envDetect = require('../lib/env-detect');

function ok(stdout = '') {
  return { ok: true, code: 0, stdout, stderr: '' };
}

test('locateServer prefers the configured path, then the bundled resource', async () => {
  const configured = path.join('C:', 'custom', 'mcp-server', 'server.py');
  const bundled = path.join('C:', 'app', 'resources', 'solidworks-mcp', 'mcp-server', 'server.py');
  const existing = new Set([configured, bundled]);
  const pathExists = async (file) => existing.has(file);

  const first = await envDetect.locateServer({
    configuredPath: configured,
    resourcesPath: path.join('C:', 'app', 'resources'),
    pathExists,
  });
  assert.equal(first.source, 'configured');
  assert.equal(first.path, configured);

  const second = await envDetect.locateServer({
    resourcesPath: path.join('C:', 'app', 'resources'),
    pathExists,
  });
  assert.equal(second.source, 'bundled');
  assert.equal(second.path, bundled);
});

test('locateServer returns null when nothing exists', async () => {
  const result = await envDetect.locateServer({
    resourcesPath: path.join('C:', 'app', 'resources'),
    pathExists: async () => false,
  });
  assert.equal(result, null);
});

test('venv paths follow the platform layout', () => {
  assert.equal(
    envDetect.venvPythonPath(path.join('C:', 'venv'), 'win32'),
    path.join('C:', 'venv', 'Scripts', 'python.exe'),
  );
  assert.equal(
    envDetect.venvPythonPath('/opt/venv', 'linux'),
    path.join('/opt/venv', 'bin', 'python'),
  );
  assert.equal(
    envDetect.getVenvDir(path.join('C:', 'AppData', 'Local')),
    path.join('C:', 'AppData', 'Local', 'Maestro', 'solidworks-mcp-venv'),
  );
});

test('findSystemPython skips unsupported launchers and accepts python 3.13', async () => {
  const calls = [];
  const exec = async (command, args = []) => {
    calls.push([command, ...args].join(' '));
    const codeIndex = args.indexOf('-c');
    if (codeIndex < 0) return { ok: false, code: 1, stdout: '', stderr: '' };
    if (command === 'py') return { ok: false, code: 1, stdout: '', stderr: 'no py' };
    if (command === 'python') return ok('3.13');
    return { ok: false, code: 1, stdout: '', stderr: '' };
  };
  const result = await envDetect.findSystemPython({ exec });
  assert.equal(result.ok, true);
  assert.equal(result.command, 'python');
  assert.equal(result.version.minor, 13);
  assert.ok(calls.some((call) => call.startsWith('py -3.12')));
});

test('probePythonVersion parses the version and rejects non-zero exits', async () => {
  const good = await envDetect.probePythonVersion('python', [], {
    exec: async () => ok('3.12\n'),
  });
  assert.equal(good.ok, true);
  assert.equal(good.major, 3);
  assert.equal(good.minor, 12);

  const bad = await envDetect.probePythonVersion('python', [], {
    exec: async () => ({ ok: false, code: 1, stdout: '', stderr: 'nope' }),
  });
  assert.equal(bad.ok, false);
});
