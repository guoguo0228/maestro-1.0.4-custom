'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const api = require('../execpolicy-adapter');

async function fixture(t,options={}) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(),'maestro-policy-test-'));
    t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:4,retryDelay:50}));
    const config = {dataDir:path.join(root,'Maestro test data'),defaultRulesPath:path.join(root,'default.rules'),codexPath:null,...options};
    await fs.writeFile(config.defaultRulesPath,'# unit test source only\n');
    return {root,config,a:api.createExecPolicyAdapter(config)};
}

test('native Codex reads two sources, checks argv without execution, and reports no_match',{skip:process.env.MAESTRO_RUN_NATIVE_SECURITY_TESTS !== '1'},async t=>{
    const actual = process.env.MAESTRO_TEST_CODEX_EXE ?? (process.platform==='win32'
        ? path.join(process.env.LOCALAPPDATA,'Programs','OpenAI','Codex','bin','codex.exe') : '/usr/local/bin/codex');
    try { await fs.access(actual); } catch { t.skip('native Codex unavailable'); return; }
    const {a,root,config} = await fixture(t,{codexPath:actual});
    const userSource = 'prefix_rule(pattern=["fixture", ["view", "inspect"]], decision="allow")\n';
    await fs.writeFile(config.defaultRulesPath,userSource);
    const rule = await a.addExecPolicyRule({pattern:['fixture','view','some folder'],decision:'forbidden'});
    assert.equal((await a.check(['fixture','view'])).source,'codex');
    assert.equal((await a.check(['fixture','inspect','some folder'])).decision,'allow');
    assert.equal((await a.check(['fixture','view','some folder'])).decision,'forbidden');
    assert.equal((await a.check(['fixture','view','some','folder'])).decision,'allow');
    assert.deepEqual(await a.check(['not-a-known-command']),{decision:'no_match',source:'codex'});
    const marker = path.join(root,'must-not-exist');
    await a.check([process.execPath,'-e','require("fs").writeFileSync(process.argv[1],"oops")',marker]);
    await assert.rejects(fs.stat(marker),{code:'ENOENT'});
    assert.equal((await a.listExecPolicyRules()).find(r=>r.id===rule.id).readOnly,false);
    assert.equal(await a.removeExecPolicyRule(rule.id),true);
    assert.equal(await fs.readFile(config.defaultRulesPath,'utf8'),userSource);
});

test('portable parser supports quoted, multi-line, alternative, validated-example and overlapping policy',async t=>{
    const {config,a} = await fixture(t);
    const userSource = "# read only input\nprefix_rule(\n  pattern=['fixture', ['view', 'ls']],\n  decision='allow',\n  match=[['fixture','view','data']],\n  not_match=[['fixture','dump']],\n)\n";
    await fs.writeFile(config.defaultRulesPath,userSource);
    assert.equal((await a.check(['fixture','ls'])).decision,'allow');
    const sub = ['fixture','view','D:\\space folder\\a"b'];
    const first = await api.addExecPolicyRule(config,{pattern:sub,decision:'prompt'});
    assert.equal((await a.check(sub)).decision,'prompt');
    const denied = await a.addExecPolicyRule({pattern:sub,decision:'forbidden'});
    assert.equal((await a.check(sub)).decision,'forbidden');
    assert.equal(await api.removeExecPolicyRule(config,denied.id),true);
    const rows = await api.listExecPolicyRules(config);
    assert.equal(rows.filter(e=>e.readOnly).length,1);
    assert.equal(await a.removeExecPolicyRule(rows.find(e=>e.readOnly).id),false);
    assert.equal(await a.removeExecPolicyRule(first.id),true);
    assert.deepEqual(await api.checkExecPolicy(config,['unknown']),{decision:'no_match',source:'js'});
});

