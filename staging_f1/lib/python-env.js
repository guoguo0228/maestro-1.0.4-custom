'use strict';

/**
 * Python/venv bootstrap for the bundled SolidWorks MCP runtime.
 *
 * Order (per the P1 spec):
 *   1. a configured, healthy interpreter;
 *   2. the Maestro-managed venv under %LOCALAPPDATA%\Maestro\solidworks-mcp-venv;
 *   3. a known local venv (e.g. the machine that built the bundle);
 *   4. a system Python 3.10+ -> create the Maestro venv -> pip install.
 *
 * All commands are async; the caller receives phase progress and never blocks
 * the Electron main process.
 */

const path = require('node:path');
const fsUtils = require('./fs-utils');
const {
  getVenvDir,
  venvPythonPath,
  probeVenv,
  findSystemPython,
  pythonGuidance,
  supported,
} = require('./env-detect');
const { run } = require('./exec');

function progress(onProgress, phase, message, percent) {
  try {
    onProgress?.({ phase, message, percent });
  } catch {
    /* progress listeners must never break setup */
  }
}

async function pipInstall({ pythonPath, requirementsPath, exec, timeoutMs, onProgress }) {
  progress(onProgress, 'pip-install', `正在安装 Python 依赖：${path.basename(requirementsPath)}`, 60);
  const result = await (exec || run)(
    pythonPath,
    ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '-r', requirementsPath],
    { timeoutMs, onStdout: (chunk) => onProgress?.({ phase: 'pip-install', message: chunk.trim(), percent: 65 }) },
  );
  return {
    ok: result.ok,
    detail: result.ok ? '' : (result.stderr || result.stdout || result.error?.message || '').slice(-4000),
  };
}

const WINGET_ARGS = [
  'install',
  '--id',
  'Python.Python.3.12',
  '-e',
  '--accept-package-agreements',
  '--accept-source-agreements',
];

/**
 * Optional, explicit "install Python for me" action. Never called implicitly:
 * the UI must confirm first. winget may need a new shell for PATH to refresh,
 * so the caller should re-run ensurePython afterwards.
 */
async function installPythonWithWinget({ exec, onProgress, timeoutMs = 15 * 60 * 1000, dryRun = false } = {}) {
  const command = `winget ${WINGET_ARGS.join(' ')}`;
  if (dryRun) return { ok: true, dryRun: true, command };
  progress(onProgress, 'python-install', '正在通过 winget 安装 Python 3.12…', 10);
  const result = await (exec || run)('winget', WINGET_ARGS, { timeoutMs });
  if (!result.ok) {
    return {
      ok: false,
      code: 'WINGET_FAILED',
      message: 'winget 安装 Python 失败，请手动安装后重试。',
      command,
      guidance: pythonGuidance(),
      detail: (result.stderr || result.stdout || result.error?.message || '').slice(-2000),
    };
  }
  progress(onProgress, 'python-install', 'Python 安装完成，请重新检测。', 100);
  return {
    ok: true,
    code: 'PYTHON_INSTALLED',
    message: 'Python 3.12 安装完成，请重新检测环境（必要时重启 Maestro 以刷新 PATH）。',
    command,
  };
}

