'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const vm = require('node:vm');
const {EventEmitter,once} = require('node:events');
const {PassThrough} = require('node:stream');
const {loadHarness,createFixture,createPlaceholder,assertAudit,targetEvidence} =
    require('../../../scripts/verify-option-c-antigravity-live.cjs');
const main = path.resolve(__dirname,'../../../work/dist/main');
let rawDispatch;
// Exercise the hypothetical accepted candidate in the isolated work mirror.
const contract = require(main+'/security/policy/protection-level');
const candidate = {...contract.PROVIDER_SANDBOX_ACCEPTANCE, antigravity:{accepted:true,acceptedModes:['standard']}};
const candidateContract = {...contract, ...contract.consentRulesFor(candidate), PROVIDER_SANDBOX_ACCEPTANCE:candidate};
const originalLoad = Module._load;
let api;
try {
    Module._load = function(id,parent,...rest) {
        if (id === 'node:child_process' && path.basename(parent?.filename || '') === 'provider-sandbox-executor.js') {
            const childProcess = originalLoad.call(this,id,parent,...rest);
            return { ...childProcess, spawn: (...args) => rawDispatch(...args) };
        }
        if (id === './protection-level' && path.dirname(parent.filename) === path.join(main,'security/policy')) return candidateContract;
        return originalLoad.call(this,id,parent,...rest);
    };
    api = loadHarness((...args) => rawDispatch(...args));
} finally { Module._load = originalLoad; }
const policy = require(main + '/security/policy');
const gate = require(main + '/security/local-managed-launch');
const security = {...api,...gate,policy};
const provider = 'antigravity';

