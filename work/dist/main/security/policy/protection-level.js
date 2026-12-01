'use strict';

/**
 * Scheme C protection-level contract.
 *
 * This module is deliberately pure and Electron-free. It defines the only
 * accepted protection levels, the per-provider opt-in consent shape, and the
 * audit metadata that must accompany a provider-sandbox decision.
 */

const PROTECTION_LEVELS = Object.freeze([
  'none_blocked',
  'host_isolated',
  'provider_sandbox',
  'unprotected_user_full',
  'remote_ssh',
]);

const PROVIDER_SANDBOX_AGENTS = Object.freeze([
  'claude-code',
  'codex',
  'deepseek-harness',
  'antigravity',
]);

const PROVIDER_SANDBOX_NOTICE_VERSION = '2026-c-v1';

// Native launch support is independent of the legacy, optional sandbox contract.
const allModes = Object.freeze(['standard', 'readonly', 'full']);
const NATIVE_PERMISSION_MODES = Object.freeze({
  'claude-code': allModes,
  codex: allModes,
  'deepseek-harness': allModes,
  antigravity: Object.freeze(['standard', 'full']),
});

const locked = Object.freeze({ accepted: false, acceptedModes: Object.freeze([]) });
const verified = Object.freeze({ accepted: true, acceptedModes: Object.freeze(['standard', 'readonly']) });

const PROVIDER_SANDBOX_ACCEPTANCE = Object.freeze({
  'claude-code': locked,
  codex: verified,
  'deepseek-harness': verified,
  antigravity: locked,
});

// Both the consent writer and legacy-policy reader use these release limits.
function consentRulesFor(acceptance) {
  const limits = Object.freeze(Object.fromEntries(PROVIDER_SANDBOX_AGENTS.map(agentId => {
    const row = acceptance[agentId];
    const ceiling = agentId === 'antigravity' ? ['standard'] : ['standard', 'readonly'];
    const modes = row?.accepted === true ? ceiling.filter(mode => row.acceptedModes.includes(mode)) : [];
    return [agentId, Object.freeze(modes)];
  })));
  return {
    PROVIDER_SANDBOX_MAX_ALLOWED_MODES: limits,
    filterAllowedModes: filterAllowedModes.bind(null, limits),
    normalizeProviderSandboxConsent: normalizeProviderSandboxConsent.bind(null, limits),
    normalizeProviderSandboxConsents: normalizeProviderSandboxConsents.bind(null, limits),
  };
}

function isValidProtectionLevel(value) {
  return typeof value === 'string' && PROTECTION_LEVELS.includes(value);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidIsoTimestamp(value) {
  if (typeof value !== 'string' || value.trim() === '') return false;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return false;
  return /^\d{4}-\d{2}-\d{2}T/.test(value.trim());
}

function createDefaultProviderSandboxConsents() {
  return Object.fromEntries(PROVIDER_SANDBOX_AGENTS.map((agentId) => [
    agentId,
    {
      enabled: false,
      protectionLevel: 'provider_sandbox',
      allowedModes: [],
      acknowledgedNoticeVersion: '',
      acknowledgedAt: null,
      requireConfirmOnResumeAndDelegation: true,
    },
  ]));
}

function filterAllowedModes(limits, agentId, modes) {
  const maximum = limits[agentId] || [];
  if (!Array.isArray(modes)) return [];
  const seen = new Set();
  const result = [];
  for (const mode of modes) {
    if (typeof mode !== 'string') continue;
    if (mode === 'full') continue;
    if (agentId === 'antigravity' && mode === 'readonly') continue;
    if (!maximum.includes(mode) || seen.has(mode)) continue;
    seen.add(mode);
    result.push(mode);
  }
  return result;
}

function normalizeProviderSandboxConsent(limits, agentId, raw, fallback) {
  if (!PROVIDER_SANDBOX_AGENTS.includes(agentId)) return null;
  const fallbackConsent = isPlainObject(fallback) ? fallback : {};
  const supplied = isPlainObject(raw) ? raw : {};
  const source = { ...fallbackConsent, ...supplied };
  const allowedModes = filterAllowedModes(limits, agentId, source.allowedModes);
  const acknowledgedNoticeVersion = typeof source.acknowledgedNoticeVersion === 'string'
    ? source.acknowledgedNoticeVersion.trim()
    : '';
  const acknowledgedAt = isValidIsoTimestamp(source.acknowledgedAt) ? source.acknowledgedAt : null;
  const enabled = source.enabled === true
    && acknowledgedNoticeVersion === PROVIDER_SANDBOX_NOTICE_VERSION
    && acknowledgedAt !== null
    && allowedModes.length > 0;
  return {
    enabled,
    protectionLevel: 'provider_sandbox',
    allowedModes: enabled ? allowedModes : [],
    acknowledgedNoticeVersion,
    acknowledgedAt,
    requireConfirmOnResumeAndDelegation: true,
  };
}

function normalizeProviderSandboxConsents(limits, raw, fallback) {
  const supplied = isPlainObject(raw) ? raw : {};
  const fallbackConsents = isPlainObject(fallback) ? fallback : {};
  const defaults = createDefaultProviderSandboxConsents();
  return Object.fromEntries(PROVIDER_SANDBOX_AGENTS.map((agentId) => [
    agentId,
    normalizeProviderSandboxConsent(
      limits, agentId,
      supplied[agentId],
      fallbackConsents[agentId] ?? defaults[agentId],
    ),
  ]));
}

function normalizeCoverageScope(raw) {
  const supplied = isPlainObject(raw) ? raw : {};
  const channels = Array.isArray(supplied.channels)
    ? supplied.channels.filter((channel) => (
      typeof channel === 'string'
        ? channel.trim() !== ''
        : isPlainObject(channel)
    ))
    : [];
  return {
    ...supplied,
    channels: [...channels],
    unverifiedLocalChildAndMcpBypassPossible: true,
  };
}

function buildProtectionAuditFields({
  protectionLevel,
  filesystemBoundary,
  providerAgentId,
  coverageScope,
} = {}) {
  if (!isValidProtectionLevel(protectionLevel)) {
    throw new TypeError(`Unknown protection level: ${String(protectionLevel)}`);
  }
  if (protectionLevel === 'provider_sandbox') {
    if (!PROVIDER_SANDBOX_AGENTS.includes(providerAgentId)) {
      throw new TypeError(`Unknown provider-sandbox agent: ${String(providerAgentId)}`);
    }
    return {
      protectionLevel,
      filesystemBoundary: false,
      providerAgentId,
      coverageScope: normalizeCoverageScope(coverageScope),
    };
  }
  const result = { protectionLevel };
  if (typeof filesystemBoundary === 'boolean') result.filesystemBoundary = filesystemBoundary;
  if (providerAgentId !== undefined) result.providerAgentId = providerAgentId;
  if (coverageScope !== undefined) result.coverageScope = coverageScope;
  return result;
}

module.exports = {
  NATIVE_PERMISSION_MODES,
  PROVIDER_SANDBOX_ACCEPTANCE,
  PROVIDER_SANDBOX_AGENTS,
  ...consentRulesFor(PROVIDER_SANDBOX_ACCEPTANCE),
  consentRulesFor,
  PROVIDER_SANDBOX_NOTICE_VERSION,
  PROTECTION_LEVELS,
  buildProtectionAuditFields,
  createDefaultProviderSandboxConsents,
  isValidIsoTimestamp,
  isValidProtectionLevel,
  normalizeCoverageScope,
};
