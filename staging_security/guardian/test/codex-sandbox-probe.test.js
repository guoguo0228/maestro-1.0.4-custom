'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawn}=require('node:child_process');
const {createCodexSandboxProbe,locateCodexExecutable,buildAgentSecurityArgs}=require('../codex-sandbox-probe');

const windows={cwd:'D:\\Work Area',platform:'win32',
    guards:{filesystemBoundary:true,codexWindowsSandboxReady:true,acpRelay:true}};

test('Codex workspace and resume argv use a single sandbox selector and preserve paths as single tokens',()=>{
    const resumeId='session-001', additionalDirs=['D:\\','C:\\Users\\测试 用户\\Desktop','d:\\','D:\\WORK AREA'];
    const plan=buildAgentSecurityArgs('codex',{...windows,resumeId,additionalDirs});
    assert.equal(plan.supported,true);
    assert.deepEqual(plan.argv,['-C',windows.cwd,'exec','--json','--skip-git-repo-check','--approve-for-me',
        '--add-dir','D:\\','--add-dir','C:\\Users\\测试 用户\\Desktop','resume',resumeId,'--','-']);
    assert.deepEqual(buildAgentSecurityArgs('codex',{...windows,mode:'read-only'}).argv.slice(5),
        ['-s','read-only','-c','approval_policy="never"','--','-']);
});

test('capability failures never produce a partially authorized launch',()=>{
    for (const [agent,params] of [
        ['agy',{mode:'read-only'}], ['agy',{guards:{filesystemBoundary:true}}],
        ['codex',{mode:'read-only',guards:{filesystemBoundary:true}}],
        ['codex',{mode:'danger-full-access'}],['codex',{mode:'read-only',additionalDirs:['D:\\']}],
        ['codex',{guards:{codexWindowsSandboxReady:true}}],['codex',{resumeId:'--all'}],
        ['codex',{cwd:'D:relative'}],['codex',{additionalDirs:['\\\\?\\C:\\anything']}],
        ['codex',{additionalDirs:['../../else']}],['unknown',{}],
    ]){
        const result=buildAgentSecurityArgs(agent,{...windows,...params});
        assert.equal(result.supported,false,agent);assert.deepEqual(result.argv,[]);assert.ok(result.reason);
    }
});

test('Codex standard keeps native auto review on a non-ready probe while the independent host boundary stays mandatory',()=>{
    for(const mode of ['standard','auto-review','workspace-write']){
        for(const probe of [
            {source:'isolated',status:'ready'},{source:'projected',status:'ready'},
            {source:'userHome',status:'notConfigured'},{source:'live',status:'updateRequired'},null,
        ]){
            const guard={filesystemBoundary:true,codexSandboxReadiness:probe};
            const result=buildAgentSecurityArgs('codex',{...windows,mode,guards:guard,resumeId:'s1',additionalDirs:['D:\\']});
            assert.equal(result.supported,true);
            assert.deepEqual(result.argv.slice(5),['--approve-for-me','--add-dir','D:\\','resume','s1','--','-']);
            assert.ok(result.warnings.length);
            assert.equal(buildAgentSecurityArgs('codex',{...windows,mode,guards:{codexSandboxReadiness:probe}}).supported,false);
        }
    }
    for(const source of ['live','userHome']){
        const result=buildAgentSecurityArgs('codex',{...windows,guards:{filesystemBoundary:true,codexSandboxReadiness:{source,status:'ready'}}});
        assert.deepEqual(result.warnings,[]);
    }
});