test('unknown syntax, bad examples and a missing configured executable fail closed',async t=>{
    const {a,config,root} = await fixture(t);
    const allow = {pattern:['test','read'],decision:'allow'};
    await a.addExecPolicyRule(allow);
    for (const line of [
        'other_rule()', 'prefix_rule(pattern=["test"],decision="maybe")',
        'prefix_rule(pattern=["other"],match=[["not-other"]])',
        'prefix_rule(pattern=["test"],decision="allow",decision="allow")',
        'prefix_rule(pattern=["t\\q"])', ' prefix_rule(pattern=["x"])',
        'prefix_rule\n(pattern=["x"])',
        'host_executable(name="test",paths=["/tools/test"])',
    ]) {
        await fs.writeFile(config.defaultRulesPath,line);
        assert.equal((await a.check(['test','read'])).decision,'forbidden',line);
    }
    await fs.writeFile(config.defaultRulesPath,'');
    await assert.rejects(a.addExecPolicyRule({pattern:['test'],decision:'allow',match:[['wrong']]}));
    await assert.rejects(a.addExecPolicyRule({pattern:['ok\nprefix_rule()'],decision:'allow'}));
    await assert.rejects(a.removeExecPolicyRule('../default.rules'));
    const missing=api.createExecPolicyAdapter({...config,codexPath:path.join(root,'missing.exe')});
    assert.equal((await missing.check(['test','read'])).source,'error');
    assert.equal((await a.check(['x',3])).decision,'forbidden');
});

test('offline executable variants tighten restrictions and never widen allow rules',async t=>{
    const {a,config} = await fixture(t);
    await fs.writeFile(config.defaultRulesPath,[
        'prefix_rule(pattern=["fixture"], decision="allow")',
        'prefix_rule(pattern=[["fixture","audit"],"drop"], decision="forbidden")',
        'prefix_rule(pattern=["fixture","edit"], decision="prompt")',
        'prefix_rule(pattern=["Remove-Item"], decision="forbidden")',
        'prefix_rule(pattern=["get-content","private"], decision="prompt")',
        'prefix_rule(pattern=["dir"], decision="allow")',
    ].join('\n'));
    for (const name of ['fixture','Fixture','FiXTure.EXE','fixture.Com','fixture.BAT','fixture.cmd',
        './fixture','D:\\programs (x86)\\FIXTURE.exe','D:fixture.exe','/usr/local/bin/fixture']) {
        assert.equal((await a.check([name,'DROP'])).decision,'forbidden',name);
        const reviewed = await a.check([name,'EDIT']);
        assert.equal(reviewed.decision,'prompt',name);
        assert.equal(reviewed.requiresHuman,true,name);
        assert.equal((await a.check([name,'view'])).decision,name==='fixture'?'allow':'prompt',name);
    }
    for (const name of ['rm','DEL','ri','Microsoft.PowerShell.Management\\Remove-Item']) {
        assert.equal((await a.check([name,'temporary'])).decision,'forbidden',name);
    }
    for (const name of ['gc','CAT','Type']) assert.equal((await a.check([name,'Private'])).decision,'prompt',name);
    for (const name of ['dir','C:\\temp\\unregistered.exe','D:unregistered','unregistered.ps1','weird::token']) {
        const result = await a.check([name]);
        assert.equal(result.decision,'prompt',name);
        assert.equal(result.requiresHuman,true,name);
    }
    assert.equal((await a.check(['ordinary-unknown'])).decision,'no_match');
});

