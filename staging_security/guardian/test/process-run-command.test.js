'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const handlerFile = path.resolve(__dirname, '../../../work/dist/main/ipc/handlers/process.js');
const remote = { id: 'online', name: 'fixture', enabled: true, host: 'fixture.invalid' };
const cwd = path.join(path.parse(__dirname).root, 'synthetic-workspace');
const command = 'Get-Location';
function fixture(authorize = async () => ({ behavior: 'allow' })) {
    const dispatches = [];
    const checks = [];
    const handlers = new Map();
    const logger = { debug() {}, info() {}, warn() {}, error() {} };
    const settings = new Map([
        ['sshRemotes', [remote, { id: 'offline', enabled: false }]],
        ['shellEnvVars', { SYNTHETIC: '1' }],
    ]);
    const runtime = {
        async authorizeHostCommand(action) {
            checks.push(action);
            return authorize(action);
        },
    };
    const manager = { runCommand(...args) { dispatches.push(args); return { exitCode: 0 }; } };
    const modules = {
        electron: { ipcMain: { on() {}, handle: (name, callback) => handlers.set(name, callback) } },
        '../../security/runtime': { getSecurityRuntime: () => runtime },
        '../../utils/logger': { logger },
        '../../stores/defaults': { resolveConfiguredShell: () => 'pwsh.exe' },
        '../../permission-relay': { initPermissionRelay() {} },
    };

    // Load fresh IPC modules per fixture. Never replace the global require cache
    // or load a real command runner, Electron window or user settings store.
    function loadPrivate(filename) {
        const entry = new Module(filename);
        const fromFile = Module.createRequire(filename);
        entry.filename = filename;
        entry.require = id => {
            if (Object.hasOwn(modules, id)) return modules[id];
            if (id === './logger') return { logger };
            if (id === '../../utils/ipcHandler' || id === '../../utils/ssh-spawn-wrapper') {
                return loadPrivate(fromFile.resolve(id));
            }
            if (id.endsWith('/ssh-remote-resolver') || id.endsWith('/serializeError') || Module.isBuiltin(id)) {
                return fromFile(id);
            }
            return {};
        };
        entry._compile(fs.readFileSync(filename, 'utf8'), filename);
        return entry.exports;
    }
    loadPrivate(handlerFile).registerProcessHandlers({
        getProcessManager: () => manager,
        settingsStore: { get: (key, fallback) => settings.get(key) ?? fallback },
    });
    const invoke = overrides => handlers.get('process:runCommand')({}, { sessionId: 'session', command, cwd, ...overrides });
    return { invoke, dispatches, checks };
}

test('SSH enabled with a missing, unknown or disabled target returns failure without dispatch', async () => {
    const f = fixture();
    for (const remoteId of [undefined, 'unknown', 'offline']) {
        const result = await f.invoke({ sessionSshRemoteConfig: { enabled: true, remoteId } });
        assert.equal(result.exitCode, 1);
        assert.match(result.error, /could not be resolved/i);
    }
    assert.deepEqual(f.checks, []);
    assert.deepEqual(f.dispatches, []);
});

test('resolved SSH target is passed to the manager once without local parsing', async () => {
    const f = fixture();
    const result = await f.invoke({ sessionSshRemoteConfig: { enabled: true, remoteId: remote.id } });
    assert.deepEqual(result, { exitCode: 0 });
    assert.deepEqual(f.dispatches, [['session', command, cwd, 'pwsh.exe', { SYNTHETIC: '1' }, remote]]);
    assert.deepEqual(f.checks, []);
});

test('local execution awaits the scoped host decision for this exact command', async () => {
    let respond;
    const f = fixture(() => new Promise(resolve => { respond = resolve; }));
    const result = f.invoke({ permissionMode: 'full', tabId: 'tab-2' });
    assert.deepEqual(f.checks, [{ sessionId: 'session', tabId: 'tab-2', command, cwd, shell: 'pwsh' }]);
    assert.deepEqual(f.dispatches, []);
    respond({ behavior: 'allow' });
    assert.deepEqual(await result, { exitCode: 0 });
    assert.deepEqual(f.dispatches, [['session', command, cwd, 'pwsh.exe', { SYNTHETIC: '1' }, null]]);
});

test('refusal affects only this invocation and never dispatches a denied action', async () => {
    const f = fixture(async action => action.command === command
        ? { behavior: 'allow' } : { behavior: 'deny', message: 'user declined' });
    await assert.rejects(f.invoke({ command: 'synthetic blocked operation' }), /user declined/);
    assert.deepEqual(f.dispatches, []);
    assert.deepEqual(await f.invoke(), { exitCode: 0 });
    assert.equal(f.dispatches.length, 1);
});

test('invalid inputs and a failed decision cannot start a command', async () => {
    const f = fixture(async () => { throw Error('fixture decision failed'); });
    for (const empty of ['', '   ', null]) {
        await assert.rejects(f.invoke({ command: empty }), /empty or invalid/i);
    }
    await assert.rejects(f.invoke({ cwd: '' }), /invalid working directory/i);
    assert.equal(f.checks.length, 0);
    await assert.rejects(f.invoke(), /fixture decision failed/);
    assert.deepEqual(f.dispatches, []);
});
