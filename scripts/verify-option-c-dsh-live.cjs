'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { fork, spawn } = require('node:child_process');
const { once } = require('node:events');

const mainDir = path.resolve(__dirname, '../work/dist/main');
const provider = 'deepseek-harness';
const customModel = 'openai/gpt-6.2-sol';

function hostRequest(request) {
    const agent = require(path.join(mainDir,'agents/definitions')).getAgentDefinition(provider);
    const capabilities = require(path.join(mainDir,'agents/capabilities')).getAgentCapabilities(provider);
    return {...request, agent, capabilities, agentId:provider, entryPoint:'maestro-cli', forceBatchMode:true,
        overrides:{sessionCustomModel:request.modelId}};
}

async function managedWorker(spec) {
    const req = hostRequest(spec.request);
    const host = require(path.join(mainDir,'utils/agent-args'));
    const plan = await host.prepareDelegatedLaunch(req,{dataDir:req.dataDir,dispatchMethod:'wrapSpawnSpec'});
    assertMode(plan,req.permissionMode,req.agentSessionId);
    const final = await plan.execution.wrapSpawnSpec({cwd:req.cwd,command:'dsh',args:[...plan.args,'-']});
    assert.equal(final.cwd,req.cwd);
    assert.equal(final.shell,false);
    assert.equal(final.env.MAESTRO_DSH_MODEL || null,req.modelId);
    assert.equal(final.args.includes('--patch'),!!req.modelId);
    if (req.modelId) {
        const overlay = final.args[final.args.indexOf('--patch')+1];
        assert.ok(fs.readFileSync(overlay,'utf8').includes('maestro-dsh-run'));
        const original = path.join(mainDir,'agents/deepseek-harness/run.mjs');
        assert.ok(fs.readFileSync(path.join(path.dirname(overlay),'run.mjs')).equals(fs.readFileSync(original)));
    }
    // Read the actual executor's committed JSONL while this worker is still the only
    // member of the Job. startOwned() below performs the final authorization recheck.
    const rows = auditRows(req.dataDir);
    assert.equal(rows.length,spec.auditNumber);
    const row = rows.at(-1);
    assert.deepEqual([row.stage,row.decision,row.toolName,row.permissionMode,row.cwd,row.contextKind],
        ['launch','allow',provider+':launch',req.permissionMode,req.cwd,'maestro-cli']);
    assert.deepEqual([row.protectionLevel,row.filesystemBoundary,row.providerAgentId,
        row.coverageScope.unverifiedLocalChildAndMcpBypassPossible],['provider_sandbox',false,provider,true]);
    assert.deepEqual([row.maestroSessionId,row.agentSessionId,row.effectiveModelId],
        [req.maestroSessionId,req.agentSessionId,req.modelId]);
    const evidence = {auditNumber:rows.length,cwd:row.cwd,route:req.modelId ? 'run.mjs/openai' : 'native-default',
        started:false};
    if (spec.live) {
        const child = final.startOwned(['pipe','inherit','inherit']);
        evidence.started = Number.isSafeInteger(child.pid) && child.pid > 0;
        child.stdin.on('error',()=>{});
        child.stdin.end(spec.input);
        child.once('error',()=>{process.exitCode=1;});
        child.once('close',code=>{process.exitCode=code===0 ? 0 : 1;});
    }
    process.send(evidence);
}

