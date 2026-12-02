'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const vm = require('node:vm');
const main = path.resolve(__dirname, '../../../work/dist/main');
const providers = ['codex', 'deepseek-harness', 'claude-code', 'antigravity'];
const modes = ['standard', 'readonly', 'full'];
let root, cwd, dataDir;
before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-native-launch-'));
    cwd = path.join(fs.realpathSync.native(root), 'project');
    fs.mkdirSync(cwd);
    dataDir = path.join(root, 'empty-data');
});
after(() => fs.rmSync(root, {recursive:true, force:true, maxRetries:3}));
function fixture(id, mode, userDataDir = dataDir) {
    const calls = { dispatch: [], detect: [], prepare: [], logs: [], events: [], history: [] };
    const handlers = new Map();
    const rejectDispatch = (...args) => { calls.dispatch.push(args); throw Error('unexpected provider dispatch'); };
    const prepare = () => { calls.prepare.push(id); throw Error('unexpected executor preparation'); };
    const manager = { spawn(spec) { calls.dispatch.push(spec); return { success: true, pid: 17 }; },
        spawnHeadless: rejectDispatch, prepareSecurityLaunch: prepare };
    const definitions = require(path.join(main,'agents/definitions'));
    const capabilities = require(path.join(main,'agents/capabilities'));
    const detector = { getAgent: async provider => {
        calls.detect.push(provider);
        return {...definitions.getAgentDefinition(provider), available:true, capabilities:capabilities.getAgentCapabilities(provider)};
    } };
    const participant = { name: 'Fixture', agentId: id, sessionId: 'room-member', sourceSessionId: 'target' };
    const session = { id: 'target', name: 'Fixture', toolType: id, cwd, permissionMode: mode };
    const room = { id: 'room', name: 'Room', moderatorAgentId: id, participants: [participant],
        moderatorConfig: { permissionMode: mode }, workspacePath: cwd, allowModeratorDirectEdits: mode !== 'readonly' };
    const store = { get: (key, fallback) => key === 'sessions' ? [session] : fallback };
    const emit = (...args) => { calls.events.push(args); };
    const logger = Object.fromEntries(['debug', 'info', 'warn', 'error'].map(level => [
        level, (...args) => { calls.logs.push(args); },
    ]));
    const adapters = {
        platformDetection: { isWindows: () => false },
        pathUtils: { buildExpandedEnv: () => ({}) },
        'acting-user': { getActingUser() {} }, 'turn-attribution': { noteTurnActor() {} },
        agentDelegation: { buildCallerIdentityEnv: () => ({}) },
        'mcp-agent-config': require(path.join(main, '../shared/plugins/mcp-agent-config')),
        'plugin-manager-singleton': { isPluginsFeatureEnabled: () => false },
        'apply-local-interactive-spawn': { applyLocalInteractiveSpawnDecision: options => options },
        'persist-claude-interactive-mode': { persistClaudeInteractiveMode() {} },
        'wrap-spawn-for-ssh': { wrapSpawnForSsh: options => options },
        synopsisWriterGate: { awaitSynopsisWriters: async () => ({waitedFor:[]}) },
        constants: {REGEX_AI_SUFFIX:/-ai-.+$/},
        runtime: require(path.join(main,'security/runtime')), security: require(path.join(main,'security')),
        'antigravity-model-selection': require(path.join(main,'security/guardian/antigravity-model-selection')),
        agents: {...definitions,...capabilities}, 'agent-args':require(path.join(main,'utils/agent-args')),
        'resolve-claude-spawn-context': {findOwningSessionRecord:()=>undefined,
            resolveClaudeSpawnContext: async () => ({baseSessionId:'target', claudeResolvedMode:'api', isClaudeCode:id === 'claude-code'})},
        'cue-env-sanitizer': {sanitizeCustomEnvVars:env=>({sanitized:env})},
        resolveClaudeSpawnMode:{resolveClaudeSpawnMode:()=>({mode:'api'})},
        electron: {app:{getPath:()=>userDataDir}, ipcMain: { handle: (name, fn) => handlers.set(name, fn), on() {} } },
        logger: { logger },
        uuid: { v4: () => 'fixture-id', generateUUID: () => 'fixture-id' },
        'permission-relay': { initPermissionRelay() {}, preparePermissionRelayArgs: async () =>
            ['--permission-prompt-tool','mcp__maestro_permissions__approve','--mcp-config',path.join(dataDir,'mock.json')] },
        'group-chat-moderator': { getModeratorSignal() {}, getModeratorSessionId: () => 'room-mod', isModeratorActive: () => true },
        'group-chat-storage': {
            loadGroupChat: async () => room, extractFirstSentence: s => s,
            addGroupChatHistoryEntry: async (_roomId, entry) => { calls.history.push(entry); return entry; },
        },
        'group-chat-log': { async appendToLog() {}, readLog: async () => [] },
        'group-chat-turn-metrics': { finishGroupChatTurn: () => ({}) },
        'power-manager': { powerManager: { addBlockReason() {}, removeBlockReason() {} } },
        groupChat: { groupChatEmitters: { emitMessage: emit, emitStateChange: emit, emitAutoRunTriggered: rejectDispatch } },
        spawnGroupChatAgent: { spawnGroupChatAgent: rejectDispatch },
        'cue-process-lifecycle': { runProcess: rejectDispatch },
        'cue-template-context-builder': { buildCueTemplateContext: () => ({}) },
        'sleep-tracker': { beginSleepAwareSpan: () => ({}), sleepAwareElapsedMs: () => 0 },
        sentry: { addBreadcrumb() {}, captureException(error) { throw error; } },
    };
    const real = new Set(['group-chat-queue', 'atomic-json-store', 'ipcHandler', 'serializeError', 'handle-spawn', 'cue-spawn-builder', 'cross-agent-router',
        'group-chat-types', 'templateVariables', 'additionalDirectories', 'newSessionMessage', 'agentMetadata', 'crossAgentTypes',
        'local-managed-launch', 'agent-args', 'ssh-remote-resolver']);
    const cache = new Map();
    function load(filename) {
        if (cache.has(filename)) return cache.get(filename).exports;
        const entry = new Module(filename);
        cache.set(filename, entry);
        entry.filename = filename;
        const fromFile = Module.createRequire(filename);
        entry.require = spec => {
            if (Module.isBuiltin(spec)) return fromFile(spec);
            if (spec.endsWith('/local-managed-launch')) return fromFile(spec);
            const name = path.posix.basename(spec);
            if (Object.hasOwn(adapters, name)) return adapters[name];
            // Pure shared helpers must retain their transitive dependencies (e.g. Cue deep links).
            if (spec.includes('/shared/')) return fromFile(spec);
            if (real.has(name)) return load(fromFile.resolve(spec));
            return {};
        };
        entry._compile(fs.readFileSync(filename, 'utf8'), filename);
        return entry.exports;
    }
    const mod = name => load(path.join(main, name + '.js'));
    const deps = {
        getProcessManager: () => manager, getAgentDetector: () => detector, safeSend: emit,
        sessionsStore: store, agentConfigsStore: store, settingsStore: store, getMainWindow: () => null,
    };
    return { mod, deps, manager, detector, handlers, session, room, calls, prepare };
}


