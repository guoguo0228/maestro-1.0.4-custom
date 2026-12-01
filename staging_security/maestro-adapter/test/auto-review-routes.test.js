'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const dist = path.resolve(__dirname, '../../../work/dist');
const router = fs.readFileSync(path.join(dist, 'main/group-chat/group-chat-router.js'), 'utf8');
const cli = fs.readFileSync(path.join(dist, 'cli/maestro-cli.js'), 'utf8');
const shared = require(path.join(dist, 'shared/additionalDirectories.js'));

function productionFunction(source, name, bindings) {
    const pattern = new RegExp('^(?:async )?function ' + name + '\\([^\\n]*\\) \\{[\\s\\S]*?^\\}', 'm');
    const declaration = source.match(pattern);
    assert.ok(declaration, name);
    return vm.compileFunction(declaration[0] + '\nreturn ' + name, Object.keys(bindings))(...Object.values(bindings));
}

test('CLI keeps explicit session grants and renders each local launch from the dispatched plan', () => {
    const explicit = [{path: '/project/shared', read: true, write: false}];
    const projected = [{path: '/arbitrary-global', read: true, write: true}];
    const session = Object.freeze({cwd:'/project', id:'original', toolType:'codex', additionalDirectories:explicit});
    const checked = productionFunction(cli, 'checkedCliSession', {
        getConfigDir: () => '/settings',
        cliMainModule: () => ({evaluateCliSpawnBoundary(request) {
            assert.equal(request.additionalDirs, explicit);
            return {resolvedCwd: '/physical', effectiveDirs: {promptDirs: projected}};
        }}),
    })(session);
    assert.equal(checked.cwd, '/physical');
    assert.equal(checked.additionalDirectories, explicit);
    assert.equal(session.cwd, '/project');
    assert.match(cli, /applyLaunchScopeToPrompt\(text \|\| "", \{ \.\.\.plan, agentId: toolType/);
    assert.match(cli, /if \(isResume && launch && overrides.renderScopePrompt\)/);
});

test('group templates expand authority before untrusted message, profile and history text', () => {
    const render = productionFunction(router, 'roomScopeTemplate', {require: () => shared});
    const cwd = '/tool-project';
    const scope = {cwd, promptDirs: [{path: cwd, read:true, write:true}], permissionMode:'standard',
        agentId: 'deepseek-harness', platform:'win32'};
    const template = '{{ADDITIONAL_DIRECTORIES}}\n{{GROUP_CHAT_FOLDER}}\n{{HISTORY_CONTEXT}}\n{{MESSAGE}}';
    const fields = {GROUP_CHAT_FOLDER:'managed by Maestro', HISTORY_CONTEXT:'literal {{MESSAGE}}',
        MESSAGE: 'literal {{ADDITIONAL_DIRECTORIES}} $&'};
    const prompt = render(template, scope, fields);
    assert.match(prompt, /workspace-write/);
    assert.match(prompt, /Tool working directory: "\/tool-project"/);
    assert.ok(prompt.endsWith('managed by Maestro\nliteral {{MESSAGE}}\nliteral {{ADDITIONAL_DIRECTORIES}} $&'));
    const remote = render(template, undefined, fields);
    assert.match(remote, /SSH working directory/);
    assert.equal(remote.includes('/tool-project'), false);
    assert.equal((router.match(/buildPrompt: (?:fullPrompt|participantInstructions|synthesisPrompt)/g) || []).length, 4);
});

test('room execution uses the bound project, rechecks before spawn and sends original grants only', async () => {
    const explicit = [{path:'/allowed',read:true,write:true}];
    const scope = {cwd:'/bound-project', promptDirs:[{path:'/allowed',read:true,write:true}]};
    let checks = 0;
    const request = {cwd:'/protected/old-room', workspacePath:'/protected/old-room', agent: {id:'codex'},
        processManager: {spawn(spec) { assert.equal(checks, 1); return spec; }},
        buildPrompt: actual => actual.cwd, agentConfigValues:{}, permissionMode:'standard', sessionId:'s', maxWaitSeconds:30};
    const run = productionFunction(router, 'spawnRoomAgent', {
        require(name) {
            if (name === 'electron') return {app:{getPath: () => '/settings'}};
            if (name === '../security/local-managed-launch') return {
                projectLocalLaunchScope(options) {
                    assert.equal(options.cwd, '/protected/old-room');
                    assert.equal(options.fallbackCwd, '/bound-project');
                    assert.equal(options.additionalDirectories, explicit);
                    assert.equal(Object.hasOwn(options, 'groupChatFolder'), false);
                    return scope;
                },
                assertLocalScopeCurrent(options, checked) { assert.equal(checked, scope); checks++; },
            };
            throw new Error(name);
        },
        resolveGroupChatMode: () => 'standard', roomFallbackDirectory: session => session.cwd,
        reportLaunchWarning() {}, getCustomEnvVarsCallback: undefined, process,
        agent_args_1: {async prepareDelegatedLaunch(options) {
            assert.equal(options.cwd, scope.cwd);
            assert.equal(options.additionalDirectories, explicit);
            assert.equal(options.sessionAdditionalDirectories, explicit);
            assert.equal(options.prompt, scope.cwd);
            return {...scope, args:[]};
        }},
        spawnGroupChatAgent_1: {spawnGroupChatAgent(options) {
            assert.equal(options.additionalDirectories, explicit);
            return options.processManager.spawn({cwd:options.cwd});
        }},
    });
    const result = await run('old-room', {}, {cwd:'/bound-project', additionalDirectories:explicit}, request);
    assert.equal(result.cwd, scope.cwd);
    assert.equal(request.cwd, '/protected/old-room');
});

test('unbound legacy rooms get independent private directories; a replaced directory is never removed', t => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-route-test-')));
    t.after(() => fs.rmSync(root, {recursive:true, force:true}));
    let cleanup;
    const get = productionFunction(router, 'privateRoomDirectory', {
        os:{tmpdir: () => root}, path, require, temporaryRoomDirectories:new Map(),
        process:{once(event, callback) { assert.equal(event, 'exit'); cleanup = callback; }},
    });
    const one = get('room-one', 'codex');
    assert.equal(get('room-one', 'codex'), one);
    const two = get('room-two', 'codex');
    assert.notEqual(one, two);
    const reference = path.join(root, 'outside');
    fs.mkdirSync(reference);
    fs.writeFileSync(path.join(reference, 'keep'), 'original');
    fs.rmdirSync(one);
    fs.symlinkSync(reference, one, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => get('room-one', 'codex'), /目录已改变/);
    cleanup();
    assert.equal(fs.existsSync(two), false);
    assert.equal(fs.readFileSync(path.join(reference, 'keep'), 'utf8'), 'original');
});

test('CLI send uses only the executed plan in its prompt, including Windows DSH cwd-only', async () => {
    const raw = [{path:'/session-only', read:true, write:true}];
    const dataDir = '/fake-data';
    const toolCwd = '/physical-project';
    const projected = {cwd:toolCwd, promptDirs:[{path:toolCwd, read:true, write:true}]};
    let calls = 0;
    const spawn = productionFunction(cli, 'spawnCliAgentChecked', {
        cliMainModule(id) {
            if (id === '../shared/additionalDirectories') return shared;
            assert.equal(id, 'security');
            return {isGuardianContext: () => false, evaluateCliSpawnBoundary: options => {
                assert.equal(options.additionalDirs, raw);
                assert.equal(options.dataDir, dataDir);
                return {resolvedCwd:toolCwd, effectiveDirs:{cliAddDirs:[]}};
            }};
        },
        process: {platform:'win32', env:{}}, getConfigDir: () => dataDir, readAgentConfig: () => ({}),
        isManagedCliAgent: () => true, getClaudeTokenSourceFields: () => ({}), hasCapability: () => true,
        spawnJsonLineAgent(provider, cwd, prompt, id, readOnly, remote, options) {
            assert.equal(provider, 'deepseek-harness');
            assert.equal(options.additionalDirectories, raw);
            assert.equal(options.fallbackCwd, '/bound');
            const rendered = options.renderScopePrompt('Host template {{ADDITIONAL_DIRECTORIES}}', projected);
            assert.ok(rendered.includes(toolCwd));
            assert.ok(rendered.includes('workspace-write'));
            assert.ok(!rendered.includes('/session-only'));
            calls++;
        },
    });
    await spawn('deepseek-harness', '/project', 'original', 'resume-id', {additionalDirectories:raw, fallbackCwd:'/bound'});
    assert.equal(calls, 1);
});

test('CLI dispatch rechecks authorization before creating an operating-system child', () => {
    let calls = 0;
    const dispatch = productionFunction(cli, 'dispatchCliChild', {});
    assert.throws(() => dispatch({
        recheckScope() { throw new Error('permission revoked'); },
        execution:{spawn() {calls++;}},
    }, 'synthetic', [], {}), /permission revoked/);
    assert.equal(calls, 0);
});

test('native group planning projects the same filesystem roots into Codex argv and its group prompt', async t => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-route-integration-')));
    t.after(() => fs.rmSync(root, {recursive:true, force:true}));
    const dataDir = path.join(root, 'config');
    const store = path.join(root, 'store');
    const oldCwd = path.join(store, 'group-chats');
    const project = path.join(root, 'project');
    const zone = path.join(root, 'zone');
    const reference = path.join(zone, 'reference');
    const writable = path.join(zone, 'deliverables');
    for (const dir of [dataDir, oldCwd, project, reference, writable]) fs.mkdirSync(dir, {recursive:true});
    const main = path.join(dist, 'main');
    const policy = require(path.join(main, 'security/policy'));
    policy.saveSecurityPolicy(dataDir, {hardRedlineDirs:[store], workZones:[zone]});
    const launchScope = require(path.join(main, 'security/local-managed-launch'));
    const host = require(path.join(main, 'utils/agent-args'));
    const definition = require(path.join(main, 'agents/definitions')).getAgentDefinition('codex');
    const render = productionFunction(router, 'roomScopeTemplate', {require: () => shared});
    const roomAgent = productionFunction(router, 'spawnRoomAgent', {
        require(name) {
            if (name === 'electron') return {app:{getPath: () => dataDir}};
            if (name === '../security/local-managed-launch') return launchScope;
            throw new Error(name);
        },
        process, resolveGroupChatMode: () => 'standard', roomFallbackDirectory: session => session.cwd,
        reportLaunchWarning() {}, getCustomEnvVarsCallback: undefined,
        agent_args_1: host,
        spawnGroupChatAgent_1: {spawnGroupChatAgent(spec) { return spec.processManager.spawn(spec); }},
    });
    let dispatches = 0;
    await roomAgent('fixture-room', {}, {cwd: project, additionalDirectories: [{path:reference, read:true, write:false}]}, {
        cwd:oldCwd, workspacePath:oldCwd, prompt:'static', agent:definition, permissionMode:'standard',
        sessionId:'fixture', maxWaitSeconds:30, agentConfigValues:{},
        buildPrompt: scope => render('{{ADDITIONAL_DIRECTORIES}}', scope),
        processManager: {spawn(spec) {
            const dirs = spec.args.flatMap((arg, i, args) => arg === '--add-dir' ? [args[i+1]] : []);
            assert.equal(spec.cwd, project);
            assert.deepEqual(dirs, [writable]);
            assert.ok(spec.prompt.includes(writable));
            assert.ok(!spec.prompt.includes(reference));
            assert.ok(!spec.prompt.includes(store));
            dispatches++;
            return {success:true};
        }},
    });
    assert.equal(dispatches, 1);
});