async function ensurePython(options = {}) {
  const {
    configuredPython,
    localAppData,
    homeDir,
    venvDir = localAppData ? getVenvDir(localAppData) : null,
    requirementsPath,
    exec,
    pathExists = fsUtils.pathExists,
    platform = process.platform,
    knownPythons = [],
    onProgress,
    installDeps = true,
    pipTimeoutMs = 15 * 60 * 1000,
    allowCreate = true,
  } = options;

  if (!venvDir) {
    return { ok: false, code: 'NO_LOCALAPPDATA', message: '无法确定 venv 目录（缺少 LOCALAPPDATA）。' };
  }
  if (!requirementsPath || !(await pathExists(requirementsPath))) {
    return {
      ok: false,
      code: 'REQUIREMENTS_MISSING',
      message: `缺少 requirements.txt：${requirementsPath || '(未提供)'}`,
    };
  }

  const managedPython = venvPythonPath(venvDir, platform);
  const candidates = [];
  if (configuredPython) candidates.push({ path: configuredPython, source: 'configured' });
  candidates.push({ path: managedPython, source: 'managed-venv' });
  for (const known of knownPythons) {
    if (known) candidates.push({ path: known, source: 'known-venv' });
  }

  const seen = new Set();
  let versionOnly = null;
  for (const candidate of candidates) {
    const key = path.resolve(candidate.path).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    progress(onProgress, 'python-check', `检查 Python：${candidate.path}`, 15);
    const probe = await probeVenv(candidate.path, { exec, pathExists, checkDeps: true });
    if (probe.ok && probe.depsOk) {
      progress(onProgress, 'python-ready', `Python 环境就绪：${candidate.path}`, 25);
      return {
        ok: true,
        pythonPath: candidate.path,
        source: candidate.source,
        created: false,
        installedDeps: false,
        version: probe.version,
      };
    }
    if (probe.ok && probe.depsOk === false) {
      versionOnly = { ...candidate, probe };
    }
  }

  // The managed venv exists but is missing packages: repair it before creating.
  if (versionOnly && versionOnly.source === 'managed-venv') {
    const pip = await pipInstall({
      pythonPath: versionOnly.path,
      requirementsPath,
      exec,
      timeoutMs: pipTimeoutMs,
      onProgress,
    });
    if (!pip.ok) {
      return {
        ok: false,
        code: 'PIP_INSTALL_FAILED',
        message: 'Python 依赖安装失败。',
        detail: pip.detail,
      };
    }
    const verify = await probeVenv(versionOnly.path, { exec, pathExists, checkDeps: true });
    if (!verify.ok || !verify.depsOk) {
      return { ok: false, code: 'DEPS_MISSING', message: '依赖安装后仍无法导入核心模块。' };
    }
    progress(onProgress, 'python-ready', '依赖已修复', 90);
    return {
      ok: true,
      pythonPath: versionOnly.path,
      source: 'managed-venv',
      created: false,
      installedDeps: true,
      version: verify.version,
    };
  }

  if (!allowCreate) {
    return { ok: false, code: 'PYTHON_NOT_FOUND', message: '未找到可用的 Python 环境。', guidance: pythonGuidance() };
  }

  progress(onProgress, 'python-search', '正在查找 Python 3.10+…', 20);
  const system = await findSystemPython({
    exec,
    extraCandidates: options.systemPythonCandidates || [],
  });
  if (!system.ok) {
    return {
      ok: false,
      code: 'PYTHON_NOT_FOUND',
      message: '未检测到 Python 3.10+。',
      guidance: pythonGuidance(),
      tried: system.tried?.map((entry) => `${entry.command} ${entry.baseArgs.join(' ')}`.trim()),
    };
  }

  progress(onProgress, 'venv-create', `正在创建虚拟环境：${venvDir}`, 35);
  const create = await (exec || run)(
    system.command,
    [...system.baseArgs, '-m', 'venv', venvDir],
    { timeoutMs: 180000 },
  );
  if (!create.ok) {
    return {
      ok: false,
      code: 'VENV_CREATE_FAILED',
      message: '创建 Python 虚拟环境失败。',
      detail: (create.stderr || create.stdout || create.error?.message || '').slice(-2000),
    };
  }

  const target = venvPythonPath(venvDir, platform);
  const afterCreate = await probeVenv(target, { exec, pathExists, checkDeps: false });
  if (!afterCreate.ok) {
    return {
      ok: false,
      code: 'VENV_BROKEN',
      message: `虚拟环境已创建但解释器不可用：${target}`,
      detail: afterCreate.reason,
    };
  }

  if (!installDeps) {
    return {
      ok: false,
      code: 'DEPS_MISSING',
      message: '虚拟环境已创建，但尚未安装依赖。',
      pythonPath: target,
    };
  }

  const pip = await pipInstall({
    pythonPath: target,
    requirementsPath,
    exec,
    timeoutMs: pipTimeoutMs,
    onProgress,
  });
  if (!pip.ok) {
    return {
      ok: false,
      code: 'PIP_INSTALL_FAILED',
      message: 'Python 依赖安装失败。',
      detail: pip.detail,
      pythonPath: target,
    };
  }

  progress(onProgress, 'verify', '正在验证 Python 依赖…', 90);
  const verify = await probeVenv(target, { exec, pathExists, checkDeps: true });
  if (!verify.ok || !verify.depsOk) {
    return { ok: false, code: 'DEPS_MISSING', message: '依赖安装后仍无法导入核心模块。' };
  }
  progress(onProgress, 'python-ready', 'Python 环境就绪', 100);
  return {
    ok: true,
    pythonPath: target,
    source: 'created',
    created: true,
    installedDeps: true,
    version: verify.version,
  };
}

module.exports = {
  ensurePython,
  pipInstall,
  installPythonWithWinget,
};
