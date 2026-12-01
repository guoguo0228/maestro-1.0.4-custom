'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { prepareUserHomeProbe } = require('./user-home-readiness');

const STATUSES = new Set(['ready', 'notConfigured', 'updateRequired']);
const MAX_MESSAGE = 256 * 1024;
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function statusFromReply(reply) {
    if (!reply || !STATUSES.has(reply.status)) throw new Error('invalidProtocol');
    return reply.status;
}

// Only host-owned callers may supply an executable, liveRequest, spawnProcess or guard claims.
// The discovery path matches the standalone installer. Other installations can supply an
// absolute, host-verified executable; never search a tool request's cwd or execute a shim.
function locateCodexExecutable() {
    if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) return null;
    return path.join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe');
}

function isolatedEnv(home) {
    const env = {};
    for (const name of ['SystemRoot', 'WINDIR', 'SystemDrive', 'ProgramFiles', 'ProgramFiles(x86)',
        'ProgramData', 'LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'USERNAME', 'COMSPEC']) {
        if (process.env[name]) env[name] = process.env[name];
    }
    env.CODEX_HOME = home;
    env.TEMP = home;
    env.TMP = home;
    if (env.SystemRoot) env.Path = path.join(env.SystemRoot, 'System32');
    return env;
}

// JSONL stdio contract from the installed OpenAI Codex app-server v2 schema.
// No thread, setupStart, command execution, model or login RPC is available here.
function readStdio(executable, cwd, settings, signal, spawnProcess, { useDefaultProfile = false } = {}) {
    return new Promise((resolve, reject) => {
        if (signal.aborted) return reject(signal.reason);
        const args = ['app-server', '--listen', 'stdio://'];
        for (const setting of settings) args.push('-c', setting);
        const child = spawnProcess(executable, args, {
            cwd, env: useDefaultProfile ? undefined : isolatedEnv(cwd), shell: false, windowsHide: true,
            stdio: ['pipe', 'pipe', 'ignore'],
        });
        let buffer = Buffer.alloc(0), pending = 1, settled = false;
        let outcome, failure;
        const finish = (err, value) => {
            if (settled) return;
            settled = true;
            failure = err;
            outcome = value;
            child.stdin.end();
            child.kill(); // Only the diagnostic child created above.
        };
        const abort = () => finish(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        const fail = () => finish(new Error('protocolUnavailable'));
        child.once('error', err => finish(new Error(err.code === 'ENOENT' ? 'notInstalled' : 'probeUnavailable')));
        child.once('close', () => {
            signal.removeEventListener('abort', abort);
            if (failure || !settled) reject(failure || new Error('protocolUnavailable'));
            else resolve(outcome);
        });
        child.stdin.on('error', fail);
        child.stdout.on('error', fail);
        const send = message => child.stdin.write(JSON.stringify(message) + '\n');
        child.stdout.on('data', bytes => {
            if (settled) return;
            buffer = Buffer.concat([buffer, bytes]);
            let newline;
            while (!settled && (newline = buffer.indexOf(10)) >= 0) {
                if (newline > MAX_MESSAGE) return fail();
                const line = buffer.subarray(0, newline).toString('utf8');
                buffer = buffer.subarray(newline + 1);
                if (!line.trim()) continue;
                try {
                    const message = JSON.parse(line);
                    if (message.id !== pending) continue;
                    if (message.error || !message.result) return fail();
                    if (pending === 1) {
                        const reportedHome = message.result.codexHome;
                        if (typeof reportedHome !== 'string' || !path.isAbsolute(reportedHome) ||
                            (!useDefaultProfile && path.relative(cwd, reportedHome) !== '')) return fail();
                        pending = 2;
                        send({ method: 'initialized', params: {} });
                        send({ id: pending, method: 'windowsSandbox/readiness', params: {} });
                    } else {
                        finish(null, statusFromReply(message.result));
                    }
                } catch { return fail(); }
            }
            if (!settled && buffer.length > MAX_MESSAGE) fail();
        });
        send({ id: 1, method: 'initialize', params: {
            clientInfo: { name: 'maestro_sandbox_diagnostics', version: '1' }, capabilities: {},
        } });
    });
}

/**
 * A liveRequest(method, params, { signal }) uses the integrator's already-initialized
 * session. Otherwise start a credential-free app-server under a fresh temporary CODEX_HOME.
 * windowsSandbox can project the host-validated single setting without copying config.toml.
 * codexHome selects the read-only, credential-free projection of that profile's setup
 * status. With useDefaultProfile the CLI itself resolves its profile and the host
 * reads only the readiness RPC response. A registered-core
 * readiness request can itself initiate a service refresh in Codex 0.171.0.
 * Even a live readiness check alone never establishes a particular thread's effective roots.
 */
function createCodexSandboxProbe({
    executable = locateCodexExecutable(), windowsSandbox, liveRequest, timeoutMs = 4500,
    cacheMs = 45000, spawnProcess = spawn, platform = process.platform, codexHome,
    registeredCore = process.env.CODEX_WINDOWS_REGISTERED_CORE === '1', useDefaultProfile = false,
} = {}) {
    if (windowsSandbox !== undefined && !['elevated','unelevated'].includes(windowsSandbox)) {
        throw new TypeError('无效的 Codex Windows 沙箱配置');
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000 ||
        !Number.isFinite(cacheMs) || cacheMs < 0 || cacheMs > 300000) throw new RangeError('探测时限无效');
    if (codexHome !== undefined && (typeof codexHome !== 'string' || !path.isAbsolute(codexHome) || windowsSandbox !== undefined)) {
        throw new TypeError('只读诊断需要真实用户目录绝对路径，不能同时覆盖沙箱模式');
    }
    if (useDefaultProfile && (codexHome !== undefined || windowsSandbox !== undefined || liveRequest)) {
        throw new TypeError('默认账户探测不能同时使用快照或覆盖配置');
    }
    const source = liveRequest || useDefaultProfile ? 'live' : codexHome ? 'userHome' : windowsSandbox ? 'projected' : 'isolated';
    const result = (status, detail = status) => ({ status, source, detail, checkedAt: Date.now() });
    let cached, shared, generation = 0;

    async function perform(signal) {
        if (signal?.aborted) return result('unavailable','cancelled');
        if (platform !== 'win32') return result('unsupported','windowsOnly');
        if (registeredCore && (source === 'live' || codexHome)) return result('unavailable','registeredCoreMayRefresh');
        const controller = new AbortController();
        const cancel = () => controller.abort(new Error('cancelled'));
        signal?.addEventListener('abort', cancel, {once:true});
        const timer = setTimeout(() => controller.abort(new Error('timedOut')), timeoutMs);
        let tempHome, rejectOnAbort;
        try {
            if (liveRequest) {
                const abortPromise = new Promise((_, reject) => {
                    rejectOnAbort = () => reject(controller.signal.reason);
                    controller.signal.addEventListener('abort', rejectOnAbort, { once: true });
                });
                const reply = await Promise.race([abortPromise,
                    Promise.resolve().then(() => liveRequest('windowsSandbox/readiness', {}, {signal:controller.signal}))]);
                return result(statusFromReply(reply));
            }
            if (!executable || !path.isAbsolute(executable) || !/\.exe$/i.test(executable)) {
                return result('unavailable','notInstalled');
            }
            const tempParent = await fs.realpath(os.tmpdir());
            if (codexHome) {
                const relative = path.relative(await fs.realpath(codexHome), tempParent);
                if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) {
                    return result('unavailable','temporaryDirectoryInsideProfile');
                }
            }
            tempHome = await fs.mkdtemp(path.join(tempParent,'maestro-codex-readiness-'));
            const settings = codexHome
                ? await prepareUserHomeProbe(codexHome, tempHome, controller.signal)
                : windowsSandbox ? ['windows.sandbox=' + JSON.stringify(windowsSandbox)] : [];
            const status = await readStdio(executable, tempHome, settings, controller.signal, spawnProcess, { useDefaultProfile });
            return result(status, codexHome ? 'readOnlyProfileSnapshot' : status);
        } catch (error) {
            const safeDetails = ['timedOut','cancelled','invalidProtocol','protocolUnavailable','notInstalled','requiresLiveSession',
                'redirectedDiagnosticInput','invalidDiagnosticInput','changingDiagnosticInput'];
            const code = (controller.signal.reason || error)?.message;
            return result('unavailable',safeDetails.includes(code) ? code : 'probeUnavailable');
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', cancel);
            if (rejectOnAbort) controller.signal.removeEventListener('abort', rejectOnAbort);
            if (tempHome) await fs.rm(tempHome,{recursive:true,force:true,maxRetries:4,retryDelay:60});
        }
    }
    function check({force=false,signal} = {}) {
        if (signal?.aborted) return Promise.resolve(result('unavailable','cancelled'));
        if (!force && cached && Date.now()-cached.checkedAt<cacheMs) return Promise.resolve({...cached});
        // A caller with its own cancellation lifetime never cancels a shared request.
        if (!signal && shared) return shared.then(value=>({...value}));
        const version=generation;
        const work=perform(signal).catch(()=>result('unavailable','probeUnavailable')).then(value=>{
            if(version===generation && STATUSES.has(value.status)) cached=value;
            return value;
        });
        if (!signal) {
            shared=work;
            work.finally(()=>{if(shared===work) shared=undefined;});
        }
        return work.then(value=>({...value}));
    }
    return {check, invalidate() { ++generation; cached=undefined; shared=undefined; }};
}

let defaultProbe;
function probeCodexSandbox(options) {
    // The settings panel defaults to the local user's setup. Hosts with a safely
    // queryable connected session can instead keep createCodexSandboxProbe({liveRequest}).
    defaultProbe ||= createCodexSandboxProbe({useDefaultProfile:true});
    return defaultProbe.check(options);
}

function absoluteDirectory(value,platform) {
    if (typeof value!=='string' || /[\x00-\x1f]/.test(value)) return false;
    if (platform==='win32') return /^[a-z]:[\\/]/i.test(value); // Local physical drive names only.
    return path.posix.isAbsolute(value);
}

// Host callbacks must launch/terminate only this plan's child and its descendants.
// The CLI timeout starts inside print mode. Startup and account checks need their
// own deadline. Register the stderr listener before handing the child to callers.
function headlessAntigravityPlan(argv, cwd, timeoutMs) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 3600000) {
        throw new RangeError('Antigravity headless 需要不超过一小时的有限超时。');
    }
    const flags = [...argv];
    function startHeadless({spawnOwned, stopOwned, signal, stdin = 'ignore'} = {}) {
        if (typeof spawnOwned !== 'function' || typeof stopOwned !== 'function') {
            throw new TypeError('headless 启动需要宿主的受控启动与终止进程树接口。');
        }
        if (stdin !== 'ignore' && stdin !== 'pipe') throw new TypeError('stdin 必须是 ignore 或 pipe。');
        signal?.throwIfAborted();
        const child = spawnOwned([...flags], {
            cwd, shell: false, windowsHide: true, stdio: [stdin, 'pipe', 'pipe'],
        });
        let stopping = false, retry, tail = '';
        function stop(reason) {
            if (stopping) return;
            stopping = true;
            if (stopOwned(child, reason) === false) {
                stopping = false;
                clearTimeout(retry);
                retry = setTimeout(() => stop(reason), 1000);
                retry.unref();
            }
        }
        const abort = () => stop('cancelled');
        const timer = setTimeout(() => stop('timedOut'), timeoutMs);
        const watchMode = bytes => {
            // AGY can emit a warning across two writes and continue with a default mode.
            const text = tail + bytes.toString();
            tail = text.slice(-512);
            const unsupportedFlag = /(?:unknown flag|flags? provided but not defined):\s*--?mode\b/i;
            if (unsupportedFlag.test(text) || /--mode auto is not available|unrecognized --mode value|continuing in the default mode/i.test(text)) {
                stop('modeUnavailable');
            }
        };
        function cleanup() {
            clearTimeout(timer);
            clearTimeout(retry);
            signal?.removeEventListener('abort', abort);
            child.stderr.removeListener('data', watchMode);
        }
        child.once('close', cleanup);
        child.stderr.on('data', watchMode);
        signal?.addEventListener('abort', abort, {once:true});
        if (signal?.aborted) abort();
        return child;
    }
    return {
        perToolApproval: false, timeoutMs, startHeadless,
        warnings: ['Antigravity headless 不提供 ACP 逐工具审批回调，须由宿主执行目录和工具边界，并使用 startHeadless 管理截止时间与模式降级。'],
    };
}

