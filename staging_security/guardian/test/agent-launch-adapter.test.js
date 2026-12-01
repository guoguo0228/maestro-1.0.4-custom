'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {getAgentDefinition} = require('../../../work/dist/main/agents/definitions');
const {getAgentCapabilities} = require('../../../work/dist/main/agents/capabilities');
const hostArgs = require('../../../work/dist/main/utils/agent-args');
const { buildProviderLaunchPlan } = require('../provider-launch-plan');

const providers = ['codex', 'deepseek-harness', 'antigravity', 'claude-code'];
const bypass = ['--dangerously-bypass-approvals-and-sandbox', '--dangerously-skip-permissions'];
const resumeFlag = {codex:'resume', 'deepseek-harness':'--session-id',
    'claude-code':'--resume', antigravity:'--conversation'};

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-launch-'));
    t.after(() => fs.rmSync(root, {recursive:true, force:true, maxRetries:3}));
    const cwd = path.join(root, 'work area');
    const extra = path.join(root, 'second area');
    const soft = path.join(cwd, 'protected');
    const dataDir = path.join(root, 'app data');
    for (const dir of [cwd, extra, soft, dataDir]) fs.mkdirSync(dir);
    const calls = [];
    const guards = {filesystemBoundary:true, readOnlyFilesystem:true,
        codexSandboxReadiness:{source:'userHome', status:'ready'}};
    const relayContext = {sessionId:'test-session', tabId:'test-tab', userDataDir:dataDir, execPath:process.execPath};
    const relay = ['--permission-prompt-tool', 'mcp__maestro_permissions__approve', '--mcp-config', path.join(dataDir,'relay.json')];
    const deps = {...hostArgs, guards, async preparePermissionRelayArgs(ctx) { calls.push(ctx); return relay; }};
    const defaults = {cwd, dataDir, policyConfig:{workDirs:[cwd], softProtectedDirs:[soft]}, platform:'win32',
        prompt:'a two-line prompt\nwith --sandbox in its text', additionalDirectories:[extra, soft, dataDir], relayContext};
    // These are provider argv contracts. Release authorization is tested via the real entry points.
    const plan = (id, options = {}, host = {}) => buildProviderLaunchPlan({
        ...defaults, agent:getAgentDefinition(id), capabilities:getAgentCapabilities(id), ...options,
    }, {...deps, ...host});
    return {root,cwd,extra,soft,dataDir,calls,defaults,deps,relay,plan};
}

function values(args, key) {
    return args.flatMap((arg, n) => arg === key ? [args[n + 1]] : []);
}

