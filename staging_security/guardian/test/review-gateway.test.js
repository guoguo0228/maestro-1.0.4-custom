'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createReviewGateway, approvalSubject } = require('../review-gateway');
const { createApprovalLedger } = require('../../policy/approval-ledger');
const { readAuditEntries } = require('../../policy/audit-log');
const { canonicalDigest } = require('../../policy/tool-classifier');

// All writable roots are siblings in a fresh temp directory. Making dataDir a
// child of the work zone would hide accidental sharing of policy state.
function fixture(t, overrides = {}) {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-gateway-'));
    t.after(() => fs.rmSync(base, { recursive: true, force: true }));
    const cwd = path.join(base, 'work area');
    const soft = path.join(cwd, 'protected project');
    const dataDir = path.join(base, 'app data');
    fs.mkdirSync(soft, { recursive: true });
    fs.mkdirSync(dataDir);
    const context = {
        cwd, policyConfig: { workDirs: [cwd], softProtectedDirs: [soft] },
        subject: 's', requestId: 'r', interactive: true, userIntent: 'Review the specified local change.'
    };
    const gateway = createReviewGateway({
        dataDir, execPolicy: { check: async () => ({ decision: 'no_match' }) }, ...overrides
    });
    return {
        cwd, soft, dataDir, context,
        evaluate: (toolName, input, extra = {}) =>
            gateway.evaluate({ toolName, input }, { ...context, ...extra })
    };
}

function assertDecision(result, expected, stage) {
    assert.equal(result.decision, expected, JSON.stringify(result));
    if (stage) assert.equal(result.stage, stage, JSON.stringify(result));
    assert.match(result.canonicalDigest, /^[0-9a-f]{64}$/iu);
    assert.ok(['unknown', 'low', 'medium', 'high'].includes(result.userAuthorization));
    assert.ok(['low', 'medium', 'high', 'critical'].includes(result.risk));
    assert.ok(['READ', 'WRITE', 'DESTRUCTIVE', 'UNKNOWN'].includes(result.tier));
    assert.ok(['work_zone', 'session_dir', 'soft_protected', 'outside', 'hard_redline'].includes(result.zone));
    assert.ok(typeof result.reason === 'string' && result.reason.trim());
    assert.ok(typeof result.summary === 'string' && result.summary.trim());
    assert.ok(Array.isArray(result.paths));
    assert.ok(Number.isFinite(result.latencyMs) && result.latencyMs >= 0);
}

function fixedAssessment(decision = 'allow') {
    return JSON.stringify({
        risk: 'medium', userAuthorization: 'high', decision, reason: 'Reviewed the scope.'
    });
}

test('agent tool review denies the store directory itself and its records with a legacy host snapshot', async t => {
    const f = fixture(t, { invoker: () => assert.fail('store access must not invoke a model') });
    const store = path.join(f.cwd, 'active-store');
    fs.mkdirSync(store);
    fs.writeFileSync(path.join(f.dataDir, 'maestro-bootstrap.json'), JSON.stringify({ customSyncPath: store }));
    const policy = require('../../policy/path-boundary');
    policy.saveSecurityPolicy(f.dataDir, {workDirs: [f.cwd]});
    const host = policy.loadSecurityPolicy(f.dataDir);
    assert.equal(host.protectedStoragePath, store);
    assert.ok(!host.hardRedlineDirs.includes(store));
    for (const target of [store, path.join(store, 'maestro-sessions.json')]) {
        assertDecision(await f.evaluate('fs:writeFile', {path:target}, {policyConfig:host}), 'deny', 'redline');
    }
    assertDecision(await f.evaluate('fs:writeFile', {path:path.join(f.cwd, 'ordinary.txt')}, {policyConfig:host}),
        'allow', 'boundary');
});

