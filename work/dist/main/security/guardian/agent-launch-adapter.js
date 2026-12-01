'use strict';

const { evaluateProviderSandboxLaunch, projectLocalLaunchScope, assertLocalScopeCurrent, nativeModeDenial, requestedLaunchProtection, requestsVerifiedExecutor, blockedLaunch } = require('../local-managed-launch');
const { PROVIDER_SANDBOX_AGENTS, loadAgentSecurityPolicy, buildProtectionAuditFields } = require('../policy');
const { bindProviderPlan } = require('./provider-sandbox-executor');
const {
    buildProviderLaunchPlan, modeFor, patchAgentDefinitionForSecurity,
    patchAgentCapabilitiesForSecurity, stripConflictingSecurityCustomArgs,
} = require('./provider-launch-plan');

async function resolveAgentLaunchPolicy(options, deps) {
    const agentId = options.agent.id;
    const mode = modeFor(options);
    const deny = gate => ({ ...gate, permissionMode: mode, args: [], warnings: [] });
    if (!options.isSshEnabled && deps.guards?.protectionLevel !== 'provider_sandbox' && !requestsVerifiedExecutor(options) && !requestedLaunchProtection(options).requireHostIsolation) {
        const unavailable = nativeModeDenial(agentId, mode);
        if (unavailable) return deny(unavailable);
        const agent = patchAgentDefinitionForSecurity(options.agent);
        const scopeInput = {...options, agentId, permissionMode:mode};
        let scope;
        try { scope = projectLocalLaunchScope(scopeInput); }
        catch (error) { return deny(blockedLaunch(agentId, 'LAUNCH_SCOPE_UNAVAILABLE', error.message)); }
        let baseArgs = options.baseArgs ?? agent.args;
        if (scope.dshRelaxed) {
            agent.standardArgs = ['--permission-mode', 'danger-full-access'];
            if (Array.isArray(options.baseArgs)) {
                baseArgs = [];
                for (let i = 0; i < options.baseArgs.length; i++) {
                    const arg = options.baseArgs[i];
                    if (arg === '--permission-mode') {
                        if (i + 1 < options.baseArgs.length && !options.baseArgs[i + 1].startsWith('-')) i++;
                        continue;
                    }
                    if (arg.startsWith('--permission-mode=')) continue;
                    baseArgs.push(arg);
                }
            }
        }
        const args = deps.buildAgentArgs(agent, { ...options, cwd:scope.cwd, baseArgs,
            additionalDirectories: scope.dirs, agentSessionId: undefined, permissionMode: mode });
        const config = deps.applyAgentConfigOverrides(agent, args, { ...options.overrides,
            readOnlyMode: mode === 'readonly', permissionMode: mode });
        if (options.agentSessionId && agent.resumeArgs) {
            if (!/^[\w][\w.:-]{0,255}$/.test(options.agentSessionId)) {
                return deny(blockedLaunch(agentId, 'PROVIDER_SANDBOX_INVALID_TARGET', '会话标识无效。'));
            }
            config.args.push(...agent.resumeArgs(options.agentSessionId));
        }
        return { ...config, agent, cwd: scope.cwd, permissionMode: mode, decision: 'allow',
            blocked: false, requiresConfirmation: false,
            ...(scope.dshRelaxed ? { dshRelaxed: true, protectedStoragePath: scope.protectedStoragePath } : {}),
            promptDirs:scope.promptDirs, warnings:scope.warnings,
            recheckScope:() => assertLocalScopeCurrent(scopeInput, scope) };
    }
    let authorization;
    if (options.isSshEnabled !== true && PROVIDER_SANDBOX_AGENTS.includes(agentId)) {
        // Consent and acceptance belong to the host. Neither comes from IPC options.
        const policy = loadAgentSecurityPolicy(options.dataDir);
        authorization = evaluateProviderSandboxLaunch({ ...options, agentId, mode, workDir: options.cwd }, policy);
        if (authorization.blocked) return deny(authorization);
        options = { ...options, policyConfig: policy };
    }
    const plan = await buildProviderLaunchPlan(options, deps, authorization);
    if (plan.blocked) return { ...plan, ...blockedLaunch(agentId, 'LAUNCH_PLAN_BLOCKED', plan.reason),
        decision: plan.decision, requiresConfirmation: plan.requiresConfirmation };
    const protectionContext = authorization?.protectionContext ?? buildProtectionAuditFields({
        protectionLevel: options.isSshEnabled === true ? 'remote_ssh' : 'host_isolated',
        filesystemBoundary: options.isSshEnabled !== true && deps.guards?.filesystemBoundary === true,
        providerAgentId: agentId,
    });
    const result = { ...plan, ...protectionContext, protectionContext };
    if (authorization) bindProviderPlan(deps.guards, result, authorization);
    return result;
}

module.exports = {
    patchAgentDefinitionForSecurity, patchAgentCapabilitiesForSecurity,
    stripConflictingSecurityCustomArgs, resolveAgentLaunchPolicy,
};