const nativeArgs = {
    codex: {standard:'--approve-for-me', readonly:'read-only', full:'--dangerously-bypass-approvals-and-sandbox'},
    'deepseek-harness': {standard:'workspace-write', readonly:'read-only', full:'danger-full-access'},
    'claude-code': {standard:'--permission-prompt-tool', readonly:'plan', full:'--dangerously-skip-permissions'},
    antigravity: {standard:'auto', full:'--dangerously-skip-permissions'},
};
for (const id of providers) {
    for (const mode of modes) {
        for (const resume of [false,true]) {
            test('desktop native ' + id + ' / ' + mode + (resume ? ' / resumed' : ' / fresh'), async () => {
                const f = fixture(id, mode);
                f.mod('ipc/handlers/process').registerProcessHandlers(f.deps);
                const agent = await f.detector.getAgent(id);
                const result = await f.handlers.get('process:spawn')({}, {sessionId:'target', toolType:id,
                    command:agent.command, args:agent.args, permissionMode:mode, cwd, prompt:'hello',
                    ...(resume ? {agentSessionId:'example-session'} : {})});
                if (!nativeArgs[id][mode]) {
                    assert.equal(result.success,false);
                    assert.equal(result.code,'PROVIDER_SANDBOX_MODE_UNAVAILABLE');
                    assert.equal(f.calls.dispatch.length,0);
                    return;
                }
                assert.equal(result.success,true,result.error);
                assert.equal(f.calls.dispatch.length,1);
                const [sent] = f.calls.dispatch;
                assert.equal(sent.permissionMode,mode);
                assert.equal(sent.cwd,cwd);
                assert.ok(sent.args.includes(nativeArgs[id][mode]),JSON.stringify(sent.args));
                assert.equal(sent.args.includes('example-session'),resume);
                assert.deepEqual(f.calls.prepare,[]);
            });
        }
        for (const entryPoint of ['group-chat','cross-agent','cue']) {
            test(entryPoint+' native plan '+id+' / '+mode, async () => {
                const f = fixture(id,mode);
                const agent = await f.detector.getAgent(id);
                const host = require(path.join(main,'utils/agent-args'));
                const request = {agent,cwd,entryPoint,permissionMode:mode,prompt:'hello',
                    agentSessionId:'existing-session',maestroSessionId:'target',sessionId:'target'};
                const plan = host.prepareDelegatedLaunch(request, {dataDir, prepareSecurityLaunch:f.prepare,
                    preparePermissionRelayArgs:async()=>['--permission-prompt-tool','test','--mcp-config','test.json']});
                if (!nativeArgs[id][mode]) {
                    await assert.rejects(plan,{code:'PROVIDER_SANDBOX_MODE_UNAVAILABLE'});
                } else {
                    const resolved = await plan;
                    assert.equal(resolved.permissionMode,mode);
                    assert.ok(resolved.args.includes(nativeArgs[id][mode]),JSON.stringify(resolved.args));
                    assert.ok(resolved.args.includes('existing-session'));
                    assert.deepEqual(f.calls.prepare,[]);
                }
            });
        }
    }
}
function nativeCliPlanner(profileDir) {
    const api = require(path.join(main,'security'));
    const host = require(path.join(main,'utils/agent-args'));
    const source = fs.readFileSync(path.join(main, '../cli/maestro-cli.js'),'utf8');
    const fn = source.match(/^async function prepareCliAgentLaunch\([^\n]*\) \{[\s\S]*?^\}/m)[0];
    return vm.runInNewContext(fn+'; prepareCliAgentLaunch', {process,console,
        cliAntigravitySelection:()=>require(path.join(main,'security/guardian/antigravity-model-selection')),
        cliMainModule:id=>id==='security'?api:host, getConfigDir:()=>profileDir,
        getAgentCapabilities:id=>require(path.join(main,'agents/capabilities')).getAgentCapabilities(id),
        readAgentConfig:()=>({}),applyAgentConfigOverrides:host.applyAgentConfigOverrides});
}