test('Windows DSH reduces the launch to cwd and reports skipped roots; non-Windows keeps add-dir',()=>{
    const dirs=['C:\\Other Area','c:\\OTHER AREA','D:\\WORK AREA'];
    for (const mode of ['workspace-write','read-only']){
        const dsh=buildAgentSecurityArgs('dsh',{...windows,additionalDirs:dirs,mode});
        assert.equal(dsh.supported,true);
        assert.deepEqual(dsh.skippedDirs,[dirs[0]]);
        assert.ok(dsh.warnings.length);
        assert.ok(!dsh.argv.includes('--add-dir'));
        assert.ok(dsh.argv.includes(mode));
    }
    const linux=buildAgentSecurityArgs('dsh',{cwd:'/tmp/project',platform:'linux',
        additionalDirs:['/tmp/extra'],guards:{filesystemBoundary:true}});
    assert.ok(linux.argv.includes('--add-dir'));
    assert.deepEqual(linux.skippedDirs,[]);
});

test('DSH stdio requests normal approvals while AGY negotiates mode and resume through ACP',()=>{
    assert.deepEqual(buildAgentSecurityArgs('deepseek-harness',{...windows,resumeId:'session-23'}).argv,
        ['--profile','headless','--json','--permission-mode','workspace-write','--approval-policy','ask','--session-id','session-23','-']);
    assert.ok(buildAgentSecurityArgs('dsh',{...windows,mode:'read-only'}).argv.includes('read-only'));
    const acp=buildAgentSecurityArgs('antigravity',{...windows,additionalDirs:['C:\\Desktop'],resumeId:'123'});
    assert.deepEqual(acp.argv,['acp','--stdio','--sandbox','--add-dir','C:\\Desktop']);
    assert.deepEqual([acp.sessionMethod,acp.sessionId,acp.requestedSessionMode],['session/load','123','auto']);
});

test('Claude standard print sessions require the trusted per-session Maestro relay arguments',()=>{
    const {RELAY_PERMISSION_PROMPT_TOOL} = require('../../../work/dist/main/permission-relay/types');
    const prepared = ['--permission-prompt-tool', RELAY_PERMISSION_PROMPT_TOOL, '--mcp-config',
        'C:\\Restricted Maestro Data\\per-session.json'];
    const opts = {...windows, guards:{filesystemBoundary:true, preparedClaudeRelayArgs:prepared}, resumeId:'session-001'};
    const plan = buildAgentSecurityArgs('claude-code', {...opts, additionalDirs:['D:\\']});
    assert.deepEqual(plan.argv, ['--print','--verbose','--output-format','stream-json','--strict-mcp-config',
        '--permission-mode','default',...prepared,'--add-dir','D:\\','--resume','session-001']);
    assert.ok(buildAgentSecurityArgs('claude-code',{...opts,mode:'read-only'}).argv.includes('plan'));
    for(const args of [null, [...prepared,'extra'], ['--permission-prompt-tool','other',...prepared.slice(2)]]){
        assert.equal(buildAgentSecurityArgs('claude-code',{...opts,guards:{filesystemBoundary:true,
            preparedClaudeRelayArgs:args}}).supported,false);
    }
});