test('independent processes publish and deduplicate immutable rules without lost updates',async t=>{
    const {config,a,root} = await fixture(t);
    const worker = 'const api=require(process.argv[1]).createExecPolicyAdapter(JSON.parse(process.argv[2]));' +
        'Promise.all(["common",process.argv[3]].map(x=>api.addExecPolicyRule({pattern:["unit",x],decision:"prompt"}))).catch(()=>process.exitCode=1)';
    const children = Array.from({length:4},(_,i)=>spawn(process.execPath,['-e',worker,require.resolve('../execpolicy-adapter'),JSON.stringify(config),String(i)],{cwd:root,stdio:'ignore',windowsHide:true}));
    const outcomes=await Promise.all(children.map(child=>once(child,'exit')));
    assert.ok(outcomes.every(([code])=>code===0));
    assert.equal((await a.listExecPolicyRules()).length,5);
    for (let i=0;i<4;i++)assert.equal((await a.check(['unit',String(i)])).decision,'prompt');
    const rule=(await a.listExecPolicyRules())[0];
    assert.ok((await Promise.all([a.removeExecPolicyRule(rule.id),a.removeExecPolicyRule(rule.id)])).includes(true));
    assert.equal(await a.removeExecPolicyRule(rule.id),false);
    assert.equal((await a.listExecPolicyRules()).length,4);
});

for (const code of ['EPERM','ENOTSUP','EXDEV']) {
    test('exclusive publication and identical-content deduplication when link returns '+code, async t => {
        const {a,config} = await fixture(t);
        const store = path.join(config.dataDir,'execpolicy','managed');
        const rule = {pattern:['unit','view'],decision:'prompt'};
        const link = t.mock.method(fs,'link',async () => { throw Object.assign(Error(code),{code}); });
        const results = await Promise.all(Array.from({length:4},() => a.addExecPolicyRule(rule)));
        assert.equal(link.mock.callCount(),4);
        assert.ok(results.every(result => result.id === results[0].id));
        assert.deepEqual(await fs.readdir(store),[results[0].id+'.rules']);
        assert.equal((await a.check(['unit','view'])).decision,'prompt');
    });
}

test('a conflicting destination appearing during fallback publication is preserved',async t => {
    const {a,config} = await fixture(t);
    const store = path.join(config.dataDir,'execpolicy','managed');
    const conflict = 'existing destination must survive\n';
    let collision;
    t.mock.method(fs,'link', async (_temp, final) => {
        collision = final;
        await fs.writeFile(final,conflict,{flag:'wx'});
        throw Object.assign(Error('hard links unavailable'),{code:'EPERM'});
    });
    await assert.rejects(a.addExecPolicyRule({pattern:['unit'],decision:'allow'}),{code:'EEXIST'});
    assert.equal(await fs.readFile(collision,'utf8'),conflict);
    assert.deepEqual(await fs.readdir(store),[path.basename(collision)]);
    assert.equal((await a.check(['unit'])).source,'error');
});

test('a failed exclusive sync rolls back its file and blocks readers until rollback',async t => {
    const {a,config} = await fixture(t);
    const store = path.join(config.dataDir,'execpolicy','managed');
    let writing, finish;
    const reachedSync = new Promise(resolve => { writing = resolve; });
    const release = new Promise(resolve => { finish = resolve; });
    const open = fs.open.bind(fs);
    t.mock.method(fs,'link',async () => { throw Object.assign(Error('unsupported'),{code:'ENOTSUP'}); });
    t.mock.method(fs,'open',async (file, flags, mode) => {
        const handle = await open(file,flags,mode);
        if (flags === 'wx' && file.endsWith('.rules')) {
            t.mock.method(handle,'sync',async () => {
                writing();
                await release;
                throw Object.assign(Error('sync failed'),{code:'EIO'});
            });
        }
        return handle;
    });
    const publish = a.addExecPolicyRule({pattern:['unit'],decision:'allow'});
    const rejected = assert.rejects(publish,{code:'EIO'});
    await reachedSync;
    // Wait for the reader to enumerate the live store while the writer is at fsync.
    let enumerated;
    const readStarted = new Promise(resolve => { enumerated = resolve; });
    const readdir = fs.readdir.bind(fs);
    t.mock.method(fs,'readdir',async (...args) => {
        const files = await readdir(...args);
        if (args[0] === store) enumerated();
        return files;
    });
    const read = a.check(['unit']);
    try { await readStarted; } finally { finish(); }
    await rejected;
    assert.deepEqual(await read,{decision:'no_match',source:'js'});
    assert.deepEqual(await fs.readdir(store),[]);
});