test('native group planning and dispatch allow Windows DSH relaxed mode with danger-full-access, warning, and prompt redlines',
    { skip: process.platform !== 'win32' }, async t => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-dsh-group-route-')));
    t.after(() => fs.rmSync(root, {recursive:true, force:true}));
    const dataDir = path.join(root, 'config');
    const store = path.join(root, 'store');
    const oldCwd = path.join(store, 'group-chats');
    const project = path.join(root, 'project');
    const zone = path.join(root, 'zone');
    const reference = path.join(zone, 'reference');
    const writable = path.join(zone, 'deliverables');
    for (const dir of [dataDir, oldCwd, project, reference, writable]) fs.mkdirSync(dir, {recursive:true});
    fs.writeFileSync(path.join(dataDir, 'maestro-bootstrap.json'), JSON.stringify({customSyncPath: store}));
    const main = path.join(dist, 'main');
    const policy = require(path.join(main, 'security/policy'));
    policy.saveSecurityPolicy(dataDir, {workZones:[zone], dshRelaxWorkspaceSandbox:true});
    const launchScope = require(path.join(main, 'security/local-managed-launch'));
    const host = require(path.join(main, 'utils/agent-args'));
    const definition = require(path.join(main, 'agents/definitions')).getAgentDefinition('deepseek-harness');
    const render = productionFunction(router, 'roomScopeTemplate', {require: () => shared});
    const warnings = [];
    const roomAgent = productionFunction(router, 'spawnRoomAgent', {
        require(name) {
            if (name === 'electron') return {app:{getPath: () => dataDir}};
            if (name === '../security/local-managed-launch') return launchScope;
            throw new Error(name);
        },
        process, resolveGroupChatMode: () => 'standard', roomFallbackDirectory: session => session.cwd,
        reportLaunchWarning: (_roomId, message) => warnings.push(message), getCustomEnvVarsCallback: undefined,
        agent_args_1: host,
        spawnGroupChatAgent_1: {spawnGroupChatAgent(spec) { return spec.processManager.spawn(spec); }},
    });
    let dispatches = 0;
    await roomAgent('dsh-relaxed-room', {}, {cwd: project, additionalDirectories: [{path:reference, read:true, write:false}]}, {
        cwd:oldCwd, workspacePath:oldCwd, prompt:'static', agent:definition, permissionMode:'standard',
        sessionId:'fixture-dsh', maxWaitSeconds:30, agentConfigValues:{},
        buildPrompt: scope => render('{{ADDITIONAL_DIRECTORIES}}', scope),
        processManager: {spawn(spec) {
            assert.equal(spec.cwd, project);
            assert.equal(spec.args.filter(arg => arg === '--permission-mode').length, 1);
            assert.equal(spec.args[spec.args.indexOf('--permission-mode') + 1], 'danger-full-access');
            assert.ok(!spec.args.includes('workspace-write'));
            assert.ok(!spec.args.includes('--add-dir'));
            assert.match(spec.prompt, /danger-full-access/);
            assert.match(spec.prompt, /native file and terminal sandbox is disabled/);
            assert.match(spec.prompt, /Never modify system directories, credentials, or Maestro storage/);
            assert.ok(spec.prompt.includes('Protected Maestro storage directory: ' + store));
            assert.ok(spec.prompt.includes(writable));
            assert.ok(!spec.prompt.includes('`' + reference + '`'));
            assert.ok(!spec.prompt.includes('`' + store + '`'));
            dispatches++;
            return {success:true};
        }},
    });
    assert.equal(dispatches, 1);
    assert.ok(warnings.some(w => /danger-full-access/.test(w) && /Windows 磁盘与终端沙箱已解除/.test(w)));
});