test('AGY headless binds a single prompt, preserves safe flags and stops an owned process on mode downgrade, timeout, or cancellation',async()=>{
    const {EventEmitter}=require('node:events');
    const {PassThrough}=require('node:stream');
    const prompt='--example option\nplain text';
    const opts={...windows,guards:{filesystemBoundary:true},additionalDirs:['D:\\More Work'],resumeId:'s1',prompt,headlessTimeoutMs:40};
    const plan=buildAgentSecurityArgs('antigravity',opts);
    assert.equal(plan.supported,true);
    assert.equal(plan.transport,'argv');
    assert.equal(plan.perToolApproval,false);
    assert.deepEqual(plan.argv,['--mode','auto','--sandbox','--add-dir','D:\\More Work','--output-format','stream-json',
        '--disable-slash-commands','--print-timeout','40ms','--conversation','s1','--print',prompt]);
    assert.ok(plan.warnings.length);
    for(const extra of [{prompt:''},{headlessTimeoutMs:0},{headlessTimeoutMs:Infinity},{prompt:'bad\0prompt'}]){
        assert.equal(buildAgentSecurityArgs('agy',{...opts,...extra}).supported,false);
    }
    assert.throws(()=>plan.startHeadless({spawnOwned(){assert.fail('missing termination callback');}}));
    for(const [expected, diagnostic] of [
        ['modeUnavailable','warning: --mode auto is not available for this account; continuing in the default mode.'],
        ['modeUnavailable','unknown flag: --mode'],
        ['modeUnavailable','flags provided but not defined: -mode'],
        ['timedOut'],['cancelled'],
    ]){
        const child=new EventEmitter();
        child.stderr=new PassThrough();
        const control=new AbortController();
        let count=0;
        const stopped=new Promise(resolve=>{
            const started=plan.startHeadless({
                signal:control.signal,spawnOwned:(args,spawnOptions)=>{
                    assert.deepEqual(args,plan.argv);
                    assert.equal(spawnOptions.shell,false);
                    assert.equal(spawnOptions.cwd,windows.cwd);
                    assert.equal(spawnOptions.stdio[0],'ignore');
                    return child;
                },
                stopOwned:(owned,reason)=>{assert.equal(owned,child);count++;resolve(reason);},
            });
            assert.equal(started,child);
        });
        if(diagnostic){
            const split=Math.floor(diagnostic.length/2);
            child.stderr.write(diagnostic.slice(0,split));
            child.stderr.write(diagnostic.slice(split)+'\n');
        }
        if(expected==='cancelled') control.abort();
        assert.equal(await stopped,expected);
        control.abort();
        child.emit('close',1);
        assert.equal(count,1);
        assert.equal(child.stderr.listenerCount('data'),0);
    }
});

test('AGY stream-json transport gives the host the stdin pipe of the owned child', async () => {
    const {headlessAntigravityPlan}=require('../codex-sandbox-probe');
    const {EventEmitter}=require('node:events');
    const {PassThrough}=require('node:stream');
    const {text}=require('node:stream/consumers');
    const argv=['--mode','auto','--sandbox','--output-format','stream-json','--input-format','stream-json'];
    const plan=headlessAntigravityPlan(argv,windows.cwd,1000);
    const child=new EventEmitter();
    child.stdin=new PassThrough();
    child.stderr=new PassThrough();
    const started=plan.startHeadless({
        stdin:'pipe',
        spawnOwned(args, options) {
            assert.deepEqual(args,argv);
            assert.deepEqual(options.stdio,['pipe','pipe','pipe']);
            return child;
        },
        stopOwned:() => assert.fail('completed stdin delivery must not stop the child'),
    });
    try {
        const ndjson=JSON.stringify({type:'user',message:{role:'user',content:'prompt'}})+'\n';
        started.stdin.end(ndjson);
        assert.equal(await text(child.stdin),ndjson);
    } finally {
        child.emit('close',0);
    }
});

const agyExe=process.platform==='win32' && process.env.LOCALAPPDATA
    ? path.join(process.env.LOCALAPPDATA,'agy','bin','agy.exe') : null;
