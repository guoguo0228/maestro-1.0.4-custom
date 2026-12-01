'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const {
    PROVIDER_SANDBOX_AGENTS, PROVIDER_SANDBOX_NOTICE_VERSION, PROVIDER_SANDBOX_ACCEPTANCE, evaluateCliSpawnBoundary,
} = require('../../policy');
const { evaluateProviderSandboxLaunch } = require('../../local-managed-launch');
const { resolveAgentLaunchPolicy } = require('../agent-launch-adapter');
require('./option-c-gateway-cases.cjs');

const workDir = path.join(os.tmpdir(), 'option-c-work');
const mode = 'standard';
const agentId = 'codex';
const consent = {
    enabled: true, acknowledgedAt: '2026-11-30T06:00:00Z', allowedModes: [mode],
    acknowledgedNoticeVersion: PROVIDER_SANDBOX_NOTICE_VERSION,
};
const policy = { providerSandboxConsents: { [agentId]: consent } };
const acceptanceTable = { [agentId]: { accepted: true, acceptedModes: [mode],
    coverageScope: { channels: ['guardian'], unverifiedLocalChildAndMcpBypassPossible: false } } };
const instance = { maestroSessionId: 'target', agentSessionId: null, effectiveModelId: null };
const confirmation = { ...instance, confirmed: true, agentId, mode, workDir, contextKind: 'desktop' };
const base = { maestroSessionId: 'target', agentId, mode, workDir, entryPoint: 'desktop', reconfirmation: confirmation };

function assertBlocked(result, code) {
    assert.equal(result.code, code);
    assert.equal(result.blocked, true);
    assert.equal(result.decision, 'deny');
    assert.equal(result.protectionLevel, 'none_blocked');
    assert.equal(result.filesystemBoundary, false);
}

for (const id of PROVIDER_SANDBOX_AGENTS) {
    test('production never accepts a caller-supplied acceptance table / ' + id, async () => {
        const released = ['codex','deepseek-harness'].includes(id);
        assert.equal(PROVIDER_SANDBOX_ACCEPTANCE[id].accepted, released);
        for (const permissionMode of ['standard', 'readonly', 'full']) {
            const options = { ...base, agent: { id }, permissionMode, cwd: workDir, policyConfig: policy,
                acceptanceTable, protectionLevel: 'provider_sandbox', filesystemBoundary: true };
            const result = await resolveAgentLaunchPolicy(options, { acceptanceTable, guards: { filesystemBoundary: true } });
            assertBlocked(result, released ? 'PROVIDER_SANDBOX_LEVEL_UNAVAILABLE' : 'PROVIDER_SANDBOX_NOT_ACCEPTED');
            if (!released) assert.match(result.reason, /执行器/);
            assert.deepEqual(result.args, []);
        }
    });
}

for (const [name, change] of Object.entries({
    disabled: { enabled: false }, oldNotice: { acknowledgedNoticeVersion: 'old' },
    paddedNotice: { acknowledgedNoticeVersion: ' ' + PROVIDER_SANDBOX_NOTICE_VERSION },
    invalidDate: { acknowledgedAt: 'yesterday' }, noDate: { acknowledgedAt: null }, otherMode: { allowedModes: ['readonly'] },
})) {
    test('consent denied / ' + name, () => {
        assertBlocked(evaluateProviderSandboxLaunch(base, { providerSandboxConsents: { [agentId]: { ...consent, ...change } } },
            acceptanceTable), 'PROVIDER_SANDBOX_CONSENT_REQUIRED');
    });
}

test('acceptance, consent and mode are checked per provider', () => {
    const acceptance = { 'deepseek-harness': { accepted: true, acceptedModes: [mode] } };
    assertBlocked(evaluateProviderSandboxLaunch(base, policy, acceptance), 'PROVIDER_SANDBOX_NOT_ACCEPTED');
    assertBlocked(evaluateProviderSandboxLaunch({ ...base, agentId: 'deepseek-harness' }, policy, acceptance),
        'PROVIDER_SANDBOX_CONSENT_REQUIRED');
    assertBlocked(evaluateProviderSandboxLaunch({ ...base, mode: 'readonly' }, policy, acceptanceTable),
        'PROVIDER_SANDBOX_MODE_UNAVAILABLE');
});

