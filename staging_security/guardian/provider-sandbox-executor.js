'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');
const { buildProtectionAuditFields, resolvePhysicalPath } = require('../policy');
const { authorizeLocalManagedLaunch, matchesInstance, projectLocalLaunchScope } = require('../local-managed-launch');
const { locateCodexExecutable } = require('./codex-sandbox-probe');
const { locateDshRuntime, getDshRunPatch, watchDshChild, stopDshChild } = require('./dsh-runtime');

const { locateAntigravityExecutable, createAntigravityExecution } = require('./antigravity-runtime');

// Only the production planner can bind its reviewed argv to this particular executor.
const bindings = new WeakMap();
function bindProviderPlan(guards, plan, authorization) {
    const binding = bindings.get(guards);
    if (!binding) return;
    if (binding.args || !matchesInstance(binding.instance, authorization?.instance) ||
        binding.contextKind !== authorization.contextKind || plan.cwd !== binding.cwd || plan.permissionMode !== binding.mode ||
        plan.agent?.id !== binding.agentId || plan.protectionLevel !== 'provider_sandbox' || plan.filesystemBoundary !== false) {
        throw new Error('执行器与启动计划不匹配。');
    }
    if (binding.agentId === 'deepseek-harness' &&
        (plan.effectiveCustomEnvVars?.MAESTRO_DSH_MODEL || null) !== binding.instance.effectiveModelId) {
        throw new Error('执行器与已确认的模型不匹配。');
    }
    if (binding.agentId === 'antigravity' && (binding.mode !== 'standard' || typeof plan.bindHeadlessArgs !== 'function')) {
        throw new Error('Antigravity 需要标准批处理看门狗。');
    }
    binding.headless = plan.bindHeadlessArgs;
    binding.recheckScope = plan.recheckScope;
    binding.args = [...plan.args];
    binding.model = plan.effectiveCustomEnvVars?.MAESTRO_DSH_MODEL;
    binding.effort = plan.effectiveCustomEnvVars?.MAESTRO_DSH_EFFORT;
}

// The Windows DSH launcher is a .cmd shim. Node cannot execute it directly.
// Invoke the matching installation's Electron entry point with structured argv.
function spawnNativeCli(agentId, command, args, options) {
    if (process.platform !== 'win32' || agentId !== 'deepseek-harness' ||
        typeof command !== 'string' || !path.isAbsolute(command) ||
        !/[\\/]resources[\\/]runtime[\\/]cli[\\/]bin[\\/]dsh\.cmd$/i.test(command)) {
        return spawn(command, args, options);
    }
    const installation = path.resolve(path.dirname(command), '../../../..');
    const executable = path.join(installation, 'DeepSeek Harness.exe');
    const cli = path.join(installation, 'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js');
    const env = { ...options.env, ELECTRON_RUN_AS_NODE:'1' };
    const projectArgs = env.MAESTRO_DSH_MODEL || env.MAESTRO_DSH_EFFORT || args.includes('--session-id')
        ? ['--patch',getDshRunPatch(), ...args] : args;
    return spawn(executable, ['--expose-internals', cli, ...projectArgs], { ...options, env, shell:false, windowsHide:true });
}

