'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  DEFAULT_POLICY_CONFIG,
  loadSecurityPolicy,
  saveSecurityPolicy,
  setProviderSandboxConsent,
} = require('../path-boundary');
const protection = require('../protection-level');
const { appendAuditEntry, readAuditEntries } = require('../audit-log');

const {
  PROVIDER_SANDBOX_AGENTS,
  PROVIDER_SANDBOX_NOTICE_VERSION,
  PROTECTION_LEVELS,
  buildProtectionAuditFields,
  createDefaultProviderSandboxConsents,
  normalizeProviderSandboxConsent,
} = protection;

const ACK_AT = '2026-01-01T00:00:00.000Z';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-provider-sandbox-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function validConsent(overrides = {}) {
  return {
    enabled: true,
    acknowledgedNoticeVersion: PROVIDER_SANDBOX_NOTICE_VERSION,
    acknowledgedAt: ACK_AT,
    allowedModes: ['standard'],
    ...overrides,
  };
}

test('default consent is all closed and legacy policies load closed', (t) => {
  assert.deepEqual(PROTECTION_LEVELS, [
    'none_blocked', 'host_isolated', 'provider_sandbox',
    'unprotected_user_full', 'remote_ssh',
  ]);
  const defaults = createDefaultProviderSandboxConsents();
  for (const agentId of PROVIDER_SANDBOX_AGENTS) {
    assert.deepEqual(DEFAULT_POLICY_CONFIG.providerSandboxConsents[agentId], {
      enabled: false,
      protectionLevel: 'provider_sandbox',
      allowedModes: [],
      acknowledgedNoticeVersion: '',
      acknowledgedAt: null,
      requireConfirmOnResumeAndDelegation: true,
    });
    assert.deepEqual(defaults[agentId], DEFAULT_POLICY_CONFIG.providerSandboxConsents[agentId]);
  }

  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'security-policy.json'), JSON.stringify({
    version: 1,
    workDirs: [dir],
    autoReviewEnabled: true,
  }));
  const policy = loadSecurityPolicy(dir);
  for (const agentId of PROVIDER_SANDBOX_AGENTS) {
    assert.equal(policy.providerSandboxConsents[agentId].enabled, false);
    assert.deepEqual(policy.providerSandboxConsents[agentId].allowedModes, []);
  }
});

test('release acceptance is independent from default user consent', () => {
  assert.deepEqual(protection.PROVIDER_SANDBOX_ACCEPTANCE, {
    'claude-code': { accepted: false, acceptedModes: [] },
    codex: { accepted: true, acceptedModes: ['standard', 'readonly'] },
    'deepseek-harness': { accepted: true, acceptedModes: ['standard', 'readonly'] },
    antigravity: { accepted: false, acceptedModes: [] },
  });
});

for (const vendor of ['codex', 'deepseek-harness']) test(vendor + ' opt-in persists individually and can be revoked', (t) => {
  const dir = tempDir(t);
  const enabled = setProviderSandboxConsent(dir, vendor, validConsent({
    allowedModes: ['standard', 'readonly'],
  }));
  assert.equal(enabled.providerSandboxConsents[vendor].enabled, true);
  assert.deepEqual(enabled.providerSandboxConsents[vendor].allowedModes, ['standard', 'readonly']);
  assert.equal(enabled.providerSandboxConsents[vendor].requireConfirmOnResumeAndDelegation, true);
  for (const agentId of PROVIDER_SANDBOX_AGENTS) {
    if (agentId !== vendor) assert.equal(enabled.providerSandboxConsents[agentId].enabled, false);
  }
  assert.deepEqual(loadSecurityPolicy(dir).providerSandboxConsents[vendor], enabled.providerSandboxConsents[vendor]);
  for (const mode of ['standard', 'readonly']) {
    setProviderSandboxConsent(dir, vendor, validConsent({ allowedModes: [mode] }));
    const saved = loadSecurityPolicy(dir).providerSandboxConsents[vendor];
    assert.equal(saved.enabled, true);
    assert.deepEqual(saved.allowedModes, [mode]);
    assert.equal(saved.requireConfirmOnResumeAndDelegation, true);
  }

  const revoked = setProviderSandboxConsent(dir, vendor, { enabled: false });
  assert.equal(revoked.providerSandboxConsents[vendor].enabled, false);
  assert.deepEqual(revoked.providerSandboxConsents[vendor].allowedModes, []);
  assert.equal(loadSecurityPolicy(dir).providerSandboxConsents[vendor].enabled, false);
});

test('save rejects unknown, global and multi-provider enablement', (t) => {
  const dir = tempDir(t);
  assert.throws(
    () => saveSecurityPolicy(dir, { enableAllProviders: true }),
    /enableAllProviders/,
  );
  assert.throws(
    () => saveSecurityPolicy(dir, {
      providerSandboxConsents: { unknown: validConsent() },
    }),
    /Unknown provider-sandbox agent/,
  );
  assert.throws(
    () => saveSecurityPolicy(dir, {
      providerSandboxConsents: {
        'deepseek-harness': validConsent(),
        codex: validConsent(),
      },
    }),
    /multiple providers/,
  );
  assert.equal(loadSecurityPolicy(dir).providerSandboxConsents['deepseek-harness'].enabled, false);
  assert.equal(loadSecurityPolicy(dir).providerSandboxConsents.codex.enabled, false);
});

