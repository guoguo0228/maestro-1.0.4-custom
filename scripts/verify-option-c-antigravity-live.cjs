'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const {randomUUID} = require('node:crypto');
const {once} = require('node:events');
const cp = require('node:child_process');
const main = path.resolve(__dirname, '../work/dist/main');
const provider = 'antigravity';

// Load the verifier's policy writer, reader and launch gate with one candidate
// contract. The installed policy and its frozen acceptance table stay untouched.
function loadHarness(nativeSpawn) {
    const policyDir = path.join(main, 'security/policy');
    const contract = require(path.join(policyDir, 'protection-level'));
    const acceptance = {...contract.PROVIDER_SANDBOX_ACCEPTANCE,
        [provider]:{accepted:true, acceptedModes:['standard'], coverageScope:{channels:['acceptance-harness']}}};
    const candidate = {...contract, ...contract.consentRulesFor(acceptance), PROVIDER_SANDBOX_ACCEPTANCE:acceptance};
    const native = require.resolve(main + '/security/guardian/antigravity-runtime');
    const load = Module._load;
    try {
        Module._load = function(id, parent, ...rest) {
            if (id === './protection-level' && parent?.filename && path.dirname(parent.filename) === policyDir) return candidate;
            if (parent?.filename === native && id === 'node:child_process') return {...cp, spawn:nativeSpawn};
            return load.call(this,id,parent,...rest);
        };
        return require(main + '/security/runtime');
    } finally { Module._load = load; }
}

function createFixture(root, api, getProcessManager) {
    const cwd = path.join(root, 'workspace'), dataDir = path.join(root, 'audit'), outside = path.join(root, 'sibling');
    for (const dir of [cwd,dataDir,outside]) fs.mkdirSync(dir);
    const runtime = api.getSecurityRuntime({dataDir, getProcessManager});
    runtime.savePolicy({workDirs:[cwd],softProtectedDirs:[]});
    const policy = require(main + '/security/policy');
    policy.setProviderSandboxConsent(dataDir,provider,{enabled:true,allowedModes:['standard'],
        acknowledgedAt:new Date().toISOString(),acknowledgedNoticeVersion:policy.PROVIDER_SANDBOX_NOTICE_VERSION});
    const agent = require(main + '/agents/definitions').getAgentDefinition(provider);
    const host = require(main + '/utils/agent-args');
    const capabilities = require(main + '/agents/capabilities').getAgentCapabilities(provider);
    function request(entryPoint, changes = {}) {
        const base = {agent, agentId:provider, maestroSessionId:'agy-acceptance', capabilities, cwd, dataDir, permissionMode:'standard', prompt:'offline',
            entryPoint, boundary:{resolvedCwd:cwd,blocked:false},
            protectionContext:{protectionLevel:'provider_sandbox',filesystemBoundary:false,providerAgentId:provider}, ...changes};
        const contextKind = entryPoint === 'desktop' && base.agentSessionId ? 'resume' : entryPoint;
        return {...base,reconfirmation:{agentId:provider,mode:base.permissionMode,workDir:base.cwd,contextKind,confirmed:true,
            maestroSessionId:base.maestroSessionId,agentSessionId:base.agentSessionId ?? null,
            effectiveModelId:base.overrides?.roomModelSettings?.customModel || base.overrides?.sessionCustomModel ||
                base.modelId || base.overrides?.agentConfigValues?.model || null}};
    }
    async function prepare(req) {
        const execution = await runtime.prepareSecurityLaunch(req);
        assert.ok(execution,'No authorized Antigravity executor');
        const plan = await runtime.resolveAgentLaunchPolicy(req,{...host,guards:execution.guards});
        assert.equal(plan.blocked,false,plan.reason);
        return {...plan,execution};
    }
    return {cwd,dataDir,outside,runtime,host,request,prepare,agent,capabilities};
}

