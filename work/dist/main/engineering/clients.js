'use strict';

/**
 * Codex / Antigravity client integration for the SolidWorks MCP connector.
 *
 * Both clients are configured through their user-level files, but written with
 * different guarantees:
 *   - Codex  ~/.codex/config.toml       -> sentinel-free, table-scoped merge
 *   - Antigravity ~/.gemini/config/mcp_config.json -> JSON merge
 *
 * Every write is: backup -> atomic replace -> re-read verify (-> optional CLI
 * verify) -> rollback on failure. The module is Electron-free and takes all
 * paths/executors by injection so it can be unit tested against temp dirs.
 */

const path = require('node:path');
const toml = require('./codex-toml');
const fsUtils = require('./fs-utils');
const { run } = require('./exec');

const SERVER_NAME = 'solidworks';
const PYTHONUTF8 = '1';

const CLIENTS = [
  {
    id: 'codex',
    name: 'Codex',
    cliBinary: 'codex',
    configFormat: 'toml',
    configRelative: ['.codex', 'config.toml'],
    knownCliCandidates: (env) => [
      env.LOCALAPPDATA
        ? path.join(env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')
        : null,
      env.APPDATA ? path.join(env.APPDATA, 'npm', 'codex.exe') : null,
      env.APPDATA ? path.join(env.APPDATA, 'npm', 'codex.cmd') : null,
    ],
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    cliBinary: 'agy',
    configFormat: 'json',
    configRelative: ['.gemini', 'config', 'mcp_config.json'],
    knownCliCandidates: (env) => [
      env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe') : null,
    ],
  },
];

function getClientDef(clientId) {
  return CLIENTS.find((client) => client.id === clientId) || null;
}

function samePath(left, right) {
  if (!left || !right) return false;
  const a = path.resolve(left);
  const b = path.resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function configPathFor(client, homeDir) {
  return path.join(homeDir, ...client.configRelative);
}

async function resolveCliPath(client, { env, exec, pathExists }) {
  const exists = pathExists || fsUtils.pathExists;
  for (const candidate of client.knownCliCandidates(env) || []) {
    if (candidate && (await exists(candidate))) return candidate;
  }
  const which = process.platform === 'win32' ? 'where.exe' : 'which';
  const result = await (exec || run)(which, [client.cliBinary], { timeoutMs: 5000 });
  if (!result.ok) return null;
  const lines = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  // `where` may list a .cmd shim before the real .exe; prefer the native binary
  // (no cmd.exe quoting pitfalls, and it is what the desktop install ships).
  return lines.find((line) => /\.exe$/i.test(line)) || lines[0] || null;
}

async function readCodexEntry(configPath) {
  const text = await fsUtils.readTextIfExists(configPath);
  if (text === null) return { exists: false, entry: null, text: null };
  let parsed;
  try {
    parsed = toml.readSolidWorks(text);
  } catch (error) {
    return { exists: true, entry: null, text, error: error.message };
  }
  if (!parsed.found) return { exists: true, entry: null, text };
  return {
    exists: true,
    text,
    entry: {
      command: parsed.command,
      args: parsed.args || [],
      env: parsed.env,
      startupTimeoutSec: parsed.startupTimeoutSec,
      toolTimeoutSec: parsed.toolTimeoutSec,
      inline: parsed.inline,
    },
  };
}

async function readAntigravityEntry(configPath) {
  const config = await fsUtils.readJsonIfExists(configPath);
  if (config === null) return { exists: false, entry: null, config: null };
  const entry = config.mcpServers && typeof config.mcpServers === 'object'
    ? config.mcpServers[SERVER_NAME] || null
    : null;
  return { exists: true, entry, config };
}

async function readEntry(client, homeDir) {
  const configPath = configPathFor(client, homeDir);
  return client.configFormat === 'toml'
    ? readCodexEntry(configPath)
    : readAntigravityEntry(configPath);
}

async function validateEntry(entry, { pythonPath, serverPath, pathExists, checkPythonDeps } = {}) {
  const issues = [];
  const exists = pathExists || fsUtils.pathExists;
  if (!entry) return { valid: false, issues: ['missing'] };
  if (!entry.command || typeof entry.command !== 'string') {
    issues.push('command-missing');
  } else if (!(await exists(entry.command))) {
    issues.push('command-not-found');
  }
  const server = Array.isArray(entry.args) ? entry.args[0] : null;
  if (!server) {
    issues.push('args-missing');
  } else if (!(await exists(server))) {
    issues.push('server-not-found');
  }
  if (pythonPath && entry.command && !samePath(entry.command, pythonPath)) {
    issues.push('python-mismatch');
  }
  if (serverPath && server && !samePath(server, serverPath)) {
    issues.push('server-mismatch');
  }
  if (!issues.length && typeof checkPythonDeps === 'function') {
    const deps = await checkPythonDeps(entry.command);
    if (!deps.ok) issues.push('python-deps-missing');
  }
  return { valid: issues.length === 0, issues };
}

async function checkPythonDeps(pythonPath, { exec } = {}) {
  const result = await (exec || run)(
    pythonPath,
    ['-B', '-c', 'import mcp, httpx, pydantic, jsonschema, win32com.client, comtypes'],
    { timeoutMs: 20000 },
  );
  return { ok: result.ok, detail: result.ok ? '' : result.stderr || result.error?.message || '' };
}

/** Codex is verified through its own CLI when available (authoritative view). */
async function verifyCodexViaCli({ exec, cliPath, pythonPath, serverPath }) {
  if (!cliPath) return { ok: true, skipped: 'cli-missing' };
  const result = await (exec || run)(cliPath, ['mcp', 'list', '--json'], { timeoutMs: 15000 });
  if (!result.ok) return { ok: false, error: result.stderr || 'codex mcp list failed' };
  try {
    const servers = JSON.parse(result.stdout || '[]');
    const found = Array.isArray(servers)
      ? servers.find((server) => server.name === SERVER_NAME)
      : null;
    if (!found) return { ok: false, error: 'codex mcp list 未返回 solidworks' };
    const command = found.transport && found.transport.command;
    const args = (found.transport && found.transport.args) || [];
    if (pythonPath && command && !samePath(command, pythonPath)) {
      return { ok: false, error: 'codex 中的 command 与预期不一致' };
    }
    if (serverPath && args[0] && !samePath(args[0], serverPath)) {
      return { ok: false, error: 'codex 中的 args[0] 与预期不一致' };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: `codex mcp list 输出无法解析: ${error.message}` };
  }
}

async function verifyAntigravityViaCli({ exec, cliPath }) {
  if (!cliPath) return { ok: true, skipped: 'cli-missing' };
  const result = await (exec || run)(cliPath, ['mcp', 'list'], { timeoutMs: 15000 });
  if (!result.ok) return { ok: false, error: result.stderr || 'agy mcp list failed' };
  const line = (result.stdout || '')
    .split(/\r?\n/)
    .map((value) => value.trim())
    .find((value) => value.split(/\s+/)[0] === SERVER_NAME);
  return line ? { ok: true } : { ok: false, error: 'agy mcp list 未返回 solidworks' };
}

function buildCodexBlockOptions(pythonPath, serverPath) {
  return {
    pythonPath,
    serverPath,
    startupTimeoutSec: toml.DEFAULT_STARTUP_TIMEOUT_SEC,
    toolTimeoutSec: toml.DEFAULT_TOOL_TIMEOUT_SEC,
  };
}

async function writeWithRollback({ file, backup, write, verify }) {
  let backupPath = null;
  if (backup) backupPath = await fsUtils.backupFile(file, '.bak');
  try {
    await write();
    const result = await verify();
    if (!result.ok) {
      await fsUtils.restoreFile(file, backupPath);
      return { ok: false, error: result.error || 'verify failed', rolledBack: true };
    }
    return { ok: true, backupPath };
  } catch (error) {
    await fsUtils.restoreFile(file, backupPath).catch(() => {});
    return { ok: false, error: error.message, code: error.code, rolledBack: true };
  }
}

async function configureCodex({ homeDir, pythonPath, serverPath, exec, cliPath, verifyWithCli = true }) {
  const configPath = path.join(homeDir, ...getClientDef('codex').configRelative);
  const text = (await fsUtils.readTextIfExists(configPath)) || '';
  const next = toml.upsertSolidWorks(text, buildCodexBlockOptions(pythonPath, serverPath));

  const result = await writeWithRollback({
    file: configPath,
    backup: text !== '',
    write: () => fsUtils.atomicWriteFile(configPath, next),
    verify: async () => {
      const reread = await readCodexEntry(configPath);
      const check = await validateEntry(reread.entry, {
        pythonPath,
        serverPath,
        checkPythonDeps: () => checkPythonDeps(pythonPath, { exec }),
      });
      if (!check.valid) return { ok: false, error: `codex 配置回读校验失败: ${check.issues.join(',')}` };
      if (verifyWithCli) {
        return verifyCodexViaCli({ exec, cliPath, pythonPath, serverPath });
      }
      return { ok: true };
    },
  });
  return { ...result, clientId: 'codex', configPath };
}

async function configureAntigravity({ homeDir, pythonPath, serverPath, exec, cliPath, verifyWithCli = true }) {
  const configPath = path.join(homeDir, ...getClientDef('antigravity').configRelative);
  const existing = await fsUtils.readJsonIfExists(configPath);
  if (existing !== null && (typeof existing !== 'object' || Array.isArray(existing))) {
    return { ok: false, clientId: 'antigravity', configPath, error: 'Antigravity 配置根节点不是对象' };
  }
  const config = existing || {};
  if (!config.mcpServers || typeof config.mcpServers !== 'object' || Array.isArray(config.mcpServers)) {
    config.mcpServers = {};
  }
  config.mcpServers[SERVER_NAME] = {
    command: pythonPath,
    args: [serverPath],
    env: { PYTHONUTF8, PYTHONDONTWRITEBYTECODE: '1' },
    disabled: false,
  };

  const result = await writeWithRollback({
    file: configPath,
    backup: existing !== null,
    write: () => fsUtils.atomicWriteJson(configPath, config),
    verify: async () => {
      const reread = await readAntigravityEntry(configPath);
      const check = await validateEntry(reread.entry, {
        pythonPath,
        serverPath,
        checkPythonDeps: () => checkPythonDeps(pythonPath, { exec }),
      });
      if (!check.valid) return { ok: false, error: `antigravity 配置回读校验失败: ${check.issues.join(',')}` };
      if (verifyWithCli) return verifyAntigravityViaCli({ exec, cliPath });
      return { ok: true };
    },
  });
  return { ...result, clientId: 'antigravity', configPath };
}

async function removeCodex({ homeDir, backup = true }) {
  const configPath = path.join(homeDir, ...getClientDef('codex').configRelative);
  const text = await fsUtils.readTextIfExists(configPath);
  if (text === null) return { ok: true, clientId: 'codex', configPath, removed: false };
  let next;
  let removed;
  try {
    ({ text: next, removed } = toml.removeSolidWorks(text));
  } catch (error) {
    return { ok: false, clientId: 'codex', configPath, error: error.message, code: error.code };
  }
  if (!removed) return { ok: true, clientId: 'codex', configPath, removed: false };
  const backupPath = backup ? await fsUtils.backupFile(configPath, '.bak') : null;
  await fsUtils.atomicWriteFile(configPath, next);
  const reread = await readCodexEntry(configPath);
  return {
    ok: !reread.entry,
    clientId: 'codex',
    configPath,
    removed: true,
    backupPath,
    error: reread.entry ? 'codex 配置移除后仍能读到 solidworks 表' : undefined,
  };
}

async function removeAntigravity({ homeDir, backup = true }) {
  const configPath = path.join(homeDir, ...getClientDef('antigravity').configRelative);
  const config = await fsUtils.readJsonIfExists(configPath);
  if (!config || !config.mcpServers || !config.mcpServers[SERVER_NAME]) {
    return { ok: true, clientId: 'antigravity', configPath, removed: false };
  }
  delete config.mcpServers[SERVER_NAME];
  const backupPath = backup ? await fsUtils.backupFile(configPath, '.bak') : null;
  await fsUtils.atomicWriteJson(configPath, config);
  const reread = await readAntigravityEntry(configPath);
  return {
    ok: !reread.entry,
    clientId: 'antigravity',
    configPath,
    removed: true,
    backupPath,
    error: reread.entry ? 'Antigravity 配置移除后仍能读到 solidworks 项' : undefined,
  };
}

async function detectClients({ homeDir, env = process.env, exec, pathExists, checkDeps = false, pythonPath, serverPath } = {}) {
  const results = [];
  const depsCache = new Map();
  const checkDepsCached = async (command) => {
    if (!depsCache.has(command)) {
      depsCache.set(command, await checkPythonDeps(command, { exec }));
    }
    return depsCache.get(command);
  };
  for (const client of CLIENTS) {
    const configPath = configPathFor(client, homeDir);
    const [cliPath, entryState] = await Promise.all([
      resolveCliPath(client, { env, exec, pathExists }),
      readEntry(client, homeDir),
    ]);
    const configExists = entryState.exists;
    const installed = Boolean(cliPath) || configExists;
    const entry = entryState.entry || null;
    const validation = entry
      ? await validateEntry(entry, {
        pythonPath,
        serverPath,
        pathExists,
        checkPythonDeps: checkDeps && entry.command
          ? () => checkDepsCached(entry.command)
          : undefined,
      })
      : { valid: false, issues: ['missing'] };
    results.push({
      id: client.id,
      name: client.name,
      configPath,
      configExists,
      cliPath: cliPath || null,
      installed,
      configured: validation.valid,
      issues: validation.issues,
      entry: entry
        ? {
          command: entry.command,
          args: entry.args,
          env: entry.env,
          startupTimeoutSec: entry.startupTimeoutSec,
          toolTimeoutSec: entry.toolTimeoutSec,
        }
        : null,
      readError: entryState.error || null,
    });
  }
  return results;
}

async function configureClient(clientId, options) {
  try {
    if (clientId === 'codex') return await configureCodex(options);
    if (clientId === 'antigravity') return await configureAntigravity(options);
    return { ok: false, clientId, error: `不支持的客户端: ${clientId}` };
  } catch (error) {
    return { ok: false, clientId, error: error.message, code: error.code, rolledBack: false };
  }
}

async function removeClient(clientId, options) {
  try {
    if (clientId === 'codex') return await removeCodex(options);
    if (clientId === 'antigravity') return await removeAntigravity(options);
    return { ok: false, clientId, error: `不支持的客户端: ${clientId}` };
  } catch (error) {
    return { ok: false, clientId, error: error.message, code: error.code };
  }
}

module.exports = {
  SERVER_NAME,
  PYTHONUTF8,
  CLIENTS,
  getClientDef,
  configPathFor,
  resolveCliPath,
  readEntry,
  validateEntry,
  checkPythonDeps,
  detectClients,
  configureClient,
  removeClient,
  verifyCodexViaCli,
  verifyAntigravityViaCli,
};
