'use strict';

const path = require('node:path');
const {isDeepStrictEqual} = require('node:util');
const {evaluateCliSpawnBoundary} = require('../policy/session-boundary');
const {projectLocalLaunchScope, assertLocalScopeCurrent} = require('../local-managed-launch');
const {stripConflictingSecurityCustomArgs} = require('./agent-custom-args');
const {headlessAntigravityPlan} = require('./codex-sandbox-probe');
const {validDshPlanArgs} = require('./dsh-runtime');

const {validAntigravityArgs} = require('./antigravity-runtime');

const providers = new Set(['codex', 'deepseek-harness', 'antigravity', 'claude-code']);
const unattended = new Set(['group-chat', 'cue', 'cross-agent', 'maestro-cli']);

function writableDirArgs(dirs) {
    return (dirs ?? []).filter(dir => dir.write === true).flatMap(dir => ['--add-dir', dir.path]);
}

/** Patch one registry entry; leave detection, configOptions, prompt and resume builders intact. */
function patchAgentDefinitionForSecurity(agent) {
    switch (agent.id) {
        case 'codex': {
            const full = ['--dangerously-bypass-approvals-and-sandbox'];
            return {...agent, batchModeArgs:['--skip-git-repo-check'],
                standardArgs:['--approve-for-me', '--skip-git-repo-check'],
                yoloModeArgs:full, fullAccessArgs:[...full], additionalDirArgs:writableDirArgs};
        }
        case 'antigravity': {
            const full = ['--dangerously-skip-permissions'];
            return {...agent, batchModeArgs:[], standardArgs:['--mode', 'auto', '--sandbox'],
                yoloModeArgs:full, fullAccessArgs:[...full], additionalDirArgs:writableDirArgs,
                readOnlyCliEnforced:false};
        }
        case 'deepseek-harness':
        case 'claude-code':
            return {...agent, additionalDirArgs:writableDirArgs};
        default:
            return agent;
    }
}

/** Patch one capability record, as returned by getAgentCapabilities(id). */
function patchAgentCapabilitiesForSecurity(agentId, caps) {
    if (!providers.has(agentId)) return caps;
    const patched = {...caps, supportsStandardPermissionMode:true};
    if (agentId === 'antigravity') Object.assign(patched, {
        supportsAdditionalDirectories:true, supportsReadOnlyMode:false, supportsNoTools:false,
    });
    if (agentId === 'deepseek-harness') patched.supportsNoTools = false;
    return patched;
}

function strings(args) {
    if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string' || arg.includes('\0'))) {
        throw new TypeError('需要有效的 argv 字符串数组');
    }
    return args;
}

function modeFor(options) {
    const mode = options.permissionMode ?? (options.readOnlyMode ? 'readonly' : options.yoloMode ? 'full' : 'standard');
    if (!['standard', 'readonly', 'full'].includes(mode)) throw new TypeError('未知的权限模式');
    return mode;
}

