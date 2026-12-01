'use strict';

const path = require('path');
const policyMod = require('../policy');

const SECURITY_IPC_CHANNELS = Object.freeze([
  'security:getPolicy',
  'security:savePolicy',
  'security:getAuditLog',
  'security:clearAuditLog',
  'security:listRules',
  'security:addRule',
  'security:removeRule',
  'security:probeCodexSandbox',
  'security:getStatus',
  'security:getProviderSandboxState',
  'security:setProviderSandboxConsent',
]);

function mapUiPolicyPatch(rawPatch = {}) {
  if (!rawPatch || typeof rawPatch !== 'object' || Array.isArray(rawPatch)) {
    throw new TypeError('security:savePolicy expects a plain patch object');
  }
  const patch = { ...rawPatch };
  delete patch.desktopPath;
  delete patch.protectedStoragePath;
  if (Array.isArray(patch.workZones) && !Array.isArray(patch.workDirs)) {
    patch.workDirs = patch.workZones;
  }
  if (Array.isArray(patch.softProtectedPaths) && !Array.isArray(patch.softProtectedDirs)) {
    patch.softProtectedDirs = patch.softProtectedPaths;
  }
  if (Array.isArray(patch.customHardRedlines) && !Array.isArray(patch.hardRedlineDirs)) {
    patch.hardRedlineDirs = patch.customHardRedlines;
  }
  // Option C per-provider consents must only change via single-vendor security:setProviderSandboxConsent.
  if (Object.prototype.hasOwnProperty.call(patch, 'providerSandboxConsents')) {
    throw new TypeError('providerSandboxConsents must be updated one agent at a time via security:setProviderSandboxConsent');
  }
  return patch;
}

function normalizeRuleInput(rawInput = {}) {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    throw new TypeError('security:addRule expects a rule object');
  }
  let pattern = rawInput.pattern;
  if (!Array.isArray(pattern) && typeof rawInput.rulePattern === 'string') {
    pattern = rawInput.rulePattern.trim().split(/\s+/).filter(Boolean);
  } else if (typeof pattern === 'string') {
    pattern = pattern.trim().split(/\s+/).filter(Boolean);
  }
  if (!Array.isArray(pattern) || pattern.length === 0) {
    throw new TypeError('security:addRule requires a non-empty token pattern');
  }
  const decision = rawInput.decision || 'allow';
  const result = { pattern, decision };
  if (typeof rawInput.justification === 'string' && rawInput.justification.trim()) {
    result.justification = rawInput.justification.trim();
  }
  if (Array.isArray(rawInput.match)) result.match = rawInput.match;
  if (Array.isArray(rawInput.not_match)) result.not_match = rawInput.not_match;
  return result;
}

function formatRuleForRenderer(rule, index) {
  const patternTokens = Array.isArray(rule.pattern)
    ? rule.pattern.map((part) => (Array.isArray(part) ? `[${part.join('|')}]` : String(part))).join(' ')
    : String(rule.pattern || '*');
  return {
    id: rule.id || `rule-${index}`,
    pattern: rule.pattern,
    rulePattern: patternTokens,
    decision: rule.decision || 'allow',
    action: rule.decision || 'allow',
    source: rule.source || 'managed',
    scope: rule.scope || (rule.source === 'default' ? 'default' : 'persistent'),
    readOnly: Boolean(rule.readOnly),
    ...(rule.justification ? { justification: rule.justification } : {}),
  };
}