for (const id of providers) {
    for (const permissionMode of ['full','standard','readonly']) {
        test(id + ' ' + permissionMode + ' preserves first-turn and resume argv contracts', async t => {
            const f = fixture(t);
            const agent = getAgentDefinition(id);
            const storedArgs = [...(agent.batchModeArgs ?? [])];
            const config = {sessionCustomModel:'sample-model', sessionCustomEffort:'high',
                sessionCustomEnvVars:{MAESTRO_TEST_VAR:'keep'}};
            for (const agentSessionId of [undefined, 'test-session-1']) {
                const result = await f.plan(id, {permissionMode, agentSessionId, overrides:config});
                assert.equal(result.decision, 'allow', result.reason);
                const {args} = result;
                assert.deepEqual(values(args, resumeFlag[id]), agentSessionId ? [agentSessionId] : []);
                if (agentSessionId) assert.deepEqual(args.slice(-2), [resumeFlag[id],agentSessionId]);
                const dirs = values(args, '--add-dir');
                assert.ok(!dirs.includes(f.soft) && !dirs.includes(f.dataDir) && !dirs.includes(f.cwd));
                assert.deepEqual(dirs.includes(f.extra), permissionMode !== 'readonly' &&
                    !(id === 'deepseek-harness' && permissionMode === 'standard'));
                assert.equal(result.prompt, f.defaults.prompt);
                assert.ok(!args.includes(f.defaults.prompt));
                assert.equal(result.effectiveCustomEnvVars.MAESTRO_TEST_VAR,'keep');
                if (permissionMode !== 'full') assert.ok(args.every(arg => !bypass.includes(arg)));
                if (id === 'codex') {
                    assert.deepEqual(args.slice(0,3), ['-C', f.cwd, 'exec']);
                    assert.equal(args.filter(a => a === '--skip-git-repo-check').length,1);
                    assert.equal(args.includes('--approve-for-me'), permissionMode === 'standard');
                    assert.equal(args.includes(bypass[0]), permissionMode === 'full');
                    assert.deepEqual(values(args,'--sandbox'), permissionMode === 'readonly' ? ['read-only'] : []);
                    assert.deepEqual(values(args,'-m'), ['sample-model']);
                    assert.deepEqual(values(args,'-c'), ['model_reasoning_effort="high"']);
                    assert.equal(result.capabilities.supportsPromptViaStdin, true);
                } else if (id === 'deepseek-harness') {
                    const modes = {full:'danger-full-access',standard:'workspace-write',readonly:'read-only'};
                    assert.deepEqual(values(args, '--permission-mode'), [modes[permissionMode]]);
                    assert.deepEqual(values(args, '--approval-policy'), ['never']);
                    assert.deepEqual(result.agent.stdinPromptArgs, ['-']);
                    assert.deepEqual(values(args,'--profile'), ['headless']);
                    assert.equal(result.effectiveCustomEnvVars.MAESTRO_DSH_MODEL,'sample-model');
                    assert.equal(result.effectiveCustomEnvVars.MAESTRO_DSH_EFFORT,'high');
                } else if (id === 'claude-code') {
                    assert.equal(result.relayEnabled, permissionMode === 'standard');
                    assert.equal(args.includes(bypass[1]), permissionMode === 'full');
                    assert.deepEqual(values(args,'--permission-mode'), permissionMode === 'readonly' ? ['plan'] : []);
                    assert.deepEqual(values(args,'--model'), ['sample-model']);
                    assert.deepEqual(values(args,'--effort'), ['high']);
                } else {
                    assert.equal(args.includes(bypass[1]), permissionMode === 'full');
                    assert.equal(args.includes('--sandbox'), permissionMode !== 'full');
                    assert.deepEqual(values(args,'--mode'), permissionMode === 'standard' ? ['auto'] : []);
                    assert.equal(typeof result.bindHeadlessArgs, permissionMode === 'full' ? 'undefined':'function');
                    assert.deepEqual(result.agent.promptArgs('message'), ['-p','message']);
                    assert.deepEqual(values(args,'--effort'), ['high']);
                }
            }
            assert.deepEqual(getAgentDefinition(id).batchModeArgs ?? [], storedArgs);
        });
    }
}

test('model, reasoning, MCP, safe custom flags and repeats remain distinct before Codex resume', async t => {
    const f = fixture(t);
    const globalArgs = ['-c','mcp_servers.host.command="local host"','-c','mcp_servers.host.args=[]'];
    const result = await f.plan('codex', {agentSessionId:'thread', baseArgs:[bypass[0]],
        overrides:{roomModelSettings:{customModel:'room',customEffort:'high'},
            agentConfigValues:{customArgs:bypass[0]},
            sessionCustomArgs:'--sandbox danger-full-access --model old --color never -c model_reasoning_effort="low"'}},
        {mcpInjection:{globalArgs, env:{TEST_MCP:'1'}}});
    assert.deepEqual(result.args.slice(0,globalArgs.length),globalArgs);
    assert.deepEqual(values(result.args,'-m'),['room']);
    assert.deepEqual(values(result.args,'--color'),['never']);
    assert.deepEqual(values(result.args,'-c'),[globalArgs[1],globalArgs[3],'model_reasoning_effort="high"']);
    assert.ok(!result.args.includes('--model') && !result.args.includes('--sandbox') && !result.args.includes(bypass[0]));
    assert.equal(result.effectiveCustomEnvVars.TEST_MCP,'1');
    assert.deepEqual(result.args.slice(-2),['resume','thread']);
});

test('Claude API passes the real relay shape once and retains separate host plugin MCP configuration', async t => {
    const f = fixture(t);
    const plugin = ['--mcp-config',path.join(f.cwd,'plugin config.json')];
    const result = await f.plan('claude-code', {overrides:{sessionCustomArgs:
        '--dangerously-skip-permissions --permission-prompt-tool wrong --mcp-config fake.json --verbose'}},
    {mcpInjection:{globalArgs:plugin}});
    assert.deepEqual(f.calls, [f.defaults.relayContext]);
    assert.deepEqual(values(result.args,'--mcp-config'), [plugin[1],f.relay[3]]);
    assert.deepEqual(values(result.args,'--permission-prompt-tool'),[f.relay[1]]);
    for (const preparePermissionRelayArgs of [undefined, async () => [], async () => { throw Error(); }]) {
        const failed = await f.plan('claude-code', {}, {preparePermissionRelayArgs});
        assert.deepEqual([failed.blocked,failed.args], [true,[]]);
    }
    assert.equal((await f.plan('claude-code',{claudeResolvedMode:'interactive'})).relayEnabled,false);
});