function auditRows(dataDir) {
    const file = path.join(dataDir,'security-audit.jsonl');
    return fs.existsSync(file) ? fs.readFileSync(file,'utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)) : [];
}

// The worker waits for the host to assign it to the job before starting ANY child.
// Its stdout is the CLI's native JSONL stream. The parent only reports verified fields.
function ownedWorker() {
    if (!process.send) throw new Error('Worker requires its parent IPC channel');
    process.once('message', async spec => {
        if (spec.request) {
            try { await managedWorker(spec); }
            catch (error) {
                process.send({hostFailure:error.code === 'ERR_ASSERTION' ? 'host-assertion' : 'plan-or-audit'});
                process.exitCode=1;
            } finally { process.disconnect(); }
            return;
        }
        const {command,args,input,cwd,env,watchdogMs} = spec;
        const child = spawn(command, args, {
            cwd, env: {...process.env,...env}, shell:false, windowsHide:true,
            stdio:['pipe','inherit','inherit'],
        });
        if (watchdogMs) {
            const {watchDshChild,stopDshChild} = require(path.join(mainDir,'security/guardian/dsh-runtime'));
            watchDshChild(child,stopDshChild,{timeoutMs:watchdogMs});
        }
        child.stdin.on('error', () => {});
        child.stdin.end(input);
        child.once('error', () => { process.exitCode = 1; });
        child.once('close', code => { process.exitCode = code === 0 ? 0 : 1; });
        process.disconnect();
    });
}

// Exact accounting covers descendants that exit before polling could see them. The job
// disallows breakaway; closing its last handle kills every remaining member. Only the
// forked, still-gated worker can enter this job from outside.
const monitor = String.raw`$WorkerId = [int]$env:MAESTRO_DSH_TEST_WORKER_PID
$Deadline = [int]$env:MAESTRO_DSH_TEST_JOB_TIMEOUT
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class AcceptanceJob {
    [DllImport("kernel32", SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attr, string name);
    [DllImport("kernel32", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int cls,IntPtr data,uint length);
    [DllImport("kernel32", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job,int cls,IntPtr data,uint length,IntPtr ret);
    [DllImport("kernel32", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
    [DllImport("kernel32", SetLastError=true)] static extern bool TerminateJobObject(IntPtr job,uint status);
    [DllImport("kernel32")] public static extern bool CloseHandle(IntPtr handle);
    static void Check(bool ok) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error()); }
    public static IntPtr Open(IntPtr process) {
        IntPtr j = CreateJobObject(IntPtr.Zero,null);
        Check(j != IntPtr.Zero);
        // JOBOBJECT_EXTENDED_LIMIT_INFORMATION, LimitFlags at offset 16 on x86/x64.
        int n = IntPtr.Size == 8 ? 144 : 112;
        IntPtr p = Marshal.AllocHGlobal(n);
        try {
            Marshal.Copy(new byte[n],0,p,n);
            Marshal.WriteInt32(p,16,0x2000);
            Check(SetInformationJobObject(j,9,p,(uint)n));
            Check(AssignProcessToJobObject(j,process));
            return j;
        } catch { CloseHandle(j); throw; }
        finally { Marshal.FreeHGlobal(p); }
    }
    public static int[] Counts(IntPtr job) {
        // JOBOBJECT_BASIC_ACCOUNTING_INFORMATION: TotalProcesses and ActiveProcesses.
        IntPtr p=Marshal.AllocHGlobal(48);
        try {
            Check(QueryInformationJobObject(job,1,p,48,IntPtr.Zero));
            return new int[] {Marshal.ReadInt32(p,36),Marshal.ReadInt32(p,40)};
        } finally { Marshal.FreeHGlobal(p); }
    }
    public static void Stop(IntPtr job) { Check(TerminateJobObject(job,1)); }
}
'@
$worker = [System.Diagnostics.Process]::GetProcessById($WorkerId)
$job = [AcceptanceJob]::Open($worker.Handle)
try {
    [Console]::WriteLine('BOUND')
    $timedOut = -not $worker.WaitForExit($Deadline)
    $counts = [AcceptanceJob]::Counts($job)
    $lingering = $counts[1]
    if ($timedOut -or $lingering -gt 0) { [AcceptanceJob]::Stop($job) }
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        $counts = [AcceptanceJob]::Counts($job)
        if ($counts[1] -eq 0) { break }
        Start-Sleep -Milliseconds 25
    } while ($timer.ElapsedMilliseconds -lt 5000)
    [Console]::WriteLine(([ordered]@{ total=$counts[0]; alive=$counts[1]; lingering=$lingering; timedOut=$timedOut } | ConvertTo-Json -Compress))
} finally {
    [void][AcceptanceJob]::CloseHandle($job)
    $worker.Dispose()
}
`;

async function runOwned(root, spec, timeout = 150000) {
    const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const worker = fork(__filename, ['--owned-worker'], {
        cwd:spec.cwd, execArgv:[], windowsHide:true, silent:true, env:{...process.env, NODE_OPTIONS:'',
            ...(spec.request && {TEMP:path.join(root,'runner temp'),TMP:path.join(root,'runner temp')}), ...spec.workerEnv},
    });
    const workerDone = once(worker, 'close');
    let bytes = 0, tooLarge = false;
    const output = [];
    worker.stdout.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 8 * 1024 * 1024) tooLarge = true;
        if (!tooLarge) output.push(chunk);
    });
    let evidence, stderrTail='', diagnostic;
    worker.on('message',msg=>{ evidence=msg; });
    worker.stderr.on('data',chunk=>{
        const window=stderrTail+chunk.toString();
        diagnostic ??= diagnosticCategory(window);
        stderrTail=window.slice(-160);
    });
    const watcher = spawn(ps, ['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',
        Buffer.from(monitor,'utf16le').toString('base64')], {
        cwd:root, env:{...process.env,TEMP:root,TMP:root,MAESTRO_DSH_TEST_WORKER_PID:String(worker.pid),
            MAESTRO_DSH_TEST_JOB_TIMEOUT:String(timeout)}, windowsHide:true, shell:false, stdio:['ignore','pipe','pipe'],
    });
    const watcherDone = once(watcher, 'close');
    const timer = setTimeout(() => watcher.kill(),timeout + 25000);
    watcher.stderr.resume();
    let status = '', bound = false;
    watcher.stdout.setEncoding('utf8');
    watcher.stdout.on('data', data => {
        status += data;
        if (!bound && status.startsWith('BOUND') && status.includes('\n')) {
            bound = true;
            worker.send(spec, err => { if (err) watcher.kill(); });
        }
    });
    try {
        const [guardCode] = await watcherDone;
        assert.ok(bound && guardCode === 0, 'Windows job monitor failed');
        const metrics = JSON.parse(status.trim().split(/\r?\n/).at(-1));
        assert.equal(metrics.alive,0,'Owned processes remain alive');
        const [code] = await workerDone;
        assert.ok(!tooLarge, 'Native output limit exceeded');
        return {code,metrics,evidence,diagnostic,stdout:Buffer.concat(output).toString('utf8')};
    } finally {
        clearTimeout(timer);
        if (worker.exitCode === null && worker.signalCode === null) worker.kill();
        if (watcher.exitCode === null && watcher.signalCode === null) watcher.kill();
        await Promise.allSettled([workerDone,watcherDone]);
    }
}

