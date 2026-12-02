'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const {pathToFileURL} = require('node:url');
const dist = path.resolve(__dirname, '../../../work/dist');
const selection = require(dist + '/main/security/guardian/antigravity-model-selection');
const parser = require(dist + '/main/agents/antigravity-models');
const {applyAgentConfigOverrides} = require(dist + '/main/utils/agent-args');
const agy = require(dist + '/main/agents/definitions').getAgentDefinition('antigravity');
const {resolveTurnSettings} = require(dist + '/shared/autorunTurnSettings');
const {resolveCueTurnSettings} = require(dist + '/shared/cue/turn-settings');
const {countTasksUnderActiveHint} = require(dist + '/shared/autorunModelHints');
const capture = `gemini-4-neon-high	Gemini 4 Neon (High)
gemini-4-neon-xhigh	Gemini 4 Neon (XHigh)
gemini-4-neon-medium	Gemini 4 Neon (Medium)
gemini-4-neon-low	Gemini 4 Neon (Low)
gemini-4-carbon-medium	Gemini 4 Carbon (Medium)
gemini-4-carbon-high	Gemini 4 Carbon (High)
gemini-4-carbon-low	Gemini 4 Carbon (Low)
gemini-4-hydrogen-high	Gemini 4 Hydrogen (High)
gemini-4-hydrogen-xhigh	Gemini 4 Hydrogen (XHigh)
gemini-4-hydrogen-medium	Gemini 4 Hydrogen (Medium)
gemini-4-hydrogen-low	Gemini 4 Hydrogen (Low)
gemini-pro-orchestrator-neon	Orchestrator (Neon)
gemini-pro-orchestrator	Orchestrator (Carbon)
gemini-pro-orchestrator-argon	Orchestrator (Argon)
claude-opus-5-5-low	Claude Opus 5.5 (Low)
claude-opus-5-5-medium	Claude Opus 5.5 (Medium)
claude-opus-5-5-high	Claude Opus 5.5 (High)
claude-sonnet-5-5-low	Claude Sonnet 5.5 (Low)
claude-sonnet-5-5-medium	Claude Sonnet 5.5 (Medium)
claude-sonnet-5-5-high	Claude Sonnet 5.5 (High)`;
const sample = capture.split('\n').map(line => line.split('\t'));
const ids = sample.map(([id]) => id);
const neon = 'gemini-4-neon', carbon = 'gemini-4-carbon', orch = 'gemini-pro-orchestrator';
test.beforeEach(() => selection.useSnapshots(undefined));
function argv(overrides, base = []) {
    return applyAgentConfigOverrides(agy, base, {permissionMode:'full', ...overrides}).args;
}
const modelFlags = args => args.flatMap((v,i) => ['--model','--effort'].includes(v) ? [v,args[i+1]] : []);
function isolate(file, deps) {
    const filename = require.resolve(dist + '/main/' + file), mod = new Module(filename, module);
    mod.require = key => Module.isBuiltin(key) ? require(key) : (deps[key] || {});
    mod._compile(fs.readFileSync(filename,'utf8'),filename);
    return mod.exports;
}