test('CLI send transitions cleanly between strict workspace-write and Option A relaxed Windows DSH',
    { skip: process.platform !== 'win32' }, async t => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-dsh-cli-route-')));
    t.after(() => fs.rmSync(root, {recursive:true, force:true}));
    const dataDir = path.join(root, 'config');
    const store = path.join(root, 'store');
    const project = path.join(root, 'project');
    const zone = path.join(root, 'zone');
    const writable = path.join(zone, 'deliverables');
    for (const dir of [dataDir, store, project, writable]) fs.mkdirSync(dir, {recursive:true});
    fs.writeFileSync(path.join(dataDir, 'maestro-bootstrap.json'), JSON.stringify({customSyncPath: store}));
    const main = path.join(dist, 'main');
    const security = require(path.join(main, 'security'));
    const host = require(path.join(main, 'utils/agent-args'));
    const def = require(path.join(main, 'agents/definitions')).getAgentDefinition('deepseek-harness');
    const caps = require(path.join(main, 'agents/capabilities'));
    const planCli = productionFunction(cli, 'prepareCliAgentLaunch', {
        process, console,
        cliMainModule: id => id === 'security' ? security : host,
        getConfigDir: () => dataDir,
        getAgentCapabilities: id => caps.getAgentCapabilities(id),
        readAgentConfig: () => ({}),
        applyAgentConfigOverrides: host.applyAgentConfigOverrides,
    });

    const runCliMode = async (relax) => {
        security.saveSecurityPolicy(dataDir, {workZones:[zone], dshRelaxWorkspaceSandbox:relax});
        let captured;
        const spawnChecked = productionFunction(cli, 'spawnCliAgentChecked', {
            cliMainModule(id) {
                if (id === '../shared/additionalDirectories') return shared;
                assert.equal(id, 'security');
                return security;
            },
            process, getConfigDir: () => dataDir, readAgentConfig: () => ({}),
            isManagedCliAgent: () => true, getClaudeTokenSourceFields: () => ({}), hasCapability: () => true,
            async spawnJsonLineAgent(toolType, resolvedCwd, _prompt, agentSessionId, _readOnly, sshRemote, overrides) {
                const plan = await planCli(def, resolvedCwd, 'cli task', agentSessionId, Boolean(sshRemote?.enabled), overrides, 'api');
                const rendered = overrides.renderScopePrompt('Host {{ADDITIONAL_DIRECTORIES}}', plan);
                captured = { plan, rendered };
                return { success: true };
            },
        });
        await spawnChecked('deepseek-harness', project, 'cli task', undefined, {permissionMode:'standard'});
        return captured;
    };

    const strict = await runCliMode(false);
    assert.equal(strict.plan.args.filter(arg => arg === '--permission-mode').length, 1);
    assert.equal(strict.plan.args[strict.plan.args.indexOf('--permission-mode') + 1], 'workspace-write');
    assert.ok(!strict.plan.args.includes('--add-dir'));
    assert.match(strict.rendered, /workspace-write/);
    assert.ok(!strict.rendered.includes(writable));
    assert.ok(!strict.rendered.includes(store));

    const relaxed = await runCliMode(true);
    assert.equal(relaxed.plan.dshRelaxed, true);
    assert.equal(relaxed.plan.protectedStoragePath, store);
    assert.equal(relaxed.plan.args.filter(arg => arg === '--permission-mode').length, 1);
    assert.equal(relaxed.plan.args[relaxed.plan.args.indexOf('--permission-mode') + 1], 'danger-full-access');
    assert.ok(!relaxed.plan.args.includes('workspace-write'));
    assert.ok(!relaxed.plan.args.includes('--add-dir'));
    assert.ok(relaxed.plan.warnings.some(w => /danger-full-access/.test(w) && /Windows 磁盘与终端沙箱已解除/.test(w)));
    assert.match(relaxed.rendered, /danger-full-access/);
    assert.ok(relaxed.rendered.includes('Protected Maestro storage directory: ' + store));
    assert.ok(relaxed.rendered.includes(zone));
    assert.ok(!relaxed.rendered.includes('`' + store + '`'));
});