test('unexpected hard link I/O errors propagate without publishing a rule',async t => {
    const {a,config} = await fixture(t);
    t.mock.method(fs,'link',async () => { throw Object.assign(Error('I/O failure'),{code:'EIO'}); });
    await assert.rejects(a.addExecPolicyRule({pattern:['unit'],decision:'allow'}),{code:'EIO'});
    assert.deepEqual(await fs.readdir(path.join(config.dataDir,'execpolicy','managed')),[]);
});

test('a redirected writer lock is rejected without following its destination',async t => {
    const {a,root,config} = await fixture(t);
    const rule = await a.addExecPolicyRule({pattern:['unit'],decision:'allow'});
    const store = path.join(config.dataDir,'execpolicy','managed');
    const external = path.join(root,'lock destination');
    await fs.mkdir(external);
    await fs.symlink(external,path.join(store,'.publication.lock'),process.platform === 'win32' ? 'junction' : 'dir');
    assert.equal((await a.check(['unit'])).source,'error');
    await assert.rejects(a.removeExecPolicyRule(rule.id));
    assert.deepEqual(await fs.readdir(external),[]);
    assert.deepEqual((await fs.readdir(store)).sort(),['.publication.lock',rule.id+'.rules'].sort());
});

test('damaged managed store or redirection cannot become an allow',async t=>{
    const {a,root,config} = await fixture(t);
    const rule=await a.addExecPolicyRule({pattern:['unit'],decision:'prompt'});
    const store=path.join(config.dataDir,'execpolicy','managed');
    await fs.writeFile(path.join(store,rule.id+'.rules'),'prefix_rule(pattern=["unit"],decision="allow")\n');
    assert.equal((await a.check(['unit'])).decision,'forbidden');
    const outside=path.join(root,'external');
    await fs.mkdir(outside);
    await fs.rename(store,store+'.moved');
    await fs.symlink(outside,store,process.platform==='win32'?'junction':'dir');
    await assert.rejects(a.addExecPolicyRule({pattern:['view'],decision:'allow'}));
    assert.deepEqual(await fs.readdir(outside),[]);
    await fs.unlink(store);
    const syntheticHome = path.join(root,'home');
    await fs.mkdir(path.join(syntheticHome,'.codex'),{recursive:true});
    t.mock.method(os,'homedir',()=>syntheticHome);
    const forbidden = api.createExecPolicyAdapter({dataDir:path.join(syntheticHome,'.codex'),defaultRulesPath:null,codexPath:null});
    await assert.rejects(forbidden.addExecPolicyRule({pattern:['view'],decision:'allow'}));
});

test('concurrent additions and checks fail closed with corrupted managed or default policies',async t=>{
    for (const source of ['managed','default']) {
        const {a,config} = await fixture(t);
        const rule = await a.addExecPolicyRule({pattern:['fixture'],decision:'forbidden'});
        const store = path.join(config.dataDir,'execpolicy','managed');
        const file = source==='default' ? config.defaultRulesPath : path.join(store,rule.id+'.rules');
        const corrupted = 'invalid_existing_rule()\n';
        await fs.writeFile(file,corrupted);
        const updates = Array.from({length:6},(_,index)=>a.addExecPolicyRule({pattern:['fixture','write',String(index)],decision:'allow'}));
        const checks = Array.from({length:6},()=>a.check(['fixture','write']));
        const [updatesDone,checksDone] = await Promise.all([Promise.allSettled(updates),Promise.all(checks)]);
        assert.ok(updatesDone.every(outcome=>outcome.status==='rejected'),source);
        assert.ok(checksDone.every(result=>result.decision==='forbidden' && result.source==='error'),source);
        assert.deepEqual(await fs.readdir(store),[rule.id+'.rules']);
        assert.equal(await fs.readFile(file,'utf8'),corrupted);
    }
});
