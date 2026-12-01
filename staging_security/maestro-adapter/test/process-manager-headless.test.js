'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const { headlessAntigravityPlan } = require('../../guardian/codex-sandbox-probe');

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

async function waitForPidDead(pid, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await new Promise((r) => setTimeout(r, 40));
  }
  return !isPidAlive(pid);
}

function withProcessManager(fn) {
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-pm-headless-'));
  const origLoad = Module._load;
  const loadedBefore = new Set(Object.keys(require.cache));

  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'node-pty') {
      return { spawn: () => { throw new Error('node-pty unavailable in headless Node unit test'); } };
    }
    if (request === 'electron') {
      return { app: { getPath: () => tmpDataDir, isPackaged: false } };
    }
    if (request === 'electron-store') {
      return class MockElectronStore {
        get() { return undefined; }
        set() {}
      };
    }
    if (request === 'js-yaml') {
      return {
        CORE_SCHEMA: { extend: () => ({}) },
        Type: class {},
        load: () => ({}),
        dump: () => '',
      };
    }
    if (request.startsWith('@sentry/')) {
      return { captureException: () => {}, addBreadcrumb: () => {} };
    }
    return origLoad.call(this, request, parent, isMain);
  };

  let pm;
  return Promise.resolve()
    .then(async () => {
      const { ProcessManager } = require('../../../work/dist/main/process-manager/ProcessManager');
      const { dispatchGuardedAgent } = require('../../../work/dist/main/utils/agent-args');
      pm = new ProcessManager();
      await fn({ pm, tmpDataDir, dispatchGuardedAgent });
    })
    .finally(() => {
      try {
        pm?.killAll?.({ shutdown: true });
      } catch {
        // Ignore cleanup errors
      }
      Module._load = origLoad;
      for (const key of Object.keys(require.cache)) {
        if (!loadedBefore.has(key)) {
          delete require.cache[key];
        }
      }
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    });
}

test('ProcessManager.spawnHeadless runs real Node child without shell, streams stdout/stderr, and cleans up processes map', async () => {
  await withProcessManager(async ({ pm, tmpDataDir, dispatchGuardedAgent }) => {
    const sessionId = 'headless-basic-1';
    const stdoutChunks = [];
    const stderrChunks = [];
    let exited = null;

    pm.on('data', (sid, chunk) => {
      if (sid === sessionId) stdoutChunks.push(chunk);
    });
    pm.on('stderr', (sid, chunk) => {
      if (sid === sessionId) stderrChunks.push(chunk);
    });
    const exitPromise = new Promise((resolve) => {
      pm.on('exit', (sid, code) => {
        if (sid === sessionId) {
          exited = code;
          resolve(code);
        }
      });
    });

    const scriptArgs = [
      '-e',
      'process.stdout.write("hello-headless\\n"); process.stderr.write("warn-headless\\n");',
    ];
    const execution = {
      spawnHeadless: (spec, cb) => pm.spawnHeadless(spec, cb),
    };
    const plan = {
      bindHeadlessArgs: (argv) => ({
        startHeadless: ({ spawnOwned }) => spawnOwned(argv, {
          cwd: tmpDataDir,
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        }),
      }),
    };

    const spawnRes = dispatchGuardedAgent(execution, plan, {
      sessionId,
      toolType: 'custom-headless',
      cwd: tmpDataDir,
      command: process.execPath,
      args: scriptArgs,
      prompt: 'ignored-prompt',
      promptAlreadyInArgs: true,
      runInShell: true,
      shell: 'powershell.exe',
    });

    assert.equal(spawnRes.success, true);
    assert.ok(spawnRes.pid > 0);
    await exitPromise;

    assert.equal(exited, 0);
    assert.match(stdoutChunks.join(''), /hello-headless/);
    assert.match(stderrChunks.join(''), /warn-headless/);
    assert.equal(pm.get(sessionId), undefined);
  });
});

