'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const {nativeLaunchDirectories, projectLocalLaunchScope, assertLocalScopeCurrent} = require('../../local-managed-launch');
const {saveSecurityPolicy} = require('../../policy');
const {buildProviderLaunchPlan} = require('../provider-launch-plan');
const host = require('../../../work/dist/main/utils/agent-args');
const {getAgentDefinition} = require('../../../work/dist/main/agents/definitions');

function fixture(t) {
    const temp = fs.realpathSync.native(os.tmpdir());
    const base = fs.mkdtempSync(path.join(temp, 'maestro-grant-test-'));
    t.after(() => {
        assert.equal(path.dirname(fs.realpathSync.native(base)), temp);
        fs.rmSync(base, {recursive:true, force:true});
    });
    function dir(...names) {
        const target = path.join(base, ...names);
        fs.mkdirSync(target, {recursive:true});
        return fs.realpathSync.native(target);
    }
    const dataDir = dir('config');
    const cwd = dir('sender');
    const volume = dir('drive');
    const store = dir('drive', 'Maestro store');
    const room = dir('drive', 'Maestro store', 'rooms');
    const project = dir('drive', 'project');
    const desktop = dir('Desktop');
    const soft = dir('drive', 'protected project', 'draft');
    const policy = {workDirs:[volume, desktop], hardRedlineDirs:[store], softProtectedDirs:[soft]};
    const options = {cwd, agentId:'codex', permissionMode:'standard', policyConfig:policy, dataDir};
    return {base, dir, cwd, dataDir, volume, store, room, project, soft, desktop, policy, options};
}