test('save rejects full, Antigravity readonly, missing acknowledgement and confirmation bypass', (t) => {
  const dir = tempDir(t);
  assert.throws(
    () => setProviderSandboxConsent(dir, 'codex', validConsent({ allowedModes: ['full'] })),
    /full mode/,
  );
  assert.throws(
    () => setProviderSandboxConsent(dir, 'antigravity', validConsent({ allowedModes: ['standard', 'readonly'] })),
    /readonly/,
  );
  assert.throws(
    () => setProviderSandboxConsent(dir, 'codex', {
      enabled: true,
      allowedModes: ['standard'],
    }),
    /acknowledgedNoticeVersion/,
  );
  assert.throws(
    () => setProviderSandboxConsent(dir, 'codex', validConsent({
      requireConfirmOnResumeAndDelegation: false,
    })),
    /resume\/delegation/,
  );
  for (const agentId of PROVIDER_SANDBOX_AGENTS) {
    assert.equal(loadSecurityPolicy(dir).providerSandboxConsents[agentId].enabled, false);
  }
});

test('locked vendors reject explicit consent and legacy grants load disabled', t => {
  const dir = tempDir(t);
  for (const id of ['claude-code','antigravity']) {
    assert.throws(() => setProviderSandboxConsent(dir,id,validConsent()), /allowed mode/);
    assert.equal(loadSecurityPolicy(dir).providerSandboxConsents[id].enabled,false);
  }
  for (const id of PROVIDER_SANDBOX_AGENTS) {
    assert.throws(() => setProviderSandboxConsent(dir,id,validConsent({allowedModes:['standard','full']})), /full mode/);
  }
  fs.writeFileSync(path.join(dir,'security-policy.json'),JSON.stringify({providerSandboxConsents:{
    'claude-code':validConsent(), antigravity:validConsent(),
  }}));
  for (const id of ['claude-code','antigravity']) {
    assert.equal(loadSecurityPolicy(dir).providerSandboxConsents[id].enabled,false);
  }
});

test('normalization clamps modes and disables incomplete consent', () => {
  const antigravity = normalizeProviderSandboxConsent('antigravity', validConsent({
    allowedModes: ['readonly', 'standard', 'full', 'standard'],
  }), createDefaultProviderSandboxConsents().antigravity);
  assert.equal(antigravity.enabled, false);
  assert.deepEqual(antigravity.allowedModes, []);
  assert.equal(antigravity.requireConfirmOnResumeAndDelegation, true);

  const missingAck = normalizeProviderSandboxConsent('codex', {
    enabled: true,
    allowedModes: ['standard'],
  }, createDefaultProviderSandboxConsents().codex);
  assert.equal(missingAck.enabled, false);
  assert.deepEqual(missingAck.allowedModes, []);

  assert.equal(normalizeProviderSandboxConsent('not-an-agent', validConsent(), null), null);
});

test('provider audit metadata forces filesystemBoundary false and coverage warning', () => {
  const fields = buildProtectionAuditFields({
    protectionLevel: 'provider_sandbox',
    filesystemBoundary: true,
    providerAgentId: 'codex',
    coverageScope: { channels: ['fsGuard', 'tool'] },
  });
  assert.equal(fields.filesystemBoundary, false);
  assert.deepEqual(fields.coverageScope.channels, ['fsGuard', 'tool']);
  assert.equal(fields.coverageScope.unverifiedLocalChildAndMcpBypassPossible, true);
});

test('audit rejects provider_sandbox filesystemBoundary true and normalizes valid entries', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'audit.jsonl');

  const rejected = await appendAuditEntry(file, {
    protectionLevel: 'provider_sandbox',
    filesystemBoundary: true,
    providerAgentId: 'codex',
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'invalid_filesystem_boundary_for_provider_sandbox');
  assert.deepEqual(await readAuditEntries(file), []);

  const invalid = await appendAuditEntry(file, { protectionLevel: 'not-a-level' });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, 'invalid_protection_level');

  const valid = await appendAuditEntry(file, {
    protectionLevel: 'provider_sandbox',
    filesystemBoundary: false,
    providerAgentId: 'codex',
    coverageScope: { channels: ['fsGuard', 'relay'] },
  });
  assert.equal(valid.ok, true);
  const [entry] = await readAuditEntries(file);
  assert.equal(entry.protectionLevel, 'provider_sandbox');
  assert.equal(entry.filesystemBoundary, false);
  assert.equal(entry.providerAgentId, 'codex');
  assert.deepEqual(entry.coverageScope.channels, ['fsGuard', 'relay']);
  assert.equal(entry.coverageScope.unverifiedLocalChildAndMcpBypassPossible, true);

  const legacy = await appendAuditEntry(file, { event: 'legacy-read' });
  assert.equal(legacy.ok, true);
  const entries = await readAuditEntries(file);
  assert.ok(entries.some((item) => item.event === 'legacy-read' && !('protectionLevel' in item)));
});