test('ProcessManager.spawnHeadless integrates with real headlessAntigravityPlan to stop immediately on early --mode auto stderr', async () => {
  await withProcessManager(async ({ pm, tmpDataDir }) => {
    const sessionId = 'headless-mode-unavailable';
    const scriptArgs = [
      '-e',
      'process.stderr.write("--mode auto is not available, continuing in the default mode\\n"); setTimeout(() => {}, 30000);',
    ];
    const watchdog = headlessAntigravityPlan(scriptArgs, tmpDataDir, 15000);

    const exitPromise = new Promise((resolve) => {
      pm.on('exit', (sid, code) => {
        if (sid === sessionId) resolve(code);
      });
    });

    const startedAt = Date.now();
    let watchedChild = null;
    const res = pm.spawnHeadless(
      {
        sessionId,
        toolType: 'antigravity',
        cwd: tmpDataDir,
        command: process.execPath,
        args: scriptArgs,
        prompt: 'probe',
        promptAlreadyInArgs: true,
      },
      (owned) => {
        watchedChild = watchdog.startHeadless({ ...owned, stdin: 'ignore' });
        return watchedChild;
      },
    );

    assert.equal(res.success, true);
    assert.ok(res.pid > 0);
    await exitPromise;
    const elapsedMs = Date.now() - startedAt;

    assert.ok(elapsedMs < 5000, `Expected immediate stop on modeUnavailable, took ${elapsedMs}ms`);
    assert.equal(await waitForPidDead(res.pid), true, 'Parent PID should be terminated');
    assert.equal(pm.get(sessionId), undefined);
    // Stop method must be idempotent and safe when called again or with null.
    assert.equal(pm.stopOwned(watchedChild, 'modeUnavailable'), true);
    assert.equal(pm.stopOwned(null, 'noop'), false);
  });
});

test('ProcessManager.spawnHeadless timeout & stopOwned kill both parent and spawned grandchild processes with 0 survivors', async () => {
  await withProcessManager(async ({ pm, tmpDataDir }) => {
    const sessionId = 'headless-tree-kill';
    const childScript = [
      'const { spawn } = require("child_process");',
      'const grand = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });',
      'process.stdout.write("GRANDCHILD:" + grand.pid + "\\n");',
      'setInterval(() => {}, 1000);',
    ].join('');
    const scriptArgs = ['-e', childScript];
    const watchdog = headlessAntigravityPlan(scriptArgs, tmpDataDir, 1200);

    let grandchildPid = null;
    const rawStdout = [];
    let resolvedGrandchild;
    const grandchildReady = new Promise((resolve) => { resolvedGrandchild = resolve; });
    pm.on('raw-stdout', (sid, chunk) => {
      if (sid !== sessionId) return;
      rawStdout.push(chunk);
      const match = /GRANDCHILD:(\d+)/.exec(rawStdout.join(''));
      if (match) {
        grandchildPid = Number(match[1]);
        resolvedGrandchild(grandchildPid);
      }
    });

    const exitPromise = new Promise((resolve) => {
      pm.on('exit', (sid, code) => {
        if (sid === sessionId) resolve(code);
      });
    });

    let ownedApi;
    let launchedChild;
    const res = pm.spawnHeadless(
      {
        sessionId,
        toolType: 'custom-tree',
        cwd: tmpDataDir,
        command: process.execPath,
        args: scriptArgs,
        prompt: 'tree',
        promptAlreadyInArgs: true,
      },
      (owned) => {
        ownedApi = owned;
        launchedChild = watchdog.startHeadless({ ...owned, stdin: 'ignore' });
        return launchedChild;
      },
    );

    assert.equal(res.success, true);
    const gPid = await grandchildReady;
    assert.ok(isPidAlive(res.pid), 'Expected parent process to be alive before watchdog timeout');
    assert.ok(isPidAlive(gPid), 'Expected grandchild process to be alive before watchdog timeout');

    await exitPromise;

    const parentDead = await waitForPidDead(res.pid);
    const grandchildDead = await waitForPidDead(gPid);
    assert.equal(parentDead, true, `Parent PID ${res.pid} survived watchdog timeout kill`);
    assert.equal(grandchildDead, true, `Grandchild PID ${gPid} survived watchdog timeout kill`);
    assert.equal(pm.get(sessionId), undefined);

    // Explicit stopOwned repeat check on an already-stopped handle must not throw.
    assert.equal(ownedApi.stopOwned(launchedChild, 'timedOut'), true);
  });
});

test('ProcessManager.spawn remains backward compatible for standard non-headless spawns', async () => {
  await withProcessManager(async ({ pm, tmpDataDir }) => {
    const sessionId = 'legacy-spawn-ok';
    const chunks = [];
    pm.on('data', (sid, chunk) => {
      if (sid === sessionId) chunks.push(chunk);
    });
    const exitPromise = new Promise((resolve) => {
      pm.on('exit', (sid, code) => {
        if (sid === sessionId) resolve(code);
      });
    });

    const res = pm.spawn({
      sessionId,
      toolType: 'custom-legacy',
      cwd: tmpDataDir,
      command: process.execPath,
      args: ['-e', 'process.stdout.write("legacy-ok\\n")'],
      prompt: '',
    });

    assert.equal(res.success, true);
    assert.ok(res.pid > 0);
    const code = await exitPromise;
    assert.equal(code, 0);
    assert.match(chunks.join(''), /legacy-ok/);
    assert.equal(pm.get(sessionId), undefined);
  });
});