test('standalone CLI uses its native planner with no sandbox consent or readiness probe', async () => {
    const planCli = nativeCliPlanner(dataDir);
    for (const id of providers) for (const permissionMode of ['standard','full']) {
        const agent = require(path.join(main,'agents/definitions')).getAgentDefinition(id);
        const plan = await planCli(agent,cwd,'hello',undefined,false,{permissionMode,
            boundary:{resolvedCwd:cwd,effectiveDirs:{}},maestroSessionId:'target'},'api');
        assert.equal(plan.blocked,false);
        assert.equal(typeof plan.execution.spawn,'function');
        assert.equal(plan.execution.guards.nativeLaunch,true);
    }
});

test('Windows desktop, delegated group and CLI agree on DSH standard and Option A relaxed availability',
    {skip:process.platform !== 'win32'}, async () => {
    const profileDir = path.join(root, 'dsh-scope-profile');
    const extraZone = path.join(root, 'dsh-extra');
    const storeDir = path.join(root, 'dsh-store');
    for (const dir of [profileDir, extraZone, storeDir]) fs.mkdirSync(dir, {recursive:true});
    fs.writeFileSync(path.join(profileDir, 'maestro-bootstrap.json'), JSON.stringify({customSyncPath:storeDir}));
    const policy = require(path.join(main, 'security/policy'));
    const host = require(path.join(main, 'utils/agent-args'));
    const client = fixture('deepseek-harness', 'standard', profileDir);
    client.mod('ipc/handlers/process').registerProcessHandlers(client.deps);
    const agent = await client.detector.getAgent('deepseek-harness');
    const desktop = () => client.handlers.get('process:spawn')({}, {
        sessionId:'target', toolType:agent.id, command:agent.command, args:agent.args,
        permissionMode:'standard', cwd, prompt:'fixture',
    });
    const group = () => host.prepareDelegatedLaunch({
        entryPoint:'group-chat', agent, cwd, permissionMode:'standard', prompt:'fixture',
    }, {dataDir:profileDir});
    const cli = () => nativeCliPlanner(profileDir)(agent,cwd,'fixture',undefined,false,{
        permissionMode:'standard', boundary:{resolvedCwd:cwd,effectiveDirs:{}}, maestroSessionId:'target',
    },'api');

    policy.saveSecurityPolicy(profileDir, {workZones:[extraZone], dshRelaxWorkspaceSandbox:false});
    assert.equal((await desktop()).success, true);
    for (const result of [client.calls.dispatch[0], await group(), await cli()]) {
        assert.equal(result.args.filter(value => value === '--permission-mode').length, 1);
        assert.equal(result.args[result.args.indexOf('--permission-mode') + 1], 'workspace-write');
        assert.ok(!result.args.includes('--add-dir'));
    }
    assert.match(client.calls.dispatch[0].prompt, /workspace-write/);
    assert.ok(!client.calls.dispatch[0].prompt.includes(extraZone));
    assert.ok(!client.calls.dispatch[0].prompt.includes(storeDir));

    policy.saveSecurityPolicy(profileDir, {workZones:[extraZone], dshRelaxWorkspaceSandbox:true});
    assert.equal((await desktop()).success, true);
    assert.equal(client.calls.dispatch.length, 2);
    const groupPlan = await group();
    const cliPlan = await cli();
    for (const result of [client.calls.dispatch[1], groupPlan, cliPlan]) {
        assert.equal(result.args.filter(value => value === '--permission-mode').length, 1);
        assert.equal(result.args[result.args.indexOf('--permission-mode') + 1], 'danger-full-access');
        assert.ok(!result.args.includes('workspace-write'));
        assert.ok(!result.args.includes('--add-dir'));
    }
    assert.match(client.calls.dispatch[1].prompt, /danger-full-access/);
    assert.match(client.calls.dispatch[1].prompt, /native file and terminal sandbox is disabled/);
    assert.ok(client.calls.dispatch[1].prompt.includes(extraZone));
    assert.ok(client.calls.dispatch[1].prompt.includes('Protected Maestro storage directory: ' + storeDir));
    assert.ok(client.calls.events.some(args => JSON.stringify(args).includes('danger-full-access')));
    for (const plan of [groupPlan, cliPlan]) {
        assert.equal(plan.dshRelaxed, true);
        assert.equal(plan.protectedStoragePath, storeDir);
        assert.ok(plan.warnings.some(w => /danger-full-access/.test(w) && /Windows 磁盘与终端沙箱已解除/.test(w)));
    }
    assert.deepEqual(cliPlan.promptDirs.map(grant => grant.path), [cwd, extraZone]);
});