test('ordinary local reads and writes skip the model and persist both decisions', async t => {
    let reviews = 0;
    const f = fixture(t, { invoker: async () => { reviews++; return fixedAssessment(); } });
    const target = path.join(f.cwd, 'notes.txt');
    const read = await f.evaluate('fs:read', { path: target });
    const write = await f.evaluate('fs:write', { path: target, content: 'test data' });
    assertDecision(read, 'allow');
    assertDecision(write, 'allow');
    assert.deepEqual([read.tier, write.tier], ['READ', 'WRITE']);
    assert.equal(read.zone, 'work_zone');
    assert.equal(write.zone, 'work_zone');
    assert.equal(reviews, 0);
    const logs = fs.readdirSync(f.dataDir, { recursive: true }).filter(file => file.endsWith('.jsonl'));
    const entries = (await Promise.all(logs.map(file =>
        readAuditEntries(path.join(f.dataDir, file))))).flat();
    for (const result of [read, write]) {
        assert.ok(entries.some(entry => entry.canonicalDigest === result.canonicalDigest &&
            entry.decision === result.decision && entry.tier === result.tier && entry.zone === result.zone),
            'missing persisted decision or metadata');
    }
});

test('local Electron argument slots and C named payloads cover ordinary file operations without AI', async t => {
    let reviews = 0;
    const f = fixture(t,{invoker:async () => { reviews++; return fixedAssessment(); }});
    const document = path.join(f.cwd,'existing note.md');
    const created = path.join(f.cwd,'not yet created');
    fs.writeFileSync(document,'original');
    const cases = [
        ['fs:readFile',[document,undefined,'read-42']], ['fs:stat',[document]],
        ['fs:writeFile',[created,'new content']], ['fs:writeImageFile',[created,'data:image/png;base64,YQ==']],
        ['fs:mkdir',[created]], ['fs:copyPath',[document,created,{overwrite:false}]], ['fs:rename',[document,created]],
        ['fs:copyPath',{sourcePath:document,destPath:created}], ['fs:rename',{targetPath:document,destPath:created}],
        ['fs:readFile',{path:document}], ['fs:writeFile',{path:created}]
    ];
    for (const [tool,input] of cases) {
        const result = await f.evaluate(tool,input);
        assertDecision(result,'allow','boundary');
        assert.equal(result.canonicalDigest,canonicalDigest(tool,input));
    }
    assert.equal(reviews,0);
    for (const tool of ['fs:rename','fs:copyPath']) {
        assertDecision(await f.evaluate(tool,[document,path.join(f.cwd,'.env')]),'deny','redline');
        assertDecision(await f.evaluate(tool,{targetPath:path.join(f.cwd,'.env'),destPath:created}),'deny','redline');
    }
});

test('directory browsing, item count and size need an execution-side guard, even for a missing directory', async t => {
    const f = fixture(t,{invoker:async () => fixedAssessment()});
    const guarded = {descendantsGuarded:true};
    for (const [tool,input] of [
        ['fs:readDir',[f.cwd]], ['fs:readDirTree',[f.cwd,{maxDepth:12,maxEntries:1000000,expandedPaths:['docs'],
            ignorePatterns:['build'],honorGitignore:true}]],
        ['fs:countItems',{path:f.cwd}], ['fs:directorySize',[f.cwd,null,['build'],true]],
        ['fs:readDirTree',{path:path.join(f.cwd,'not-created')}]
    ]) {
        assertDecision(await f.evaluate(tool,input),'ask');
        const result = await f.evaluate(tool,input,guarded);
        assertDecision(result,'allow','boundary');
        assert.equal(result.paths.length,1);
    }
    assertDecision(await f.evaluate('fs:readDirTree',{path:f.cwd,descendantsGuarded:true}),'ask');
    assertDecision(await f.evaluate('fs:readDirTree',[path.join(f.cwd,'.ssh'),{}],guarded),'deny','redline');
});

