'use strict';

const path = require('node:path');
const fs = require('node:fs');
const {
    PROVIDER_SANDBOX_ACCEPTANCE, PROVIDER_SANDBOX_AGENTS, PROVIDER_SANDBOX_MAX_ALLOWED_MODES,
    PROVIDER_SANDBOX_NOTICE_VERSION, buildProtectionAuditFields, normalizeProviderSandboxConsent, loadSecurityPolicy,
    NATIVE_PERMISSION_MODES, normalizePolicy, resolvePhysicalPath, loadAgentSecurityPolicy, matchSensitiveName,
} = require('./policy');

// Older callers consult these hooks before they know the mode. Capability checks
// now happen where the actual provider and mode are both known.
function localManagedLaunchDenial() { return null; }
function unacceptedProviderDenial() { return null; }

function requestsVerifiedExecutor(request) {
    return requestedLaunchProtection(request).protectionLevel === 'provider_sandbox';
}

function nativeModeDenial(agentId, mode) {
    const modes = NATIVE_PERMISSION_MODES?.[agentId];
    if (modes && !modes.includes(mode)) {
        return blockedLaunch(agentId, 'PROVIDER_SANDBOX_MODE_UNAVAILABLE',
            agentId === 'antigravity' && mode === 'readonly'
                ? 'Antigravity 没有可强制的只读模式。' : '该智能体不支持所选权限模式。');
    }
    return null;
}

// Full access is an explicit, independent user choice. It need not read
// a legacy policy file merely to preserve the user's original project flags.
function fullAccessDirectories(options) {
    const cwd = options.cwd;
    const additional = new Map();
    const cwdKey = process.platform === 'win32' ? cwd.toLowerCase() : cwd;
    for (const item of [options.groupWorkspaceDir, options.groupChatFolder,
        ...(options.additionalDirectories || [])]) {
        const value = typeof item === 'string' ? item : item?.path;
        if (typeof value !== 'string' || !value.trim() || value.includes('\0')) continue;
        const dir = path.resolve(cwd, value);
        const key = process.platform === 'win32' ? dir.toLowerCase() : dir;
        if (key === cwdKey) continue;
        const grant = typeof item === 'string' ? {path: dir, read: true, write: true} : {...item, path:dir};
        additional.set(key, grant);
    }
    return [...additional.values()];
}

const volumeMetadata = /^(?:\$recycle\.bin|system volume information|config\.msi|recovery|perflogs|\$windows\.~bt|\$windows\.~ws)$/i;
// Older native launch callers feed the projected argv array back into the
// planner. Keep its provenance in-process so read-only exclusions survive
// that second pass without mutating session data or trusting IPC metadata.
const originalSessionGrants = new WeakMap();

function sessionGrants(options) {
    return originalSessionGrants.get(options.additionalDirectories) ??
        options.sessionAdditionalDirectories ?? options.additionalDirectories ?? [];
}

function contains(root, target) {
    const rel = path.relative(root, target);
    return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

function physicalDirectory(value) {
    if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0') ||
        value.split(/[\\/]/).includes('..') || (process.platform === 'win32' &&
            (!/^[a-z]:[\\/]/i.test(value) || value.slice(2).includes(':')))) return null;
    try {
        const real = fs.realpathSync.native(value);
        if (path.relative(path.resolve(value), real) !== '' || !fs.statSync(real).isDirectory()) return null;
        return real;
    } catch { return null; }
}

