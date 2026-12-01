'use strict';

// Usage: node verify-windows-isolation.cjs <path-to-64-bit-tcc.exe>
// Compilers, the native worker, user profiles and Job Object fixtures are local to this run.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn, spawnSync} = require('node:child_process');
const {createInterface} = require('node:readline');

const roles = ['child', 'grandchild', 'mcp'];
const nativeSource = path.join(__dirname, 'windows-isolation-worker.c');
const controllerSource = path.join(__dirname, 'WindowsIsolationProbe.cs');
const suiteRoot = path.resolve(__dirname, '../../../work');
const standaloneCli = path.join(suiteRoot, 'dist', 'cli', 'maestro-cli.js');

function isolatedEnv(root, dataDir) {
    const windows = process.env.SystemRoot;
    return {
        SystemRoot: windows, WINDIR: windows, PATH: path.join(windows, 'System32'),
        COMSPEC: path.join(windows, 'System32', 'cmd.exe'),
        TEMP: root, TMP: root, HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root,
        ProgramFiles: path.join(root, 'programs'), 'ProgramFiles(x86)': path.join(root, 'programs-x86'),
        ProgramData: path.join(root, 'program-data'), CODEX_HOME: path.join(root, 'codex-home'),
        MAESTRO_USER_DATA: dataDir,
    };
}

function compile(executable, args, options) {
    const result = spawnSync(executable, args, {...options, encoding:'utf8', timeout:30000});
    if (result.error) throw result.error;
    assert.equal(result.status, 0, [result.stdout, result.stderr].join('\n'));
}

async function nativeCase(controller, mode, options) {
    const child = spawn(controller, [mode], {...options, stdio:['pipe','pipe','pipe']});
    const closed = new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => resolve({code, signal}));
    });
    const lines = [];
    let stderr = '';
    const timer = setTimeout(() => child.kill(), 25000);
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.stdin.on('error', error => { stderr += error.message; });
    const output = createInterface({input:child.stdout, crlfDelay:Infinity});
    output.on('line', line => {
        lines.push(line);
        if (mode === 'cancel' && line === 'TREE_READY') child.stdin.end('cancel\n');
    });
    if (mode !== 'cancel') child.stdin.end();
    try {
        const {code, signal} = await closed;
        assert.equal(code, 0, stderr || String(signal));
    } finally {
        clearTimeout(timer);
        output.close();
    }

    const accesses = {};
    function parseFields(text) {
        return Object.fromEntries(text.trim().split(/\s+/).map(field => field.split('=')));
    }
    const expected = {
        workspaceRead:'allowed', workspaceWrite:mode === 'readonly' ? 'denied':'allowed',
        redRead:'denied', redWrite:'denied', nestedRead:'allowed',
        nestedWrite:mode === 'readonly' ? 'denied':'allowed',
    };
    for (const role of roles) {
        const row = lines.find(line => line.startsWith(role+' '));
        assert.ok(row, role+' did not return a result');
        accesses[role] = parseFields(row.slice(role.length+1));
        assert.deepEqual(accesses[role], expected);
    }
    const rpc = JSON.parse(lines.find(line => line.startsWith('rpc ')).slice(4));
    assert.equal(rpc.jsonrpc, '2.0');
    assert.equal(rpc.id, 1);
    assert.deepEqual(parseFields(rpc.result.content[0].text), accesses.mcp);
    const job = parseFields(lines.find(line => line.startsWith('job ')).slice(4));
    const stopped = mode === 'timeout' || mode === 'cancel';
    assert.deepEqual(job, {outcome:stopped?mode:'exit', total:stopped?'4':'3', before:stopped?'2':'0', after:'0'});
    return {mode, accesses, rpcMethod:'tools/call', job};
}

function checkCliRefusal(root, dataDir, options) {
    const cwd = path.join(root, 'cli-work');
    const candidate = path.join(root, 'candidate.cmd');
    const marker = path.join(root, 'candidate-started');
    fs.mkdirSync(cwd);
    fs.writeFileSync(candidate, '@echo off\r\n> "%~dp0candidate-started" echo started\r\nexit /b 29\r\n');
    fs.writeFileSync(path.join(dataDir, 'security-policy.json'), JSON.stringify({workDirs:[cwd]}));
    const session = {id:'isolated-check', name:'Temporary agent', toolType:'codex', permissionMode:'standard',
        cwd, projectRoot:cwd, customPath:candidate};
    fs.writeFileSync(path.join(dataDir, 'maestro-sessions.json'), JSON.stringify({sessions:[session]}));
    const result = spawnSync(process.execPath,[standaloneCli,'send',session.id,'fixture','--no-system-prompt'],
        {...options, cwd, encoding:'utf8', timeout:15000});
    if (result.error) throw result.error;
    const reply = JSON.parse(result.stdout);
    assert.equal(result.status, 1);
    assert.equal(reply.success, false);
    assert.match(reply.error, /目录边界约束/);
    assert.equal(fs.existsSync(marker), false);
    return {entry:'work/dist/cli/maestro-cli.js send', mode:'standard', exit:result.status,
        reason:reply.error, candidateStarted:false};
}

function digest(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function main() {
    if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Requires x64 Windows.');
    const tcc = process.argv[2];
    if (!tcc || !path.isAbsolute(tcc)) throw new Error('Supply an absolute path to 64-bit tcc.exe.');
    const csc = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
    const root = fs.mkdtempSync(path.join(os.tmpdir(),'maestro-isolation-proof-'));
    try {
        const dataDir = path.join(root, 'user-data');
        fs.mkdirSync(dataDir);
        const options = {cwd:root, env:isolatedEnv(root,dataDir), windowsHide:true};
        const def = path.join(root, 'advapi32.def');
        fs.writeFileSync(def, 'LIBRARY ADVAPI32.dll\nEXPORTS\nConvertStringSecurityDescriptorToSecurityDescriptorW\n');
        const controller = path.join(root, 'controller.exe');
        compile(tcc,['-nostdlib','-Dentry=_start','-o',path.join(root,'worker.exe'),nativeSource,'-lkernel32',def],options);
        compile(csc,['/nologo','/noconfig','/platform:x64','/r:System.dll','/out:'+controller,controllerSource],options);
        const results = [];
        for (const mode of ['standard','readonly','cancel','timeout']) {
            results.push(await nativeCase(controller,mode,options));
        }
        const cli = checkCliRefusal(root,dataDir,options);
        console.log(JSON.stringify({
            verifiedAt:new Date().toISOString(), os:os.version(), build:os.release(), arch:process.arch,
            sourceHashes:{worker:digest(nativeSource),controller:digest(controllerSource),runner:digest(__filename)},
            compilerHashes:{tcc:digest(tcc),csc:digest(csc)},
            backend:'CreateRestrictedToken + PROC_THREAD_ATTRIBUTE_JOB_LIST + JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE',
            filesystemBoundaryVerified:false, blocker:'a newly created .env inherits the workspace access rights',
            results, cli,
        },null,2));
    } finally {
        fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:80});
    }
}
main().catch(error => {console.error(error);process.exitCode=1;});