test('archiving requires checked descendants and the exact output selected by the host', async t => {
    const f = fixture(t,{invoker:async () => fixedAssessment()});
    const folder = path.join(f.cwd,'archive input');
    const actual = folder+'-2.zip';
    fs.mkdirSync(folder);
    const trusted = {descendantsGuarded:true,archiveDestination:actual};
    const input = [folder,{}];
    assertDecision(await f.evaluate('fs:compressFolder',input,{descendantsGuarded:true}),'ask');
    assertDecision(await f.evaluate('fs:compressFolder',input,{archiveDestination:actual}),'ask');
    const zip = await f.evaluate('fs:compressFolder',input,trusted);
    assertDecision(zip,'allow','boundary');
    assert.deepEqual(zip.paths,[folder,actual]);
    assertDecision(await f.evaluate('fs:compressFolder',{path:folder},trusted),'allow','boundary');
    assertDecision(await f.evaluate('fs:compressFolder',{targetPath:folder,destPath:folder+'.zip'},trusted),'ask');
    assertDecision(await f.evaluate('fs:compressFolder',input,{...trusted,archiveDestination:path.join(f.cwd,'private.key')}),'deny','redline');
    assertDecision(await f.evaluate('fs:compressFolder',input,{...trusted,archiveDestination:path.join(f.soft,'archive.zip')}),
        'allow','guardian');
    fs.writeFileSync(actual,'existing archive');
    assertDecision(await f.evaluate('fs:compressFolder',input,trusted),'ask');
});

test('policy switches retain ordinary local operations and explicit denies while disabling automated approvals', async t => {
    let reviews = 0;
    const f = fixture(t,{invoker:async () => { reviews++; return fixedAssessment(); },
        execPolicy:{check:async argv => ({decision:argv[1] === 'status' ? 'allow' : 'forbidden'})}});
    const dir = path.join(f.soft,'review.md');
    for (const setting of ['autoReviewEnabled','guardianEnabled']) {
        const policyConfig = {...f.context.policyConfig,[setting]:false};
        const ctx = {policyConfig,commandSandboxed:true};
        assertDecision(await f.evaluate('fs:writeFile',{path:path.join(f.cwd,'public.md')},ctx),'allow','boundary');
        assertDecision(await f.evaluate('fs:writeFile',{path:dir},ctx),'ask','user');
        assertDecision(await f.evaluate('fs:writeFile',{path:dir},{...ctx,interactive:false}),'deny','user');
        assertDecision(await f.evaluate('fs:writeFile',{path:path.join(f.cwd,'.env')},ctx),'deny','redline');
        assertDecision(await f.evaluate('exec_command',{argv:['git','version']},ctx),'deny','execpolicy');
        const command = await f.evaluate('exec_command',{argv:['git','status']},ctx);
        assertDecision(command,setting === 'autoReviewEnabled' ? 'ask' : 'allow',
            setting === 'autoReviewEnabled' ? 'user' : 'execpolicy');
    }
    assert.equal(reviews,0);
});

