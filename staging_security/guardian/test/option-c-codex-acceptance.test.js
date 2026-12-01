'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const main = path.resolve(__dirname, '../../../work/dist/main');
const policy = require(main + '/security/policy');
const api = require(main + '/security/runtime');
const host = require(main + '/utils/agent-args');
const agent = require(main + '/agents/definitions').getAgentDefinition('codex');
const capabilities = require(main + '/agents/capabilities').getAgentCapabilities('codex');
const { buildMcpInjection } = require(main + '/../shared/plugins/mcp-agent-config');

test('default-profile readiness uses only the vendor RPC and removes its temporary cwd', async () => {
    const { EventEmitter } = require('node:events');
    const { PassThrough } = require('node:stream');
    const methods = [];
    let probeDir;
    const options = {
        useDefaultProfile: true, registeredCore: false, platform: 'win32',
        executable: path.resolve('fixture.exe'),
        spawnProcess(_exe, args, spec) {
            assert.deepEqual(args, ['app-server','--listen','stdio://']);
            assert.equal(spec.env, undefined);
            assert.equal(spec.shell, false);
            probeDir = spec.cwd;
            const child = new EventEmitter();
            child.stdin = new PassThrough();
            child.stdout = new PassThrough();
            child.kill = () => setImmediate(() => child.emit('close', 0));
            child.stdin.on('data', bytes => {
                const message = JSON.parse(bytes);
                methods.push(message.method);
                if (!message.id) return;
                // The RPC returns the CLI's profile path, which the host need never open.
                const result = message.id === 1 ? {codexHome:path.join(probeDir,'absent-profile')} : {status:'ready'};
                setImmediate(() => child.stdout.write(JSON.stringify({id:message.id,result}) + '\n'));
            });
            return child;
        },
    };
    const actual = await api.createCodexSandboxProbe(options).check();
    assert.deepEqual([actual.source,actual.status], ['live','ready']);
    assert.deepEqual(methods, ['initialize','initialized','windowsSandbox/readiness']);
    assert.equal(fs.existsSync(probeDir), false);
    const blocked = await api.createCodexSandboxProbe({...options,registeredCore:true}).check();
    assert.equal(blocked.detail, 'registeredCoreMayRefresh');
    assert.equal(methods.length, 3);
});

function fixture(t, mode = 'standard', readiness = {status:'ready', source:'live'}) {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'codex-offline-')));
    t.after(() => fs.rmSync(root, {recursive:true, force:true, maxRetries:3}));
    const cwd = path.join(root, 'workspace'), extra = path.join(root, 'extra space'), dataDir = path.join(root,'audit');
    for (const dir of [cwd, extra, dataDir]) fs.mkdirSync(dir);
    const calls = [];
    const getProcessManager = () => ({async spawn(spec) {
        const [entry] = await runtime.auditLog.readAuditEntries();
        assert.equal(entry.toolName, 'codex:launch');
        assert.equal(entry.filesystemBoundary, false);
        assert.equal(entry.protectionLevel, 'provider_sandbox');
        assert.equal(entry.providerAgentId, 'codex');
        assert.equal(entry.coverageScope.unverifiedLocalChildAndMcpBypassPossible, true);
        calls.push({spec,entry});
        return {success:true};
    }});
    const runtime = api.getSecurityRuntime({dataDir, getProcessManager,codexSandboxProbe:{check:async()=>readiness}});
    runtime.savePolicy({workDirs:[cwd,extra],softProtectedDirs:[]});
    policy.setProviderSandboxConsent(dataDir,'codex',{enabled:true,allowedModes:['standard','readonly'],
        acknowledgedNoticeVersion:policy.PROVIDER_SANDBOX_NOTICE_VERSION,acknowledgedAt:new Date().toISOString()});
    const request = {agent, capabilities, permissionMode:mode, cwd, dataDir, entryPoint:'desktop',
        agentId:'codex', additionalDirectories:[extra], boundary:{resolvedCwd:cwd,blocked:false},
        protectionContext:{providerAgentId:'codex',protectionLevel:'provider_sandbox',filesystemBoundary:false},
        maestroSessionId:'codex-owner', sessionId:'desktop-process',
        reconfirmation:{confirmed:true,agentId:'codex',mode,workDir:cwd,contextKind:'desktop',
            maestroSessionId:'codex-owner',agentSessionId:null,effectiveModelId:null}};
    async function desktop(overrides = {}) {
        const execution = await runtime.prepareSecurityLaunch(request);
        const plan = await runtime.resolveAgentLaunchPolicy({...request,...overrides},{...host,guards:execution.guards});
        return {execution,plan};
    }
    const delegate = (overrides = {}) => host.prepareDelegatedLaunch({...request, entryPoint:'group-chat',
        reconfirmation:{...request.reconfirmation,contextKind:'group-chat'},...overrides},
        {dataDir,getProcessManager,dispatchMethod:'spawn'});
    const spec = args => ({cwd,command:'codex',toolType:'codex',sessionId:'desktop-process',args});
    return {cwd,extra,request,runtime,calls,desktop,delegate,spec};
}