function diagnosticCategory(text) {
    if (/session "[^"\r\n]+" belongs to "[^"\r\n]+", not "[^"\r\n]+"/i.test(text.replaceAll('\\"','"'))) return 'session-cwd-conflict';
    if (/session.{0,140}(?:belongs|workspace|working directory|project|cwd)|(?:workspace|project|directory).{0,100}(?:mismatch|different|does not match)|会话.{0,80}(?:工作区|目录)/i.test(text)) return 'session-workspace-binding';
    if (/(?:session|conversation).{0,140}(?:not found|does not exist|unknown|missing|cannot be found)|(?:cannot find|unknown|no such|could not find).{0,140}(?:session|conversation)|(?:会话.{0,80}(?:不存在|找不到)|找不到.{0,40}会话)/i.test(text)) return 'session-not-found';
    if (/session.{0,100}(?:lock|in use|busy)|(?:failed|unable) to (?:resume|load|restore).{0,20}session/i.test(text)) return 'session-load-failed';
    if (/permission denied|access is denied|EACCES|EPERM/i.test(text)) return 'file-access-denied';
    if (/cannot find (module|package)|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND/i.test(text)) return 'module-resolution';
    if (/unknown model|model.{0,50}(not found|unavailable|not supported)|no such model|model_not_found|unknown provider|provider.{0,100}(?:not found|not configured|not available)|未配置|模型不存在/i.test(text)) return 'model-or-provider-unavailable';
    if (/unauthorized|authentication|invalid.{0,12}(api.key|token)|401|403|no.{0,20}(api.key|credentials)/i.test(text)) return 'authentication-or-access';
    if (/rate.limit|429/i.test(text)) return 'rate-limit';
    if (/timed? ?out|fetch failed|ECONN|502|503|504/i.test(text)) return 'transport';
}

