'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { ensurePython, installPythonWithWinget } = require('../lib/python-env');

async function tempDir(prefix = 'maestro-f1-py-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function write(file, content) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, 'utf8');
}

function ok(stdout = '') {
  return { ok: true, code: 0, stdout, stderr: '' };
}

function makeExec(state) {
  return async (command, args = []) => {
    state.calls.push([command, ...args].join(' '));
    const codeIndex = args.indexOf('-c');
    if (codeIndex >= 0) {
      const code = String(args[codeIndex + 1]);
      if (code.includes('version_info')) {
        if (state.noPython) return { ok: false, code: 1, stdout: '', stderr: 'not found' };
        return ok('3.12');
      }
      if (code.startsWith('import mcp')) {
        return state.depsInstalled ? ok() : { ok: false, code: 1, stdout: '', stderr: 'No module named mcp' };
      }
    }
    if (args.includes('-m') && args.includes('venv')) {
      const dir = args[args.indexOf('venv') + 1];
      const python = path.join(dir, 'Scripts', 'python.exe');
      await write(python, 'fake');
      state.createdVenv = dir;
      return ok();
    }
    if (args.includes('pip')) {
      state.depsInstalled = true;
      return ok('installed');
    }
    return ok();
  };
}

test('healthy configured interpreter is reused without installing anything', async () => {
  const root = await tempDir();
  const venvDir = path.join(root, 'venv');
  const requirementsPath = path.join(root, 'requirements.txt');
  await write(requirementsPath, 'mcp>=1.27,<2\n');
  const pythonPath = path.join(root, 'custom', 'python.exe');
  await write(pythonPath, 'fake');
  const state = { calls: [], depsInstalled: true };

  const result = await ensurePython({
    configuredPython: pythonPath,
    localAppData: root,
    venvDir,
    requirementsPath,
    exec: makeExec(state),
  });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.source, 'configured');
  assert.equal(result.created, false);
  assert.equal(state.createdVenv, undefined);
  assert.equal(state.calls.some((call) => call.includes('pip')), false);
});

test('managed venv with missing packages is repaired in place', async () => {
  const root = await tempDir();
  const venvDir = path.join(root, 'venv');
  const requirementsPath = path.join(root, 'requirements.txt');
  await write(requirementsPath, 'mcp>=1.27,<2\n');
  await write(path.join(venvDir, 'Scripts', 'python.exe'), 'fake');
  const state = { calls: [], depsInstalled: false };

  const result = await ensurePython({
    localAppData: root,
    venvDir,
    requirementsPath,
    exec: makeExec(state),
  });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.source, 'managed-venv');
  assert.equal(result.installedDeps, true);
  assert.equal(state.depsInstalled, true);
  assert.ok(state.calls.some((call) => call.includes('pip install')));
});

test('missing venv: finds system Python 3.12, creates venv and installs requirements', async () => {
  const root = await tempDir();
  const venvDir = path.join(root, 'venv');
  const requirementsPath = path.join(root, 'requirements.txt');
  await write(requirementsPath, 'mcp>=1.27,<2\n');
  const state = { calls: [], depsInstalled: false };

  const result = await ensurePython({
    localAppData: root,
    venvDir,
    requirementsPath,
    exec: makeExec(state),
  });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.source, 'created');
  assert.equal(result.created, true);
  assert.equal(result.pythonPath, path.join(venvDir, 'Scripts', 'python.exe'));
  assert.ok(state.calls.some((call) => call.startsWith('py -3.12 -m venv')));
  assert.ok(state.calls.some((call) => call.includes('pip install')));
});

test('no Python at all: structured guidance with a winget command', async () => {
  const root = await tempDir();
  const requirementsPath = path.join(root, 'requirements.txt');
  await write(requirementsPath, 'mcp>=1.27,<2\n');
  const state = { calls: [], depsInstalled: false, noPython: true };

  const result = await ensurePython({
    localAppData: root,
    venvDir: path.join(root, 'venv'),
    requirementsPath,
    exec: makeExec(state),
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'PYTHON_NOT_FOUND');
  assert.match(result.guidance.wingetCommand, /Python\.Python\.3\.12/);
});

test('winget helper: dry-run returns the exact command, failure keeps guidance', async () => {
  const dry = await installPythonWithWinget({ dryRun: true });
  assert.equal(dry.ok, true);
  assert.match(dry.command, /winget install --id Python\.Python\.3\.12 -e/);

  const calls = [];
  const success = await installPythonWithWinget({
    exec: async (command, args) => {
      calls.push([command, ...args].join(' '));
      return ok('installed');
    },
  });
  assert.equal(success.ok, true);
  assert.equal(success.code, 'PYTHON_INSTALLED');
  assert.ok(calls[0].startsWith('winget install --id Python.Python.3.12'));

  const failed = await installPythonWithWinget({
    exec: async () => ({ ok: false, code: 1, stdout: '', stderr: 'access denied' }),
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 'WINGET_FAILED');
  assert.match(failed.guidance.wingetCommand, /Python\.Python\.3\.12/);
});

test('missing requirements.txt fails fast with REQUIREMENTS_MISSING', async () => {
  const root = await tempDir();
  const state = { calls: [], depsInstalled: false };
  const result = await ensurePython({
    localAppData: root,
    venvDir: path.join(root, 'venv'),
    requirementsPath: path.join(root, 'nope.txt'),
    exec: makeExec(state),
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'REQUIREMENTS_MISSING');
  assert.equal(state.calls.length, 0);
});