for (const mode of ['standard','readonly']) {
    test('interactive ' + mode + ' and host MCP injection are audited before dispatch',async t=>{
        const f = fixture(t,mode);
        const {execution,plan} = await f.desktop();
        assert.equal(plan.blocked,false,plan.reason);
        assert.ok(!plan.args.includes('--skip-git-repo-check'));
        assert.ok(plan.args.includes(mode === 'standard' ? '--approve-for-me' : '--sandbox'));
        const plugin = buildMcpInjection({strategy:'codex-config-override'},{command:'node',args:['bridge.js']}).globalArgs;
        assert.throws(()=>execution.bindPluginArgs(['-c','bogus=true']));
        execution.bindPluginArgs(plugin);
        await host.dispatchGuardedAgent(execution,plan,f.spec([...plugin,...plan.args]));
        assert.equal(f.calls[0].entry.coverageScope.localPluginMcpInjected,true);
        await assert.rejects(execution.spawn(f.spec(plan.args)));
    });
    test('delegated batch ' + mode + ' and resume argv',async t=>{
        const f = fixture(t,mode);
        const plan = await f.delegate({agentSessionId:'offline-session',
            reconfirmation:{...f.request.reconfirmation,contextKind:'group-chat',agentSessionId:'offline-session'},overrides:{
            sessionCustomArgs:'--dangerously-bypass-approvals-and-sandbox --ask-for-approval never'}});
        const a = plan.args;
        for (const flag of ['exec','--json','--skip-git-repo-check','resume']) assert.ok(a.includes(flag),flag);
        for (const flag of ['--dangerously-bypass-approvals-and-sandbox','--ask-for-approval']) assert.ok(!a.includes(flag));
        if (mode === 'standard') {
            assert.ok(a.includes('--approve-for-me'));
            assert.equal(a[a.indexOf('--add-dir')+1],f.extra);
            assert.ok(a.indexOf('--add-dir') < a.indexOf('resume'));
        } else {
            assert.equal(a[a.indexOf('-s')+1],'read-only');
            assert.ok(a.includes('approval_policy="never"'));
            assert.ok(!a.includes('--add-dir'));
        }
        await host.dispatchGuardedAgent(plan.execution,plan,f.spec(a));
        assert.equal(f.calls.length,1);
    });
}
test('untrusted readiness blocks readonly and warns for standard',async t=>{
    const r = fixture(t,'readonly',{source:'isolated',status:'ready'});
    assert.equal((await r.desktop()).plan.blocked,true);
    await assert.rejects(r.delegate(),/只读/);
    const s = fixture(t,'standard',{source:'live',status:'notConfigured'});
    const {plan} = await s.desktop();
    assert.ok(plan.warnings.some(w=>w.includes('尚未确认就绪')));
    assert.ok(plan.args.includes('--approve-for-me'));
});
test('unbound vendor, strict protection, full and missing production confirmation refuse before dispatch',async t=>{
    const f = fixture(t);
    for (const agentId of ['claude-code','deepseek-harness','antigravity'])
        assert.equal(await f.runtime.prepareSecurityLaunch({...f.request,agentId}),null);
    for (const change of [{permissionMode:'full'},{filesystemBoundary:true},{requireHostIsolation:true}])
        assert.equal(await f.runtime.prepareSecurityLaunch({...f.request,...change}),null);
    const prod = require('../../runtime').getSecurityRuntime({dataDir:f.request.dataDir});
    for (const reconfirmation of [undefined, {...f.request.reconfirmation,contextKind:'resume'}]) {
        assert.equal(await prod.prepareSecurityLaunch({...f.request,reconfirmation}),null);
    }
    policy.setProviderSandboxConsent(f.request.dataDir,'codex',{enabled:false});
    assert.equal(await prod.prepareSecurityLaunch(f.request),null);
    assert.equal(f.calls.length,0);
});
test('Codex final model selectors must match the confirmed instance', async t => {
    const f = fixture(t);
    for (const arg of ['-m other', '--model=other', '-mother', '-c model="other"']) {
        const {plan} = await f.desktop({overrides:{sessionCustomArgs:arg}});
        assert.equal(plan.blocked,true);
    }
    assert.equal(f.calls.length,0);
    const modelId = 'fixture-model';
    Object.assign(f.request, {modelId, reconfirmation:{...f.request.reconfirmation,effectiveModelId:modelId}});
    const {plan,execution} = await f.desktop();
    assert.equal(plan.blocked,false,plan.reason);
    assert.equal(plan.args[plan.args.indexOf('-m') + 1],modelId);
    await host.dispatchGuardedAgent(execution,plan,f.spec(plan.args));
    assert.equal(f.calls[0].entry.effectiveModelId,modelId);
});

test('failed audit or changed final argv never dispatch',async t=>{
    const f = fixture(t);
    const p = await f.delegate();
    await assert.rejects(p.execution.spawn(f.spec([...p.args,'--full-auto'])));
    const q = await f.delegate();
    t.mock.method(f.runtime.auditLog,'appendAuditEntry',async()=>({ok:false}));
    await assert.rejects(q.execution.spawn(f.spec(q.args)),/审计/);
    assert.equal(f.calls.length,0);
});