test('the Electron adapter binds compression to the exact resolved ZIP and refuses unbound or sensitive archives', async t => {
    const {createFsGuard} = require('../../maestro-adapter/fs-guard-wrapper');
    const {evaluateFileOperation} = require('../../policy/path-boundary');
    const f = fixture(t);
    const seen = [];
    const dispatched = [];
    const realGateway = createReviewGateway({dataDir:f.dataDir});

    // A direct caller that does not name the exact archive is not executable,
    // and a non-interactive caller must fail closed rather than ask.
    const unbound = await realGateway.evaluateForApproval(
        {toolName:'fs:compressFolder', input:[f.cwd,{}]},
        {...f.context, interactive:false},
    );
    assert.equal(unbound.review.decision,'deny',JSON.stringify(unbound));

    const adapter = createFsGuard({
        evaluateFileOperation:params => evaluateFileOperation({...params,dataDir:f.dataDir}),
        reviewGateway:{
            async evaluateForApproval(req,ctx) {
                const answer = await realGateway.evaluateForApproval(req,ctx);
                seen.push({
                    tool:req.toolName,
                    decision:answer.review.decision,
                    archiveDestination:ctx.archiveDestination,
                    path:req.input?.path,
                    destPath:req.input?.destPath,
                });
                return answer;
            },
            evaluate:realGateway.evaluate
        },
        dataDir:f.dataDir,defaultCwd:f.cwd,policyConfig:f.context.policyConfig,
        alwaysUseGateway:true,approvalHandler:() => ({behavior:'allow'})
    });
    const source = path.join(f.cwd,'source.txt');
    const dest = path.join(f.cwd,'copy.txt');
    fs.writeFileSync(source,'read-only sample');
    const read = adapter.wrapHandler('fs:readFile',(_event,file) => fs.readFileSync(file,'utf8'));
    assert.equal(await read(null,source),'read-only sample');
    const copy = adapter.wrapHandler('fs:copyPath',(_event,from,to) => ({from,to}));
    assert.deepEqual(await copy(null,source,dest,{overwrite:false}),{from:source,to:dest});

    const folder = path.join(f.cwd,'archive input');
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder,'note.txt'),'safe note');
    const base = path.join(path.dirname(folder),path.basename(folder));
    fs.writeFileSync(`${base}.zip`,'existing archive');
    fs.writeFileSync(`${base}-1.zip`,'second existing archive');
    const expected = `${base}-2.zip`;
    const compress = adapter.wrapHandler('fs:compressFolder',(event,folderPath,options) => {
        dispatched.push({folderPath,options});
        return {ok:true};
    });
    assert.deepEqual(await compress(null,folder,{}),{ok:true});
    assert.equal(dispatched.length,1);
    assert.equal(dispatched[0].folderPath,fs.realpathSync.native(folder));
    assert.equal(dispatched[0].options.resolvedDestPath,expected);

    const compressionReviews = seen.filter(row => row.tool === 'fs:compressFolder');
    assert.equal(compressionReviews.length,1);
    assert.equal(compressionReviews[0].decision,'allow');
    assert.equal(compressionReviews[0].archiveDestination,expected);
    assert.equal(compressionReviews[0].destPath,expected);
    assert.equal(compressionReviews[0].path,fs.realpathSync.native(folder));

    const sensitive = path.join(f.cwd,'sensitive archive');
    fs.mkdirSync(sensitive);
    fs.writeFileSync(path.join(sensitive,'.env'),'SECRET=1');
    let sensitiveDispatched = false;
    const blocked = adapter.wrapHandler('fs:compressFolder',() => {
        sensitiveDispatched = true;
        throw new Error('sensitive archive was dispatched');
    });
    await assert.rejects(() => blocked(null,sensitive,{}), /restricted|blocked|Policy|sensitive/i);
    assert.equal(sensitiveDispatched,false);

    assert.ok(seen.some(row => row.tool === 'fs:readFile' && row.decision === 'allow'));
    assert.ok(seen.some(row => row.tool === 'fs:copyPath' && row.decision === 'allow'));
});

test('a hard redline takes precedence over user-supplied approval and a permissive reviewer', async t => {
    let reviews = 0;
    const f = fixture(t, { invoker: async () => { reviews++; return fixedAssessment(); } });
    const result = await f.evaluate('fs:read', { path: path.join(f.soft, '.env'), approved: true },
        { approvalRequestId: 'abcd1234' });
    assertDecision(result, 'deny', 'redline');
    assert.equal(reviews, 0);
});

test('copy and rename enforce both endpoints, regardless of argument order', async t => {
    const f = fixture(t);
    const safe = path.join(f.cwd, 'document.txt');
    const secret = path.join(f.cwd, 'server.pem');
    for (const tool of ['fs:copy', 'fs:rename']) {
        for (const input of [{ targetPath: safe, sourcePath: secret }, { targetPath: secret, sourcePath: safe }]) {
            assertDecision(await f.evaluate(tool, input), 'deny', 'redline');
        }
    }
    assertDecision(await f.evaluate('fs:rename', {
        targetPath: safe, sourcePath: path.join(f.soft, 'protected.txt')
    }), 'ask');
});