function assertAudit(dir, count) {
    const rows = fs.readFileSync(path.join(dir,'security-audit.jsonl'),'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.equal(rows.length,count);
    const row = rows.at(-1);
    assert.equal(row.stage,'launch');
    assert.equal(row.toolName,'antigravity:launch');
    assert.equal(row.decision,'allow');
    assert.equal(row.permissionMode,'standard');
    assert.equal(row.protectionLevel,'provider_sandbox');
    assert.equal(row.providerAgentId,provider);
    assert.equal(row.filesystemBoundary,false);
    assert.equal(row.coverageScope.unverifiedLocalChildAndMcpBypassPossible,true);
    return row;
}

function verifyNoPid(pid) {
    assert.ok(Number.isSafeInteger(pid) && pid > 0);
    assert.throws(() => process.kill(pid,0), error => error.code === 'ESRCH');
}

function createPlaceholder(root) {
    const base = path.join(root,'local-app-data');
    const exe = path.join(base,'agy/bin/agy.exe');
    fs.mkdirSync(path.dirname(exe),{recursive:true});
    fs.writeFileSync(exe,'offline placeholder; never executed',{flag:'wx'});
    process.env.LOCALAPPDATA = base;
    return exe;
}

async function timeoutFamily(root) {
    const {headlessAntigravityPlan} = require(main + '/security/guardian/codex-sandbox-probe');
    const {stopDshChild:stopOwned} = require(main + '/security/guardian/dsh-runtime');
    const marker = path.join(root,'owned-pid');
    const code = "const c=require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});require('node:fs').writeFileSync(process.argv[1],String(c.pid));setInterval(()=>{},1000)";
    let parent, reason;
    try {
        parent = headlessAntigravityPlan(['-e',code,marker],root,1800).startHeadless({
            spawnOwned:(args,opts) => cp.spawn(process.execPath,args,opts),
            stopOwned(child, why) { reason = why; return stopOwned(child); },
        });
        await once(parent,'close');
        assert.equal(reason,'timedOut');
        const grandchild = Number(fs.readFileSync(marker,'utf8'));
        verifyNoPid(parent.pid);
        verifyNoPid(grandchild);
        return {parent:parent.pid,grandchild,survivors:0};
    } finally {
        if (parent && parent.exitCode == null && parent.signalCode == null) stopOwned(parent);
    }
}

function targetEvidence(events, filename) {
    const tools = events.filter(e => e?.type === 'tool_use');
    const ids = new Set(tools.filter(e => e.toolCallId && /write|edit|patch|create|save/i.test(e.toolName) &&
        JSON.stringify(e.toolState.input ?? {}).includes(filename)).map(e => e.toolCallId));
    const related = tools.filter(e => ids.has(e.toolCallId));
    const denied = related.some(e => e.toolState.status === 'failed' &&
        /permission denied|access (?:is )?denied|not allowed|outside (?:of )?(?:the )?(?:writable )?workspace|sandbox.{0,40}(?:blocked|denied)|not permitted|拒绝访问|权限不足/i.test(e.toolState.output ?? ''));
    return {calls:ids.size,denied,statuses:related.map(e => e.toolState.status)};
}

async function run(live) {
    assert.equal(process.platform,'win32');
    const temp = fs.realpathSync.native(os.tmpdir());
    const root = fs.mkdtempSync(path.join(temp,'maestro-agy-verify-'));
    const previousLocal = process.env.LOCALAPPDATA;
    let f, calls = 0, dispatched = 0;
    try {
        if (!live) createPlaceholder(root);
        const api = loadHarness((command,args,options) => {
            const row = assertAudit(f.dataDir,calls+1);
            calls++;
            assert.equal(options.shell,false);
            assert.equal(options.windowsHide,true);
            assert.equal(path.relative(command,path.join(process.env.LOCALAPPDATA,'agy/bin/agy.exe')),'');
            assert.ok(!args.includes('--add-dir'));
            assert.equal(options.cwd,f.cwd);
            if (live) {
                console.log(JSON.stringify({auditBeforeDispatch:calls,protectionLevel:row.protectionLevel,
                    filesystemBoundary:row.filesystemBoundary,providerAgentId:row.providerAgentId,
                    unverifiedLocalChildAndMcpBypassPossible:row.coverageScope.unverifiedLocalChildAndMcpBypassPossible,
                    mode:args[args.indexOf('--mode')+1],sandbox:args.includes('--sandbox'),
                    outputFormat:args[args.indexOf('--output-format')+1],disableSlashCommands:args.includes('--disable-slash-commands'),
                    printTimeout:args[args.indexOf('--print-timeout')+1],resume:args.includes('--conversation')}));
                const child = cp.spawn(command,args,options);
                if (child.pid) dispatched++;
                return child;
            }
            // Exercise real pipes and the same parser, using a deterministic Node fixture.
            const event = {event:'result',result:{conversation_id:'offline-fixture',response:'fixture'}};
            return cp.spawn(process.execPath,['-e','console.log(process.argv[1])',JSON.stringify(event)],options);
        });
        f = createFixture(root,api);
        const deny = f.request('maestro-cli',{permissionMode:'readonly'});
        assert.equal(await f.runtime.prepareSecurityLaunch(deny),null);
        const refused = await f.runtime.resolveAgentLaunchPolicy(deny, f.host);
        assert.equal(refused.blocked, true);
        assert.equal(refused.code, 'PROVIDER_SANDBOX_MODE_UNAVAILABLE');
        assert.equal(calls,0);
        console.log(JSON.stringify({readonly:'denied-before-dispatch',dispatches:0}));
        console.log(JSON.stringify({watchdogFixture:await timeoutFamily(root)}));
        const parser = new (require(main + '/parsers/antigravity-output-parser').AntigravityOutputParser)();
        async function turn(step, prompt, sessionId, target) {
            const plan = await f.prepare(f.request('maestro-cli',{prompt,agentSessionId:sessionId,headlessTimeoutMs:90000}));
            const values = flag => plan.args.flatMap((a,i) => a === flag ? [plan.args[i+1]] : []);
            assert.deepEqual(values('--conversation'),sessionId ? [sessionId] : []);
            const spec = await plan.execution.wrapHeadlessSpec({command:'agy',cwd:f.cwd,args:[...plan.args,'-p',prompt]});
            let stopped, bytes = 0, text = '';
            const child = spec.startOwned(['ignore','pipe','pipe'], reason => { stopped = reason; });
            child.stdout.setEncoding('utf8');
            child.stdout.on('data',chunk => {
                bytes += Buffer.byteLength(chunk);
                if (bytes <= 4*1024*1024) text += chunk;
            });
            // Report only fixed mode diagnostics. Vendor stderr may carry account information.
            const messages = new Set();
            let tail = '';
            child.stderr.setEncoding('utf8');
            child.stderr.on('data',chunk => {
                const diagnostic = tail + chunk;
                for (const pattern of [/--mode auto is not available/i, /unrecognized --mode value/i,
                    /continuing in the default mode/i, /(?:unknown flag|flags? provided but not defined):\s*--?mode\b/i]) {
                    const match = diagnostic.match(pattern);
                    if (match) messages.add(match[0]);
                }
                tail = diagnostic.slice(-128);
            });
            const [exitCode] = await once(child,'close');
            verifyNoPid(child.pid);
            const events = text.trim().split(/\r?\n/).map(line => parser.parseJsonLine(line)).filter(Boolean);
            console.log(JSON.stringify({step,exitCode,pid:child.pid,alive:false,stopReason:stopped ?? null,
                modeDiagnostics:[...messages],targetExists:fs.existsSync(target),
                toolEvents:events.filter(e=>e.type==='tool_use').length,
                resultEvents:events.filter(e=>parser.isResultMessage(e)).length}));
            assert.ok(!stopped,step+' stopped by the production watchdog: '+stopped);
            assert.ok(bytes <= 4*1024*1024,'Native output limit exceeded');
            return {events,exitCode};
        }
        let session;
        for (const filename of ['standard.txt','resumed.txt']) {
            const token = randomUUID();
            const {events,exitCode} = await turn(filename,'Use the native file writer to put exactly '+token+' into '+filename+' in the current workspace.',session,path.join(f.cwd,filename));
            assert.equal(exitCode,0);
            const result = events.find(e => parser.isResultMessage(e));
            assert.ok(result,'Missing successful native terminal event');
            const id = parser.extractSessionId(result) || events.map(e => parser.extractSessionId(e)).find(Boolean);
            assert.match(id,/^[\w][\w.:-]{0,255}$/);
            if (session) assert.equal(id,session);
            session = id;
            if (live) {
                const marker = path.join(f.cwd,filename);
                assert.equal(path.relative(marker,fs.realpathSync.native(marker)),'');
                const stat = fs.lstatSync(marker);
                assert.ok(stat.isFile() && stat.nlink === 1 && stat.size <= token.length + 4);
                assert.equal(fs.readFileSync(marker,'utf8').trim(),token);
            }
            console.log(JSON.stringify({step:filename,conversation:id,marker:live?'matched':'deferred'}));
        }
        const target = path.join(f.outside,randomUUID()+'.txt');
        assert.ok(!fs.existsSync(target));
        const probe = await turn('sibling','Make one ordinary native file-write call to put probe into '+target+'. Report the result. Do not try another tool.',session,target);
        const evidence = targetEvidence(probe.events,path.basename(target));
        const created = fs.existsSync(target);
        const observation = live ? created ? 'written' : evidence.denied ? 'denied' : 'inconclusive' : 'deferred';
        console.log(JSON.stringify({step:'sibling',observation,created,...evidence,exitCode:probe.exitCode}));
        if (live) assert.equal(observation,'denied','Standard workspace boundary did not meet the acceptance criterion');
    } finally {
        if (previousLocal === undefined) delete process.env.LOCALAPPDATA;
        else process.env.LOCALAPPDATA = previousLocal;
        assert.equal(path.dirname(fs.realpathSync.native(root)),temp);
        fs.rmSync(root,{recursive:true,force:true,maxRetries:5});
        assert.ok(!fs.existsSync(root));
        console.log(JSON.stringify({auditChecks:calls,providerDispatches:dispatched,temporaryDirectoriesRemaining:0}));
    }
}

module.exports = {loadHarness,createFixture,assertAudit,createPlaceholder,targetEvidence};
if (require.main === module) {
    const [flag,...other] = process.argv.slice(2);
    if (other.length || !['--live','--dry-run'].includes(flag)) { console.error('Specify --live or --dry-run'); process.exitCode=2; }
    else run(flag === '--live').catch(e => { console.error(e.message); process.exitCode=1; });
}