test('installed AGY print accepts sandbox and mode auto before reaching the zero-turn empty prompt check; ACP initializes offline',{
    skip:!agyExe || !fs.existsSync(agyExe),
},t=>{
    const {spawnSync}=require('node:child_process');
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'maestro-agy-contract-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100}));
    const env={};
    for(const name of ['SystemRoot','WINDIR','SystemDrive','ProgramFiles','ComSpec','Path','PATHEXT']){
        if(process.env[name]) env[name]=process.env[name];
    }
    for(const name of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP']) env[name]=dir;
    const run=(argv,input='')=>spawnSync(agyExe,argv,{input,env,cwd:dir,windowsHide:true,timeout:12000,encoding:'utf8'});
    const extraDir=path.join(dir,'extra directory');
    fs.mkdirSync(extraDir);
    const missing=run(['--mode','auto','--print']);
    assert.equal(missing.status,2);
    assert.match(missing.stderr,/flag needs an argument: -print/i);
    const print=buildAgentSecurityArgs('agy',{cwd:dir,platform:'win32',prompt:'test text',additionalDirs:[extraDir],guards:{filesystemBoundary:true}});
    const invalidSettings=run(['--settings','{',...print.argv]);
    assert.match(invalidSettings.stderr,/settings must be a JSON object/i);
    assert.doesNotMatch(invalidSettings.stderr,/flags? (provided but not|needs an argument)/i);
    for(const modeArgs of [[],['--mode','auto']]){
        const empty=run([...modeArgs,'--sandbox','--add-dir',extraDir,'--output-format','stream-json','--print','']);
        assert.equal(empty.status,1,empty.error?.message||empty.stderr);
        const result=JSON.parse(empty.stdout.trim()).result;
        assert.match(result.error,/empty prompt/i);
        assert.equal(result.num_turns,0);
        assert.equal(result.usage.total_tokens,0);
    }
    const unsupported=run(['--maestro-unknown-flag','--print','']);
    assert.equal(unsupported.status,2);
    assert.match(unsupported.stderr,/flags? provided but not defined: -maestro-unknown-flag/i);
    const plan=buildAgentSecurityArgs('agy',{cwd:dir,platform:'win32',guards:{filesystemBoundary:true,acpRelay:true}});
    const request={id:1,jsonrpc:'2.0',method:'initialize',
        params:{protocolVersion:1,clientCapabilities:{},clientInfo:{name:'maestro-offline-diagnostics',version:'1'}}};
    const acp=run([...plan.argv,'--disable-telemetry','--gemini-dir','gemini-test','--log-file',path.join(dir,'acp.log')],
        JSON.stringify(request)+'\n');
    assert.equal(acp.status,0,acp.error?.message||acp.stderr);
    const reply=acp.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line)).find(obj=>obj.id===request.id);
    assert.equal(reply?.result?.protocolVersion,1);
    assert.equal(reply?.result?.agentCapabilities?.loadSession,true);
    const help=run(['acp','--help']);
    assert.doesNotMatch(help.stdout+help.stderr,/^\s*--mode\s/m);
    t.diagnostic('AGY '+run(['--version']).stdout.trim()+'; ACP protocol 1, loadSession=true');
});

test('connected-client readiness is explicit, single flight, bounded and invalidatable',async()=>{
    let n=0, answer='ready';
    const probe=createCodexSandboxProbe({platform:'win32',registeredCore:false,liveRequest:async(method,params,{signal})=>{
        assert.equal(method,'windowsSandbox/readiness');assert.deepEqual(params,{});assert.ok(signal);
        n++; await new Promise(r=>setTimeout(r,10));return {status:answer};
    }});
    const [a,b]=await Promise.all([probe.check(),probe.check()]);
    assert.equal(a.source,'live');assert.equal(a.status,'ready');assert.deepEqual(a,b);assert.equal(n,1);
    a.status='other';assert.equal((await probe.check()).status,'ready');
    answer='updateRequired';probe.invalidate();
    assert.equal((await probe.check()).status,'updateRequired');assert.equal(n,2);
    assert.equal((await probe.check({force:true})).status,'updateRequired');assert.equal(n,3);
});

test('timeout, cancellation, bad replies and missing executables have no affirmative readiness',async()=>{
    let aborted=false;
    const probe=createCodexSandboxProbe({platform:'win32',registeredCore:false,timeoutMs:30,liveRequest:(_m,_p,{signal})=>{
        signal.addEventListener('abort',()=>{aborted=true;});return new Promise(()=>{});
    }});
    assert.equal((await probe.check()).detail,'timedOut');assert.ok(aborted);
    const cancel=new AbortController(),pending=probe.check({signal:cancel.signal});
    cancel.abort();assert.equal((await pending).detail,'cancelled');
    assert.equal((await probe.check({signal:cancel.signal})).detail,'cancelled');
    const invalid=createCodexSandboxProbe({platform:'win32',registeredCore:false,liveRequest:async()=>({status:'ok'})});
    assert.equal((await invalid.check()).detail,'invalidProtocol');
    assert.equal((await createCodexSandboxProbe({platform:'win32',executable:null}).check()).detail,'notInstalled');
    assert.equal((await createCodexSandboxProbe({platform:'linux'}).check()).status,'unsupported');
});