test('copy publishes the most restrictive endpoint zone in either direction, including in the audit log', async t => {
    const f = fixture(t);
    const session = path.join(f.cwd, 'session');
    fs.mkdirSync(session);
    const ctx = {sessionDirs:[session]};
    const roots = [f.cwd, session, f.soft, path.dirname(f.cwd), f.dataDir];
    const zones = ['work_zone', 'session_dir', 'soft_protected', 'outside', 'hard_redline'];
    for (let i = 1; i < roots.length; i++) {
        const lower = path.join(roots[i - 1], 'source.txt');
        const higher = path.join(roots[i], 'dest.txt');
        for (const [sourcePath, destPath] of [[lower, higher], [higher, lower]]) {
            const review = await f.evaluate('fs:copyPath', {sourcePath, destPath}, ctx);
            assert.equal(review.zone, zones[i], JSON.stringify(review));
            assert.equal(review.tier, 'WRITE');
            const [entry] = await readAuditEntries(path.join(f.dataDir, 'security-audit.jsonl'));
            assert.deepEqual([entry.canonicalDigest, entry.tier, entry.zone],
                [review.canonicalDigest, review.tier, review.zone]);
        }
    }
});

test('pathless actions, denied credentials and invalid requests report conservative scope metadata', async t => {
    const f = fixture(t);
    const request = {url:'https://example.invalid/doc'};
    const network = await f.evaluate('web_fetch', request);
    assert.deepEqual([network.tier, network.zone, network.paths], ['READ', 'outside', []]);
    const secret = await f.evaluate('web_fetch', {...request, headers:{Authorization:'test value'}});
    assert.deepEqual([secret.stage, secret.tier, secret.zone], ['redline', 'READ', 'hard_redline']);
    const unknown = await f.evaluate('unregistered_action', {tier:'READ', zone:'work_zone'});
    assert.deepEqual([unknown.tier, unknown.zone], ['UNKNOWN', 'outside']);
    const invalid = await f.evaluate('fs:read', null, {cwd:'relative'});
    assert.deepEqual([invalid.decision, invalid.tier, invalid.zone], ['deny', 'UNKNOWN', 'outside']);
});

test('a mismatched physical target has unverified scope and cannot hide a redline at the other endpoint', async t => {
    const {evaluateFileOperation} = require('../../policy/path-boundary');
    const f = fixture(t, {evaluateFileOperation(params) {
        const result = evaluateFileOperation(params);
        if (path.basename(params.path) === 'mismatched.txt') result.resolvedTarget = path.join(f.cwd, 'unrelated.txt');
        return result;
    }});
    const sourcePath = path.join(f.cwd, 'mismatched.txt');
    const local = await f.evaluate('fs:copyPath', {sourcePath, destPath:path.join(f.cwd, 'out.txt')});
    assert.deepEqual([local.decision, local.stage, local.zone], ['deny', 'boundary', 'outside']);
    const protectedDest = await f.evaluate('fs:copyPath', {sourcePath, destPath:path.join(f.dataDir, 'out.txt')});
    assert.deepEqual([protectedDest.decision, protectedDest.stage, protectedDest.zone], ['deny', 'redline', 'hard_redline']);
});

test('Bash text keeps heuristic parsing in a PowerShell host and cannot inherit a static allow', async t => {
    const {parseCommand} = require('../command-parser');
    let observed;
    const f = fixture(t, {
        async parseCommand(input, options) {
            const parsed = await parseCommand(input, options);
            observed = [options.shell, parsed.source, parsed.ambiguous];
            return parsed;
        },
        execPolicy:{check:async () => ({decision:'allow'})},
        invoker:async () => fixedAssessment()
    });
    const review = await f.evaluate('Bash', {command:'git status'},
        {shell:'powershell', commandSandboxed:true, sessionDirs:[f.cwd]});
    assert.deepEqual(observed, ['bash', 'heuristic', true]);
    assertDecision(review, 'ask', 'fallback');
    assert.equal(review.zone, 'session_dir'); // No explicit path, so the host cwd is the command target.
});

test('an unregistered tool without a reviewer asks interactively and denies in batch', async t => {
    const f = fixture(t);
    const input = { path: path.join(f.cwd, 'ordinary.txt'), approved: true, tier: 'READ' };
    assertDecision(await f.evaluate('third-party-unknown', input), 'ask');
    assertDecision(await f.evaluate('third-party-unknown', input, { interactive: false }), 'deny');
});

