'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { stopDshChild: stopWindowsTree } = require('./dsh-runtime');

// Resolve the vendor installation directly. PATH aliases and shell shims are never executed.
function locateAntigravityExecutable() {
    const base = process.env.LOCALAPPDATA;
    if (process.platform !== 'win32' || !base || !path.isAbsolute(base)) return null;
    const executable = path.join(base, 'agy', 'bin', 'agy.exe');
    try {
        if (fs.statSync(executable).isFile() && path.relative(executable, fs.realpathSync.native(executable)) === '') return executable;
    } catch { /* Missing or redirected installation. */ }
    return null;
}

function validAntigravityArgs(args, dirs, sessionId) {
    const seen = new Set();
    const grants = [];
    for (let i = 0; i < args.length; i++) {
        const key = args[i];
        if (seen.has(key) && key !== '--add-dir') return false;
        seen.add(key);
        if (key === '--sandbox' || key === '--disable-slash-commands') continue;
        const value = args[++i];
        if (typeof value !== 'string' || !value.trim() || value.startsWith('-') || /[\r\n\0]/.test(value)) return false;
        switch (key) {
            case '--mode': if (value !== 'auto') return false; break;
            case '--output-format': if (value !== 'stream-json') return false; break;
            case '--print-timeout': if (!/^(?:\d+(?:\.\d+)?(?:ms|s|m|h))+$/.test(value) || !/[1-9]/.test(value)) return false; break;
            case '--conversation': if (value !== sessionId) return false; break;
            case '--add-dir': grants.push(value); break;
            case '--model': case '--effort': case '--json-schema': break;
            default: return false;
        }
    }
    return ['--mode','--sandbox','--output-format','--print-timeout','--disable-slash-commands'].every(key => seen.has(key)) &&
        seen.has('--conversation') === Boolean(sessionId) &&
        grants.length === dirs.length && grants.every((dir, i) => dir === dirs[i].path);
}

function createAntigravityExecution({ guards, executable, getProcessManager, auditedSpec, binding, recheck, cliSignals }) {
    async function prepare(spec, managed) {
        if (typeof binding.headless !== 'function') throw new Error('Antigravity 启动缺少已审核的批处理看门狗。');
        const watchdog = binding.headless(spec.args);
        const final = await auditedSpec(spec, managed);
        return { watchdog, final };
    }

    function checkStart() {
        if (locateAntigravityExecutable() !== executable || !recheck()) throw new Error('Antigravity 授权、安装路径或工作目录已改变。');
    }

    return {
        guards,
        async spawnHeadless(spec, argv, signal) {
            const manager = getProcessManager();
            if (typeof manager?.spawnHeadless !== 'function') throw new Error('缺少无壳进程管理器。');
            signal?.throwIfAborted();
            const {watchdog, final} = await prepare({...spec, args:argv}, true);
            const stream = final.args.at(-2) === '--input-format';
            let active = true, child, stop;
            try {
                const result = manager.spawnHeadless({...final, requiresPty:false, promptAlreadyInArgs:!stream,
                    sendPromptViaStdin:stream, sendPromptViaStdinRaw:false, shellEnvVars:undefined, customEnvVars:undefined}, owned => {
                    if (!active || typeof owned.stopOwned !== 'function') throw new Error('本次进程注册已结束或无法回收。');
                    active = false;
                    checkStart();
                    stop = owned.stopOwned;
                    return watchdog.startHeadless({ signal, stdin:stream ? 'pipe' : 'ignore', stopOwned:stop,
                        spawnOwned(args, options) {
                            child = owned.spawnOwned(args, {...options, env:{...process.env}});
                            return child;
                        } });
                });
                if (!result?.success || !child) throw new Error('Antigravity 进程注册失败。');
                return result;
            } catch (error) {
                if (child) stop(child, 'registrationFailed');
                throw error;
            } finally { active = false; }
        },
        async wrapHeadlessSpec(spec) {
            const {watchdog, final} = await prepare(spec, false);
            let started = false;
            return {...final, startOwned(stdio, onStop) {
                if (started) throw new Error('本次派发已使用。');
                started = true;
                checkStart();
                const controller = new AbortController();
                const cancel = () => controller.abort();
                const child = watchdog.startHeadless({
                    signal:controller.signal, stdin:stdio?.[0] ?? 'ignore',
                    spawnOwned:(args, options) => spawn(executable, args, {...options, env:{...process.env}}),
                    stopOwned(child, reason) {
                        const stopped = stopWindowsTree(child);
                        onStop?.(reason);
                        return stopped;
                    },
                });
                const signals = cliSignals ? ['exit','SIGINT','SIGTERM'] : ['exit'];
                for (const signal of signals) process.once(signal,cancel);
                child.once('close', () => { for (const signal of signals) process.removeListener(signal,cancel); });
                return child;
            }};
        },
    };
}

module.exports = {locateAntigravityExecutable, validAntigravityArgs, createAntigravityExecution};