function projectLocalLaunchScope(options, executionGuards) {
    const mode = options.permissionMode || 'standard';
    const agentId = options.agentId ?? options.agent?.id;
    if (mode === 'full' && !executionGuards?.filesystemBoundary) {
        const dirs = fullAccessDirectories(options);
        return {cwd:options.cwd, dirs, promptDirs:[{path:options.cwd, read:true, write:true}, ...dirs], warnings:[]};
    }
    const policy = options.policyConfig ? normalizePolicy(options.policyConfig, options.dataDir || options.policyConfig.dataDir)
        : loadAgentSecurityPolicy(options.dataDir);
    const requested = sessionGrants(options);
    const configured = policy.workDirs || [];
    // Normalize protected names once per launch. Missing protected locations
    // still reserve their physical parent and suffix in case they are created.
    const restricted = [...policy.hardRedlineDirs, ...policy.softProtectedDirs, policy.protectedStoragePath]
        .filter(dir => dir && path.isAbsolute(dir)).map(resolvePhysicalPath);
    const explicitReadOnly = requested.filter(item => item?.write !== true && typeof item?.path === 'string')
        .map(item => resolvePhysicalPath(path.resolve(options.cwd, item.path)));
    const exclusions = [...restricted, ...explicitReadOnly];
    const insideExcluded = dir => exclusions.some(root => contains(root, dir)) ||
        (process.platform === 'win32' && volumeMetadata.test(path.relative(path.parse(dir).root, dir).split(path.sep)[0])) ||
        Boolean(matchSensitiveName(dir, policy.hardRedlinePatterns));
    const enclosesExcluded = dir => exclusions.some(root => contains(dir, root));
    const safeCwd = dir => dir && path.relative(dir, path.parse(dir).root) !== '' &&
        (executionGuards?.filesystemBoundary === true ||
            (!insideExcluded(dir) && (mode === 'readonly' || !enclosesExcluded(dir))));
    let cwd = physicalDirectory(options.cwd);
    if (!safeCwd(cwd)) cwd = physicalDirectory(options.fallbackCwd);
    if (!safeCwd(cwd)) throw Object.assign(
        new Error('当前执行目录与受保护目录重叠或无法验证，请选择红线外的智能体工作目录。'),
        {code:'LAUNCH_SCOPE_UNSAFE_CWD'});

    const windowsDsh = agentId === 'deepseek-harness' && (options.platform || process.platform) === 'win32';
    const dshRelaxed = windowsDsh && mode === 'standard' && policy.dshRelaxWorkspaceSandbox === true;
    const warnings = [];
    if (dshRelaxed && executionGuards?.filesystemBoundary !== true) {
        warnings.push('已开启 DSH 跨工作区放宽模式（danger-full-access），Windows 磁盘与终端沙箱已解除，系统、凭据与 Maestro 存储目录仅依赖提示词与策略约束。');
    } else if (windowsDsh && mode === 'standard' && !dshRelaxed) {
        warnings.push('Windows DSH 的 workspace-write ACL 仅授予当前工作目录，额外目录未授予厂商沙箱。');
    }
    const dirs = new Map();
    const key = dir => process.platform === 'win32' ? dir.toLowerCase() : dir;
    const add = (dir, item) => {
        if (path.relative(dir, cwd) === '' || insideExcluded(dir) || enclosesExcluded(dir)) return;
        const description = typeof item?.description === 'string' ? item.description : '';
        dirs.set(key(dir), {path:dir, read:typeof item === 'string' || item?.read === true, write:true,
            ...(description ? {description} : {})});
    };
    if (mode !== 'readonly' && (!windowsDsh || mode === 'full' || dshRelaxed)) {
        const group = options.includeGroupDirectories === false ? [] : [options.groupWorkspaceDir, options.groupChatFolder];
        for (const item of [...configured, ...group, ...requested]) {
            if (typeof item !== 'string' && item?.write !== true) continue;
            const source = typeof item === 'string' ? item : item.path;
            if (typeof source !== 'string' || !source) continue;
            const dir = physicalDirectory(path.isAbsolute(source) ? source : path.resolve(cwd, source));
            if (!dir || insideExcluded(dir)) continue;
            const root = path.parse(dir).root;
            const systemRoot = process.platform === 'win32' ? path.parse(process.env.SystemRoot || 'C:\\Windows').root : null;
            if (systemRoot && path.relative(systemRoot, dir) === '') continue;
            if (!enclosesExcluded(dir) && path.relative(dir, root) !== '') { add(dir, item); continue; }
            // Only an explicitly configured work zone may be expanded. A
            // stale alias or a session-supplied ancestor cannot add siblings.
            if (!configured.some(zone => path.isAbsolute(zone) && path.relative(zone, dir) === '')) continue;
            let children;
            try { children = fs.readdirSync(dir, {withFileTypes:true}); }
            catch { warnings.push('无法枚举自动审核目录：' + dir); continue; }
            for (const child of children.sort((a,b) => a.name.localeCompare(b.name))) {
                if (!child.isDirectory() || child.isSymbolicLink() || volumeMetadata.test(child.name)) continue;
                const real = physicalDirectory(path.join(dir, child.name));
                if (real && path.relative(dir, path.dirname(real)) === '') add(real, item);
            }
        }
    }
    const writable = [...dirs.values()];
    const cwdDirs = insideExcluded(cwd) ? [] : [{path:cwd, read:true, write:mode !== 'readonly'}];
    return {cwd, dirs:dshRelaxed ? [] : writable, dshRelaxed,
        ...(dshRelaxed && {protectedStoragePath:policy.protectedStoragePath || ''}),
        promptDirs:[...cwdDirs, ...writable], warnings};
}