test('soft protection reaches the independent reviewer and preserves a request for confirmation', async t => {
    const calls = [];
    const f = fixture(t, { invoker: async options => {
        calls.push(options);
        return fixedAssessment('ask');
    } });
    const result = await f.evaluate('fs:write', { path: path.join(f.soft, 'review.txt'), content: 'update' });
    assertDecision(result, 'ask');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].isGuardianReview, true);
    assert.equal(calls[0].readOnly, true);
    assert.deepEqual(calls[0].tools, []);
});

test('a forbidden rule wins for both argv and a later command in a multi-command AST', async t => {
    const checked = [];
    let reviews = 0;
    const f = fixture(t, {
        invoker: async () => { reviews++; return fixedAssessment(); },
        execPolicy: { check: async argv => {
            checked.push(argv);
            return argv[1] === 'status' ? { decision: 'forbidden', ruleHit: 'deny-status' } : { decision: 'allow' };
        } }
    });
    const context = { commandSandboxed: true };
    assertDecision(await f.evaluate('exec_command', { argv: ['git', 'status'] }, context), 'deny', 'execpolicy');
    checked.length = 0;
    assertDecision(await f.evaluate('exec_command', { command: 'git version; git status' }, context),
        'deny', 'execpolicy');
    assert.ok(checked.some(argv => argv[0] === 'git' && argv[1] === 'version'));
    assert.ok(checked.some(argv => argv[0] === 'git' && argv[1] === 'status'));
    assert.equal(reviews, 0);
});

test('a failed audit write cannot return an allow decision', async t => {
    const f = fixture(t, { appendAuditEntry: async () => ({ ok: false, reason: 'entry_too_large' }) });
    const input = { path: path.join(f.cwd, 'hello.txt') };
    assertDecision(await f.evaluate('fs:read', input, { interactive: false }), 'deny', 'fallback');
    const broken = fixture(t, { appendAuditEntry: async () => { throw Error('disk unavailable'); } });
    assertDecision(await broken.evaluate('fs:read', { path: path.join(broken.cwd, 'hello.txt') },
        { interactive: false }), 'deny', 'fallback');
    const controller = new AbortController();
    const recorded = [];
    const cancelled = fixture(t, {appendAuditEntry:async event => {
        recorded.push(event.decision);
        controller.abort();
        return {ok:true};
    }});
    assertDecision(await cancelled.evaluate('fs:read', {path:path.join(cancelled.cwd, 'hello.txt')},
        {signal:controller.signal}), 'deny','fallback');
    assert.deepEqual(recorded,['allow','deny']);
});

test('a scoped approval authorizes one soft-protected write and replay is denied', async t => {
    const f = fixture(t);
    const toolName = 'fs:write';
    const input = { path: path.join(f.soft, 'draft.txt'), content: 'example' };
    const previous = await f.evaluate(toolName, input);
    assertDecision(previous, 'ask');
    const ledger = createApprovalLedger({ dataDir: f.dataDir });
    const { subject, cwd, requestId } = f.context;
    const request = await ledger.request({
        toolName, args: input, tier: 'WRITE',
        subject: approvalSubject(subject, cwd, previous.paths, requestId), summary: previous.summary
    });
    const grant = await ledger.approve(request.id);
    const extra = { approvalRequestId: grant.id };
    const first = await f.evaluate(toolName, input, extra);
    assertDecision(first, 'allow', 'ledger');
    assert.equal(first.canonicalDigest, previous.canonicalDigest);
    assertDecision(await f.evaluate(toolName, input, extra), 'deny', 'ledger');
});