// For providers that select a model on argv, compare every selector before adding
// any resume ID or prompt. Conflicting handwritten selectors cannot change the
// model named in the host's confirmation.
function matchesModelArgs(id, args, expected) {
    let found = false;
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        let value;
        if (arg === '--model' || (id === 'codex' && arg === '-m') || (id === 'antigravity' && arg === '-model')) {
            value = args[++i];
        } else if (arg.startsWith('--model=') || (id === 'antigravity' && arg.startsWith('-model='))) {
            value = arg.slice(arg.indexOf('=') + 1);
        } else if (id === 'codex' && arg.startsWith('-m') && arg.length > 2) {
            value = arg.slice(2).replace(/^=/, '');
        } else if (id === 'codex' && (arg === '--config' || arg.startsWith('--config=') || arg.startsWith('-c'))) {
            const assignment = arg === '-c' || arg === '--config' ? args[++i] : arg.replace(/^(?:--config=|-c=?)/, '');
            const match = /^model\s*=\s*(.*)$/.exec(assignment?.trim() || '');
            if (!match) continue;
            value = match[1].trim().replace(/^(["'])([^"'\\]*)\1$/, '$2');
        } else continue;
        if (typeof value !== 'string' || value !== expected) return false;
        found = true;
    }
    return found || expected === null;
}

// Only the custom suffix goes through the security filter. The two calls keep
// Maestro's room/session/provider precedence and tokenizer, without converting
// argv back to shell text or filtering host-built MCP, model or relay options.
function resolveOverrides(apply, agent, args, overrides, mode, warnings) {
    const config = {...overrides, readOnlyMode:mode === 'readonly'};
    const trusted = apply(agent, args, {...config, sessionCustomArgs:''});
    if (!(config.sessionCustomArgs ?? config.agentConfigValues?.customArgs)) return trusted;
    const custom = apply({id:agent.id, readOnlyArgs:agent.readOnlyArgs}, [], config);
    const accepted = stripConflictingSecurityCustomArgs(agent.id, mode, custom.args);
    if (accepted.length !== custom.args.length) warnings.push('已移除与本次启动策略冲突的自定义参数。');
    return {...trusted, args:[...trusted.args, ...accepted], customArgsSource:accepted.length ? custom.customArgsSource : 'none'};
}

/**
 * Produce the argument prefix consumed by handle-spawn and the standalone CLI.
 * deps.buildAgentArgs/applyAgentConfigOverrides are the real host implementations.
 * deps.guards attest to enforcement on this child (including descendants and MCP).
 * This builds arguments after release authorization. The existing prompt/image/stdin
 * transport appends its final arguments once. Local AGY print callers bind those
 * final arguments to the returned watchdog before spawning.
 */
async function buildProviderLaunchPlan(options, deps, authorization) {
    const id = options.agent.id;
    const mode = modeFor(options);
    const ssh = options.isSshEnabled === true;
    const platform = ssh ? options.remotePlatform : (options.platform ?? process.platform);
    const batch = Boolean(options.prompt) || options.forceBatchMode === true || unattended.has(options.entryPoint);
    const warnings = [];
    const stop = (reason, decision = 'deny') => ({decision, blocked:true, requiresConfirmation:decision === 'ask',
        reason, permissionMode:mode, args:[], warnings});
    if (!providers.has(id)) return stop('缺少该智能体的托管启动策略。');
    const additionalDirs = [...(options.additionalDirectories ?? options.sessionAdditionalDirectories ?? []),
        ...[options.groupWorkspaceDir, options.groupChatFolder].filter(Boolean)];
    const boundary = evaluateCliSpawnBoundary({agentId:id, permissionMode:mode, cwd:options.cwd,
        additionalDirs, policyConfig:options.policyConfig,
        dataDir:options.dataDir, isSshEnabled:ssh});
    warnings.push(...boundary.warnings);
    if (boundary.blocked || boundary.decision === 'deny') return stop(boundary.reason);
    if (boundary.requiresConfirmation && await deps.confirmBoundary?.(boundary) !== true) return stop(boundary.reason, 'ask');
    const guards = deps.guards ?? {};
    const providerSandbox = authorization?.protectionLevel === 'provider_sandbox';
    if (providerSandbox) {
        if (ssh || guards.protectionLevel !== 'provider_sandbox' || guards.filesystemBoundary !== false ||
            guards.providerAgentId !== id || authorization.providerAgentId !== id ||
            authorization.blocked !== false || boundary.resolvedCwd !== options.cwd) {
            return stop('本次启动缺少与目标厂商、工作区和保护等级匹配的执行器。');
        }
    } else if ((ssh ? guards.remoteFilesystemBoundary : guards.filesystemBoundary) !== true) {
        return stop('启动端尚未确认对本次子进程、工具及 MCP 的目录边界约束。');
    }
    const agySandbox = providerSandbox && id === 'antigravity';
    if (agySandbox && (mode !== 'standard' || !batch)) return stop('Antigravity 厂商沙箱仅支持标准批处理。');
    const scopeInput = {agentId:id, permissionMode:mode, platform, cwd:options.cwd,
        additionalDirectories:(options.additionalDirectories ?? options.sessionAdditionalDirectories ?? [])
            .map(item => typeof item === 'string' ? item : {...item}), groupWorkspaceDir:options.groupWorkspaceDir,
        groupChatFolder:options.groupChatFolder, includeGroupDirectories:!agySandbox,
        policyConfig:options.policyConfig, dataDir:options.dataDir};
    let scope;
    if (!ssh) {
        try { scope = projectLocalLaunchScope(scopeInput, guards); }
        catch (error) { return stop(error.message); }
        warnings.push(...scope.warnings);
    }
    const cwd = scope?.cwd ?? options.cwd;
    const dirs = scope?.dirs ?? (mode === 'readonly' ? [] : deps.remoteCliAddDirs ?? []);

    const agent = patchAgentDefinitionForSecurity(options.agent);
    if (scope?.dshRelaxed) agent.standardArgs = ['--permission-mode', 'danger-full-access'];
    const capabilities = patchAgentCapabilitiesForSecurity(id, options.capabilities ?? agent.capabilities);
    agent.capabilities = capabilities;
    if (id === 'codex' && platform === 'win32' && mode !== 'full') {
        const readiness = guards.codexSandboxReadiness;
        const ready = readiness ? readiness.status === 'ready' && ['live','userHome'].includes(readiness.source)
            : !providerSandbox && guards.codexWindowsSandboxReady === true;
        if (!ready) {
            if (mode === 'readonly') return stop('Codex Windows 沙箱尚未确认可提供只读隔离。');
            warnings.push('Codex Windows 沙箱尚未确认就绪，保留 --approve-for-me；请查看沙箱诊断。');
        }
    }
    if (id === 'antigravity' && mode === 'readonly' && guards.readOnlyFilesystem !== true) {
        return stop('Antigravity 没有原生只读模式，需要执行端强制只读。');
    }
    if (id === 'antigravity' && mode === 'readonly') warnings.push('Antigravity 本次只读权限由执行端强制。');

    // Root codex does not accept the exec-only --skip-git-repo-check flag.
    if (id === 'codex' && !batch) {
        agent.standardArgs = ['--approve-for-me'];
        agent.readOnlyArgs = ['--sandbox', 'read-only'];
    }
    if (providerSandbox && id === 'codex' && batch && mode === 'readonly') {
        agent.readOnlyArgs = ['-s', 'read-only', '--skip-git-repo-check'];
    }
    const sessionId = options.agentSessionId;
    if (sessionId != null && (typeof sessionId !== 'string' || !/^[\w][\w.:-]{0,255}$/.test(sessionId))) {
        return stop('会话标识无效。');
    }
    const base = agent.args ?? [];
    const supplied = strings(options.baseArgs ?? base);
    // Renderer-provided baseArgs can include old flags. Only the exact stock
    // prefix is trusted; custom additions follow the same filter as saved args.
    const hasStock = base.every((arg, index) => supplied[index] === arg);
    const extras = hasStock ? supplied.slice(base.length) : supplied;
    let extraBase;
    try { extraBase = stripConflictingSecurityCustomArgs(id, mode, extras); }
    catch { return stop('基础参数有歧义，无法安全保留子命令、会话或提示词。'); }
    if (agySandbox) {
        const custom = options.overrides?.sessionCustomArgs ?? options.overrides?.agentConfigValues?.customArgs;
        try {
            const supplied = stripConflictingSecurityCustomArgs(id, 'full', custom);
            if (extraBase.length !== extras.length || stripConflictingSecurityCustomArgs(id, mode, supplied).length !== supplied.length) {
                return stop('自定义参数与 Antigravity 托管策略冲突。');
            }
        } catch { return stop('Antigravity 自定义参数无效。'); }
    }
    if (extraBase.length !== extras.length) warnings.push('已移除基础参数中与权限模式冲突的选项。');
    const baseArgs = deps.buildAgentArgs(agent, {baseArgs:base, prompt:options.prompt,
        cwd, forceBatchMode:batch, permissionMode:mode, additionalDirectories:dirs});
    const overrides = {...options.overrides};
    overrides.sessionCustomModel ||= options.modelId;
    let config;
    try {
        config = resolveOverrides(deps.applyAgentConfigOverrides, agent, [...baseArgs, ...extraBase], overrides, mode, warnings);
    } catch {
        return stop('无法安全解析配置或自定义参数，请核对选项、取值及托管工具配置。');
    }
    const mcp = deps.mcpInjection ?? {};
    const args = [...strings(mcp.globalArgs ?? []), ...config.args];
    if (providerSandbox && id === 'codex' && batch && mode === 'readonly') args.push('-c', 'approval_policy="never"');
    const needsRelay = id === 'claude-code' && mode === 'standard' && (options.claudeResolvedMode ?? 'api') === 'api';
    if (needsRelay) {
        if (ssh) return stop('本机权限中继无法连接 SSH 会话。');
        try {
            const prepared = await deps.preparePermissionRelayArgs?.(providerSandbox
                ? { ...options.relayContext, protectionContext: authorization.protectionContext } : options.relayContext);
            // The legacy relay returns only argv. A C executor must also acknowledge
            // the protection context actually bound to this spawn's permission token.
            if (providerSandbox && !isDeepStrictEqual(prepared?.protectionContext, authorization.protectionContext)) {
                return stop('Claude 权限中继尚未绑定本次启动的厂商保护等级。');
            }
            const relay = providerSandbox ? prepared.args : prepared;
            if (!Array.isArray(relay) || relay.length !== 4 || relay[0] !== '--permission-prompt-tool' ||
                relay[1] !== 'mcp__maestro_permissions__approve' || relay[2] !== '--mcp-config' ||
                !path.isAbsolute(relay[3]) || relay[3].includes('\0')) return stop('Claude 权限中继未就绪。');
            args.push(...relay);
        } catch { return stop('Claude 权限中继启动失败。'); }
    }
    if (providerSandbox && authorization.instance && ['codex', 'antigravity'].includes(id) &&
        !matchesModelArgs(id, args, authorization.instance.effectiveModelId)) {
        return stop('模型参数与本次确认的模型不一致，请通过模型设置选择。');
    }
    if (sessionId) args.push(...agent.resumeArgs(sessionId));
    if (providerSandbox && id === 'deepseek-harness' &&
        !validDshPlanArgs(args, mode, sessionId)) return stop('DSH headless 参数与当前授权模式不匹配。');
    if (agySandbox) {
        if (!args.includes('--disable-slash-commands')) args.push('--disable-slash-commands');
        if (!validAntigravityArgs(args, dirs, sessionId)) return stop('Antigravity 参数与已审核的无头启动策略不符。');
    }
    const result = {...config, args, agent, capabilities, cwd, prompt:options.prompt, permissionMode:mode,
        ...(providerSandbox ? { ...authorization.protectionContext, protectionContext:authorization.protectionContext } : {}),
        decision:'allow', blocked:false, requiresConfirmation:false, warnings, relayEnabled:needsRelay,
        ...(scope?.dshRelaxed && {dshRelaxed:true, protectedStoragePath:scope.protectedStoragePath}),
        promptDirs:scope?.promptDirs};
    if (scope) result.recheckScope = () => assertLocalScopeCurrent(scopeInput, scope, guards);
    if (mcp.env) result.effectiveCustomEnvVars = {...config.effectiveCustomEnvVars, ...mcp.env};
    if (id === 'antigravity' && batch && mode !== 'full') {
        const timeout = options.headlessTimeoutMs ?? 30 * 60 * 1000;
        const prefix = [...args];
        warnings.push(...headlessAntigravityPlan(prefix, cwd, timeout).warnings);
        // SSH owns its remote process/transport. A local watchdog must not spawn
        // an AGY binary on this machine with the remote working directory.
        if (!ssh) result.bindHeadlessArgs = finalArgv => {
            const argv = strings(finalArgv);
            const [flag, value] = argv.slice(prefix.length);
            const text = ['--print','-p','--prompt'].includes(flag) && value?.trim();
            const stream = flag === '--input-format' && value === 'stream-json';
            if (argv.length !== prefix.length + 2 || !prefix.every((arg, i) => arg === argv[i]) || !(text || stream)) {
                throw new Error('Antigravity 必须使用已审核参数以及本轮提示词或 stream-json 输入。');
            }
            return headlessAntigravityPlan(argv, cwd, timeout);
        };
        result.headlessTimeoutMs = timeout;
        result.perToolApproval = false;
    }
    return result;
}

module.exports = {
    patchAgentDefinitionForSecurity, patchAgentCapabilitiesForSecurity,
    stripConflictingSecurityCustomArgs, buildProviderLaunchPlan, modeFor,
};