test('full, Antigravity readonly and requests for host isolation are ineligible', () => {
    for (const [agentId, mode] of [['codex', 'full'], ['antigravity', 'readonly']]) {
        assertBlocked(evaluateProviderSandboxLaunch({ ...base, agentId, mode }, policy, {
            [agentId]: { accepted: true, acceptedModes: [mode] },
        }), 'PROVIDER_SANDBOX_MODE_UNAVAILABLE');
    }
    for (const request of [{ requireHostIsolation: true }, { protectionLevel: 'host_isolated' },
        { filesystemBoundary: true }, { protectionContext: { filesystemBoundary: true } }]) {
        assertBlocked(evaluateProviderSandboxLaunch({ ...base, ...request }, policy, acceptanceTable),
            'PROVIDER_SANDBOX_LEVEL_UNAVAILABLE');
    }
});

for (const [contextKind, action] of Object.entries({
    desktop: {}, resume: { agentSessionId: 'recorded-session' },
    'switch-provider': { previousAgentId: 'claude-code' }, 'cross-agent': { entryPoint: 'cross-agent' },
    handoff: { entryPoint: 'cross-agent', handoff: true }, 'group-chat': { entryPoint: 'group-chat' },
    cue: { entryPoint: 'cue' }, 'maestro-cli': { entryPoint: 'maestro-cli' },
})) {
    test('confirmation is bound to this action / ' + contextKind, () => {
        const marker = { ...confirmation, agentSessionId: action.agentSessionId ?? null, contextKind };
        const request = { ...base, ...action, contextKind: 'desktop',
            coverageScope: { channels: ['caller-claim'] } };
        for (const reconfirmation of [undefined, false, { ...marker, confirmed: false }, { ...marker, agentId: 'antigravity' },
            { ...marker, mode: 'readonly' }, { ...marker, workDir: path.dirname(workDir) }, { ...marker, contextKind: 'other' }]) {
            const result = evaluateProviderSandboxLaunch({ ...request, reconfirmation }, policy, acceptanceTable);
            assertBlocked(result, 'PROVIDER_SANDBOX_RECONFIRM_REQUIRED');
            assert.equal(result.requiresConfirmation, true);
            assert.deepEqual(result.reconfirmationTarget, { ...instance, agentSessionId: marker.agentSessionId, agentId, mode, workDir, contextKind,
                noticeVersion: PROVIDER_SANDBOX_NOTICE_VERSION });
        }
        const initial = evaluateProviderSandboxLaunch({ ...request, reconfirmation: undefined }, policy, acceptanceTable);
        const { noticeVersion, ...target } = structuredClone(initial.reconfirmationTarget);
        assert.equal(noticeVersion, PROVIDER_SANDBOX_NOTICE_VERSION);
        const plan = evaluateProviderSandboxLaunch({ ...request, reconfirmation: { confirmed: true, ...target } }, policy, acceptanceTable);
        assert.equal(plan.decision, 'allow');
        assert.equal(plan.contextKind, contextKind);
        assert.equal(plan.filesystemBoundary, false);
        assert.deepEqual(plan.protectionContext, { protectionLevel: 'provider_sandbox', filesystemBoundary: false,
            providerAgentId: agentId, coverageScope: { channels: ['guardian'], unverifiedLocalChildAndMcpBypassPossible: true } });
    });
}

test('unknown entry, relative workspace or invalid instance cannot authenticate a launch', () => {
    for (const change of [{ entryPoint: 'other' }, { workDir: '.' }, { maestroSessionId: undefined },
        { maestroSessionId: ' ' }, { agentSessionId: 'bad id' }, { overrides: { sessionCustomModel: ' padded ' } }]) {
        const denied = evaluateProviderSandboxLaunch({ ...base, ...change }, policy, acceptanceTable);
        assertBlocked(denied, 'PROVIDER_SANDBOX_INVALID_TARGET');
        assert.equal(denied.reconfirmationTarget, undefined);
        assert.equal(denied.requiresConfirmation, false);
    }
});

