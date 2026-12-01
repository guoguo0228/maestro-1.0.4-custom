'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

// The vendor shim selects this Electron runtime and this ASAR entry. Do not run
// cmd.exe or search the requested workspace for an executable or a plugin.
function locateDshRuntime() {
    if (process.platform !== 'win32') return null;
    const roots = [
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness'),
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek'),
        process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'DeepSeek Harness'),
        'D:\\DeepSeek',
    ];
    for (const root of roots.filter(Boolean)) {
        const command = path.join(root, 'DeepSeek Harness.exe');
        const shim = path.join(root, 'resources/runtime/cli/bin/dsh.cmd');
        const asar = path.join(root, 'resources/app.asar');
        if ([command, shim, asar].every(file => fs.existsSync(file))) {
            const cli = path.join(asar, 'dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js');
            return { command, shim, asar, cli };
        }
    }
    return null;
}

// These are the complete headless options exercised by the managed profile.
function validDshPlanArgs(args, mode, sessionId) {
    const expected = new Map([['--profile', 'headless'], ['--approval-policy', 'never'],
        ['--permission-mode', mode === 'readonly' ? 'read-only' : 'workspace-write']]);
    if (sessionId) expected.set('--session-id', sessionId);
    let json = false;
    for (let i = 0; i < args.length; i++) {
        const flag = args[i];
        if (flag === '--json' && !json) { json = true; continue; }
        if (!expected.has(flag) || args[++i] !== expected.get(flag)) return false;
        expected.delete(flag);
    }
    return expected.size === 0;
}

// The external CLI ships run.mjs but not Electron's YAML/model-catalog module.
// Generate only the native headless wrapper; the vendor retains its account configuration.
let runPatch;
function getDshRunPatch() {
    if (runPatch) return runPatch;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-dsh-run-'));
    function cleanup() { fs.rmSync(dir, {recursive:true, force:true, maxRetries:3}); }
    try {
        const helper = path.join(dir, 'run.mjs');
        fs.copyFileSync(path.join(__dirname, '../../agents/deepseek-harness/run.mjs'), helper);
        const file = path.join(dir, 'headless.yml');
        const fields = ['task','sessionId','json','permissionMode','approvalPolicy'];
        fs.writeFileSync(file, ['- id: headless-runner', '  disabled: true', '- insert:',
            '    - id: maestro-dsh-run', '      name: ' + JSON.stringify(helper.replaceAll('\\','/')),
            '      inject: [headlessStartup]', '      config:',
            ...fields.map(key => '        ' + key + ': !!js ctx.headlessStartup.' + key), ''
        ].join('\n'), {flag:'wx', mode:0o600});
        process.once('exit', cleanup);
        runPatch = file;
        return file;
    } catch (error) { cleanup(); throw error; }
}

// Called while the parent PID still belongs to this child. taskkill /T walks
// the tree synchronously before a parent-only kill could orphan descendants.
function stopDshChild(child) {
    if (!Number.isSafeInteger(child?.pid) || child.pid <= 0) return false;
    if (child.exitCode != null || child.signalCode != null) return true;
    const taskkill = path.join(process.env.SystemRoot, 'System32', 'taskkill.exe');
    const result = spawnSync(taskkill, ['/pid', String(child.pid), '/t', '/f'], {
        shell: false, windowsHide: true, stdio: 'ignore', timeout: 5000,
    });
    if (result.status === 0) return true;
    try { process.kill(child.pid, 0); } catch (error) { return error.code === 'ESRCH'; }
    return false;
}

function watchDshChild(child, stopOwned, { signal, cliSignals = false, timeoutMs = 1800000 } = {}) {
    let stopping = false, retry;
    function stop(reason) {
        if (stopping || child.exitCode != null || child.signalCode != null) return;
        stopping = true;
        if (stopOwned(child, reason) === false) {
            stopping = false;
            if (!retry) {
                retry = setTimeout(() => { retry = undefined; stop(reason); }, 1000);
                retry.unref();
            }
        }
    }
    const cancel = () => stop('cancelled');
    const timer = setTimeout(() => stop('timedOut'), timeoutMs);
    timer.unref();
    process.once('exit', cancel);
    if (cliSignals) {
        process.once('SIGINT', cancel);
        process.once('SIGTERM', cancel);
    }
    signal?.addEventListener('abort', cancel, { once: true });
    function cleanup() {
        clearTimeout(timer);
        clearTimeout(retry);
        process.removeListener('exit', cancel);
        if (cliSignals) {
            process.removeListener('SIGINT', cancel);
            process.removeListener('SIGTERM', cancel);
        }
        signal?.removeEventListener('abort', cancel);
    }
    child.once('close', cleanup);
    child.once('error', cleanup);
    if (signal?.aborted) cancel();
    return child;
}

module.exports = { locateDshRuntime, validDshPlanArgs, getDshRunPatch, stopDshChild, watchDshChild };