function assertLocalScopeCurrent(options, previous, guards) {
    const current = projectLocalLaunchScope(options.dataDir ? {...options, policyConfig:undefined} : options, guards);
    if (path.relative(current.cwd, previous.cwd) !== '' || Boolean(current.dshRelaxed) !== Boolean(previous.dshRelaxed) ||
        current.protectedStoragePath !== previous.protectedStoragePath ||
        !previous.promptDirs.every(old => current.promptDirs.some(dir => path.relative(old.path, dir.path) === '' &&
            (!old.write || dir.write) && (!old.read || dir.read)))) {
        throw new Error('执行目录或自动审核范围已改变，请重新发送本轮消息。');
    }
}

function nativeLaunchDirectories(options) {
    const dirs = projectLocalLaunchScope(options).dirs;
    originalSessionGrants.set(dirs, sessionGrants(options).map(item => typeof item === 'string' ? item : {...item}));
    return dirs;
}

function launchContextKind(request) {
    switch (request.entryPoint) {
        case 'desktop':
            if (request.previousAgentId && request.previousAgentId !== request.agentId) return 'switch-provider';
            return request.agentSessionId ? 'resume' : 'desktop';
        case 'cross-agent': return request.handoff === true ? 'handoff' : 'cross-agent';
        case 'group-chat': case 'cue': case 'maestro-cli': return request.entryPoint;
        default: return undefined;
    }
}

function requestedLaunchProtection(request) {
    const context = request?.protectionContext;
    return { protectionLevel: request?.protectionLevel ?? context?.protectionLevel,
        requireHostIsolation: request?.requireHostIsolation === true || request?.filesystemBoundary === true ||
            context?.filesystemBoundary === true || context?.protectionLevel === 'host_isolated' };
}

// Null denotes a fresh conversation or the vendor's native default model.
// Maestro ownership is always required and comes from the host, never the confirmation.
function launchInstance(request) {
    const maestroSessionId = request.maestroSessionId;
    const agentSessionId = request.agentSessionId ?? null;
    const overrides = request.overrides;
    const effectiveModelId = (request.agentId === 'antigravity'
        ? require('./guardian/antigravity-model-selection').resolveLaunchSelection(overrides, request.modelId).model
        : overrides?.roomModelSettings?.customModel || overrides?.sessionCustomModel || request.modelId || overrides?.agentConfigValues?.model) || null;
    const valid = value => typeof value === 'string' && value.length > 0 && value.length <= 512 &&
        value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
    if (!valid(maestroSessionId) || (effectiveModelId !== null && !valid(effectiveModelId)) ||
        (agentSessionId !== null && (typeof agentSessionId !== 'string' || !/^[\w][\w.:-]{0,255}$/.test(agentSessionId)))) return null;
    return { maestroSessionId, agentSessionId, effectiveModelId };
}

function matchesInstance(instance, other) {
    return !!instance && !!other && ['maestroSessionId', 'agentSessionId', 'effectiveModelId'].every(key =>
        Object.hasOwn(instance, key) && Object.hasOwn(other, key) && instance[key] === other[key]);
}

function blockedLaunch(agentId, code, reason) {
    const protectionContext = buildProtectionAuditFields({
        protectionLevel: 'none_blocked', filesystemBoundary: false, providerAgentId: agentId,
    });
    return { decision: 'deny', blocked: true, requiresConfirmation: code === 'PROVIDER_SANDBOX_RECONFIRM_REQUIRED',
        code, reason, protectionContext, ...protectionContext };
}