/**
 * Launch plan for local sessions, to be used as the *complete* security-relevant argv.
 * cwd/dirs must already be physically resolved and approved by path-boundary.
 * guards are host evidence, never request payload. filesystemBoundary must cover this
 * exact launch mode (including host-shell/MCP reads, not just the workspace write roots).
 * A diagnostic status describes the Codex runtime, independently of filesystemBoundary.
 * Prompts go through stdin, an ACP message, or the bound AGY --print argument.
 */
function buildAgentSecurityArgs(agentId, {
    cwd, additionalDirs=[], mode='workspace-write', resumeId, guards={}, platform=process.platform,
    prompt, headlessTimeoutMs=120000,
}={}) {
    const blocked=reason=>({supported:false,argv:[],reason});
    if (mode==='standard' || mode==='auto-review') mode='workspace-write';
    const windowsDsh=platform==='win32' && ['deepseek-harness','dsh'].includes(agentId);
    if (!['read-only','workspace-write'].includes(mode)) return blocked('仅支持只读或工作区写入。');
    if (!absoluteDirectory(cwd,platform) || !Array.isArray(additionalDirs) ||
        additionalDirs.some(dir=>!absoluteDirectory(dir,platform))) return blocked('工作目录必须是上层已核准的绝对本地路径。');
    if (resumeId!==undefined && (typeof resumeId!=='string' || !SESSION_ID.test(resumeId))) return blocked('无效的会话标识。');
    if (mode==='read-only' && additionalDirs.length && !windowsDsh) return blocked('只读模式不能附加可写目录。');
    if (guards?.filesystemBoundary!==true) return blocked('启动前须验证子进程与工具访问均受目录红线约束。');
    const filePath=platform==='win32'?path.win32:path.posix;
    const key=dir=>platform==='win32'?filePath.resolve(dir).toLowerCase():filePath.resolve(dir);
    const known=new Set([key(cwd)]),dirs=[];
    for(const dir of additionalDirs){
        const k=key(dir);
        if(!known.has(k)){known.add(k);dirs.push(dir);}
    }
    const dirArgs=dirs.flatMap(dir=>['--add-dir',dir]);
    const plan=(argv,transport,extra={})=>({supported:true,agentId,cwd,argv,transport,warnings:[],...extra});
    if(agentId==='claude-code'){
        // Use the four host-produced arguments from preparePermissionRelayArgs.
        // Integration owns the private config and its per-spawn cleanup.
        const relay=guards.preparedClaudeRelayArgs;
        if(!Array.isArray(relay) || relay.length!==4 || relay[0]!=='--permission-prompt-tool' ||
            relay[1]!=='mcp__maestro_permissions__approve' || relay[2]!=='--mcp-config' ||
            !absoluteDirectory(relay[3],platform)) return blocked('Claude Code 需要此会话已启动的 Maestro 权限中继。');
        return plan(['--print','--verbose','--output-format','stream-json','--strict-mcp-config',
            '--permission-mode',mode==='read-only'?'plan':'default',...relay,...dirArgs,
            ...(resumeId?['--resume',resumeId]:[])],'stdin');
    }
    if(agentId==='codex'){
        const probe=guards.codexSandboxReadiness;
        const ready=probe ? ['live','userHome'].includes(probe.source) && probe.status==='ready'
            : guards.codexWindowsSandboxReady===true;
        const warnings=[];
        if(platform==='win32' && !ready) {
            if(mode==='read-only') return blocked('Codex Windows 沙箱尚未验证为可提供只读隔离。');
            const status=['ready','notConfigured','updateRequired','unavailable','unsupported'].includes(probe?.status)
                ? probe.status : 'unavailable';
            warnings.push('Codex Windows 沙箱尚未验证就绪（'+status+'），保留原生自动审核；宿主须继续强制执行目录和工具边界。');
        }
        const policy=mode==='read-only'?['-s','read-only','-c','approval_policy="never"']:['--approve-for-me'];
        return plan(['-C',cwd,'exec','--json','--skip-git-repo-check',...policy,...dirArgs,
            ...(resumeId?['resume',resumeId]:[]),'--','-'],'stdin',{warnings});
    }
    if(agentId==='deepseek-harness'||agentId==='dsh'){
        const skippedDirs=windowsDsh?[...dirs]:[];
        return plan(['--profile','headless','--json','--permission-mode',mode,'--approval-policy',
            mode==='read-only'?'never':'ask',...(windowsDsh?[]:dirArgs),...(resumeId?['--session-id',resumeId]:[]),'-'],'stdin',{
            skippedDirs, warnings:skippedDirs.length?['Windows DSH 仅使用当前工作目录，已跳过额外目录。']:[],
        });
    }
    if(agentId==='antigravity'||agentId==='agy'){
        if(mode==='read-only') return blocked('Antigravity 暂无可证明的原生只读模式。');
        if(guards.acpRelay===true){
            // ACP exposes --sandbox/--add-dir, but has no --mode or --conversation flags.
            return plan(['acp','--stdio','--sandbox',...dirArgs],'acp',{
                sessionMethod:resumeId?'session/load':'session/new',sessionId:resumeId||null,
                requestedSessionMode:'auto', perToolApproval:true,
            });
        }
        if(typeof prompt!=='string' || !prompt.trim() || prompt.includes('\0')) {
            return blocked('Antigravity headless 的 --print 需要本次非空提示词。');
        }
        if(!Number.isSafeInteger(headlessTimeoutMs) || headlessTimeoutMs<1 || headlessTimeoutMs>3600000) {
            return blocked('Antigravity headless 需要不超过一小时的有限超时。');
        }
        const argv=['--mode','auto','--sandbox',...dirArgs,'--output-format','stream-json',
            '--disable-slash-commands','--print-timeout',headlessTimeoutMs+'ms',
            ...(resumeId?['--conversation',resumeId]:[]),'--print',prompt];
        return plan(argv,'argv',headlessAntigravityPlan(argv,cwd,headlessTimeoutMs));
    }
    return blocked('智能体缺少经过验证的权限参数适配。');
}

module.exports = { locateCodexExecutable, createCodexSandboxProbe, probeCodexSandbox, buildAgentSecurityArgs, headlessAntigravityPlan };