test('Codex and Antigravity get identical physical child roots; volume metadata, links, descendants and records stay out', t => {
    const f = fixture(t);
    for (const name of ['$RECYCLE.BIN','System Volume Information','Config.Msi','Recovery','PerfLogs']) f.dir('drive', name);
    fs.symlinkSync(f.store, path.join(f.volume, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
    fs.writeFileSync(path.join(f.volume, 'root-level.txt'), '');
    for (const agentId of ['codex', 'antigravity']) {
        const scope = projectLocalLaunchScope({...f.options, agentId, groupChatFolder:f.room});
        assert.deepEqual(scope.dirs.map(grant => grant.path), [f.project, f.desktop]);
        assert.deepEqual(scope.promptDirs.map(grant => grant.path), [f.cwd, f.project, f.desktop]);
    }
    const fresh = f.dir('drive','new project');
    assert.ok(projectLocalLaunchScope(f.options).dirs.some(grant => grant.path === fresh));
});

test('a session read-only grant restricts its global parent and a protected cwd needs a checked fallback', t => {
    const f = fixture(t);
    const changes = {additionalDirectories:[{path:f.project, read:true, write:false}]};
    assert.deepEqual(projectLocalLaunchScope({...f.options,...changes}).dirs.map(g => g.path), [f.desktop]);
    assert.throws(() => projectLocalLaunchScope({...f.options, cwd:f.room}), /执行目录/);
    assert.equal(projectLocalLaunchScope({...f.options, cwd:f.room, fallbackCwd:f.cwd}).cwd, f.cwd);
    assert.throws(() => projectLocalLaunchScope({...f.options, cwd:f.volume, fallbackCwd:f.store}), /执行目录/);
    const ro = projectLocalLaunchScope({...f.options, permissionMode:'readonly'});
    assert.deepEqual(ro.dirs, []);
    assert.equal(ro.promptDirs[0].write, false);
});

test('dispatch reads current policy, rejects revoked permissions and reparse-point replacements', t => {
    const f = fixture(t);
    saveSecurityPolicy(f.dataDir, f.policy);
    const scope = projectLocalLaunchScope(f.options);
    assertLocalScopeCurrent(f.options, scope);
    saveSecurityPolicy(f.dataDir, {workDirs:[f.desktop]});
    assert.throws(() => assertLocalScopeCurrent(f.options, scope), /范围已改变/);
    saveSecurityPolicy(f.dataDir, f.policy);
    fs.rmdirSync(f.project);
    fs.symlinkSync(f.store, f.project, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => assertLocalScopeCurrent(f.options, scope), /范围已改变/);
});

test('legacy native two-pass planning retains explicit read-only exclusions', t => {
    const f = fixture(t);
    const firstInput = {...f.options, additionalDirectories:[{path:f.project, read:true, write:false}]};
    const argsDirs = nativeLaunchDirectories(firstInput);
    assert.deepEqual(argsDirs.map(g => g.path), [f.desktop]);
    const second = projectLocalLaunchScope({...f.options, additionalDirectories:argsDirs});
    assert.deepEqual(second.dirs, argsDirs);
});

test('Windows DSH keeps one cwd by default and allows Option A relaxed preset with warning and prompt redlines', async t => {
    const f = fixture(t);
    const options = {...f.options, agentId:'deepseek-harness', platform:'win32'};
    const agent = getAgentDefinition(options.agentId);
    const deps = {...host, guards:{filesystemBoundary:true}};
    const { applyLaunchScopeToPrompt } = require('../../../work/dist/shared/additionalDirectories');
    const render = plan => applyLaunchScopeToPrompt('', {
        ...plan,
        agentId: agent.id,
        permissionMode: plan.permissionMode || 'standard',
        platform: 'win32',
    });
    const defaultPlan = await buildProviderLaunchPlan({...options, agent, prompt:'test'}, deps);
    assert.equal(defaultPlan.blocked, false);
    assert.ok(defaultPlan.args.includes('workspace-write'));
    assert.ok(!defaultPlan.args.includes('--add-dir'));
    assert.deepEqual(defaultPlan.promptDirs.map(grant => grant.path), [f.cwd]);
    const relaxed = {...options, policyConfig:{...f.policy, protectedStoragePath:f.store, dshRelaxWorkspaceSandbox:true}};
    const unguardedScope = projectLocalLaunchScope(relaxed);
    assert.equal(unguardedScope.dshRelaxed, true);
    assert.deepEqual(unguardedScope.dirs, []);
    assert.equal(unguardedScope.protectedStoragePath, f.store);
    assert.deepEqual(unguardedScope.promptDirs.map(grant => grant.path), [f.cwd, f.project, f.desktop]);
    assert.ok(unguardedScope.warnings.some(w => /danger-full-access/.test(w) && /Windows 磁盘与终端沙箱已解除/.test(w)));
    const unguardedPrompt = render(unguardedScope);
    assert.match(unguardedPrompt, /danger-full-access/);
    assert.match(unguardedPrompt, /native file and terminal sandbox is disabled/);
    assert.match(unguardedPrompt, /Never modify system directories, credentials, or Maestro storage/);
    assert.ok(unguardedPrompt.includes('Protected Maestro storage directory: ' + f.store));
    assert.ok(unguardedPrompt.includes(f.project));
    assert.ok(!unguardedPrompt.includes('workspace-write'));
    const granted = await buildProviderLaunchPlan({...relaxed, agent, prompt:'test'}, deps);
    assert.equal(granted.blocked, false);
    assert.ok(granted.args.includes('danger-full-access'));
    assert.ok(!granted.args.includes('--add-dir'));
    assert.deepEqual(granted.promptDirs.map(grant => grant.path), [f.cwd,f.project,f.desktop]);
    assert.match(render(defaultPlan), /workspace-write/);
    assert.ok(!render(defaultPlan).includes(f.store));
    const prompt = render(granted);
    assert.match(prompt, /native file and terminal sandbox is disabled/);
    assert.match(prompt, /Never modify system directories, credentials, or Maestro storage/);
    assert.ok(prompt.includes('Protected Maestro storage directory: ' + f.store));
    assert.ok(prompt.includes(f.project));
    assert.ok(!prompt.includes('workspace-write'));
    const onlyCwd = await buildProviderLaunchPlan({...relaxed, agent, prompt:'test',
        policyConfig:{...relaxed.policyConfig, workDirs:[]}}, deps);
    assert.equal(onlyCwd.blocked, false);
    assert.deepEqual(onlyCwd.promptDirs.map(grant => grant.path), [f.cwd]);
    assert.match(render(onlyCwd), /danger-full-access/);
});