// Pure authorization decision. Only unit tests supply a different acceptance table.
function evaluateProviderSandboxLaunch(request, policy, acceptanceTable = PROVIDER_SANDBOX_ACCEPTANCE) {
    const { agentId, mode, workDir, reconfirmation } = request;
    const deny = (code, reason) => blockedLaunch(agentId, code, reason);
    const accepted = acceptanceTable?.[agentId];
    if (!PROVIDER_SANDBOX_AGENTS.includes(agentId) || accepted?.accepted !== true) {
        return deny('PROVIDER_SANDBOX_NOT_ACCEPTED', '该厂商未提供所请求的独立验证执行器。');
    }
    const required = requestedLaunchProtection(request);
    if (required.requireHostIsolation ||
        (required.protectionLevel !== undefined && required.protectionLevel !== 'provider_sandbox')) {
        return deny('PROVIDER_SANDBOX_LEVEL_UNAVAILABLE', '请求的保护等级无法由厂商沙箱提供。');
    }
    if (!PROVIDER_SANDBOX_MAX_ALLOWED_MODES[agentId].includes(mode) ||
        !Array.isArray(accepted.acceptedModes) || !accepted.acceptedModes.includes(mode)) {
        return deny('PROVIDER_SANDBOX_MODE_UNAVAILABLE', '该厂商的目标权限模式尚不可用。');
    }
    const raw = policy?.providerSandboxConsents?.[agentId];
    const consent = normalizeProviderSandboxConsent(agentId, raw);
    if (raw?.acknowledgedNoticeVersion !== PROVIDER_SANDBOX_NOTICE_VERSION ||
        consent.enabled !== true || !consent.allowedModes.includes(mode)) {
        return deny('PROVIDER_SANDBOX_CONSENT_REQUIRED', '请先为该厂商及权限模式明确授权，并确认当前版本的风险告知。');
    }
    const contextKind = launchContextKind(request);
    const instance = launchInstance(request);
    if (!instance) return deny('PROVIDER_SANDBOX_INVALID_TARGET', '缺少有效的目标会话或模型标识。');
    if (!contextKind || typeof workDir !== 'string' || !path.isAbsolute(workDir) || workDir.includes('\0')) {
        return deny('PROVIDER_SANDBOX_INVALID_TARGET', '无法确定本次启动场景或工作目录。');
    }
    if (reconfirmation?.confirmed !== true || reconfirmation.agentId !== agentId ||
        reconfirmation.mode !== mode || reconfirmation.workDir !== workDir ||
        reconfirmation.contextKind !== contextKind || !matchesInstance(instance, reconfirmation)) {
        return { ...deny('PROVIDER_SANDBOX_RECONFIRM_REQUIRED', '请重新确认本次启动的会话、恢复目标、模型、权限和工作目录。'),
            reconfirmationTarget: { agentId, mode, workDir, contextKind, ...instance, noticeVersion: PROVIDER_SANDBOX_NOTICE_VERSION } };
    }
    const protectionContext = buildProtectionAuditFields({
        protectionLevel: 'provider_sandbox', providerAgentId: agentId, coverageScope: accepted.coverageScope,
    });
    return { decision: 'allow', blocked: false, requiresConfirmation: false, contextKind, instance,
        ...protectionContext, protectionContext };
}

function authorizeLocalManagedLaunch(request) {
    if (request.isSshEnabled === true || !PROVIDER_SANDBOX_AGENTS.includes(request.agentId)) return null;
    if (requestedLaunchProtection(request).requireHostIsolation) {
        return blockedLaunch(request.agentId, 'PROVIDER_SANDBOX_LEVEL_UNAVAILABLE', '所选执行端无法提供宿主隔离。');
    }
    // Only an explicitly selected verified executor uses its stronger contract.
    if (requestsVerifiedExecutor(request)) {
        return evaluateProviderSandboxLaunch(request, loadSecurityPolicy(request.dataDir));
    }
    return nativeModeDenial(request.agentId, request.mode) ||
        { decision: 'allow', blocked: false, requiresConfirmation: false };
}

function isAcceptedLocalProvider(agentId, isSshEnabled) {
    return isSshEnabled !== true && PROVIDER_SANDBOX_AGENTS.includes(agentId);
}

function checkProviderLaunchReconfirmation(request) {
    if (!isAcceptedLocalProvider(request.agentId, request.isSshEnabled)) return null;
    return nativeModeDenial(request.agentId, request.mode);
}

module.exports = { nativeLaunchDirectories, projectLocalLaunchScope, assertLocalScopeCurrent, nativeModeDenial, requestsVerifiedExecutor, localManagedLaunchDenial, unacceptedProviderDenial, authorizeLocalManagedLaunch, requestedLaunchProtection,
    evaluateProviderSandboxLaunch, matchesInstance, blockedLaunch, checkProviderLaunchReconfirmation, isAcceptedLocalProvider };
