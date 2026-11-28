'use strict';

/**
 * Cross-machine discovery for the SolidWorks MCP runtime.
 *
 * Everything is asynchronous and path-injectable: the packaged app passes
 * `process.resourcesPath`, `os.homedir()` and `%LOCALAPPDATA%`, while tests pass
 * a temp directory tree and a fake `pathExists`/`exec`.
 */

const path = require('node:path');
const { run } = require('./exec');
const fsUtils = require('./fs-utils');

const MIN_PYTHON = { major: 3, minor: 10 };
const VENV_RELATIVE = ['Maestro', 'solidworks-mcp-venv'];

function getVenvDir(localAppData) {
  return path.join(localAppData, ...VENV_RELATIVE);
}

function venvPythonPath(venvDir, platform = process.platform) {
  return platform === 'win32'
    ? path.join(venvDir, 'Scripts', 'python.exe')
    : path.join(venvDir, 'bin', 'python');
}

function isServerPath(candidate) {
  return typeof candidate === 'string' && /server\.py$/i.test(candidate);
}

async function locateServer({
  configuredPath,
  resourcesPath,
  localAppData,
  homeDir,
  env = process.env,
  pathExists = fsUtils.pathExists,
  extraCandidates = [],
} = {}) {
  const exists = pathExists;
  const candidates = [];
  const push = (value, source) => {
    if (isServerPath(value)) candidates.push({ path: value, source });
  };

  push(configuredPath, 'configured');
  push(env.SOLIDWORKS_MCP_SERVER, 'environment');
  push(env.MAESTRO_SOLIDWORKS_MCP_SERVER, 'environment');
  if (localAppData) {
    push(path.join(localAppData, 'Maestro', 'solidworks-mcp', 'mcp-server', 'server.py'), 'local-bundle');
  }
  for (const candidate of extraCandidates) push(candidate, 'local');
  if (homeDir) {
    push(path.join(homeDir, 'solidworks-automation-v2.2.0', 'mcp-server', 'server.py'), 'local-known');
    push(path.join(homeDir, 'tools', 'solidworks-automation-v2.2.0', 'mcp-server', 'server.py'), 'local-known');
  }
  push(path.join(process.cwd(), 'solidworks-mcp', 'mcp-server', 'server.py'), 'cwd');
  if (resourcesPath) {
    push(path.join(resourcesPath, 'solidworks-mcp', 'mcp-server', 'server.py'), 'bundled');
  }

  const seen = new Set();
  for (const candidate of candidates) {
    const key = path.resolve(candidate.path).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (await exists(candidate.path)) return candidate;
  }
  return null;
}

async function probePythonVersion(command, baseArgs, { exec } = {}) {
  const result = await (exec || run)(
    command,
    [...baseArgs, '-B', '-c', 'import sys; print(f"{sys.version_info[0]}.{sys.version_info[1]}")'],
    { timeoutMs: 15000 },
  );
  if (!result.ok) return { ok: false, raw: result.stderr || result.error?.message || '' };
  const match = /^(\d+)\.(\d+)/m.exec(result.stdout.trim());
  if (!match) return { ok: false, raw: result.stdout };
  return {
    ok: true,
    major: Number(match[1]),
    minor: Number(match[2]),
    raw: `${match[1]}.${match[2]}`,
  };
}

function supported(version) {
  return Boolean(
    version
      && version.ok
      && (version.major > MIN_PYTHON.major
        || (version.major === MIN_PYTHON.major && version.minor >= MIN_PYTHON.minor)),
  );
}

async function probeVenv(pythonPath, { exec, checkDeps = true, pathExists } = {}) {
  if (pathExists && !(await pathExists(pythonPath))) {
    return { ok: false, reason: 'missing' };
  }
  const version = await probePythonVersion(pythonPath, [], { exec });
  if (!supported(version)) {
    return { ok: false, reason: 'version', version };
  }
  if (!checkDeps) {
    return { ok: true, version, depsOk: null };
  }
  const deps = await (exec || run)(
    pythonPath,
    ['-B', '-c', 'import mcp, httpx, pydantic, jsonschema, win32com.client, comtypes'],
    { timeoutMs: 25000 },
  );
  return { ok: true, version, depsOk: deps.ok, depsDetail: deps.ok ? '' : deps.stderr };
}

async function findSystemPython({ exec, extraCandidates = [] } = {}) {
  const candidates = [
    { command: 'py', baseArgs: ['-3.12'] },
    { command: 'py', baseArgs: ['-3.11'] },
    { command: 'py', baseArgs: ['-3.10'] },
    { command: 'py', baseArgs: ['-3'] },
    { command: 'python', baseArgs: [] },
    { command: 'python3', baseArgs: [] },
    ...extraCandidates,
  ];
  const tried = [];
  for (const candidate of candidates) {
    const version = await probePythonVersion(candidate.command, candidate.baseArgs, { exec });
    tried.push({ ...candidate, version });
    if (supported(version)) {
      return { ok: true, ...candidate, version, tried };
    }
  }
  return { ok: false, tried };
}

function pythonGuidance() {
  return {
    message: '未检测到 Python 3.10+。请先安装 Python（建议 3.12），或点击“自动安装”尝试 winget。',
    wingetCommand: 'winget install --id Python.Python.3.12 -e',
    downloadUrl: 'https://www.python.org/downloads/windows/',
  };
}

module.exports = {
  MIN_PYTHON,
  getVenvDir,
  venvPythonPath,
  locateServer,
  probePythonVersion,
  probeVenv,
  findSystemPython,
  pythonGuidance,
  supported,
};