test('native desktop and group standard receive the configured work zone even on a fresh session', async t => {
    const extra = path.join(root, 'project two');
    fs.mkdirSync(extra);
    const policy = require(path.join(main, 'security/policy'));
    policy.saveSecurityPolicy(dataDir, {workZones:[extra], defaultPermissionMode:'standard'});
    t.after(() => fs.rmSync(dataDir,{recursive:true,force:true}));
    const f = fixture('codex', 'standard');
    f.mod('ipc/handlers/process').registerProcessHandlers(f.deps);
    const agent = await f.detector.getAgent('codex');
    const req = {sessionId:'target',toolType:'codex',command:agent.command,args:agent.args,cwd,prompt:'hello'};
    await f.handlers.get('process:spawn')({},req);
    const host = require(path.join(main,'utils/agent-args'));
    const plan = await host.prepareDelegatedLaunch({agent,cwd,entryPoint:'group-chat',permissionMode:'standard',prompt:'hello'},{dataDir});
    for (const args of [f.calls.dispatch[0].args,plan.args]) {
        const index = args.indexOf('--add-dir');
        assert.notEqual(index,-1);
        assert.equal(args[index+1],extra);
    }
    policy.saveSecurityPolicy(dataDir, {defaultPermissionMode:'full'});
    await f.handlers.get('process:spawn')({},req);
    assert.equal(f.calls.dispatch.at(-1).permissionMode,'full');
    await f.handlers.get('process:spawn')({},{...req,readOnlyMode:true});
    assert.equal(f.calls.dispatch.at(-1).permissionMode,'readonly');
});

