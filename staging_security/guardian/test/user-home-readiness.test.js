'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawn} = require('node:child_process');
const {prepareUserHomeProbe} = require('../user-home-readiness');
const {createCodexSandboxProbe, locateCodexExecutable} = require('../codex-sandbox-probe');

const signal = new AbortController().signal;
async function fixture(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'maestro-readonly-test-'));
    t.after(() => fs.rm(dir, {recursive:true, force:true}));
    const home = path.join(dir,'profile');
    const scratch = path.join(dir,'scratch');
    await fs.mkdir(scratch);
    for (const sub of ['.sandbox','.sandbox-secrets']) await fs.mkdir(path.join(home,sub), {recursive:true});
    const config = path.join(home,'config.toml');
    const marker = path.join(home,'.sandbox','setup_marker.json');
    const users = path.join(home,'.sandbox-secrets','sandbox_users.json');
    await fs.writeFile(config, 'extra="PRIVATE_FIXTURE"\n[windows]\nsandbox="elevated"\n');
    await fs.writeFile(marker, JSON.stringify({version:5, offline_username:'PRIVATE_FIXTURE', online_username:'example'}));
    const account = {username:'PRIVATE_FIXTURE', password:'PRIVATE_FIXTURE'};
    await fs.writeFile(users,JSON.stringify({version:5, offline:account, online:account}));
    return {dir, home, scratch, config, marker, users};
}
async function fingerprint(dir) {
    const result = [];
    for (const relative of (await fs.readdir(dir, {recursive:true})).sort()) {
        const f = path.join(dir, relative), stat = await fs.lstat(f);
        result.push([relative, stat.mtimeMs, stat.isFile() ? crypto.createHash('sha256').update(await fs.readFile(f)).digest('hex') : null]);
    }
    return result;
}

test('readonly profile diagnostics isolate the native process and project only version evidence', async t => {
    const f = await fixture(t);
    const before = await fingerprint(f.home);
    const args = await prepareUserHomeProbe(f.home, f.scratch, signal);
    assert.deepEqual(args,['windows.sandbox="elevated"']);
    const projected = await Promise.all(['.sandbox/setup_marker.json','.sandbox-secrets/sandbox_users.json']
        .map(p => fs.readFile(path.join(f.scratch,p),'utf8')));
    assert.ok(projected.every(s => !s.includes('PRIVATE_FIXTURE') && JSON.parse(s).version === 5));
    assert.deepEqual(await fingerprint(f.home), before);
    assert.ok(!(await fs.readdir(f.scratch)).includes('config.toml'));
});

test('legacy inline profiles never borrow the setup status of the default configuration', async t => {
    const f = await fixture(t);
    await fs.writeFile(f.config, [
        'profile="PRIVATE_FIXTURE"', '[windows]', 'sandbox="elevated"',
        '[profiles.PRIVATE_FIXTURE.windows]', 'sandbox="unelevated"',
        '[profiles.other.features]', 'prefer_mxc=true',
    ].join('\n'));
    await assert.rejects(prepareUserHomeProbe(f.home, f.scratch, signal), /requiresLiveSession/);
    assert.deepEqual(await fs.readdir(f.scratch), []);
});

test('the native probe never treats missing or malformed setup artifacts as valid', async t => {
    const f = await fixture(t);
    await fs.writeFile(f.users, '{"version":5,"online":{},"offline":{}}');
    await prepareUserHomeProbe(f.home, f.scratch, signal);
    assert.deepEqual(await fs.readdir(f.scratch), ['.sandbox']);
    await fs.writeFile(f.config, '[windows]\nsandbox="invalid"\n');
    await assert.rejects(prepareUserHomeProbe(f.home,f.scratch,signal));
});

test('reparse points cannot redirect user home inputs and registered-core checks avoid native automatic refresh', async t => {
    const f = await fixture(t);
    const redirect = path.join(f.dir,'external');
    await fs.rename(path.join(f.home,'.sandbox-secrets'), redirect);
    await fs.symlink(redirect, path.join(f.home,'.sandbox-secrets'), process.platform === 'win32' ? 'junction' : 'dir');
    const base = {platform:'win32', executable:process.platform === 'win32' ? process.execPath : '/fixture/codex.exe', codexHome:f.home,
        spawnProcess:() => assert.fail('an unsafe check started a subprocess')};
    assert.equal((await createCodexSandboxProbe({...base, registeredCore:false}).check()).detail,'redirectedDiagnosticInput');
    assert.equal((await createCodexSandboxProbe({...base, registeredCore:true}).check()).detail,'registeredCoreMayRefresh');
    let liveCalls = 0;
    const live = createCodexSandboxProbe({platform:'win32', registeredCore:true, liveRequest:() => { liveCalls++; }});
    assert.equal((await live.check()).detail,'registeredCoreMayRefresh');
    assert.equal(liveCalls,0);
    assert.equal((await createCodexSandboxProbe({...base,codexHome:os.tmpdir(),registeredCore:false}).check()).detail,
        'temporaryDirectoryInsideProfile');
});

test('installed Windows CLI distinguishes real setup evidence from an empty elevated profile without touching the source', {
    skip:!require('node:fs').existsSync(locateCodexExecutable() || '') && 'native Windows Codex unavailable',
}, async t => {
    const f = await fixture(t);
    const before = await fingerprint(f.home);
    let nativeStarts = 0;
    const probe = createCodexSandboxProbe({codexHome:f.home, registeredCore:false, timeoutMs:15000,
        spawnProcess:(exe, argv, opts) => {
            assert.equal(exe, locateCodexExecutable());
            assert.notEqual(opts.env.CODEX_HOME,f.home);
            assert.equal(path.relative(os.tmpdir(),opts.cwd).split(path.sep).length,1);
            assert.equal(opts.cwd,opts.env.CODEX_HOME);
            assert.equal(opts.env.CODEX_WINDOWS_REGISTERED_CORE,undefined);
            assert.ok(!argv.join(' ').includes('PRIVATE_FIXTURE'));
            nativeStarts++;
            return spawn(exe,argv,opts);
        }});
    const {createSecurityIpcHandlers} = require('../../maestro-adapter/security-ipc-handlers');
    const {handlers} = createSecurityIpcHandlers({dataDir:f.scratch, codexSandboxProbe:probe});
    const check = await handlers['security:probeCodexSandbox']({}, {force:true});
    assert.deepEqual([check.status,check.source,check.detail], ['ready','userHome','readOnlyProfileSnapshot']);
    assert.equal((await probe.check()).checkedAt,check.checkedAt);
    assert.deepEqual(await fingerprint(f.home), before);
    await fs.rm(f.users);
    assert.equal((await probe.check({force:true})).status,'updateRequired');
    await fs.writeFile(f.config, 'profile="local"\n[windows]\nsandbox="elevated"\n[profiles.local.windows]\nsandbox="unelevated"\n');
    assert.equal((await probe.check({force:true})).detail,'requiresLiveSession');
    await fs.writeFile(f.config, '[windows]\nsandbox="unelevated"\n');
    assert.equal((await probe.check({force:true})).status,'ready');
    assert.equal(nativeStarts,3);
});
