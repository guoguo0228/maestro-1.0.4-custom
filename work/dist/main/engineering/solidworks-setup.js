'use strict';

/**
 * SolidWorks setup facade for the Electron main process.
 *
 * Responsibilities:
 *   - cached environment status (SolidWorks install + runtime + clients);
 *   - the "detect -> ask -> configure" decision state (settings-backed);
 *   - configuring/unconfiguring Codex & Antigravity through safe writers;
 *   - progress reporting for the renderer.
 *
 * Electron-free by design: dependencies are injected so the whole flow can be
 * unit tested without starting the app.
 */

const path = require('node:path');
const fsUtils = require('./fs-utils');
const envDetect = require('./env-detect');
const { ensurePython } = require('./python-env');
const clientsLib = require('./clients');
const settingsState = require('./settings-state');
const { createTtlCache, createSingleFlight } = require('./cache');

const DEFAULT_CACHE_TTL_MS = 45000;

function createMemorySettingsStore(initial = {}) {
  const values = { ...initial };
  return {
    get: (key) => values[key],
    set: (key, value) => {
      values[key] = value;
    },
    snapshot: () => ({ ...values }),
  };
}

function createSolidWorksSetup(options = {}) {
  const {
    inspectSolidWorks,
    homeDir = require('node:os').homedir(),
    env = process.env,
    resourcesPath = process.resourcesPath,
    localAppData = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local'),
    settingsStore = createMemorySettingsStore(),
    exec,
    pathExists = fsUtils.pathExists,
    now = Date.now,
    cacheTtlMs = DEFAULT_CACHE_TTL_MS,
    logger = console,
    knownPythons = [],
    serverCandidates = [],
    onProgress,
  } = options;

  const cache = createTtlCache({ ttlMs: cacheTtlMs, now });
  const configureFlight = createSingleFlight();
  const removeFlight = createSingleFlight();
  let lastPromptClaimAt = 0;
  const PROMPT_CLAIM_WINDOW_MS = 30000;

  const emit = (payload) => {
    try {
      onProgress?.(payload);
    } catch {
      /* listener errors must not abort setup */
    }
  };

  async function readState() {
    try {
      return settingsState.normalizeState(await settingsStore.get(settingsState.SETTINGS_KEY));
    } catch (error) {
      logger.warn?.(`[solidworks-setup] 读取设置失败: ${error.message}`);
      return settingsState.normalizeState(null);
    }
  }

  async function writeState(state) {
    try {
      await settingsStore.set(settingsState.SETTINGS_KEY, state);
      return true;
    } catch (error) {
      logger.warn?.(`[solidworks-setup] 写入设置失败: ${error.message}`);
      return false;
    }
  }

  async function inspect() {
    if (typeof inspectSolidWorks !== 'function') {
      return { state: 'unavailable', year: null, revision: null };
    }
    try {
      const status = await inspectSolidWorks();
      return {
        state: status?.state || 'unavailable',
        year: Number.isFinite(status?.year) ? status.year : null,
        revision: status?.revision || null,
        document: status?.document || null,
      };
    } catch (error) {
      return { state: 'unavailable', year: null, revision: null, error: error.message };
    }
  }

  async function findConfiguredServer(clients) {
    for (const client of clients) {
      const candidate = client.entry && Array.isArray(client.entry.args) ? client.entry.args[0] : null;
      if (candidate && (await pathExists(candidate))) return candidate;
    }
    return null;
  }

  async function probePythonLight(clients) {
    const candidates = [];
    for (const client of clients) {
      if (client.entry?.command) candidates.push(client.entry.command);
    }
    candidates.push(envDetect.venvPythonPath(envDetect.getVenvDir(localAppData)));
    for (const known of knownPythons) candidates.push(known);
    candidates.push(env.SOLIDWORKS_MCP_PYTHON);

    const seen = new Set();
    for (const candidate of candidates) {
      if (!candidate) continue;
      const key = path.resolve(candidate).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (!(await pathExists(candidate))) continue;
      const probe = await envDetect.probeVenv(candidate, { exec, pathExists, checkDeps: true });
      if (probe.ok && probe.depsOk) {
        return { path: candidate, version: probe.version, ready: true };
      }
    }
    return { path: null, version: null, ready: false };
  }

  async function computeStatus() {
    emit({ phase: 'status', message: '正在检测 SolidWorks 与 MCP 环境…', percent: 5 });
    const clients = await clientsLib.detectClients({
      homeDir,
      env,
      exec,
      pathExists,
      checkDeps: true,
    });
    const configuredPath = await findConfiguredServer(clients);
    const server = await envDetect.locateServer({
      configuredPath,
      resourcesPath,
      localAppData,
      homeDir,
      env,
      pathExists,
      extraCandidates: serverCandidates,
    });
    const [python, solidworks] = await Promise.all([probePythonLight(clients), inspect()]);
    const state = await readState();
    const prompt = settingsState.describePrompt(state, {
      year: solidworks.year,
      clients,
      now: now(),
    });
    const setup = {
      solidworks,
      server: server || null,
      python,
      clients,
      prompt,
      settings: state,
      checkedAt: now(),
      cacheTtlMs,
    };
    emit({ phase: 'status', message: '检测完成', percent: 100 });
    return setup;
  }

  async function getStatus({ force = false } = {}) {
    if (force) cache.invalidate('status');
    const cached = cache.get('status');
    if (cached) return cached;
    const status = await computeStatus();
    cache.set('status', status);
    return status;
  }

  async function prepareRuntime({ onProgress, installDeps = true, status: providedStatus } = {}) {
    const progress = onProgress || emit;
    const status = providedStatus || (await getStatus({ force: true }));
    if (!status.server) {
      return {
        ok: false,
        code: 'SERVER_NOT_FOUND',
        message: '未找到 solidworks MCP 运行时（server.py）。请确认安装包包含 resources/solidworks-mcp。',
      };
    }
    const requirementsPath = path.join(path.dirname(status.server.path), 'requirements.txt');
    const python = await ensurePython({
      configuredPython: status.python.ready ? status.python.path : null,
      localAppData,
      homeDir,
      requirementsPath,
      exec,
      pathExists,
      knownPythons,
      onProgress: progress,
      installDeps,
    });
    return { ok: true, server: status.server, python };
  }

  async function configure({ clientIds, onProgress, installDeps = true } = {}) {
    return configureFlight.run(async () => {
      const progress = onProgress || emit;
      const status = await getStatus({ force: true });
      const runtime = await prepareRuntime({ onProgress: progress, installDeps, status });
      if (!runtime.ok) return runtime;
      if (!runtime.python.ok) {
        return {
          ok: false,
          code: runtime.python.code,
          message: runtime.python.message,
          guidance: runtime.python.guidance,
          detail: runtime.python.detail,
          python: runtime.python,
          server: runtime.server,
        };
      }

      const requested = Array.isArray(clientIds) && clientIds.length ? clientIds : null;
      const targets = (requested
        ? status.clients.filter((client) => requested.includes(client.id))
        : status.clients.filter((client) => client.installed)
      ).filter((client) => client.installed);

      if (targets.length === 0) {
        return {
          ok: false,
          code: 'NO_CLIENT',
          message: '未检测到可配置的 Codex 或 Antigravity 客户端。',
          python: runtime.python,
          server: runtime.server,
        };
      }

      const results = [];
      for (const [index, client] of targets.entries()) {
        progress({
          phase: 'write',
          clientId: client.id,
          message: `正在配置 ${client.name}…`,
          percent: Math.round(60 + (index / targets.length) * 30),
        });
        const result = await clientsLib.configureClient(client.id, {
          homeDir,
          pythonPath: runtime.python.pythonPath,
          serverPath: runtime.server.path,
          exec,
          cliPath: client.cliPath,
          verifyWithCli: Boolean(client.cliPath),
        });
        results.push(result);
      }

      const successes = results.filter((result) => result.ok).map((result) => result.clientId);
      const state = await readState();
      const clientsAfter = status.clients.map((client) => (
        successes.includes(client.id) ? { ...client, configured: true } : client
      ));
      const nextState = settingsState.applyDecision(state, 'configure', {
        year: status.solidworks.year,
        clients: clientsAfter,
        now: now(),
        configuredClients: Array.from(new Set([...state.configuredClients, ...successes])),
      });
      const saved = await writeState(nextState);
      cache.invalidate('status');

      progress({
        phase: 'done',
        message: successes.length ? 'SolidWorks MCP 配置完成' : '配置失败',
        percent: 100,
      });
      return {
        ok: successes.length > 0,
        code: successes.length ? 'OK' : 'CONFIGURE_FAILED',
        message: successes.length
          ? `已配置：${successes.join(', ')}`
          : '配置未成功，请查看各客户端错误。',
        server: runtime.server,
        python: runtime.python,
        results,
        settingsSaved: saved,
        settings: nextState,
      };
    });
  }

  async function remove({ clientIds, onProgress } = {}) {
    return removeFlight.run(async () => {
      const progress = onProgress || emit;
      const status = await getStatus({ force: true });
      const targets = (clientIds && clientIds.length
        ? status.clients.filter((client) => clientIds.includes(client.id))
        : status.clients.filter((client) => client.installed && client.configured));

      const results = [];
      for (const client of targets) {
        progress({ phase: 'remove', clientId: client.id, message: `正在移除 ${client.name} 的配置…`, percent: 50 });
        results.push(await clientsLib.removeClient(client.id, { homeDir }));
      }
      const removedIds = results.filter((result) => result.ok && result.removed).map((result) => result.clientId);
      let nextState = await readState();
      if (removedIds.length > 0) {
        const state = nextState;
        const remaining = state.configuredClients.filter((id) => !removedIds.includes(id));
        nextState = settingsState.normalizeState({
          ...state,
          configuredClients: remaining,
          decision: remaining.length ? 'configured' : null,
          updatedAt: now(),
        });
        await writeState(nextState);
      }
      cache.invalidate('status');
      progress({ phase: 'done', message: '移除完成', percent: 100 });
      return { ok: results.every((result) => result.ok), results, settings: nextState };
    });
  }

  async function notePrompt(action, { year, clients } = {}) {
    if (!['snooze', 'dismiss', 'later'].includes(action)) {
      return { ok: false, code: 'INVALID_ACTION', message: `不支持的提示动作: ${action}` };
    }
    const state = await readState();
    let contextClients = clients;
    let contextYear = year;
    if (!contextClients || !contextYear) {
      const status = await getStatus();
      contextClients = contextClients || status.clients;
      contextYear = contextYear || status.solidworks.year;
    }
    const nextState = settingsState.applyDecision(state, action, {
      year: contextYear,
      clients: contextClients,
      now: now(),
    });
    const saved = await writeState(nextState);
    lastPromptClaimAt = 0;
    cache.invalidate('status');
    return { ok: saved, settings: nextState };
  }

  /**
   * Single-flight guard for the "should we ask?" dialog. Returns true at most
   * once per 30s window, so two windows (desktop + web) can never stack the
   * same prompt. system.js should call this right before emitting the event.
   */
  function claimPrompt() {
    const at = now();
    if (at - lastPromptClaimAt < PROMPT_CLAIM_WINDOW_MS) return false;
    lastPromptClaimAt = at;
    return true;
  }

  function resetPromptClaim() {
    lastPromptClaimAt = 0;
  }

  return {
    getStatus,
    prepareRuntime,
    configure,
    remove,
    notePrompt,
    claimPrompt,
    resetPromptClaim,
    readState,
    invalidate: () => cache.invalidate(),
    getPrompt: async () => (await getStatus()).prompt,
  };
}

module.exports = {
  DEFAULT_CACHE_TTL_MS,
  createMemorySettingsStore,
  createSolidWorksSetup,
};