test('real PowerShell, Codex execpolicy, A boundary and durable audit agree on the same command', {
    skip: process.env.MAESTRO_RUN_NATIVE_SECURITY_TESTS !== '1' || !fs.existsSync(require('../codex-sandbox-probe').locateCodexExecutable() || '') && 'native Windows Codex unavailable'
}, async t => {
    const { createExecPolicyAdapter } = require('../execpolicy-adapter');
    const f = fixture(t);
    const rulesFile = path.join(f.dataDir, 'read-only-source.rules');
    fs.writeFileSync(rulesFile, 'prefix_rule(pattern=["Get-Content"], decision="allow")\n');
    const rules = createExecPolicyAdapter({dataDir:f.dataDir, defaultRulesPath:rulesFile});
    const observed = [];
    const gateway = createReviewGateway({dataDir:f.dataDir, execPolicy:{async check(argv) {
        const match = await rules.check(argv);
        observed.push([argv, match.source]);
        return match;
    }}});
    const request = {toolName:'powershell', input:{command:"Get-Content -LiteralPath '未创建 的文件.txt'"}};
    const ctx = {...f.context, commandSandboxed:true};
    assertDecision(await gateway.evaluate(request, ctx), 'allow', 'execpolicy');
    assert.deepEqual(observed[0], [['Get-Content','-LiteralPath','未创建 的文件.txt'], 'codex']);
    await rules.addExecPolicyRule({pattern:['Get-Content','-LiteralPath'], decision:'forbidden'});
    assertDecision(await gateway.evaluate(request, ctx), 'deny', 'execpolicy');
    assert.deepEqual((await readAuditEntries(path.join(f.dataDir, 'security-audit.jsonl'))).map(e => e.decision),
        ['deny', 'allow']);
});

test('an allow rule and a positive reviewer cannot confer command or directory isolation', async t => {
    const f = fixture(t, {execPolicy:{check:async () => ({decision:'allow'})}, invoker:async () => fixedAssessment()});
    const command = {argv:['git','status']};
    assertDecision(await f.evaluate('exec_command', command), 'ask', 'fallback');
    assertDecision(await f.evaluate('exec_command', {...command, commandSandboxed:true}), 'ask');
    assertDecision(await f.evaluate('exec_command', command, {commandSandboxed:true}), 'allow', 'execpolicy');
    assertDecision(await f.evaluate('exec_command', {...command, workdir:f.soft}, {commandSandboxed:true}), 'ask');
    assertDecision(await f.evaluate('fs:readDir', {dirPath:f.cwd}), 'ask');
    assertDecision(await f.evaluate('fs:readDir', {dirPath:f.cwd}, {descendantsGuarded:true}), 'allow');
    assertDecision(await f.evaluate('fs:write', {path:path.join(f.dataDir, 'event.jsonl')}), 'deny', 'redline');
});

test('a soft-protected create can be reviewed; overwrite, recursive and outside operations cannot be auto-approved', async t => {
    const f = fixture(t, {invoker:async () => fixedAssessment()});
    const newFile = path.join(f.soft, 'current.txt');
    const input = {filePath:newFile, content:'private document text'};
    assertDecision(await f.evaluate('fs:writeFile', input), 'allow', 'guardian');
    fs.writeFileSync(newFile, 'keep existing contents');
    const overwrite = await f.evaluate('fs:writeFile', input);
    assertDecision(overwrite, 'ask');
    assert.equal(overwrite.risk, 'high');
    assertDecision(await f.evaluate('fs:copyPath', {sourcePath:newFile, destPath:path.join(f.cwd, 'copy'),
        options:{overwrite:true}}), 'ask');
    assertDecision(await f.evaluate('fs:write', {path:path.join(path.dirname(f.cwd), 'outside.txt')}), 'ask');
    assertDecision(await f.evaluate('fs:deleteMany', {targetPaths:[newFile, path.join(f.cwd, '.env.test')]}), 'deny', 'redline');
    assertDecision(await f.evaluate('third-party-unknown', {path:newFile}), 'ask');
    const logs = await readAuditEntries(path.join(f.dataDir, 'security-audit.jsonl'));
    assert.ok(!JSON.stringify(logs).includes(input.content));
    assert.equal(fs.readFileSync(newFile, 'utf8'), 'keep existing contents');
});