test('every unattended entry pins DSH approval once and suppresses extra Windows writable roots', async t => {
    const f = fixture(t);
    for (const entryPoint of ['group-chat','cue','cross-agent','maestro-cli']) {
        const plan = await f.plan('deepseek-harness', {entryPoint, prompt:'', overrides:{
            sessionCustomArgs:'--approval-policy ask --permission-mode danger-full-access --add-dir "user path"'}});
        assert.deepEqual(values(plan.args,'--approval-policy'), ['never']);
        assert.deepEqual(values(plan.args,'--permission-mode'), ['workspace-write']);
        assert.ok(plan.args.includes('--json') && !plan.args.includes('--add-dir'));
        assert.match(plan.warnings.join('\n'), /Windows.*ACL/);
    }
    const posix = await f.plan('deepseek-harness', {platform:'linux', entryPoint:'cue'});
    assert.ok(values(posix.args,'--add-dir').includes(f.extra));
});

test('selected cwd does not trigger a permission prompt, SSH grants and executor claims stay distinct', async t => {
    const f = fixture(t);
    for (const cwd of [f.dataDir, f.soft]) {
        const result = await f.plan('codex',{cwd}, {confirmBoundary:async () => assert.fail('unexpected cwd prompt')});
        assert.equal(result.decision,'allow');
        assert.equal(result.cwd,cwd);
    }
    assert.equal((await f.plan('codex',{permissionMode:'full'},{guards:{}})).blocked,true);
    const ssh = {isSshEnabled:true, cwd:'/srv/project', remotePlatform:'linux'};
    const host = {guards:{remoteFilesystemBoundary:true},remoteCliAddDirs:[{path:'/srv/additional',write:true}]};
    const remote = await f.plan('codex',ssh,host);
    assert.equal(remote.cwd,ssh.cwd);
    assert.deepEqual(values(remote.args,'--add-dir'), ['/srv/additional']);
    assert.ok(!(await f.plan('claude-code',ssh,host)).relayEnabled);
    assert.equal((await f.plan('claude-code',ssh,host)).blocked,true);
    assert.deepEqual(f.calls,[]);
});

test('readiness warning keeps a standard Codex launch operational and enforced read-only stays separate', async t => {
    const f = fixture(t);
    const guards = {filesystemBoundary:true,codexSandboxReadiness:{source:'projected',status:'updateRequired'}};
    const standard = await f.plan('codex',{}, {guards});
    assert.ok(standard.args.includes('--approve-for-me'));
    assert.match(standard.warnings.join('\n'), /Codex.*沙箱/);
    assert.equal((await f.plan('codex',{permissionMode:'readonly'}, {guards})).blocked,true);
    assert.equal((await f.plan('antigravity',{permissionMode:'readonly'}, {guards})).blocked,true);
    const interactive = await f.plan('codex',{prompt:'',agentSessionId:'thread'}, {guards});
    assert.ok(!interactive.args.includes('exec') && !interactive.args.includes('--skip-git-repo-check'));
});

test('Antigravity binds the reviewed arguments to both real Maestro prompt transports', async t => {
    const f = fixture(t);
    const result = await f.plan('antigravity',{entryPoint:'group-chat',agentSessionId:'saved'});
    const text = [...result.args,...result.agent.promptArgs(result.prompt)];
    const stream = [...result.args,'--input-format','stream-json'];
    for (const args of [text, stream]) {
        const bound = result.bindHeadlessArgs(args);
        assert.equal(typeof bound.startHeadless, 'function');
        assert.equal(bound.perToolApproval, false);
        assert.ok(bound.timeoutMs > 0);
    }
    assert.throws(() => result.bindHeadlessArgs([...result.args,bypass[1],'-p',result.prompt]));
    assert.throws(() => result.bindHeadlessArgs(result.args));
});

test('ambiguous saved arguments stop before Claude relay creation and explicit restrictions survive', async t => {
    const f = fixture(t);
    const invalid = await f.plan('claude-code',{overrides:{sessionCustomArgs:'-- unknown operand'}});
    assert.equal(invalid.decision,'deny');
    assert.deepEqual(invalid.args,[]);
    assert.equal(f.calls.length,0);
    const restricted = await f.plan('claude-code',{overrides:{sessionCustomArgs:'--disallowedTools Write Edit --tools ""'}});
    assert.deepEqual(values(restricted.args,'--tools'),['']);
    assert.deepEqual(values(restricted.args,'--disallowedTools'),['Write']);
    assert.equal(restricted.relayEnabled,true);
});