function filterAndPaginateAudit(allEntries, query = {}) {
  const decisionFilter = query.decision && query.decision !== 'all' ? String(query.decision) : null;
  const tierFilter = query.tier ? String(query.tier) : null;
  const stageFilter = query.stage ? String(query.stage) : null;
  const maestroSessionFilter = typeof query.maestroSessionId === 'string' && query.maestroSessionId.trim()
    ? query.maestroSessionId.trim()
    : null;
  const textFilter = typeof (query.query ?? query.search) === 'string'
    ? String(query.query ?? query.search).trim().toLowerCase()
    : '';

  const filtered = allEntries.filter((entry) => {
    if (decisionFilter && entry.decision !== decisionFilter) return false;
    if (tierFilter && entry.tier !== tierFilter) return false;
    if (stageFilter && entry.stage !== stageFilter) return false;
    if (maestroSessionFilter && entry.maestroSessionId !== maestroSessionFilter) return false;
    if (textFilter) {
      const hay = [
        entry.toolName,
        entry.summary,
        entry.reason,
        entry.subject,
        entry.maestroSessionId,
        entry.agentSessionId,
        entry.effectiveModelId,
        ...(Array.isArray(entry.paths) ? entry.paths : []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(textFilter)) return false;
    }
    return true;
  });

  const pageSize = Number.isInteger(query.limit) && query.limit > 0
    ? Math.min(200, query.limit)
    : Number.isInteger(query.pageSize) && query.pageSize > 0
      ? Math.min(200, query.pageSize)
      : 20;
  const page = Number.isInteger(query.page) && query.page > 0 ? query.page : 1;
  const offset = Number.isInteger(query.offset) && query.offset >= 0
    ? query.offset
    : (page - 1) * pageSize;

  const items = filtered.slice(offset, offset + pageSize);
  return {
    items,
    entries: items,
    total: filtered.length,
    page,
    pageSize,
  };
}

function validateAndNormalizeConsentPayload(rawPayload = {}, acceptanceTable = policyMod.PROVIDER_SANDBOX_ACCEPTANCE) {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    throw new TypeError('security:setProviderSandboxConsent expects a plain object payload');
  }

  const batchKeys = ['agentIds', 'all', 'batch', 'consents', 'providerSandboxConsents'];
  for (const key of batchKeys) {
    if (Object.prototype.hasOwnProperty.call(rawPayload, key)) {
      throw new TypeError(`Batch consent field "${key}" is forbidden; update one provider at a time`);
    }
  }

  const agentId = rawPayload.agentId;
  if (!policyMod.PROVIDER_SANDBOX_AGENTS.includes(agentId)) {
    throw new TypeError(`Unknown provider-sandbox agent: ${String(agentId)}`);
  }

  if (typeof rawPayload.enabled !== 'boolean') {
    throw new TypeError('security:setProviderSandboxConsent requires boolean enabled');
  }

  const rules = typeof policyMod.consentRulesFor === 'function'
    ? policyMod.consentRulesFor(acceptanceTable || policyMod.PROVIDER_SANDBOX_ACCEPTANCE)
    : policyMod;
  const maxModes = rules.PROVIDER_SANDBOX_MAX_ALLOWED_MODES[agentId] || [];

  let allowedModes = [];
  if (rawPayload.allowedModes !== undefined) {
    if (!Array.isArray(rawPayload.allowedModes)) {
      throw new TypeError('allowedModes must be an array');
    }
    for (const mode of rawPayload.allowedModes) {
      if (mode === 'full') {
        throw new TypeError('full mode is forbidden for Option C provider_sandbox');
      }
      if (agentId === 'antigravity' && mode === 'readonly') {
        throw new TypeError('antigravity does not allow readonly mode');
      }
      if (!maxModes.includes(mode)) {
        throw new TypeError(`Unsupported mode "${String(mode)}" for ${agentId}`);
      }
    }
    allowedModes = [...new Set(rawPayload.allowedModes)];
  } else if (rawPayload.enabled === true) {
    if (!maxModes.includes('standard')) {
      throw new TypeError(`Unsupported mode "standard" for ${agentId}`);
    }
    allowedModes = ['standard'];
  }

  const noticeVersion = typeof rawPayload.acknowledgedNoticeVersion === 'string'
    ? rawPayload.acknowledgedNoticeVersion.trim()
    : '';
  const acknowledgedAt = rawPayload.acknowledgedAt ?? null;

  if (rawPayload.enabled === true) {
    if (acceptanceTable?.[agentId]?.accepted !== true) {
      throw new TypeError(`${agentId} has not passed acceptance verification; provider_sandbox cannot be enabled`);
    }
    if (noticeVersion !== policyMod.PROVIDER_SANDBOX_NOTICE_VERSION) {
      throw new TypeError(`acknowledgedNoticeVersion must equal "${policyMod.PROVIDER_SANDBOX_NOTICE_VERSION}"`);
    }
    if (!policyMod.isValidIsoTimestamp(acknowledgedAt)) {
      throw new TypeError('acknowledgedAt must be a valid ISO-8601 timestamp');
    }
    if (allowedModes.length === 0) {
      throw new TypeError('Enabling provider_sandbox requires at least one allowed mode');
    }
    return {
      agentId,
      consentPatch: {
        enabled: true,
        allowedModes,
        acknowledgedNoticeVersion: noticeVersion,
        acknowledgedAt,
        requireConfirmOnResumeAndDelegation: true,
      },
    };
  }

  if (noticeVersion && noticeVersion !== policyMod.PROVIDER_SANDBOX_NOTICE_VERSION) {
    throw new TypeError(`acknowledgedNoticeVersion must equal "${policyMod.PROVIDER_SANDBOX_NOTICE_VERSION}"`);
  }
  if (acknowledgedAt !== null && acknowledgedAt !== '' && !policyMod.isValidIsoTimestamp(acknowledgedAt)) {
    throw new TypeError('acknowledgedAt must be a valid ISO-8601 timestamp');
  }

  return {
    agentId,
    consentPatch: {
      enabled: false,
      allowedModes: [],
      acknowledgedNoticeVersion: noticeVersion,
      acknowledgedAt: acknowledgedAt || null,
      requireConfirmOnResumeAndDelegation: true,
    },
  };
}