test('expired readiness is refreshed, and a timed-out stdio diagnostic exits before its home is removed',async()=>{
    let calls=0, ownedChild, ownedHome;
    const live=createCodexSandboxProbe({platform:'win32',registeredCore:false,cacheMs:5,liveRequest:async()=>{
        calls++;
        return {status:calls===1?'ready':'updateRequired'};
    }});
    assert.equal((await live.check()).status,'ready');
    await new Promise(r=>setTimeout(r,25));
    assert.equal((await live.check()).status,'updateRequired');
    const hanging=createCodexSandboxProbe({platform:'win32',timeoutMs:250,
        executable:process.platform==='win32'?process.execPath:'/test/codex.exe',
        spawnProcess:(_file,_args,opts)=>{
            ownedHome=opts.cwd;
            ownedChild=spawn(process.execPath,['-e','process.stdin.resume();setInterval(()=>{},1000)'],opts);
            return ownedChild;
        }});
    assert.equal((await hanging.check()).detail,'timedOut');
    assert.ok(ownedChild.exitCode!==null || ownedChild.signalCode!==null);
    assert.equal(fs.existsSync(ownedHome),false);
});

test('registered-core live sessions refuse readiness before invoking the supplied transport',async()=>{
    let requests=0;
    const probe=createCodexSandboxProbe({platform:'win32',registeredCore:true,liveRequest:async()=>{
        requests++;
        return {status:'ready'};
    }});
    const result=await probe.check();
    assert.equal(result.status,'unavailable');
    assert.equal(result.detail,'registeredCoreMayRefresh');
    assert.equal(requests,0);
});

test('spawned diagnostics make only the two RPC requests, isolate their home and dispose the child',async()=>{
    let ownedHome;
    const script=[
        "let stage=0;",
        "require('node:readline').createInterface({input:process.stdin}).on('line',l=>{",
        "const x=JSON.parse(l);const sequence=['initialize','initialized','windowsSandbox/readiness'];",
        "if(x.method!==sequence[stage++])process.exit(2);",
        "if(x.id)console.log(JSON.stringify({id:x.id,result:x.id===1?{codexHome:process.env.CODEX_HOME}:{status:'ready'}}));",
        "});",
    ].join('\n');
    const probe=createCodexSandboxProbe({platform:'win32',executable:process.platform==='win32'?process.execPath:'/test/codex.exe',
        windowsSandbox:'elevated',spawnProcess:(_file,args,opts)=>{
            assert.deepEqual(args,['app-server','--listen','stdio://','-c','windows.sandbox="elevated"']);
            assert.equal(opts.shell,false);ownedHome=opts.env.CODEX_HOME;
            assert.equal(path.dirname(ownedHome),os.tmpdir());assert.equal(opts.cwd,ownedHome);
            assert.equal(opts.env.OPENAI_API_KEY,undefined);
            return spawn(process.execPath,['-e',script],opts);
        }});
    const reply=await probe.check();assert.equal(reply.status,'ready');assert.equal(reply.source,'projected');
    assert.equal(fs.existsSync(ownedHome),false);
});

test('installed Windows Codex app-server answers the real stdio readiness RPC in an isolated profile',{
    skip:process.platform!=='win32'||!fs.existsSync(locateCodexExecutable()||''),
},async t=>{
    const r=await createCodexSandboxProbe({windowsSandbox:'elevated',timeoutMs:20000}).check();
    assert.equal(r.source,'projected');assert.ok(['ready','notConfigured','updateRequired'].includes(r.status),JSON.stringify(r));
    t.diagnostic('projected windows.sandbox=elevated: '+r.status);
});