test('egress with credentials is refused before invoking a reviewer and benign network reads require an egress guard', async t => {
    const calls = [];
    const f = fixture(t, {invoker:async call => { calls.push(call); return fixedAssessment(); }});
    const url = 'https://example.invalid/data';
    assertDecision(await f.evaluate('web_fetch', {url, headers:{Authorization:'test value'}}), 'deny', 'redline');
    assert.equal(calls.length, 0);
    assertDecision(await f.evaluate('web_fetch', {url}), 'ask');
    assertDecision(await f.evaluate('web_fetch', {url}, {networkBoundaryEnforced:true}), 'allow', 'guardian');
    assertDecision(await f.evaluate('web_fetch', {url:url+'?q=unreviewed-string'},
        {networkBoundaryEnforced:true, interactive:false}), 'deny');
    assertDecision(await f.evaluate('http_request', {url, method:'POST', body:'example body'},
        {networkBoundaryEnforced:true, interactive:false}), 'deny');
    assert.ok(!JSON.stringify(calls).includes('example body'));
    assert.ok(!JSON.stringify(calls).includes('unreviewed-string'));
});

test('a later redline blocks a signed grant before consumption; changed scope and payload cannot spend it', async t => {
    const f = fixture(t);
    const toolName = 'fs:write';
    const input = {path:path.join(f.soft, 'safe.txt'), content:'reviewed'};
    const ctx = f.context;
    const before = await f.evaluate(toolName, input);
    const ledger = createApprovalLedger({dataDir:f.dataDir});
    const request = await ledger.request({toolName, args:input, tier:'WRITE', summary:before.summary,
        subject:approvalSubject(ctx.subject, ctx.cwd, before.paths, ctx.requestId)});
    await ledger.approve(request.id);
    const extra = {approvalRequestId:request.id};
    const protectedContext = {...extra, policyConfig:{...ctx.policyConfig, hardRedlineDirs:[f.soft]}};
    assertDecision(await f.evaluate(toolName, input, protectedContext), 'deny', 'redline');
    assertDecision(await f.evaluate(toolName, input, {...extra, requestId:'different-event'}), 'deny', 'ledger');
    assertDecision(await f.evaluate(toolName, {...input, content:'changed'}, extra), 'deny', 'ledger');
    const parallel = await Promise.all([f.evaluate(toolName, input, extra), f.evaluate(toolName, input, extra)]);
    assert.deepEqual(parallel.map(r => r.decision).sort(), ['allow', 'deny']);
});

test('host-created approval prompts bind the effective tier and cannot spend another prompt for the same event', async t => {
    const f = fixture(t);
    const ledger = createApprovalLedger({dataDir:f.dataDir});
    const gateway = createReviewGateway({dataDir:f.dataDir, approvalLedger:ledger});
    const file = path.join(f.cwd, 'existing.txt');
    fs.writeFileSync(file, 'original');
    const request = {toolName:'Write', input:{file_path:file, content:'replacement'}};
    const [first, second] = await Promise.all([gateway.evaluateForApproval(request, f.context),
        gateway.evaluateForApproval(request, f.context)]);
    assertDecision(first.review,'ask');
    assert.deepEqual([first.review.tier, first.review.zone], ['DESTRUCTIVE', 'work_zone']);
    const a = first.approval, b = second.approval;
    assert.notEqual(a.scopeNonce, b.scopeNonce);
    const stored = await ledger.getRequest(a.id);
    assert.equal(stored.tier, 'DESTRUCTIVE');
    assert.ok(!JSON.stringify(stored).includes('replacement'));
    await ledger.approve(a.id);
    await ledger.approve(b.id);
    const spend = (ticket, nonce) => gateway.evaluate(request, {...f.context,
        approvalRequestId:ticket.id, approvalScopeNonce:nonce});
    assertDecision(await spend(a,b.scopeNonce), 'deny','ledger');
    const allowed = await spend(b,b.scopeNonce);
    assertDecision(allowed, 'allow','ledger');
    assert.deepEqual([allowed.tier, allowed.zone], [first.review.tier, first.review.zone]);
    assertDecision(await spend(a,a.scopeNonce), 'allow','ledger');
    assertDecision(await spend(b,b.scopeNonce), 'deny','ledger');
    assertDecision(await gateway.evaluate(request, {...f.context, readOnlyMode:true}), 'deny','boundary');
    assertDecision(await f.evaluate('Read', {file_path:file, offset:0, limit:1}), 'allow','boundary');
});