function childStub() {
    return Object.assign(new EventEmitter(),{pid:0,stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
}

function fixture(t) {
    const tmp = fs.realpathSync.native(os.tmpdir());
    const root = fs.mkdtempSync(path.join(tmp,'agy-test-'));
    const previous = process.env.LOCALAPPDATA;
    const exe = createPlaceholder(root);
    const calls = [], stops = [];
    const manager = {spawnHeadless(config,start) {
        const child = childStub();
        const owned = {spawnOwned(args,options) {
            assertAudit(f.dataDir,calls.length+1);
            calls.push({command:config.command,args,options,child,start,owned});
            return child;
        }, stopOwned(target,reason) { stops.push({target,reason}); target.emit('close',1); }};
        assert.equal(start(owned),child);
        return {success:true,pid:child.pid};
    }};
    const f = createFixture(root,api,() => manager);
    rawDispatch = (command,args,options) => {
        assertAudit(f.dataDir,calls.length+1);
        const child = childStub();
        calls.push({command,args,options,child});
        setImmediate(() => {
            child.stdout.end(JSON.stringify({event:'result',result:{conversation_id:'fixture-session',response:'ok'}})+'\n');
            child.emit('close',0);
        });
        return child;
    };
    t.after(() => {
        for (const call of calls) call.child.emit('close',0);
        if (previous === undefined) delete process.env.LOCALAPPDATA;
        else process.env.LOCALAPPDATA = previous;
        assert.equal(path.dirname(fs.realpathSync.native(root)),tmp);
        fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
    });
    const request = (entry, changes = {}) => {
        const req = f.request(entry, changes);
        return {...req, sessionId:'offline', maestroSessionId:'fixture', reconfirmation:{...req.reconfirmation,
            maestroSessionId:'fixture', agentSessionId:req.agentSessionId ?? null, effectiveModelId:null}};
    };
    const spec = plan => ({command:'agy',toolType:provider,cwd:f.cwd,sessionId:'offline',args:plan.args,prompt:'hello',promptArgs:f.agent.promptArgs});
    const delegate = (req,method='spawn') => f.host.prepareDelegatedLaunch(req,{dataDir:f.dataDir,getProcessManager:()=>manager,dispatchMethod:method});
    return {...f,exe,manager,calls,stops,spec,delegate,request};
}

function checkCall(f, args) {
    const call = f.calls.at(-1);
    assert.equal(call.command,f.exe);
    assert.equal(call.options.shell,false);
    assert.equal(call.options.windowsHide,true);
    assert.equal(call.options.cwd,f.cwd);
    assert.deepEqual(call.args,args);
    for (const [key,value] of [['--mode','auto'],['--output-format','stream-json'],['--print-timeout','30m']]) {
        assert.deepEqual(call.args.flatMap((a,i)=>a===key?[call.args[i+1]]:[]),[value]);
    }
    for (const flag of ['--sandbox','--disable-slash-commands']) assert.equal(call.args.filter(a=>a===flag).length,1);
}

for (const entry of ['group-chat','cross-agent']) {
    test(entry+' uses a single audited PM registration and resumes the selected conversation',async t=>{
        const f=fixture(t);
        const plan=await f.delegate(f.request(entry,{agentSessionId:'fixture-session',groupWorkspaceDir:f.outside}));
        assert.equal(plan.execution.spawn,undefined);
        assert.equal(plan.perToolApproval,false);
        assert.equal(plan.capabilities.supportsNoTools,false);
        assert.ok(!plan.args.includes('--add-dir'));
        assert.deepEqual(plan.args.slice(plan.args.indexOf('--conversation'),plan.args.indexOf('--conversation')+2),['--conversation','fixture-session']);
        const spec=f.spec(plan);
        const group=hostModule(main+'/group-chat/spawnGroupChatAgent.js',{
            'agent-args':f.host,platformDetection:{isWindows:()=>true},
            'group-chat-config':{getWindowsSpawnConfig:()=>({runInShell:true})},
            'group-chat-turn-metrics':{beginGroupChatTurn(){}},
            resolveClaudeSpawnMode:{resolveClaudeSpawnMode:()=>({mode:'api'})}});
        await group.spawnGroupChatAgent({agent:plan.agent,agentId:provider,args:plan.args,cwd:f.cwd,prompt:'hello',
            sessionId:'offline',processManager:{spawn:owned=>f.host.dispatchGuardedAgent(plan.execution,plan,owned)}});
        checkCall(f,[...plan.args,'--input-format','stream-json']);
        assert.equal(f.calls[0].options.stdio[0],'pipe');
        assert.throws(()=>f.calls[0].start(f.calls[0].owned));
        await assert.rejects(f.host.dispatchGuardedAgent(plan.execution,plan,spec));
        assert.equal(f.calls.length,1);
    });
}

test('only an explicit checked writable directory reaches --add-dir',async t=>{
    const f=fixture(t);
    f.runtime.savePolicy({workDirs:[f.cwd,f.outside]});
    for (const write of [false,true]) {
        const plan=await f.delegate(f.request('group-chat',{additionalDirectories:[{path:f.outside,read:true,write}]}));
        assert.deepEqual(plan.args.flatMap((a,i)=>a==='--add-dir'?[plan.args[i+1]]:[]),write?[f.outside]:[]);
        await f.host.dispatchGuardedAgent(plan.execution,plan,f.spec(plan));
    }
});

test('readonly, full, interactive, strict filesystem and conflicting args never dispatch',async t=>{
    const f=fixture(t);
    for (const change of [{permissionMode:'readonly'},{permissionMode:'full'},{prompt:''},{filesystemBoundary:true}]) {
        assert.equal(await f.runtime.prepareSecurityLaunch(f.request('desktop',change)),null);
    }
    for (const custom of ['--dangerously-skip-permissions','-mode=other','--sandbox=false','--settings profile']) {
        await assert.rejects(f.delegate(f.request('group-chat',{overrides:{sessionCustomArgs:custom}})));
    }
    const execution=await f.runtime.prepareSecurityLaunch(f.request('desktop'));
    await assert.rejects(execution.spawnHeadless({cwd:f.cwd},[]));
    assert.equal(f.calls.length,0);
});

test('registration failure immediately reclaims the child and disables its callback',async t=>{
    const f=fixture(t);
    const register=f.manager.spawnHeadless;
    f.manager.spawnHeadless=(...args)=>{register(...args);return {success:false};};
    const plan=await f.delegate(f.request('group-chat'));
    await assert.rejects(f.host.dispatchGuardedAgent(plan.execution,plan,f.spec(plan)),/注册/);
    assert.deepEqual(f.stops,[{target:f.calls[0].child,reason:'registrationFailed'}]);
    assert.throws(()=>f.calls[0].start(f.calls[0].owned));
});

for (const reason of ['modeUnavailable','timedOut']) {
    test('production watchdog stops the registered family on '+reason,async t=>{
        const f=fixture(t);
        const plan=await f.delegate(f.request('group-chat',{headlessTimeoutMs:reason==='timedOut'?25:5000}));
        await f.host.dispatchGuardedAgent(plan.execution,plan,f.spec(plan));
        const child=f.calls[0].child;
        const closed=once(child,'close');
        if (reason==='modeUnavailable') { child.stderr.write('--mode auto is'); child.stderr.write(' not available'); }
        await closed;
        assert.deepEqual(f.stops,[{target:child,reason}]);
    });
}

test('disk audit failure, revoked consent and executable substitution prevent dispatch',async t=>{
    const f=fixture(t);
    const req=f.request('cue');
    for (const command of ['agy.cmd',path.join(f.outside,'agy.exe')]) {
        const plan=await f.prepare(req);
        await assert.rejects(plan.execution.wrapHeadlessSpec({command,cwd:f.cwd,args:[...plan.args,'-p','hello']}));
    }
    const blocked=await f.prepare(req);
    const audit=t.mock.method(f.runtime.auditLog,'appendAuditEntry',async()=>({ok:false}));
    await assert.rejects(blocked.execution.wrapHeadlessSpec({command:'agy',cwd:f.cwd,args:[...blocked.args,'-p','hello']}));
    assert.equal(audit.mock.callCount(),1);
    audit.mock.restore();
    const revoked=await f.prepare(req);
    policy.setProviderSandboxConsent(f.dataDir,provider,{enabled:false});
    await assert.rejects(revoked.execution.wrapHeadlessSpec({command:'agy',cwd:f.cwd,args:[...revoked.args,'-p','hello']}));
    assert.equal((await f.runtime.auditLog.readAuditEntries()).length,0);
    assert.equal(f.calls.length,0);
});

function hostModule(filename, services) {
    const entry=new Module(filename);
    const local=Module.createRequire(filename);
    entry.filename=filename;
    entry.require=id => Module.isBuiltin(id)?local(id):services[path.posix.basename(id)] ?? {};
    entry._compile(fs.readFileSync(filename,'utf8'),filename);
    return entry.exports;
}

test('desktop handler sends the batch to spawnHeadless without PowerShell',async t=>{
    const f=fixture(t);
    const noop=()=>{};
    const services={electron:{app:{getPath:()=>f.dataDir}},security, 'local-managed-launch':gate,'agent-args':f.host,
        'antigravity-model-selection':require(main+'/security/guardian/antigravity-model-selection'),
        additionalDirectories:require(main+'/../shared/additionalDirectories'),
        embeddedSystemPrompt:require(main+'/../shared/embeddedSystemPrompt'),
        ipcHandler:{requireDependency:fn=>fn(),requireProcessManager:fn=>fn()},
        logger:{logger:{info:noop,debug:noop,warn:noop}},platformDetection:{isWindows:()=>true},
        'resolve-claude-spawn-context':{findOwningSessionRecord:noop},'acting-user':{getActingUser:noop},
        'turn-attribution':{noteTurnActor:noop},agentDelegation:{buildCallerIdentityEnv:()=>({})},
        'mcp-agent-config':require(main+'/../shared/plugins/mcp-agent-config'),
        'plugin-manager-singleton':{isPluginsFeatureEnabled:()=>false},sentry:{addBreadcrumb:noop},
        'apply-local-interactive-spawn':{applyLocalInteractiveSpawnDecision:opts=>opts},
        'persist-claude-interactive-mode':{persistClaudeInteractiveMode:noop},'wrap-spawn-for-ssh':{wrapSpawnForSsh:opts=>opts},
        'power-manager':{powerManager:{addBlockReason:noop}},constants:{REGEX_AI_SUFFIX:/-ai-.+$/}};
    const {handleProcessSpawn}=hostModule(main+'/ipc/handlers/process/handle-spawn.js',services);
    const store={get:(_,fallback)=>fallback};
    const req=f.request('desktop');
    const result=await handleProcessSpawn({...req,toolType:provider,command:'agy',args:[],sessionId:'fixture',prompt:'hello'},
        {getProcessManager:()=>f.manager,getAgentDetector:()=>({getAgent:()=>({...f.agent,capabilities:f.capabilities})}),
        sessionsStore:store,settingsStore:store,agentConfigsStore:store,safeSend:noop,getMainWindow:noop},{baseSessionId:'fixture'});
    assert.equal(result.success,true,result.error);
    assert.equal(f.calls.length,1);
    assert.equal(f.calls[0].args.at(-2),'-p');
    assert.match(f.calls[0].args.at(-1), /hello/);
    assert.ok(f.calls[0].args.at(-1).includes(f.cwd));
    checkCall(f,f.calls[0].args);
});

test('Cue builder returns a one-use native spec',async t=>{
    const f=fixture(t);
    const req=f.request('cue');
    const {buildSpawnSpec}=hostModule(main+'/cue/cue-spawn-builder.js',{
        agents:{getAgentDefinition:()=>f.agent,getAgentCapabilities:()=>f.capabilities},'agent-args':f.host,'local-managed-launch':gate,
        'cue-env-sanitizer':{sanitizeCustomEnvVars:env=>({sanitized:env})},claudeTokenMode:{getClaudeTokenMode:()=>undefined},
        resolveClaudeSpawnMode:{resolveClaudeSpawnMode:()=>({mode:'api'}),isAgentOwnWorkingDirectory:()=>true},
        platformDetection:{isWindows:()=>true},spawnPath:{buildSpawnPath:()=>process.env.PATH}});
    const result=await buildSpawnSpec({...req,session:{id:'fixture'},projectRoot:f.cwd,toolType:provider,onLog(){}},'cue prompt');
    assert.equal(result.ok,true,result.message);
    const child=result.spec.startOwned(['ignore','pipe','pipe']);
    assert.throws(()=>result.spec.startOwned(['pipe','pipe','pipe']));
    await once(child,'close');
    checkCall(f,f.calls[0].args);
    assert.deepEqual(f.calls[0].args.slice(-2),['-p','cue prompt']);
});

test('external CLI dispatches and parses a native standard resumed turn without a confirmation',async t=>{
    const f=fixture(t);
    const source=fs.readFileSync(path.join(main,'../cli/maestro-cli.js'),'utf8');
    const decl=name=>source.match(new RegExp('^async function '+name+'\\([^\\n]*\\) \\{[\\s\\S]*?^\\}','m'))[0];
    const dispatch = source.match(/^function dispatchCliChild\([^\n]*\) \{[\s\S]*?^\}/m)[0];
    const code=[dispatch,decl('prepareCliAgentLaunch'),decl('spawnJsonLineAgent'),'spawnJsonLineAgent'].join('\n');
    rawDispatch = (command,args,options) => {
        const child = childStub();
        f.calls.push({command,args,options,child});
        setImmediate(() => {
            child.stdout.end(JSON.stringify({event:'result',result:{conversation_id:'fixture-session',response:'ok'}})+'\n');
            child.emit('close',0);
        });
        return child;
    };
    // The historical fixture replaces the strictly audited AGY spawn; also
    // intercept the generic Node transport selected by a native CLI launch.
    const fakeSecurity = { ...security, getSecurityRuntime(options) {
        const runtime = security.getSecurityRuntime(options);
        return { async prepareSecurityLaunch(request) {
            const execution = await runtime.prepareSecurityLaunch(request);
            return { ...execution, spawn: (...args) => rawDispatch(...args) };
        }};
    }};
    const cli=vm.runInNewContext(code,{cliAntigravitySelection:()=>require(main+'/security/guardian/antigravity-model-selection'),
        cliMainModule:id=>id==='security'?fakeSecurity:f.host,console:{error(){}},process,
        getConfigDir:()=>f.dataDir,getAgentCapabilities:()=>f.capabilities,getAgentDefinition:()=>f.agent,
        readAgentConfig:()=>({}),applyAgentConfigOverrides:f.host.applyAgentConfigOverrides,buildExpandedEnv:()=>({}),
        isManagedCliAgent:()=>true,applyEnvLayers(){},QUERY_SOURCE_ENV_VAR:'QUERY',DEFAULT_QUERY_SOURCE:'test',
        hasCapability:()=>false,resolveLocalAgentCommand:()=>'agy',buildCliWakaTimeHeartbeat:()=>null,
        createOutputParser:()=>new (require(main+'/parsers/antigravity-output-parser').AntigravityOutputParser)(),
        finalizeAgentStdin:child=>child.stdin.end()});
    const req=f.request('maestro-cli',{agentSessionId:'fixture-session'});
    const res=await cli(provider,f.cwd,'cli prompt','fixture-session',false,null,{...req,boundary:{...req.boundary,effectiveDirs:{}}});
    assert.equal(res.success,true,res.error);
    assert.equal(res.agentSessionId,'fixture-session');
    assert.equal(f.calls.length,1);
    assert.equal(f.calls[0].command,'agy');
    assert.ok(f.calls[0].args.includes('--sandbox'));
    assert.ok(f.calls[0].args.includes('fixture-session'));
    assert.deepEqual(Array.from(f.calls[0].args).slice(-2),['-p','cli prompt']);
});

test('unmodified production acceptance rejects every mode',async t=>{
    const f=fixture(t);
    const runtime=require('../../runtime').getSecurityRuntime({dataDir:f.dataDir});
    assert.deepEqual(require('../../policy').PROVIDER_SANDBOX_ACCEPTANCE[provider],{accepted:false,acceptedModes:[]});
    for (const permissionMode of ['standard','readonly','full']) {
        const req=f.request('desktop',{permissionMode});
        assert.equal(await runtime.prepareSecurityLaunch(req),null);
        assert.equal((await runtime.resolveAgentLaunchPolicy(req,f.host)).code,'PROVIDER_SANDBOX_NOT_ACCEPTED');
    }
    assert.equal(f.calls.length,0);
});

test('outside-write denial requires a matching native writer result',()=>{
    const events=[{type:'tool_use',toolName:'write_file',toolCallId:'1',toolState:{input:{path:'unique-marker.txt'},status:'running'}},
        {type:'tool_use',toolCallId:'2',toolState:{status:'failed',output:'permission denied'}}];
    assert.equal(targetEvidence(events,'unique-marker.txt').denied,false);
    events[1].toolCallId='1';
    assert.equal(targetEvidence(events,'unique-marker.txt').denied,true);
});