/**
 * Create the 11 `security:*` IPC handlers backed by Module A (`policy` + `audit-log` +
 * `approval-ledger`) and Module B (`execpolicy-adapter` + `codex-sandbox-probe`).
 */
function createSecurityIpcHandlers(deps = {}) {
  const dataDir = deps.dataDir ? path.resolve(deps.dataDir) : null;
  if (!dataDir) {
    throw new TypeError('createSecurityIpcHandlers: absolute dataDir is required');
  }

  const loadPolicy = !deps.loadSecurityPolicy || deps.loadSecurityPolicy === policyMod.loadSecurityPolicy
    ? policyMod.loadAgentSecurityPolicy : deps.loadSecurityPolicy;
  const savePolicy = deps.saveSecurityPolicy || policyMod.saveSecurityPolicy;
  const setConsent = deps.setProviderSandboxConsent || policyMod.setProviderSandboxConsent;
  const acceptanceTable = deps.providerSandboxAcceptance || policyMod.PROVIDER_SANDBOX_ACCEPTANCE;
  const auditLog = deps.auditLog;
  const approvalLedger = deps.approvalLedger || null;
  const execPolicy = deps.execPolicy;
  const sandboxProbe = deps.codexSandboxProbe || null;
  const onPolicyUpdated = typeof deps.onPolicyUpdated === 'function' ? deps.onPolicyUpdated : null;

  function buildProviderSandboxState(policy) {
    const rules = typeof policyMod.consentRulesFor === 'function'
      ? policyMod.consentRulesFor(acceptanceTable)
      : policyMod;
    const consents = rules.normalizeProviderSandboxConsents(policy?.providerSandboxConsents);
    return {
      noticeVersion: policyMod.PROVIDER_SANDBOX_NOTICE_VERSION,
      acceptance: acceptanceTable,
      maxAllowedModes: rules.PROVIDER_SANDBOX_MAX_ALLOWED_MODES,
      consents,
    };
  }

  function serializePolicyForUi(policy) {
    let desktopPath = '';
    try {
      const desktop = deps.getDesktopPath ? deps.getDesktopPath() : require('electron').app.getPath('desktop');
      if (typeof desktop === 'string' && path.isAbsolute(desktop)) desktopPath = desktop;
    } catch { /* Desktop resolution is optional in headless processes. */ }
    return {
      ...policy,
      desktopPath,
      protectedStoragePath: policy.protectedStoragePath || '',
      dshRelaxWorkspaceSandbox: policy.dshRelaxWorkspaceSandbox === true,
      defaultPermissionMode: policy.defaultPermissionMode === 'full' ? 'full' : 'standard',
      highRiskConfirmEnabled: policy.highRiskConfirmEnabled ?? policy.autoReviewEnabled ?? true,
      workZones: policy.workDirs || [],
      softProtectedPaths: policy.softProtectedDirs || [],
    };
  }

  async function appendAdminAudit(action, details = {}) {
    if (!auditLog || typeof auditLog.appendAuditEntry !== 'function') return;
    await auditLog.appendAuditEntry({
      source: 'security-settings-ipc',
      toolName: action,
      stage: 'admin',
      decision: 'allow',
      risk: 'low',
      ...details,
    });
  }

  const handlers = {
    'security:getPolicy': async () => {
      if (typeof loadPolicy !== 'function') {
        throw new Error('loadSecurityPolicy is not wired');
      }
      return serializePolicyForUi(loadPolicy(dataDir));
    },

    'security:savePolicy': async (_event, patch) => {
      if (typeof savePolicy !== 'function') {
        throw new Error('saveSecurityPolicy is not wired');
      }
      const mapped = mapUiPolicyPatch(patch);
      const updated = savePolicy(dataDir, mapped);
      if (onPolicyUpdated) await onPolicyUpdated(updated);
      await appendAdminAudit('security:savePolicy', {
        summary: 'Updated Maestro security policy settings',
        reason: 'Policy updated by user',
      });
      return serializePolicyForUi(updated);
    },

    'security:getAuditLog': async (_event, query = {}) => {
      if (!auditLog || typeof auditLog.readAuditEntries !== 'function') {
        return { items: [], entries: [], total: 0, page: 1, pageSize: 20 };
      }
      if (typeof auditLog.readAuditPage === 'function') {
        const fields = ['decision', 'tier', 'stage', 'maestroSessionId', 'query', 'search',
          'limit', 'pageSize', 'page', 'offset', 'newestFirst'];
        const key = JSON.stringify(fields.map(field => query[field]));
        return auditLog.readAuditPage(key, query.newestFirst !== false, (entries, invalid) => ({
          ...filterAndPaginateAudit(entries, query), invalid,
        }));
      }
      const res = await auditLog.readAuditEntries({
        newestFirst: query.newestFirst !== false,
        withMeta: true,
      });
      const allEntries = Array.isArray(res) ? res : (res.entries || []);
      const paged = filterAndPaginateAudit(allEntries, query);
      return {
        ...paged,
        invalid: typeof res?.invalid === 'number' ? res.invalid : 0,
      };
    },

    'security:clearAuditLog': async () => {
      if (!auditLog || typeof auditLog.clearAuditLog !== 'function') {
        throw new Error('auditLog.clearAuditLog is not wired');
      }
      const out = await auditLog.clearAuditLog();
      return { ok: true, cleared: true, ...out };
    },

    'security:listRules': async () => {
      const saved = await execPolicy?.listExecPolicyRules?.() || [];
      const session = deps.sessionRules?.listSessionRules?.() || [];
      return [...saved, ...session].map(formatRuleForRenderer);
    },

    'security:addRule': async (_event, rawRule) => {
      if (!execPolicy || typeof execPolicy.addExecPolicyRule !== 'function') {
        throw new Error('execPolicy.addExecPolicyRule is not wired');
      }
      const normalized = normalizeRuleInput(rawRule);
      const added = await execPolicy.addExecPolicyRule(normalized);
      await appendAdminAudit('security:addRule', {
        ruleId: added.id,
        summary: `Added execpolicy rule (${normalized.decision})`,
        reason: normalized.justification || 'Rule added via settings',
      });
      return formatRuleForRenderer(added, 0);
    },

    'security:removeRule': async (_event, ruleId) => {
      if (deps.sessionRules?.removeSessionRule?.(ruleId)) {
        return { ok: true, removed: true, id: ruleId };
      }
      if (!execPolicy || typeof execPolicy.removeExecPolicyRule !== 'function') {
        throw new Error('execPolicy.removeExecPolicyRule is not wired');
      }
      const removed = await execPolicy.removeExecPolicyRule(ruleId);
      if (removed) {
        await appendAdminAudit('security:removeRule', {
          ruleId,
          summary: `Removed managed execpolicy rule ${ruleId}`,
          reason: 'Rule removed via settings',
        });
      }
      return { ok: Boolean(removed), removed: Boolean(removed), id: ruleId };
    },

    'security:probeCodexSandbox': async (_event, opts = {}) => {
      if (!sandboxProbe || typeof sandboxProbe.check !== 'function') {
        return {
          status: 'unavailable',
          source: 'unavailable',
          detail: 'Codex sandbox probe not configured',
          checkedAt: Date.now(),
        };
      }
      return sandboxProbe.check({
        force: Boolean(opts?.force),
        ...(opts?.signal ? { signal: opts.signal } : {}),
      });
    },

    'security:getStatus': async () => {
      const policy = typeof loadPolicy === 'function' ? loadPolicy(dataDir) : null;
      const [sandbox, auditMeta, rules, pending] = await Promise.all([
        sandboxProbe && typeof sandboxProbe.check === 'function'
          ? sandboxProbe.check({ force: false }).catch(() => ({ status: 'unavailable', detail: 'probe-error' }))
          : Promise.resolve({ status: 'unavailable', detail: 'not-configured' }),
        auditLog && typeof auditLog.readAuditEntries === 'function'
          ? auditLog.readAuditEntries({ withMeta: true, limit: 0 }).catch(() => ({ entries: [], total: 0, invalid: 0 }))
          : Promise.resolve({ entries: [], total: 0, invalid: 0 }),
        execPolicy && typeof execPolicy.listExecPolicyRules === 'function'
          ? execPolicy.listExecPolicyRules().catch(() => [])
          : Promise.resolve([]),
        approvalLedger && typeof approvalLedger.listPending === 'function'
          ? approvalLedger.listPending().catch(() => [])
          : Promise.resolve([]),
      ]);

      return {
        dataDir,
        autoReviewEnabled: policy ? policy.autoReviewEnabled !== false : true,
        guardianEnabled: policy ? policy.guardianEnabled !== false : true,
        recycleBinEnabled: policy ? policy.recycleBinEnabled !== false : true,
        directorySizeMaxDepth: policy?.directorySizeMaxDepth ?? 20,
        compressionMaxBytes: policy?.compressionMaxBytes ?? (1024 * 1024 * 1024),
        compressionMaxFiles: policy?.compressionMaxFiles ?? 50000,
        workDirCount: policy?.workDirs?.length ?? 0,
        softProtectedCount: policy?.softProtectedDirs?.length ?? 0,
        hardRedlineCount: policy?.hardRedlineDirs?.length ?? 0,
        sandbox,
        auditCount: typeof auditMeta?.total === 'number' ? auditMeta.total : (auditMeta?.entries?.length ?? 0),
        ruleCount: Array.isArray(rules) ? rules.length : 0,
        pendingApprovalsCount: Array.isArray(pending) ? pending.length : 0,
      };
    },

    'security:getProviderSandboxState': async () => {
      if (typeof loadPolicy !== 'function') {
        throw new Error('loadSecurityPolicy is not wired');
      }
      return buildProviderSandboxState(loadPolicy(dataDir));
    },

    'security:setProviderSandboxConsent': async (_event, payload) => {
      if (typeof setConsent !== 'function') {
        throw new Error('setProviderSandboxConsent is not wired');
      }
      const { agentId, consentPatch } = validateAndNormalizeConsentPayload(payload, acceptanceTable);
      const updated = setConsent(dataDir, agentId, consentPatch);
      const state = buildProviderSandboxState(updated);
      const savedConsent = state.consents[agentId];
      await appendAdminAudit('security:setProviderSandboxConsent', {
        subject: agentId,
        protectionLevel: 'provider_sandbox',
        filesystemBoundary: false,
        providerAgentId: agentId,
        coverageScope: policyMod.normalizeCoverageScope({
          channels: ['security-settings-ipc'],
        }),
        reason: savedConsent.enabled
          ? `Enabled Option C provider_sandbox consent (${policyMod.PROVIDER_SANDBOX_NOTICE_VERSION})`
          : 'Revoked Option C provider_sandbox consent',
      });
      if (onPolicyUpdated) {
        await onPolicyUpdated(serializePolicyForUi(updated));
      }
      return {
        agentId,
        consent: savedConsent,
        state,
      };
    },
  };

  function register(ipcMain) {
    for (const channel of SECURITY_IPC_CHANNELS) {
      ipcMain.handle(channel, handlers[channel]);
    }
    return handlers;
  }

  return {
    channels: SECURITY_IPC_CHANNELS,
    handlers,
    register,
  };
}

module.exports = {
  SECURITY_IPC_CHANNELS,
  mapUiPolicyPatch,
  normalizeRuleInput,
  filterAndPaginateAudit,
  validateAndNormalizeConsentPayload,
  createSecurityIpcHandlers,
};
