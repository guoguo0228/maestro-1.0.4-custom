'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

const main = path.resolve(__dirname, '../../../work/dist/main');
const policy = require(main + '/security/policy');
const agentId = 'deepseek-harness';
const vendorRoot = path.join(os.tmpdir(), 'DSH installed fixture');
const vendor = {
    command: path.join(vendorRoot, 'DeepSeek Harness.exe'),
    shim: path.join(vendorRoot, 'resources/runtime/cli/bin/dsh.cmd'),
    asar: path.join(vendorRoot, 'resources/app.asar'),
    cli: path.join(vendorRoot, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'),
};

// Only the vendor installation location is synthetic.
const originalLoad = Module._load;
let runtimeApi;
try {
    Module._load = function load(id, parent, ...rest) {
        const result = originalLoad.call(this, id, parent, ...rest);
        if (id.endsWith('/dsh-runtime') && parent.filename.startsWith(path.join(main, 'security') + path.sep)) {
            return { ...result, locateDshRuntime: () => vendor };
        }
        return result;
    };
    runtimeApi = require(main + '/security/runtime');
} finally {
    Module._load = originalLoad;
}
const host = require(main + '/utils/agent-args');
const agent = require(main + '/agents/definitions').getAgentDefinition(agentId);
const capabilities = require(main + '/agents/capabilities').getAgentCapabilities(agentId);

function fixture(t, mode = 'standard', emitOutput = false, autoExit = true) {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-offline-')));
    t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
    const cwd = path.join(root, 'work area');
    const outside = path.join(root, 'additional directory');
    const dataDir = path.join(root, 'app data');
    for (const dir of [cwd, outside, dataDir]) fs.mkdirSync(dir);

    const calls = [];
    const registered = new Map();
    const manager = Object.assign(new EventEmitter(), {
        get(sessionId) { return registered.get(sessionId); },
        spawnHeadless(config, start) {
            const rows = fs.readFileSync(path.join(dataDir, 'security-audit.jsonl'), 'utf8').trim().split('\n');
            const entry = JSON.parse(rows.at(-1));
            const child = new EventEmitter();
            child.stdin = new PassThrough();
            child.stderr = new PassThrough();
            child.stdout = new PassThrough();
            child.pid = 0x7fffffff;
            const record = { config, entry, start, child, starts: 0, stops: [] };
            const owned = {
                spawnOwned(argv, options) {
                    record.starts++;
                    record.argv = argv;
                    record.options = options;
                    if (emitOutput) child.stdout.end(JSON.stringify({
                        session: argv[argv.indexOf('--session-id') + 1],
                        model: options.env.MAESTRO_DSH_MODEL || null,
                    }));
                    return child;
                },
                stopOwned(target, reason) { record.stops.push({ target, reason }); },
            };
            record.owned = owned;
            calls.push(record);
            assert.equal(start(owned), child);
            const proc = { sessionId: config.sessionId, cwd: config.cwd, tabId: config.tabId, toolType: config.toolType };
            registered.set(config.sessionId, proc);
            this.emit('spawn', config);
            child.once('close', () => {
                if (registered.get(config.sessionId) === proc) registered.delete(config.sessionId);
            });
            if (autoExit) process.nextTick(() => { child.emit('exit', 0); child.emit('close', 0); });
            return { success: true, pid: child.pid };
        },
    });
    const runtime = runtimeApi.getSecurityRuntime({ dataDir, getProcessManager: () => manager });
    runtime.savePolicy({ workDirs: [cwd, outside], softProtectedDirs: [] });
    policy.setProviderSandboxConsent(dataDir, agentId, {
        enabled: true, allowedModes: ['standard', 'readonly'],
        acknowledgedNoticeVersion: policy.PROVIDER_SANDBOX_NOTICE_VERSION,
        acknowledgedAt: new Date().toISOString(),
    });
    const request = {
        agentId, agent, capabilities, cwd, dataDir, platform: 'win32', permissionMode: mode,
        entryPoint: 'group-chat', additionalDirectories: [outside],
        boundary: { blocked: false, resolvedCwd: cwd },
        protectionContext: { protectionLevel: 'provider_sandbox', providerAgentId: agentId, filesystemBoundary: false },
        maestroSessionId: 'dsh-owner', sessionId: 'offline-session',
        reconfirmation: { confirmed: true, agentId, mode, workDir: cwd, contextKind: 'group-chat',
            maestroSessionId: 'dsh-owner', agentSessionId: null, effectiveModelId: null },
    };
    const prepare = (overrides = {}) => host.prepareDelegatedLaunch({ ...request, ...overrides }, {
        dataDir, getProcessManager: () => manager, dispatchMethod: 'spawn',
    });
    const spec = args => ({ command: 'dsh', toolType: agentId, cwd, args, prompt: 'offline question',
        sessionId: 'offline-session', sendPromptViaStdinRaw: true });
    return { runtime, manager, calls, prepare, request, spec, outside, dataDir };
}

function optionValues(args, option) {
    return args.flatMap((arg, index) => arg === option ? [args[index + 1]] : []);
}

function desktopTabs(t) {
    const f = fixture(t, 'standard', false, false);
    const [a, b] = ['a', 'b'].map(id => ({ id, logs: [{source: 'user', text: 'tab ' + id}] }));
    a.permissionMode = 'readonly';
    b.permissionMode = 'standard';
    const session = {id: 'owner-session', toolType: agentId, cwd: f.request.cwd, permissionMode: 'full', aiTabs: [a, b]};
    fs.writeFileSync(path.join(session.cwd, 'notes.txt'), 'ordinary workspace file');
    f.runtime.updateDependencies({
        getSessionsStore: () => ({get: () => [{id: 'owner', permissionMode: 'full'}, session]}),
        resolvePending: () => true,
    });
    t.after(() => f.calls.forEach(({child}) => child.emit('close', 0)));
    const gateway = t.mock.method(f.runtime.reviewGateway, 'evaluateForApproval');
    let serial = 0;
    async function relay(tab, mode, toolName = 'fs:read', claimedTab = tab.id) {
        const requestId = 'relay-' + ++serial;
        const before = gateway.mock.callCount();
        await f.runtime.securityRelayBridge.handleRelayRequest({
            sessionId: session.id + '-ai-' + tab.id, tabId: claimedTab, requestId,
            toolName, input: {path: path.join(session.cwd, 'notes.txt')}, protectionContext: f.request.protectionContext,
        });
        assert.equal(gateway.mock.callCount(), before + 1);
        const call = gateway.mock.calls.at(-1);
        const ctx = call.arguments[1];
        assert.deepEqual([ctx.permissionMode, ctx.readOnlyMode], [mode, mode === 'readonly']);
        return (await call.result).review;
    }
    function request(tab, mode, nativeId = null) {
        return {...f.request, sessionId: session.id + '-ai-' + tab.id, maestroSessionId: session.id, tabId: tab.id,
            entryPoint: 'desktop', permissionMode: mode, agentSessionId: nativeId,
            reconfirmation: {...f.request.reconfirmation, mode, maestroSessionId: session.id, agentSessionId: nativeId,
                contextKind: nativeId ? 'resume' : 'desktop'}};
    }
    async function start(req) {
        const plan = await f.prepare(req);
        // The executor supplies the relay metadata even when the delayed dispatcher's copy is stale.
        await host.dispatchGuardedAgent(plan.execution, plan, {...f.spec(plan.args), sessionId: req.sessionId,
            permissionMode: 'full', readOnlyMode: false, tabId: 'stale'});
        const call = f.calls.findLast(item => item.config.sessionId === req.sessionId);
        assert.deepEqual([call.entry.permissionMode, call.config.permissionMode, call.config.tabId, call.config.readOnlyMode],
            [req.permissionMode, req.permissionMode, req.tabId, req.permissionMode === 'readonly']);
        assert.deepEqual(optionValues(call.argv, '--permission-mode'), [req.permissionMode === 'readonly' ? 'read-only' : 'workspace-write']);
        assert.deepEqual(optionValues(call.argv, '--approval-policy'), ['never']);
        return call;
    }
    return {...f, a, b, session, request, start, relay};
}

test('two desktop tabs keep the authorized native and relay modes through queued changes and resume', async t => {
    const f = desktopTabs(t);
    const queued = f.request(f.b, 'standard');
    const first = await f.start(f.request(f.a, 'readonly'));
    f.a.permissionMode = 'standard';
    f.b.permissionMode = 'full';
    await f.start(queued);
    assert.equal((await f.relay(f.a, 'readonly', 'fs:write')).decision, 'deny');
    assert.equal((await f.relay(f.b, 'standard', 'fs:write')).decision, 'allow');
    await f.relay(f.b, 'readonly', 'fs:write', f.a.id);
    const full = f.request(f.b, 'full');
    assert.equal(await f.runtime.prepareSecurityLaunch(full), null);
    const resumed = f.request(f.a, 'standard', 'native-session-a');
    await assert.rejects(f.prepare({...resumed, reconfirmation: queued.reconfirmation}), {code: 'PROVIDER_SANDBOX_RECONFIRM_REQUIRED'});
    assert.equal(f.calls.length, 2);
    first.child.emit('close', 0);
    const next = await f.start(resumed);
    assert.ok(next.argv.includes('native-session-a'));
    for (const tab of [f.a, f.b]) {
        const write = await f.relay(tab, 'standard', 'fs:write');
        assert.equal(write.decision, 'allow');
    }
});

test('legacy tab flags and disabled auto-review keep launch consent and review decisions independent', async t => {
    const f = desktopTabs(t);
    delete f.b.permissionMode;
    Object.assign(f.b, {readOnlyMode: false, yoloMode: false});
    await f.relay(f.b, 'standard');
    await f.relay(f.a, 'readonly');
    f.runtime.savePolicy({autoReviewEnabled: false, guardianEnabled: true});
    const req = f.request(f.b, 'standard');
    await f.start(req);
    const review = await f.relay(f.b, 'standard', 'fs:write');
    assert.equal(review.decision, 'allow');
    const policyBefore = f.runtime.getPolicy();
    assert.deepEqual([policyBefore.autoReviewEnabled, policyBefore.guardianEnabled], [false, true]);
    policy.setProviderSandboxConsent(f.dataDir, agentId, {enabled: false});
    await assert.rejects(f.prepare(req), {code: 'PROVIDER_SANDBOX_CONSENT_REQUIRED'});
    assert.equal(f.calls.length, 1);
});

function resumed(f, owner, nativeId, cwd, model = null) {
    const instance = { maestroSessionId: owner, agentSessionId: nativeId, effectiveModelId: model };
    return { ...f.request, maestroSessionId: owner, agentSessionId: nativeId, sessionId: 'process-' + owner,
        cwd, boundary: { blocked: false, resolvedCwd: cwd }, overrides: { sessionCustomModel: model },
        reconfirmation: { ...f.request.reconfirmation, ...instance, workDir: cwd } };
}

async function dispatch(f, request, plan) {
    return host.dispatchGuardedAgent(plan.execution, plan, {
        ...f.spec(plan.args), cwd: request.cwd, sessionId: request.sessionId,
    });
}

for (const shared of [false, true]) {
    test('two DSH sessions keep approvals, resume IDs, model and output separate / shared cwd ' + shared, async t => {
        const f = fixture(t, 'standard', true);
        const a = resumed(f, 'default-owner', 'resume-a', f.request.cwd);
        const b = resumed(f, 'custom-owner', 'resume-b', shared ? a.cwd : f.outside, 'openai/fixture-gpt');
        for (const [owner, other] of [[a, b], [b, a]]) {
            await assert.rejects(f.prepare({ ...owner, reconfirmation: other.reconfirmation }), { code: 'PROVIDER_SANDBOX_RECONFIRM_REQUIRED' });
            for (const field of ['maestroSessionId', 'agentSessionId', 'effectiveModelId']) {
                const partial = { ...owner.reconfirmation };
                delete partial[field];
                await assert.rejects(f.prepare({ ...owner, reconfirmation: partial }), { code: 'PROVIDER_SANDBOX_RECONFIRM_REQUIRED' });
                partial[field] = other.reconfirmation[field];
                await assert.rejects(f.prepare({ ...owner, reconfirmation: partial }), { code: 'PROVIDER_SANDBOX_RECONFIRM_REQUIRED' });
            }
        }
        if (shared) {
            const executionA = await f.runtime.prepareSecurityLaunch(a);
            await assert.rejects(f.runtime.resolveAgentLaunchPolicy(b, { ...host, guards: executionA.guards }), /不匹配/);
            const bound = await f.prepare(a);
            await assert.rejects(dispatch(f, b, bound));
        }
        assert.equal(f.calls.length, 0);
        assert.equal((await f.runtime.auditLog.readAuditEntries()).length, 0);
        const plans = await Promise.all([f.prepare(a), f.prepare(b)]);
        await Promise.all([dispatch(f, a, plans[0]), dispatch(f, b, plans[1])]);
        assert.equal(f.calls.length, 2);
        for (const req of [a,b]) {
            const record = f.calls.find(c => c.config.sessionId === req.sessionId);
            const model = req.reconfirmation.effectiveModelId;
            assert.deepEqual(JSON.parse(record.child.stdout.read().toString()), {session:req.agentSessionId, model});
            assert.equal(record.options.cwd, req.cwd);
            assert.deepEqual(optionValues(record.argv, '--session-id'), [req.agentSessionId]);
            assert.equal(record.options.env.MAESTRO_DSH_MODEL || null, model);
            assert.deepEqual(optionValues(record.argv, '--permission-mode'), ['workspace-write']);
            assert.deepEqual(optionValues(record.argv, '--approval-policy'), ['never']);
        }
        const rows = await f.runtime.auditLog.readAuditEntries();
        assert.equal(rows.length, 2);
        for (const req of [a,b]) {
            const row = rows.find(r => r.maestroSessionId === req.maestroSessionId);
            assert.deepEqual([row.agentSessionId, row.effectiveModelId, row.cwd, row.filesystemBoundary],
                [req.agentSessionId, req.reconfirmation.effectiveModelId, req.cwd, false]);
        }
    });
}

test('DSH resume rechecks the new physical workspace and writable roots', async t => {
    const f = fixture(t);
    const first = resumed(f, 'moving-owner', 'same-conversation', f.request.cwd);
    const fresh = resumed(f, first.maestroSessionId, null, first.cwd);
    await dispatch(f, fresh, await f.prepare(fresh));
    assert.deepEqual(optionValues(f.calls[0].argv, '--session-id'), []);
    await dispatch(f, first, await f.prepare(first));
    const nested = path.join(first.cwd, 'DSH GPT');
    const secondRoot = path.join(f.outside, 'another DSH GPT');
    const soft = path.join(first.cwd, 'protected');
    const unlisted = path.join(path.dirname(first.cwd), 'unlisted');
    for (const dir of [nested, secondRoot, soft, unlisted]) fs.mkdirSync(dir);
    f.runtime.savePolicy({ softProtectedDirs: [soft] });
    for (const cwd of [nested, secondRoot]) {
        const next = resumed(f, first.maestroSessionId, first.agentSessionId, cwd);
        const count = f.calls.length;
        await assert.rejects(f.prepare({ ...next, reconfirmation:first.reconfirmation }), { code:'PROVIDER_SANDBOX_RECONFIRM_REQUIRED' });
        assert.equal(f.calls.length, count);
        const plan = await f.prepare(next);
        await dispatch(f, next, plan);
        const record = f.calls.at(-1);
        assert.equal(record.entry.cwd, cwd);
        assert.equal(record.options.cwd, cwd);
        assert.deepEqual(optionValues(record.argv, '--session-id'), [first.agentSessionId]);
        assert.ok(!record.argv.includes('--add-dir'));
    }
    const plan = await f.prepare(resumed(f, first.maestroSessionId, first.agentSessionId, unlisted));
    assert.equal(plan.cwd, unlisted);
    assert.ok(!plan.args.includes('--add-dir'));
    // An implicit native cwd is a write grant even without --add-dir.
    for (const cwd of [soft, f.dataDir]) {
        await assert.rejects(f.prepare(resumed(f, first.maestroSessionId, first.agentSessionId, cwd)),
            {code:'LAUNCH_SCOPE_UNSAFE_CWD'});
    }
    assert.equal(f.calls.length, 4);
    assert.equal((await f.runtime.auditLog.readAuditEntries()).length, 4);
});

test('DSH model precedence and raw model options are checked on the final native spec', async t => {
    const f = fixture(t, 'readonly');
    for (const [overrides, model] of [
        [{}, null], [{agentConfigValues:{model:'provider-choice'}}, 'provider-choice'],
        [{agentConfigValues:{model:'provider-choice'},sessionCustomModel:'session-choice'}, 'session-choice'],
        [{agentConfigValues:{model:'provider-choice'},sessionCustomModel:'session-choice',
            roomModelSettings:{customModel:'openai/room-choice'}}, 'openai/room-choice'],
    ]) {
        const request = {...f.request, overrides, reconfirmation:{...f.request.reconfirmation,effectiveModelId:model}};
        const plan = await f.prepare(request);
        await dispatch(f, request, plan);
        const {argv,options} = f.calls.at(-1);
        assert.equal(options.env.MAESTRO_DSH_MODEL || null, model);
        assert.equal(argv.includes('--patch'), Boolean(model));
        assert.deepEqual(optionValues(argv,'--permission-mode'), ['read-only']);
        assert.deepEqual(optionValues(argv,'--approval-policy'), ['never']);
    }
    for (const custom of ['--model manually-set','--model=manually-set']) {
        await assert.rejects(f.prepare({overrides:{sessionCustomArgs:custom}}));
    }
    assert.equal(f.calls.length,4);
});


for (const [mode, nativeMode] of [['standard', 'workspace-write'], ['readonly', 'read-only']]) {
    test('DSH ' + mode + ' dispatch uses the accepted mode and a completed disk audit', async t => {
        const f = fixture(t, mode);
        const plan = await f.prepare({ capabilities: { ...capabilities, supportsNoTools: true } });
        assert.deepEqual(optionValues(plan.args, '--permission-mode'), [nativeMode]);
        assert.deepEqual(optionValues(plan.args, '--approval-policy'), ['never']);
        assert.ok(!plan.args.some(arg => arg === '--add-dir' || arg.startsWith('--add-dir=')));
        assert.ok(!plan.args.includes(f.outside));
        assert.equal(plan.cwd, f.request.cwd);
        assert.equal(plan.capabilities.supportsNoTools, false);

        const input = f.spec(plan.args);
        input.customEnvVars = { DSH_HOME: f.outside, ELECTRON_RUN_AS_NODE: '0', MAESTRO_DSH_FIXTURE_UNREVIEWED: 'sentinel' };
        input.env = input.customEnvVars;
        const result = await host.dispatchGuardedAgent(plan.execution, plan, input);
        assert.equal(result.success, true);
        assert.equal(f.calls.length, 1);
        const { entry, config, argv, options } = f.calls[0];
        assert.deepEqual(argv, ['--expose-internals', vendor.cli, ...plan.args, '-']);
        assert.equal(config.command, vendor.command);
        assert.equal(config.prompt, input.prompt);
        assert.equal(config.sendPromptViaStdinRaw, true);
        assert.equal(options.shell, false);
        assert.equal(options.windowsHide, true);
        assert.equal(options.cwd, f.request.cwd);
        assert.equal(options.env.ELECTRON_RUN_AS_NODE, '1');
        assert.notEqual(options.env.DSH_HOME, f.outside);
        assert.notEqual(options.env.MAESTRO_DSH_FIXTURE_UNREVIEWED, 'sentinel');
        assert.deepEqual(options.stdio, ['pipe', 'pipe', 'pipe']);
        assert.equal(entry.protectionLevel, 'provider_sandbox');
        assert.equal(entry.filesystemBoundary, false);
        assert.equal(entry.permissionMode, mode);
        assert.equal(entry.providerAgentId, agentId);
        assert.equal(entry.coverageScope.unverifiedLocalChildAndMcpBypassPossible, true);
        await assert.rejects(plan.execution.spawn(f.spec(plan.args)));
        assert.equal(f.calls.length, 1);
    });
}

test('DSH raw child spec pins the installed Electron executable, CLI and node mode', async t => {
    const f = fixture(t);
    const plan = await f.prepare();
    const raw = { command: vendor.shim, cwd: f.request.cwd, args: [...plan.args, '-'] };
    const spec = await plan.execution.wrapSpawnSpec(raw);
    assert.equal(spec.command, vendor.command);
    assert.deepEqual(spec.args.slice(0, 2), ['--expose-internals', vendor.cli]);
    assert.equal(spec.env.ELECTRON_RUN_AS_NODE, '1');
    assert.equal(spec.shell, false);
    assert.equal(spec.args.at(-1), '-');
    await assert.rejects(plan.execution.wrapSpawnSpec(raw));
    assert.equal((await f.runtime.auditLog.readAuditEntries()).length, 1);
});

test('DSH callback cannot start the child twice or after registration returns', async t => {
    const f = fixture(t);
    const plan = await f.prepare();
    const register = f.manager.spawnHeadless.bind(f.manager);
    t.mock.method(f.manager, 'spawnHeadless', (config, start) => register(config, owned => {
        const child = start(owned);
        assert.throws(() => start(owned));
        return child;
    }));
    await plan.execution.spawn(f.spec(plan.args));
    const [record] = f.calls;
    assert.throws(() => record.start(record.owned));
    assert.equal(record.starts, 1);
    assert.equal((await f.runtime.auditLog.readAuditEntries()).length, 1);
});

for (const failure of ['throw', 'return']) {
    test('DSH stops the child on failed registration / ' + failure, async t => {
        const f = fixture(t);
        const plan = await f.prepare();
        const register = f.manager.spawnHeadless.bind(f.manager);
        t.mock.method(f.manager, 'spawnHeadless', (config, start) => {
            register(config, start);
            if (failure === 'throw') throw new Error('synthetic registration failure');
            return { success: false };
        });
        await assert.rejects(plan.execution.spawn(f.spec(plan.args)));
        const [record] = f.calls;
        assert.equal(record.starts, 1);
        assert.deepEqual(record.stops.map(stop => stop.target), [record.child]);
        assert.throws(() => record.start(record.owned));
    });
}

test('DSH an unused start callback cannot be retained by a manager that returned success', async t => {
    const f = fixture(t);
    const plan = await f.prepare();
    let retained;
    t.mock.method(f.manager, 'spawnHeadless', (_config, start) => {
        retained = start;
        return { success: true };
    });
    await assert.rejects(plan.execution.spawn(f.spec(plan.args)));
    let starts = 0;
    assert.throws(() => retained({ spawnOwned: () => { starts++; }, stopOwned() {} }));
    assert.equal(starts, 0);
});

test('DSH custom permission, profile and directory flags cannot override readonly', async t => {
    const f = fixture(t, 'readonly');
    const plan = await f.prepare({ overrides: { sessionCustomArgs:
        '--permission-mode danger-full-access --approval-policy on-request --add-dir "outside dir" --patch unsafe.yml --dangerously-bypass-approvals-and-sandbox' } });
    assert.deepEqual(optionValues(plan.args, '--permission-mode'), ['read-only']);
    assert.deepEqual(optionValues(plan.args, '--approval-policy'), ['never']);
    for (const token of ['danger-full-access', 'on-request', '--add-dir', 'outside dir', 'unsafe.yml',
        '--dangerously-bypass-approvals-and-sandbox']) assert.ok(!plan.args.includes(token), token);
});

test('DSH model selection and resumed readonly sessions preserve native headless permissions', async t => {
    const f = fixture(t, 'readonly');
    const plan = await f.prepare({ agentSessionId: 'fixture-session',
        reconfirmation:{...f.request.reconfirmation,agentSessionId:'fixture-session',effectiveModelId:'fixture-model'}, overrides: {
        sessionCustomModel: 'fixture-model', sessionCustomEffort: 'low',
    } });
    const spec = await plan.execution.wrapSpawnSpec({ command: vendor.shim, cwd: f.request.cwd,
        args: [...plan.args, '-'] });
    assert.deepEqual(optionValues(spec.args, '--session-id'), ['fixture-session']);
    assert.deepEqual(optionValues(spec.args, '--permission-mode'), ['read-only']);
    assert.deepEqual(optionValues(spec.args, '--approval-policy'), ['never']);
    assert.equal(spec.env.MAESTRO_DSH_MODEL, 'fixture-model');
    assert.equal(spec.env.MAESTRO_DSH_EFFORT, 'low');
    const patches = optionValues(spec.args, '--patch');
    assert.equal(patches.length, 1);
    assert.equal(path.dirname(path.dirname(patches[0])), fs.realpathSync.native(os.tmpdir()));
    const contents = fs.readFileSync(patches[0], 'utf8');
    for (const key of ['sessionId', 'permissionMode', 'approvalPolicy']) {
        assert.ok(contents.includes(key + ': !!js ctx.headlessStartup.' + key));
    }
    const helper = path.join(path.dirname(patches[0]), 'run.mjs');
    assert.deepEqual(fs.readFileSync(helper), fs.readFileSync(path.join(main, 'agents/deepseek-harness/run.mjs')));
});

test('DSH full, strict host isolation, wrong vendor and missing confirmation have no executor', async t => {
    const f = fixture(t);
    const ctx = f.request.protectionContext;
    for (const change of [{ permissionMode: 'full' }, { requireHostIsolation: true }, { filesystemBoundary: true },
        { protectionContext: { ...ctx, protectionLevel: 'host_isolated' } },
        { protectionContext: { ...ctx, filesystemBoundary: true } },
        { protectionContext: { ...ctx, providerAgentId: 'codex' } }, { reconfirmation: undefined }]) {
        assert.equal(await f.runtime.prepareSecurityLaunch({ ...f.request, ...change }), null);
    }
    assert.equal(f.calls.length, 0);
});

test('run.mjs selects native defaults and custom providers in an isolated offline SDK', t => {
    const {spawnSync} = require('node:child_process');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-sdk-'));
    t.after(() => fs.rmSync(root, {recursive:true, force:true}));
    const sdk = path.join(root, 'node_modules/@deepseek-ai/dsh-headless');
    fs.mkdirSync(sdk, {recursive:true});
    fs.writeFileSync(path.join(sdk,'index.js'),
        'exports.Config = {}; exports.inject = []; exports.apply = (ctx,cfg) => ctx.done(ctx.selection.currentSelection(),cfg);');
    const worker = path.join(root, 'exercise.mjs');
    const helper = require('node:url').pathToFileURL(path.join(main, 'agents/deepseek-harness/run.mjs')).href;
    fs.writeFileSync(worker, `
        import assert from 'node:assert/strict';
        import { apply } from ${JSON.stringify(helper)};
        const defaults = {provider:'vendor', model:'default', reasoningEffort:'low'};
        const config = {permissionMode:'read-only',approvalPolicy:'never'};
        let route;
        const result = await new Promise((done,fail) => {
            const ctx = {
                get(key) {
                    if (key === 'agentDefaultModel') return {currentSelection:() => ({...defaults})};
                    if (key === 'appExit') return fail;
                },
                llm:{async resolveModelInfo(provider,model) {
                    route = [provider,model];
                    return {reasoning:{efforts:[{id:'low'}]}};
                }},
                isolate(key) {
                    assert.equal(key,'agentDefaultModel');
                    return {
                        provide(k,value) { assert.equal(k,key); this.selection=value; },
                        done(selection,cfg) {
                            assert.equal(cfg,config);
                            done({route,selection,defaults:ctx.get(key).currentSelection()});
                        },
                    };
                },
            };
            apply(ctx,config);
        });
        console.log(JSON.stringify(result));
    `);
    for (const [pick,provider,model] of [['','vendor','default'],['custom','vendor','custom'],['openai/fixture-gpt','openai','fixture-gpt']]) {
        const res = spawnSync(process.execPath,[worker],{cwd:root,env:{SystemRoot:process.env.SystemRoot,
            MAESTRO_DSH_MODEL:pick},encoding:'utf8',windowsHide:true,timeout:10000});
        assert.equal(res.status,0,res.stderr || res.stdout);
        const out = JSON.parse(res.stdout);
        assert.deepEqual(out.route,[provider,model]);
        assert.deepEqual(out.selection,{provider,model,reasoningEffort:'low'});
        assert.deepEqual(out.defaults,{provider:'vendor',model:'default',reasoningEffort:'low'});
    }
});

test('DSH conflicting final argv, cwd and invalid command stop before audit or dispatch', async t => {
    const f = fixture(t);
    for (const change of [{ command: path.join(f.outside, 'dsh.exe') }, { cwd: f.outside },
        { extra: ['--permission-mode', 'danger-full-access'] }]) {
        const plan = await f.prepare();
        const spec = { ...f.spec([...plan.args, ...(change.extra || [])]), ...change };
        await assert.rejects(plan.execution.spawn(spec));
    }
    assert.equal((await f.runtime.auditLog.readAuditEntries()).length, 0);
    assert.equal(f.calls.length, 0);
});

test('DSH dispatch checks consent again and refuses when the audit append fails', async t => {
    const f = fixture(t);
    const first = await f.prepare();
    const second = await f.prepare();
    const append = t.mock.method(f.runtime.auditLog, 'appendAuditEntry', async () => ({ ok: false }));
    await assert.rejects(first.execution.spawn(f.spec(first.args)));
    assert.equal(append.mock.callCount(), 1);
    append.mock.restore();
    policy.setProviderSandboxConsent(f.dataDir, agentId, { enabled: false });
    await assert.rejects(second.execution.spawn(f.spec(second.args)));
    assert.equal((await f.runtime.auditLog.readAuditEntries()).length, 0);
    assert.equal(f.calls.length, 0);
});

test('production DSH requires per-mode consent and rejects caller-supplied acceptance', async t => {
    const f = fixture(t);
    const production = require('../../runtime').getSecurityRuntime({ dataDir: f.dataDir });
    assert.equal(policy.PROVIDER_SANDBOX_ACCEPTANCE[agentId].accepted, true);
    const acceptance = { [agentId]: { accepted: true, acceptedModes: ['standard', 'readonly', 'full'] } };
    policy.setProviderSandboxConsent(f.dataDir, agentId, { enabled: false });
    for (const permissionMode of ['standard', 'readonly', 'full']) {
        const request = { ...f.request, permissionMode, acceptanceTable: acceptance,
            reconfirmation: { ...f.request.reconfirmation, mode: permissionMode } };
        assert.equal(await production.prepareSecurityLaunch(request), null);
        const plan = await production.resolveAgentLaunchPolicy(request, { ...host, acceptanceTable: acceptance });
        assert.equal(plan.code, permissionMode === 'full' ? 'PROVIDER_SANDBOX_MODE_UNAVAILABLE' : 'PROVIDER_SANDBOX_CONSENT_REQUIRED');
        assert.equal(plan.blocked, true);
    }
    assert.equal(f.calls.length, 0);
});