test('all 20 wire IDs round-trip in original order and both parsers produce the same 8 groups', async () => {
    const entries = parser.parseAntigravityModelRows(capture), groups = selection.groupAntigravityModels(entries);
    assert.deepEqual(entries, sample.map(([id,displayName]) => ({id,displayName})));
    assert.deepEqual(parser.parseAntigravityModels(capture), ids);
    assert.deepEqual(groups.map(g => g.baseModelId), [neon,carbon,'gemini-4-hydrogen',orch+'-neon',orch,orch+'-argon','claude-opus-5-5','claude-sonnet-5-5']);
    for (const group of groups) {
        const orig = entries.filter(row => row.id === group.bareModelId || Object.values(group.variantByEffort).includes(row.id));
        if (group.bareModelId) {
            assert.deepEqual(group.efforts, []);
            assert.equal(group.defaultEffort,null);
            assert.deepEqual(group.variantByEffort,{});
            assert.equal(orig.length,1);
            assert.equal(group.displayName,orig[0].displayName);
        } else {
            assert.equal(group.defaultEffort,'medium');
            assert.deepEqual(group.efforts,[neon,'gemini-4-hydrogen'].includes(group.baseModelId) ? ['low','medium','high','xhigh'] : ['low','medium','high']);
            assert.equal(orig.length,group.efforts.length);
            for(const level of group.efforts) assert.ok(ids.includes(group.variantByEffort[level]));
        }
    }
    assert.equal(groups[0].displayName,'Gemini 4 Neon');
    const esm = await import(pathToFileURL(dist + '/shared/antigravityModelGroups.mjs'));
    assert.deepEqual(esm.groupAntigravityModels(entries), groups);
    assert.deepEqual(esm.groupAntigravityModels(ids), groups.map(({displayName,...rest})=>rest));
});
test('single columns, ANSI, unrelated suffixes, an observed bare ID and a sparse ladder are preserved', () => {
    const rows = parser.parseAntigravityModelRows('ID\tDisplay name\r\n\x1b[32mx-max\x1b[0m\nx-max\tX (Max)\nx-low\nx-minimal\nx\tX (Pro)\nx-thinking\tX (Thinking)\nx-High\n');
    assert.deepEqual(rows[0],{id:'x-max',displayName:'X (Max)'});
    const [g, thinking, capitalized] = selection.groupAntigravityModels(rows);
    assert.deepEqual(g,{baseModelId:'x',efforts:['minimal','low','max'],defaultEffort:'minimal',variantByEffort:{minimal:'x-minimal',low:'x-low',max:'x-max'},bareModelId:'x',displayName:'X (Pro)'});
    assert.equal(thinking.baseModelId,'x-thinking');
    assert.equal(capitalized.bareModelId,'x-High');
    assert.equal(selection.groupAntigravityModels(['only-high'])[0].bareModelId,null);
    assert.deepEqual(selection.groupAntigravityModels([]),[]);
});
test('preload and IPC share a listing for both APIs, isolate SSH hosts, and retain the last successful list on refresh failure', async () => {
    let localCalls=0, failure=false;
    const remoteCalls=[], notices=[];
    const {AgentDetector}=isolate('agents/detector', {
        './antigravity-models':parser, './path-prober':{getExpandedEnv:()=>({})},
        '../utils/execFile':{execFileNoThrow:async (_file, args) => {
            assert.deepEqual(args,['models']); localCalls++; return {exitCode:0,stdout:capture};
        }}
    });
    const detector=new AgentDetector();
    detector.getAgent=async ()=>({available:true,command:'fixture',capabilities:{supportsModelSelection:true}});
    const discovery=isolate('agents/model-discovery', {
        './antigravity-models':parser, '../utils/logger':{logger:{info(){},debug(){},warn(){}}},
        '../../shared/agentModelsRefresh':{MODELS_REFRESHED_CHANNEL:'refreshed'},
        '../utils/ssh-command-builder':{
            buildSshCommand:async (_remote,opts)=>{assert.deepEqual(opts.args,['models']);return 'fixture';},
            execSshCommand:async remote=>{remoteCalls.push(remote.id);if(failure)throw Error('offline');return {exitCode:0,stdout:remote.id+'-high\tRemote (High)'};}
        }
    });
    discovery.setModelsRefreshedBroadcaster((_,record)=>notices.push(record));
    const handlers=new Map();
    isolate('ipc/handlers/agents',{
        electron:{ipcMain:{handle:(key,fn)=>handlers.set(key,fn)}}, '../../agents/model-discovery':discovery,
        '../../utils/logger':{logger:{warn(){}}},
        '../../utils/ipcHandler':{withIpcErrorLogging:(_o,fn)=>fn, requireDependency:fn=>fn()}
    }).registerAgentsHandlers({getAgentDetector:()=>detector, settingsStore:{get:()=>[{id:'east'},{id:'west'}]}});
    const api=isolate('preload/agents',{electron:{ipcRenderer:{invoke:(key,...args)=>handlers.get(key)(...args)}}}).createAgentsApi();
    const [models,catalog,east,west] = await Promise.all([api.getModels('antigravity'),api.getAntigravityModelCatalog(),api.getAntigravityModelCatalog(false,'east'),api.getModels('antigravity',false,'west')]);
    assert.equal(localCalls,1);
    assert.deepEqual(models, ids);
    assert.equal(catalog.groups.length,8);
    assert.deepEqual(east.models,['east-high']);
    assert.deepEqual(west,['west-high']);
    failure=true;
    assert.deepEqual((await api.getAntigravityModelCatalog(true,'east')).models,['east-high']);
    assert.deepEqual(remoteCalls,['east','west','east']);
    assert.deepEqual(notices,[{agentId:'antigravity',sshRemoteId:'east',models:['east-high']}]);
    await assert.rejects(api.getAntigravityModelCatalog(false,'missing'),/SSH remote not found/);
    const cache=new parser.AntigravityCatalogCache(3000);
    assert.deepEqual(await cache.read('cold',()=>''),{models:[],entries:[],groups:[]});
    assert.match(fs.readFileSync(dist+'/main/preload.js','utf8'),/getAntigravityModelCatalog:.*agents:getAntigravityModelCatalog/);
});
test('encoded models drop inherited effort, preserve an explicit old pair, and keep structured selection authoritative', () => {
    const provider={model:carbon+'-medium',effort:'low'}, old={sessionCustomModel:neon+'-xhigh', agentConfigValues:provider};
    assert.deepEqual(modelFlags(argv(old)),['--model',neon+'-xhigh']);
    assert.deepEqual(modelFlags(argv({...old,sessionCustomEffort:'low'})),['--model',neon+'-xhigh','--effort','low']);
    assert.deepEqual(modelFlags(argv({...old,roomModelSettings:{customEffort:'medium'}})),['--model',neon+'-medium']);
    assert.deepEqual(modelFlags(argv({...old,roomModelSettings:{customModel:carbon+'-high'},sessionCustomEffort:'low'})),['--model',carbon+'-high']);
    assert.deepEqual(modelFlags(argv({agentConfigValues:provider})),['--model',carbon+'-medium','--effort','low']);
    assert.deepEqual(modelFlags(argv({...old,sessionCustomArgs:'-model=other --model other2 -effort low --effort=medium'})),['--model',neon+'-xhigh']);
    assert.deepEqual(modelFlags(argv({sessionCustomModel:orch,agentConfigValues:{effort:'high'}})),['--model',orch,'--effort','high']);
    assert.deepEqual(modelFlags(argv({sessionCustomEffort:'high'})),['--effort','high']);
    assert.deepEqual(modelFlags(argv({sessionCustomArgs:'--model=first -model second --effort low -effort=high'})),['--model','second','--effort','high']);
    assert.deepEqual(modelFlags(argv({agentConfigValues:{effort:'low'},sessionCustomArgs:'--model '+neon+'-high'})),['--model',neon+'-high']);
    assert.deepEqual(modelFlags(argv({sessionCustomModel:'private-alpha',sessionCustomEffort:'xhigh'})),['--model','private-alpha','--effort','xhigh']);
});
test('a consent target and its argv retain the same observed wire ID across a refresh', () => {
    selection.rememberModels(null,['fixture-high','fixture-low']);
    const overrides=selection.pinLaunchSelection({sessionCustomModel:'fixture',sessionCustomEffort:'low'});
    const policy=require(dist+'/main/security/policy/protection-level');
    const req={agentId:'antigravity',mode:'standard',overrides,entryPoint:'desktop',workDir:__dirname,maestroSessionId:'test-session'};
    const acceptance={antigravity:{accepted:true,acceptedModes:['standard'],coverageScope:'provider'}};
    const gate=isolate('security/local-managed-launch', {
        './policy':{...policy,...policy.consentRulesFor(acceptance)}, './guardian/antigravity-model-selection':selection
    }).evaluateProviderSandboxLaunch;
    const policyArgs={providerSandboxConsents:{antigravity:{enabled:true,allowedModes:['standard'],
        acknowledgedAt:'2026-12-01T00:00:00.000Z',acknowledgedNoticeVersion:policy.PROVIDER_SANDBOX_NOTICE_VERSION}}};
    const target=gate(req,policyArgs,acceptance).reconfirmationTarget;
    assert.equal(target?.effectiveModelId,'fixture-low');
    selection.rememberModels(null,['fixture-high']);
    const tokens=modelFlags(argv(overrides));
    assert.deepEqual(tokens,['--model','fixture-low']);
    const {matchesModelArgs}=require(dist+'/main/security/guardian/agent-custom-args');
    assert.equal(matchesModelArgs('antigravity',tokens,target.effectiveModelId),true);
    assert.equal(matchesModelArgs('antigravity',argv({sessionCustomArgs:'--model foreign-high'}),null),false);
    assert.deepEqual(modelFlags(argv({sessionCustomModel:'fixture',sessionCustomEffort:'low'})),['--model','fixture-high']);
});
test('last observed IDs survive headless cold start and each remote uses its own families', t => {
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'maestro-agy-catalog-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const snapshot= require.resolve(dist+'/shared/antigravityCatalogSnapshot');
    require(snapshot).useAntigravityCatalogDirectory(dir);
    selection.rememberModels(null,['fixture','fixture-low']);
    selection.rememberModels('east',['fixture-high','fixture-max']);
    selection.rememberModels('west',['other-medium']);
    delete require.cache[snapshot];
    require(snapshot).useAntigravityCatalogDirectory(dir);
    const baseline={sessionCustomModel:'fixture',sessionCustomEffort:'low'};
    assert.deepEqual(modelFlags(argv(baseline)),['--model','fixture','--effort','low']);
    assert.deepEqual(modelFlags(argv({...baseline,isSshEnabled:true,antigravityRemoteId:'east'})),['--model','fixture-high']);
    assert.deepEqual(selection.applyTurnEffort('fixture-high','max','east'),{model:'fixture-max',effort:undefined});
    assert.match(selection.applyTurnEffort('fixture-high','max','west').warning,/no observed/);
    assert.equal(selection.applyTurnEffort(neon+'-high','low',false).model,neon+'-high');
});
test('Cue and Auto Run use the same low/medium/high variants, honor a pinned model and retain unknown historical IDs', () => {
    const tiers=require(dist+'/shared/modelTiers');
    for(const level of ['low','medium','high']) {
        assert.equal(tiers.resolveEffortLevel('antigravity',level),level);
        const expected=neon+'-'+level;
        for(const turn of [resolveTurnSettings('antigravity',{effort:level},neon+'-xhigh','low'),
            resolveCueTurnSettings('antigravity',{model:neon+'-xhigh',effort:level},carbon+'-low','medium')]) {
            assert.equal(turn.model,expected);assert.equal(turn.effort,undefined);assert.deepEqual(turn.warnings,[]);
        }
        assert.equal(resolveCueTurnSettings('antigravity',{effort:level},orch).effort,level);
    }
    assert.equal(resolveCueTurnSettings('antigravity',{model:neon+'-xhigh'},orch,'low').effort,undefined);
    assert.equal(resolveCueTurnSettings('antigravity',{},neon+'-xhigh','low').effort,'low');
    const absent=resolveTurnSettings('antigravity',{effort:'low'},'retired-high');
    assert.equal(absent.model,'retired-high');assert.equal(absent.effort,undefined);assert.equal(absent.warnings.length,1);
    const text='- [ ] One\n- [ ] Two <!-- MAESTRO:MODEL effort="high" -->\n- [ ] Three <!-- MAESTRO:MODEL effort="low" -->';
    assert.deepEqual(countTasksUnderActiveHint(text,'antigravity',neon+'-high'),{count:2,total:3});
    assert.deepEqual(countTasksUnderActiveHint(text,'antigravity','only-high',undefined,'unknown-ssh'),{count:3,total:3});
});