test('explicit full starts without reading a corrupt legacy policy and preserves original project grants', async t => {
    fs.mkdirSync(dataDir,{recursive:true});
    fs.writeFileSync(path.join(dataDir,'security-policy.json'),'{');
    t.after(() => fs.rmSync(dataDir,{recursive:true,force:true}));
    const extra = {path:path.join(root,'full project'),read:true,write:true};
    const f = fixture('codex','full');
    f.mod('ipc/handlers/process').registerProcessHandlers(f.deps);
    const agent = await f.detector.getAgent('codex');
    const req = {sessionId:'target',toolType:'codex',command:agent.command,args:agent.args,cwd,prompt:'hello',
        permissionMode:'full',sessionAdditionalDirectories:[extra]};
    await f.handlers.get('process:spawn')({},req);
    assert.equal(f.calls.dispatch.length,1);
    const host = require(path.join(main,'utils/agent-args'));
    const plan = await host.prepareDelegatedLaunch({agent,cwd,entryPoint:'group-chat',permissionMode:'full',
        prompt:'hello',additionalDirectories:[extra]}, {dataDir});
    assert.ok(plan.args.includes(extra.path));
    assert.deepEqual(f.calls.prepare,[]);
});

test('Windows DSH standalone runs the selected vendor shim using its sibling Electron executable', {skip:process.platform !== 'win32'}, async () => {
    const filename = path.join(main,'security/guardian/provider-sandbox-executor.js');
    const localRequire = Module.createRequire(filename);
    const mod = new Module(filename);
    mod.filename = filename;
    const dispatched = [];
    mod.require = id => {
        if (id === 'node:child_process') return {spawn:(...call) => {dispatched.push(call); return 'mock-child';}};
        if (id === './dsh-runtime') return {...localRequire(id),getDshRunPatch:()=>path.join(cwd,'mock patch.yml')};
        return localRequire(id);
    };
    mod._compile(fs.readFileSync(filename,'utf8'),filename);
    const executor = await mod.exports.prepareProviderExecution({entryPoint:'maestro-cli',agentId:'deepseek-harness'}, {});
    const install = path.join(root,'mock vendor');
    const command = path.join(install,'resources/runtime/cli/bin/dsh.cmd');
    const args = ['--permission-mode','workspace-write','--session-id','native-session','-'];
    const child = executor.spawn(command,args,{cwd,env:{MAESTRO_DSH_MODEL:'fixture-model'},stdio:['pipe','pipe','pipe']});
    assert.equal(child,'mock-child');
    const [exe,argv,options] = dispatched[0];
    assert.equal(exe,path.join(install,'DeepSeek Harness.exe'));
    assert.deepEqual(argv.slice(-args.length),args);
    assert.ok(argv.includes(path.join(cwd,'mock patch.yml')));
    assert.equal(options.env.ELECTRON_RUN_AS_NODE,'1');
    assert.equal(options.shell,false);
});