async function prepareProviderExecution(request, { dataDir, auditLog, codexSandboxProbe, getProcessManager }) {
    const ctx = request?.protectionContext;
    const agentId = request?.agentId;
    // Standalone CLI owns its child process. Use the original transport for a
    // native plan, without asserting an OS boundary or probing a vendor CLI.
    if (request?.entryPoint === 'maestro-cli' && !ctx && !request.isSshEnabled &&
        request.requireHostIsolation !== true && request.filesystemBoundary !== true) {
        return { guards: { nativeLaunch: true }, spawn: (command, args, options) => spawnNativeCli(agentId, command, args, options) };
    }
    if (!['codex','deepseek-harness','antigravity'].includes(agentId) || request.isSshEnabled || request.filesystemBoundary === true ||
        ctx?.providerAgentId !== agentId || ctx.protectionLevel !== 'provider_sandbox' || ctx.filesystemBoundary !== false) return null;
    const mode = request.permissionMode;
    const cwd = request.boundary?.resolvedCwd;
    if (!['standard','readonly'].includes(mode) || !cwd || cwd !== request.cwd || request.boundary.blocked) return null;
    const agy = agentId === 'antigravity';
    if (agy && (mode !== 'standard' || !(request.prompt || request.forceBatchMode === true ||
        ['group-chat','cue','cross-agent','maestro-cli'].includes(request.entryPoint)))) return null;
    const auth = { ...request, mode, workDir: cwd, dataDir };
    const gate = authorizeLocalManagedLaunch(auth);
    if (!gate || gate.blocked) return null;
    // The generic path policy describes Maestro's host operations. Once an
    // executor has been chosen, record its narrower native projection before
    // asynchronous readiness checks. The planner independently re-reads the
    // policy and its caller compares both snapshots before accepting the plan.
    if (request.boundary.effectiveDirs) {
        const scope = projectLocalLaunchScope({agentId, cwd, permissionMode:mode, dataDir,
            additionalDirectories:request.additionalDirectories ?? request.sessionAdditionalDirectories,
            groupWorkspaceDir:request.groupWorkspaceDir, groupChatFolder:request.groupChatFolder,
            includeGroupDirectories:!agy});
        request.boundary.effectiveDirs = {...request.boundary.effectiveDirs, promptDirs:scope.promptDirs,
            cliAddDirs:scope.dirs, cliDirPaths:scope.dirs.map(grant => grant.path)};
    }
    const dsh = agentId === 'deepseek-harness' ? locateDshRuntime() : null;
    const executable = agentId === 'codex' ? locateCodexExecutable() : agy ? locateAntigravityExecutable() : dsh?.command;
    if (!executable) return null;
    let readiness;
    if (agentId === 'codex') {
        try { readiness = await codexSandboxProbe.check(); } catch { readiness = undefined; }
    }
    const guards = Object.freeze({ ...gate.protectionContext, ...(agentId === 'codex' && {
        codexSandboxReadiness: Object.freeze({ status: readiness?.status ?? 'unavailable', source: readiness?.source }) }) });
    const processSessionId = request.sessionId;
    const processTabId = request.tabId ?? request.relayContext?.tabId;
    const binding = { cwd, mode, agentId, instance: gate.instance, contextKind: gate.contextKind, args: null };
    bindings.set(guards, binding);
    let used = false;
    let pluginArgs = [];

    function currentAuthorization() {
        const latest = authorizeLocalManagedLaunch(auth);
        return latest && !latest.blocked && latest.contextKind === binding.contextKind &&
            matchesInstance(binding.instance, latest.instance) ? latest : null;
    }

    async function auditedSpec(spec, managed) {
        if (used || !binding.args) throw new Error('缺少本次启动计划或该计划已使用。');
        used = true;
        const prefix = [...pluginArgs, ...binding.args];
        const args = Array.isArray(spec.args) ? [...spec.args] : [];
        const tail = args.slice(prefix.length);
        const commands = agy ? ['agy', executable] : dsh ? ['dsh', dsh.shim, executable] : ['codex', 'codex.exe', executable];
        const stdinTail = dsh && tail.length === 1 && tail[0] === '-';
        if ((managed && (!processSessionId || spec.sessionId !== processSessionId)) || spec.cwd !== cwd || resolvePhysicalPath(cwd) !== cwd || spec.sshRemoteId || spec.sshRemoteUsed ||
            spec.sshRemoteCommand || spec.sshStdinScript || (managed ? spec.toolType !== agentId : !!spec.shell) ||
            typeof spec.command !== 'string' || !commands.some(cmd => cmd === spec.command ||
                (path.isAbsolute(cmd) && path.isAbsolute(spec.command) && path.relative(cmd, spec.command) === '')) ||
            !prefix.every((arg, index) => args[index] === arg) ||
            (!agy && tail.length && !stdinTail && !((!dsh || !managed) && tail.length === 2 &&
                tail[0] === '--' && typeof tail[1] === 'string' && !tail[1].includes('\0')))) {
            throw new Error('可执行文件、目录或最终参数与已审核计划不符。');
        }
        const finalSpec = { ...spec, command: executable, args, runInShell: false, shell: false };
        if (managed) {
            // Relay metadata must describe the plan that produced the native argv.
            finalSpec.tabId = processTabId;
            finalSpec.permissionMode = mode;
            finalSpec.readOnlyMode = mode === 'readonly';
        }
        if (dsh) {
            const env = { ...process.env };
            for (const key of Object.keys(env)) {
                if (['ELECTRON_RUN_AS_NODE','ELECTRON_NO_ASAR','NODE_OPTIONS','NODE_PATH',
                    'MAESTRO_DSH_MODEL','MAESTRO_DSH_EFFORT'].includes(key.toUpperCase())) delete env[key];
            }
            env.ELECTRON_RUN_AS_NODE = '1';
            const nativeArgs = [...args];
            if (binding.model || binding.effort) {
                // The CLI resolves its own account. Build only Maestro's run.mjs
                // overlay; do not import route metadata from the user's profile.
                nativeArgs.unshift('--patch', getDshRunPatch());
                env.MAESTRO_DSH_MODEL = binding.model || '';
                env.MAESTRO_DSH_EFFORT = binding.effort || '';
            }
            finalSpec.args = ['--expose-internals', dsh.cli, ...nativeArgs];
            finalSpec.env = env;
        }
        const latest = currentAuthorization();
        if (!latest) throw new Error('派发前授权已失效。');
        const fields = buildProtectionAuditFields({ ...latest.protectionContext,
            coverageScope: { ...latest.coverageScope, localPluginMcpInjected: pluginArgs.length > 0 } });
        const receipt = await auditLog.appendAuditEntry({ ...fields, toolName: agentId + ':launch', decision: 'allow',
            stage: 'launch', permissionMode: mode, cwd, contextKind: latest.contextKind, ...binding.instance });
        if (receipt?.ok !== true) throw new Error('启动审计未写入，已停止派发。');
        binding.recheckScope();
        return finalSpec;
    }
    if (agy) return createAntigravityExecution({guards, executable, getProcessManager, auditedSpec, binding,
        cliSignals:request.entryPoint === 'maestro-cli',
        recheck() {
            if (!currentAuthorization()) return false;
            try { binding.recheckScope(); return true; }
            catch { return false; }
        },
    });
    return {
        guards,
        bindPluginArgs(args) {
            const keys = ['command', 'args', 'env'];
            if (used || !Array.isArray(args) || (dsh && args.length) || ![0, 4, 6].includes(args.length) ||
                !args.every((arg, i) => i % 2 === 0 ? arg === '-c' :
                    typeof arg === 'string' && !/[\r\n\0]/.test(arg) &&
                    arg.startsWith('mcp_servers.maestro.' + keys[(i - 1) / 2] + '='))) {
                throw new Error('Codex 插件参数与宿主 MCP 注入格式不符。');
            }
            pluginArgs = [...args];
        },
        async spawn(spec, _plan, signal) {
            const manager = getProcessManager();
            if (dsh) {
                if (typeof manager?.spawnHeadless !== 'function') throw new Error('DSH 需要提供进程树回收的无壳执行器。');
                signal?.throwIfAborted();
                const final = await auditedSpec(spec, true);
                signal?.throwIfAborted();
                // The PM owns stdin delivery and event registration. Its legacy
                // argv/patch builder must not reconstruct the vendor command.
                const {env, args, ...config} = final;
                const argv = args.at(-1) === '-' ? args : [...args, '-'];
                let child, stop, active = true;
                try {
                    const result = manager.spawnHeadless({ ...config, args: [], customEnvVars: undefined, shellEnvVars: undefined,
                        sendPromptViaStdin:false, sendPromptViaStdinRaw:true }, ({spawnOwned, stopOwned}) => {
                        if (!active || typeof stopOwned !== 'function') throw new Error('DSH 无有效的本次进程树启动授权。');
                        active = false;
                        stop = stopOwned;
                        child = spawnOwned(argv, {cwd,env,shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']});
                        return watchDshChild(child, stopOwned, {signal});
                    });
                    if (!child || !result?.success) throw new Error('DSH 未完成进程注册。');
                    return result;
                } catch (error) {
                    if (child) stop(child, 'registrationFailed');
                    throw error;
                } finally { active = false; }
            }
            if (typeof manager?.spawn !== 'function') throw new Error('Codex 进程管理器不可用。');
            return manager.spawn(await auditedSpec(spec, true));
        },
        async wrapSpawnSpec(spec) {
            const final = await auditedSpec(spec, false);
            if (!dsh) return final;
            const argv = [...final.args];
            const env = {...final.env};
            let started = false;
            return { ...final, startOwned(stdio) {
                if (started) throw new Error('DSH 本次派发已使用。');
                started = true;
                if (resolvePhysicalPath(cwd) !== cwd || !currentAuthorization()) {
                    throw new Error('DSH 派发前授权或工作区已改变。');
                }
                binding.recheckScope();
                const child = spawn(executable, argv, {cwd,env,shell:false,windowsHide:true,stdio});
                return watchDshChild(child, stopDshChild, {cliSignals:request.entryPoint === 'maestro-cli'});
            } };
        },
    };
}

module.exports = {
    prepareProviderExecution, bindProviderPlan,
    async prepareCodexExecution(request, deps) {
        return request?.agentId === 'codex' ? prepareProviderExecution(request, deps) : null;
    },
    bindCodexPlan(guards, plan, authorization) {
        if (plan.agent?.id === 'codex') bindProviderPlan(guards, plan, authorization);
    },
};