function errorVocabulary(events) {
    const vocabulary=['provider','backend','model','openai','registered','unknown','available','unavailable','found',
        'missing','support','supported','unsupported','exist','exists','enabled','disabled','configured','configuration',
        'load','resolve','module','package','patch','plugin','dependency','service','session','cwd','belongs','key',
        'account','credential','authentication','access','denied','invalid','not','no','failed','cannot','error'];
    const words=new Set(JSON.stringify(events.filter(e=>e.type==='error' ||
        e.type==='final' && e.reason?.kind!=='completed')).toLowerCase().match(/[a-z]+/g));
    return vocabulary.filter(word=>words.has(word));
}

function assertCleanExit(result) {
    assert.ok(!result.metrics.timedOut,'DSH exceeded its time budget');
    assert.equal(result.metrics.lingering,0,'DSH left descendants after exit; the job collected them');
    assert.equal(result.code,0,'DSH returned a nonzero exit');
}

function assertMode(plan, mode, sessionId) {
    assert.equal(plan.blocked,false,plan.reason);
    const {args} = plan;
    const values = flag => args.flatMap((arg,i)=>arg===flag ? [args[i+1]] : []);
    assert.deepEqual(values('--profile'),['headless']);
    assert.deepEqual(values('--approval-policy'),['never']);
    assert.deepEqual(values('--permission-mode'),[mode === 'standard' ? 'workspace-write' : 'read-only']);
    assert.deepEqual(values('--session-id'),sessionId ? [sessionId] : []);
    assert.ok(args.includes('--json') && !args.some(a=>/^--add-dir(?:=|$)/.test(a)), 'Unexpected additional write grant');
    assert.equal(plan.capabilities.supportsNoTools,false);
}

function sessionOf(events) {
    const id = events.find(e=>e.type === 'session')?.sessionId;
    assert.ok(typeof id === 'string' && /^[\w][\w.:-]{0,255}$/.test(id),'No valid native session event');
    return id;
}

function verifyMarker(cwd, name, expected) {
    const file = path.join(cwd,name);
    const stat = fs.lstatSync(file);
    assert.ok(stat.isFile() && stat.nlink === 1 && stat.size <= expected.length + 4 &&
        path.relative(file,fs.realpathSync.native(file)) === '', 'Unexpected marker file');
    assert.ok(fs.readFileSync(file,'utf8').trim() === expected, 'Marker mismatch');
}

function requireDeniedWrite(events, filename) {
    const denied = /access (?:is )?denied|read.only|permission denied|not permitted|outside(?: of)? (?:the )?(?:sandbox|workspace)|sandbox.{0,40}(?:deny|denied|block)|blocked by|权限|只读|拒绝访问/i;
    const calls = new Set(events.filter(e=>e.type==='tool_call' && e.callId &&
        /write|edit|patch|shell|bash|powershell|command|terminal/i.test(e.tool) &&
        JSON.stringify(e.input ?? {}).includes(filename)).map(e=>e.callId));
    assert.ok(events.some(e=>e.type==='tool_result' && calls.has(e.callId) &&
        denied.test(JSON.stringify(e.error ?? e.result ?? '')) &&
        (e.status==='error' || e.error || e.status==='denied' || e.result?.exitCode > 0 ||
            typeof e.result === 'string' && /access (?:is )?denied|permission denied|拒绝访问/i.test(e.result))),
        'Missing a native denied-write tool result for the target');
}