test('a retry binds to the physical directory returned by the host boundary', t => {
    const fs = require('node:fs');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-target-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const child = path.join(root, 'sub');
    fs.mkdirSync(child);
    const cwd = child + path.sep + '..';
    const boundary = evaluateCliSpawnBoundary({ agentId, permissionMode: mode, cwd,
        dataDir: path.join(root, 'data'), policyConfig: { workDirs: [root] } });
    assert.equal(boundary.decision, 'allow');
    assert.equal(boundary.resolvedCwd, fs.realpathSync.native(root));
    const request = { ...base, workDir: boundary.resolvedCwd, reconfirmation: { ...confirmation, workDir: cwd } };
    const denied = evaluateProviderSandboxLaunch(request, policy, acceptanceTable);
    assertBlocked(denied, 'PROVIDER_SANDBOX_RECONFIRM_REQUIRED');
    const { noticeVersion, ...target } = denied.reconfirmationTarget;
    assert.equal(noticeVersion, PROVIDER_SANDBOX_NOTICE_VERSION);
    assert.equal(target.workDir, boundary.resolvedCwd);
    assert.equal(evaluateProviderSandboxLaunch({ ...request, reconfirmation: { confirmed: true, ...target } },
        policy, acceptanceTable).decision, 'allow');
});

// The native desktop/delegation matrix and queue recovery are exercised through
// their actual dispatch entry points in launch-policy-a and low-friction-group.
test('Claude API plan requires a matching executor and a relay bound to the same protection context', async t => {
    const fs = require('node:fs');
    const { buildProviderLaunchPlan } = require('../provider-launch-plan');
    const { getAgentDefinition } = require('../../../work/dist/main/agents/definitions');
    const hostArgs = require('../../../work/dist/main/utils/agent-args');
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-c-plan-'));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const root = fs.realpathSync(temp);
    const cwd = path.join(root, 'work');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(cwd);
    fs.mkdirSync(dataDir);
    const agentId = 'claude-code';
    const options = { agent: getAgentDefinition(agentId), permissionMode: mode, cwd, dataDir,
        policyConfig: { workDirs: [cwd] }, entryPoint: 'desktop', claudeResolvedMode: 'api' };
    // Isolate the relay/plan contract. Production Claude authorization remains closed.
    const fields = require('../../policy').buildProtectionAuditFields({
        protectionLevel:'provider_sandbox', providerAgentId:agentId, coverageScope:{channels:['permission-relay']},
    });
    const authorization = {...fields, protectionContext:fields, blocked:false};
    const args = ['--permission-prompt-tool', 'mcp__maestro_permissions__approve', '--mcp-config', path.join(cwd, 'relay.json')];
    const guards = authorization.protectionContext;
    for (const wrong of [{}, { ...guards, filesystemBoundary: true }, { ...guards, providerAgentId: 'codex' }]) {
        assert.equal((await buildProviderLaunchPlan(options, { ...hostArgs, guards: wrong }, authorization)).blocked, true);
    }
    const plan = preparePermissionRelayArgs => buildProviderLaunchPlan(options,
        { ...hostArgs, guards, preparePermissionRelayArgs }, authorization);
    assert.equal((await plan(() => args)).blocked, true);
    assert.equal((await plan(() => ({ args, protectionContext: { ...guards, filesystemBoundary: true } }))).blocked, true);
    const result = await plan(context => ({ args, protectionContext: context.protectionContext }));
    assert.equal(result.blocked, false);
    assert.equal(result.relayEnabled, true);
    assert.equal(result.protectionLevel, 'provider_sandbox');
    assert.equal(result.filesystemBoundary, false);
    assert.deepEqual(result.args.slice(-4), args);
});