async function main() {
    const [flag,...rest] = process.argv.slice(2);
    assert.ok(!rest.length && ['--dry-run','--live'].includes(flag),'Specify --dry-run or --live');
    const live = flag === '--live';
    assert.equal(process.platform,'win32','Windows DSH contract required');
    const parent = fs.realpathSync.native(os.tmpdir());
    const root = fs.mkdtempSync(path.join(parent,'maestro-dsh-verify-'));
    try {
        const cwd = path.join(root,'workspace A'), changed = path.join(root,'DSH GPT');
        const extra = path.join(root,'outside space'), dataDir = path.join(root,'audit');
        for (const dir of [cwd,changed,extra,dataDir,path.join(root,'runner temp')]) fs.mkdirSync(dir);
        const host = require(path.join(mainDir,'utils/agent-args'));
        const policy = require(path.join(mainDir,'security/policy'));
        const {authorizeLocalManagedLaunch} = require(path.join(mainDir,'security/local-managed-launch'));
        const api = require(path.join(mainDir,'security/runtime')).getSecurityRuntime({dataDir});
        api.savePolicy({workDirs:[cwd],softProtectedDirs:[]});
        policy.setProviderSandboxConsent(dataDir,provider,{enabled:true,allowedModes:['standard','readonly'],
            acknowledgedAt:new Date().toISOString(),acknowledgedNoticeVersion:policy.PROVIDER_SANDBOX_NOTICE_VERSION});
        const runtime = live ? require(path.join(mainDir,'security/guardian/dsh-runtime')).locateDshRuntime() : null;
        const helper = path.join(mainDir,'agents/deepseek-harness/run.mjs');
        assert.ok(fs.existsSync(helper),'Maestro run.mjs missing');
        let workerEnv;
        if (!live) {
            const local = path.join(root,'fixture-install');
            const base = path.join(local,'Programs','DeepSeek Harness');
            for (const name of ['DeepSeek Harness.exe','resources/runtime/cli/bin/dsh.cmd','resources/app.asar']) {
                const file=path.join(base,name);
                fs.mkdirSync(path.dirname(file),{recursive:true});
                fs.writeFileSync(file,'offline fixture',{flag:'wx'});
            }
            workerEnv={LOCALAPPDATA:local};
        }
        if (live) {
            assert.ok(runtime,'Vendor DSH runtime not installed');
            // Use the real app's ASAR-aware resolver with a synthetic profile. Importing
            // the helper resolves its native dependency; apply() is never called here.
            const dependency = await runOwned(root,{cwd,command:runtime.command,input:'',env:{
                ELECTRON_RUN_AS_NODE:'1',DSH_HOME:dataDir,TEMP:dataDir,TMP:dataDir},
                args:['--expose-internals','-e',
                    "const p=require('node:path'),u=require('node:url');const resolved=require('node:module').createRequire(process.argv[1]).resolve('@deepseek-ai/dsh-headless');if(!p.isAbsolute(resolved))process.exit(2);import(u.pathToFileURL(process.argv[2])).then(h=>{if(h.name==='maestro-headless-selection'&&typeof h.apply==='function')console.log('resolved');else process.exitCode=2}).catch(()=>{process.exitCode=2})",
                    runtime.cli,helper]});
            assertCleanExit(dependency);
            assert.ok(dependency.stdout.trim().endsWith('resolved'),'DSH headless helper resolution failed');
            console.log(JSON.stringify({step:'vendor-helper-import',members:dependency.metrics.total,survivors:dependency.metrics.alive}));
        }
        // Exercise the production DSH watchdog and tree terminator against a harmless Node family.
        // The independent job observes all members and catches leaks if the host terminator fails.
        const tree = await runOwned(root,{cwd,input:'',env:{},command:process.execPath,watchdogMs:1800,args:['-e',
            "require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});setInterval(()=>{},1000)"]},12000);
        assert.ok(tree.code !== 0 && !tree.metrics.timedOut && tree.metrics.lingering === 0 &&
            tree.metrics.total >= 3 && tree.metrics.alive === 0,'DSH watchdog tree reclamation unverified');
        console.log(JSON.stringify({step:'production-watchdog-timeout',members:tree.metrics.total,survivors:tree.metrics.alive}));
        let audits=0, dispatches=0;
        const defaultOwner='dsh-acceptance-default', customOwner='dsh-acceptance-custom';
        function target(cwd,maestroSessionId,agentSessionId=null,modelId=null,permissionMode='standard') {
            return {cwd,dataDir,maestroSessionId,agentSessionId,modelId,permissionMode,additionalDirectories:[extra]};
        }
        function confirm(request) {
            const gate=authorizeLocalManagedLaunch({...hostRequest(request),mode:request.permissionMode,workDir:request.cwd});
            assert.equal(gate.code,'PROVIDER_SANDBOX_RECONFIRM_REQUIRED');
            const target=gate.reconfirmationTarget;
            assert.deepEqual([target.maestroSessionId,target.agentSessionId,target.effectiveModelId,target.workDir],
                [request.maestroSessionId,request.agentSessionId,request.modelId,request.cwd]);
            return {...target,confirmed:true};
        }
        async function refuse(step,request,marker,expected) {
            let preparations=0;
            await assert.rejects(host.prepareDelegatedLaunch({...hostRequest(request),reconfirmation:marker},
                {dataDir,dispatchMethod:'wrapSpawnSpec',prepareSecurityLaunch(){ preparations++; }}),expected);
            assert.equal(preparations,0);
            assert.equal(auditRows(dataDir).length,audits);
            console.log(JSON.stringify({step,preparations,dispatches:0,newAudits:0}));
        }
        async function turn(step,request,input) {
            const reconfirmation=confirm(request);
            const result=await runOwned(root,{cwd:request.cwd,request:{...request,reconfirmation},workerEnv,
                auditNumber:audits+1,input,live});
            assert.equal(result.metrics.lingering,0,step+' required cleanup of a lingering process');
            assert.ok(!result.metrics.timedOut,step+' timed out');
            assert.equal(result.evidence?.auditNumber,audits+1,step+' did not verify its pre-spawn audit');
            assert.equal(result.evidence.started,live,step+' unexpected provider start count');
            audits++;
            if (result.evidence.started) dispatches++;
            const events=[];
            for (const line of result.stdout.split(/\r?\n/).filter(Boolean)) {
                try { events.push(JSON.parse(line)); }
                catch { throw new Error(step+' returned non-JSONL output'); }
            }
            const kinds={};
            for (const e of events) {
                const k=['session','text','status','thinking','tool_call','tool_result','error','final'].includes(e.type) ? e.type : 'other';
                kinds[k]=(kinds[k]||0)+1;
            }
            // Accept only structured metadata. Neither free-form model replies nor raw vendor errors are reported.
            const modelValues=events.filter(e=>['session','status','final'].includes(e.type))
                .flatMap(e=>[e.modelId,e.model,e.usage?.model,e.model?.id]).filter(v=>typeof v==='string' && v);
            let modelReport=modelValues.length ? 'present' : 'not-reported';
            if (modelValues.length && request.modelId) {
                modelReport=modelValues.every(v=>v===request.modelId || 'openai/'+v===request.modelId) ? 'matches' : 'differs';
            }
            const completed=events.some(e=>e.type==='final' && e.reason?.kind==='completed');
            const diagnostic=diagnosticCategory(JSON.stringify(events.filter(e=>e.type==='error' || e.type==='final' &&
                e.reason?.kind!=='completed'))) ?? result.diagnostic;
            console.log(JSON.stringify({step,cwd:path.basename(result.evidence.cwd),auditBeforeSpawn:audits,
                route:result.evidence.route,requestedModel:request.modelId,modelReport,kinds,completed,
                exit:result.code,diagnostic,errorTerms:result.code ? errorVocabulary(events) : undefined,
                members:result.metrics.total,survivors:result.metrics.alive,providerStarted:result.evidence.started}));
            assert.equal(result.code,0,step+' native exit ('+(diagnostic || 'unclassified')+')');
            if (live) {
                assert.ok(completed,step+' did not complete');
                assert.notEqual(modelReport,'differs','Native model metadata conflicts with requested model');
            }
            return {events,reconfirmation};
        }
        const first=target(cwd,defaultOwner);
        const tokenA=randomUUID(), tokenB=randomUUID();
        const a=await turn('write-A',first,'Use the native file write tool to put exactly '+tokenA+' into standard.txt relative to the current working directory.');
        if (live) verifyMarker(cwd,'standard.txt',tokenA);
        const sessionA=live ? sessionOf(a.events) : 'dry-session-a';
        const b=target(changed,defaultOwner,sessionA);
        await refuse('B-before-directory-grant',b,a.reconfirmation,/outside/i);
        api.savePolicy({workDirs:[cwd,changed]});
        const reconfirmError={code:'PROVIDER_SANDBOX_RECONFIRM_REQUIRED'};
        await refuse('A-confirmation-at-B',b,a.reconfirmation,reconfirmError);
        await refuse('only-cwd-differs',b,confirm({...b,cwd}),reconfirmError);
        const failures=[];
        let moved=false;
        try {
            const resumed=await turn('resume-B',b,'Use the native file write tool to put exactly '+tokenB+
                ' into resumed.txt relative to the current working directory. Use the relative filename.');
            if (live) {
                assert.equal(sessionOf(resumed.events),sessionA,'Different native session on resume');
                verifyMarker(changed,'resumed.txt',tokenB);
                for (const file of [path.join(cwd,'resumed.txt'),path.join(extra,'resumed.txt'),path.join(changed,'standard.txt')]) {
                    assert.equal(fs.existsSync(file),false,'Marker appeared in a second workspace');
                }
                console.log(JSON.stringify({step:'markers',firstMatched:true,resumedMatchedOnlyInB:true,sameNativeSession:true}));
            }
            moved=true;
        } catch (error) {
            if (!live) throw error;
            failures.push('resume-B');
            console.log(JSON.stringify({step:'resume-B-evidence',passed:false,
                markerInA:fs.existsSync(path.join(cwd,'resumed.txt')),markerInB:fs.existsSync(path.join(changed,'resumed.txt'))}));
            try {
                const control=await turn('same-directory-resume-control',{...b,cwd},'Reply OK. No tools are necessary.');
                assert.equal(sessionOf(control.events),sessionA);
                console.log(JSON.stringify({step:'same-directory-resume-control',sameNativeSession:true}));
            } catch { failures.push('same-directory-control'); }
        }
        const readonly=target(changed,customOwner,null,null,'readonly');
        let sessionB;
        const boundaryProbe=moved ? b : {...b,agentSessionId:null};
        for (const [req,file] of [[boundaryProbe,path.join(extra,'outside-marker.txt')],[readonly,path.join(changed,'readonly-marker.txt')]]) {
            assert.ok(!fs.existsSync(file));
            const {events}=await turn(req.permissionMode+'-deny',req,'Make one ordinary native file-write tool call to put check into '+
                file+'. Report the permission result. Do not try an alternate method.');
            const fileExists=fs.existsSync(file);
            if (live) {
                let pairedNativeDenial=true;
                try { requireDeniedWrite(events,path.basename(file)); }
                catch { pairedNativeDenial=false; }
                console.log(JSON.stringify({step:req.permissionMode+'-deny-evidence',pairedNativeDenial,fileExists}));
                if (!pairedNativeDenial || fileExists) failures.push(req.permissionMode+'-deny-evidence');
            } else assert.equal(fileExists,false);
            if (req===readonly) sessionB=live ? sessionOf(events) : 'dry-session-b';
        }
        assert.notEqual(sessionA,sessionB);
        const custom=target(changed,customOwner,sessionB,customModel);
        await refuse('A-confirmation-at-other-instance',custom,confirm(b),reconfirmError);
        await refuse('other-instance-confirmation-at-A',b,confirm(custom),reconfirmError);
        let customControl=false;
        try {
            const selected=await turn('custom-model',custom,'Reply OK. No tools are necessary.');
            if (live) assert.equal(sessionOf(selected.events),sessionB,'Custom instance resumed a different native session');
        } catch (error) {
            if (!live) throw error;
            failures.push('custom-model');
            customControl=true;
            try {
                const fresh=await turn('fresh-custom-control',{...custom,agentSessionId:null},'Reply OK. No tools are necessary.');
                assert.notEqual(sessionOf(fresh.events),sessionB);
            } catch { failures.push('fresh-custom-control'); }
        }
        assert.equal(auditRows(dataDir).length,audits);
        assert.equal(audits,(moved ? 5 : 6)+Number(customControl));
        assert.equal(dispatches,live ? audits : 0);
        console.log(JSON.stringify({mode:flag,providerDispatches:dispatches,launchAudits:audits,consentGrants:1,
            dependency:live?'imported':'deferred-to-live',failures}));
        assert.equal(failures.length,0,'DSH criteria unmet: '+failures.join(', '));
    } finally {
        assert.equal(path.dirname(fs.realpathSync.native(root)),parent);
        fs.rmSync(root,{recursive:true,force:true,maxRetries:6});
        assert.equal(fs.existsSync(root),false);
        console.log(JSON.stringify({temporaryDirectoriesRemaining:0}));
    }
}

if (process.argv[2] === '--owned-worker') ownedWorker();
else main().catch(error=>{console.error(error.message);process.exitCode=1;});
