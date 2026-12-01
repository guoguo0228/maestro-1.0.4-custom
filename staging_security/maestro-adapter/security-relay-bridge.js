'use strict';

const { isGuardianContext } = require('./guardian-invoker');
const {
  PROTECTION_LEVELS,
  PROVIDER_SANDBOX_AGENTS,
  normalizeCoverageScope,
  buildProtectionAuditFields,
} = require('../policy');

const DEFAULT_PERMISSION_REQUEST_CHANNEL = 'process:permission-request';
const VALID_TIERS = new Set(['READ', 'WRITE', 'DESTRUCTIVE', 'UNKNOWN']);

function resolveProtectionContext(request = {}, sessionCtx = {}) {
  const reqCtx = (request.protectionContext && typeof request.protectionContext === 'object' && !Array.isArray(request.protectionContext))
    ? request.protectionContext
    : null;
  const sessCtx = (sessionCtx.protectionContext && typeof sessionCtx.protectionContext === 'object' && !Array.isArray(sessionCtx.protectionContext))
    ? sessionCtx.protectionContext
    : null;

  if (request.protectionContext !== undefined && !reqCtx) {
    throw new TypeError('Invalid request.protectionContext payload.');
  }
  if (sessionCtx.protectionContext !== undefined && !sessCtx) {
    throw new TypeError('Invalid sessionCtx.protectionContext payload.');
  }

  // If both request (token-bound) and session context supply protectionLevel/providerAgentId, enforce parity.
  const reqLevel = reqCtx?.protectionLevel ?? request.protectionLevel;
  const sessLevel = sessCtx?.protectionLevel ?? sessionCtx.protectionLevel;
  if (reqLevel && sessLevel && reqLevel !== sessLevel) {
    throw new Error(`Mismatched protectionLevel between relay token (${reqLevel}) and session (${sessLevel}).`);
  }
  const reqProvider = Object.prototype.hasOwnProperty.call(reqCtx || {}, 'providerAgentId')
    ? reqCtx.providerAgentId
    : request.providerAgentId;
  const sessProvider = Object.prototype.hasOwnProperty.call(sessCtx || {}, 'providerAgentId')
    ? sessCtx.providerAgentId
    : sessionCtx.providerAgentId;
  if (reqProvider && sessProvider && reqProvider !== sessProvider) {
    throw new Error(`Mismatched providerAgentId between relay token (${reqProvider}) and session (${sessProvider}).`);
  }

  // Token-bound request.protectionContext takes precedence over session defaults.
  const srcCtx = reqCtx || sessCtx || {};

  const candidateLevel =
    srcCtx.protectionLevel ||
    request.protectionLevel ||
    sessionCtx.protectionLevel;

  const isSsh = Boolean(sessionCtx.isSshEnabled || request.sshRemoteId);
  let protectionLevel = PROTECTION_LEVELS.includes(candidateLevel) ? candidateLevel : undefined;
  if (!protectionLevel) {
    if (isSsh) protectionLevel = 'remote_ssh';
    else if (sessionCtx.permissionMode === 'full') protectionLevel = 'unprotected_user_full';
    else if (sessionCtx.filesystemBoundary === true || srcCtx.filesystemBoundary === true) protectionLevel = 'host_isolated';
  }

  if (!protectionLevel) {
    return null;
  }

  let rawAgentId;
  if (reqCtx && Object.prototype.hasOwnProperty.call(reqCtx, 'providerAgentId')) {
    rawAgentId = reqCtx.providerAgentId;
  } else if (sessCtx && Object.prototype.hasOwnProperty.call(sessCtx, 'providerAgentId')) {
    rawAgentId = sessCtx.providerAgentId;
  } else {
    rawAgentId =
      request.providerAgentId ??
      sessionCtx.providerAgentId ??
      sessionCtx.agentId ??
      request.agentId;
  }

  if (protectionLevel === 'provider_sandbox') {
    const providerAgentId = PROVIDER_SANDBOX_AGENTS.includes(rawAgentId) ? rawAgentId : null;
    const rawCoverage = srcCtx.coverageScope || request.coverageScope || sessionCtx.coverageScope || {};
    const defaultChannels = ['maestro_permission_relay', 'maestro_guardian_review'];
    const coverageInput = {
      ...rawCoverage,
      channels: Array.isArray(rawCoverage.channels) && rawCoverage.channels.length > 0
        ? rawCoverage.channels
        : defaultChannels,
    };
    const normalizedCoverage = normalizeCoverageScope(coverageInput);
    if (!providerAgentId) {
      return {
        protectionLevel: 'provider_sandbox',
        filesystemBoundary: false,
        providerAgentId: null,
        coverageScope: normalizedCoverage,
      };
    }
    return buildProtectionAuditFields({
      protectionLevel: 'provider_sandbox',
      filesystemBoundary: false,
      providerAgentId,
      coverageScope: normalizedCoverage,
    });
  }

  const rawFsBoundary = srcCtx.filesystemBoundary ?? sessionCtx.filesystemBoundary;
  return buildProtectionAuditFields({
    protectionLevel,
    ...(typeof rawFsBoundary === 'boolean' ? { filesystemBoundary: rawFsBoundary } : {}),
    ...(rawAgentId ? { providerAgentId: rawAgentId } : {}),
    ...((srcCtx.coverageScope || sessionCtx.coverageScope)
      ? { coverageScope: srcCtx.coverageScope || sessionCtx.coverageScope }
      : {}),
  });
}

function attachProtectionFields(target, protectionContext) {
  if (!protectionContext) return target;
  return {
    ...target,
    protectionContext,
    protectionLevel: protectionContext.protectionLevel,
    ...(typeof protectionContext.filesystemBoundary === 'boolean'
      ? { filesystemBoundary: protectionContext.filesystemBoundary }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(protectionContext, 'providerAgentId')
      ? { providerAgentId: protectionContext.providerAgentId }
      : {}),
    ...(protectionContext.coverageScope
      ? { coverageScope: protectionContext.coverageScope }
      : {}),
  };
}

function toAuditProtectionMeta(protectionContext) {
  if (!protectionContext) return {};
  if (
    protectionContext.protectionLevel === 'provider_sandbox' &&
    !PROVIDER_SANDBOX_AGENTS.includes(protectionContext.providerAgentId)
  ) {
    // Omit unattributed providerAgentId (undefined in audit-log.js) instead of defaulting to 'claude-code'
    // or writing null (which audit-log.js rejects with invalid_provider_agent_id).
    return {
      protectionLevel: 'provider_sandbox',
      filesystemBoundary: false,
      coverageScope: normalizeCoverageScope(protectionContext.coverageScope),
    };
  }
  return buildProtectionAuditFields(protectionContext);
}

function buildAuditProtectionMeta(hostContext) {
  if (!hostContext || !hostContext.protectionContext) return {};
  return toAuditProtectionMeta(hostContext.protectionContext);
}

function resolveTierFromReview(review) {
  if (review && VALID_TIERS.has(review.tier)) return review.tier;
  const match = /\s·\s(READ|WRITE|DESTRUCTIVE|UNKNOWN)$/.exec(String(review?.summary || ''));
  return match ? match[1] : 'UNKNOWN';
}

function resolveZoneFromReview(review, evaluateFileOperation, hostContext) {
  if (review && typeof review.zone === 'string' && review.zone) return review.zone;
  const paths = Array.isArray(review?.paths) ? review.paths : [];
  if (typeof evaluateFileOperation === 'function' && paths.length > 0) {
    try {
      const ev = evaluateFileOperation({
        path: paths[0],
        operation: 'stat',
        policyConfig: hostContext?.policyConfig,
        dataDir: hostContext?.dataDir,
        sessionDirs: hostContext?.sessionDirs,
      });
      if (ev && typeof ev.zone === 'string') return ev.zone;
    } catch {
      // Ignore optional lookup error
    }
  }
  return 'outside';
}

function normalizeArray(value) {
  return Array.isArray(value) ? value : [];
}

function defaultRulePatternFromMeta(entry) {
  const input = entry?.input || {};
  if (typeof input.command === 'string' && input.command.trim()) {
    return input.command.trim().split(/\s+/).filter(Boolean);
  }
  if (Array.isArray(input.argv) && input.argv.length > 0) {
    return input.argv.map(String).filter(Boolean);
  }
  return null;
}

function buildExecRuleInput(decision, entry) {
  if (Array.isArray(decision?.rulePattern) && decision.rulePattern.length > 0) {
    return {
      pattern: decision.rulePattern.map(String),
      decision: 'allow',
      justification: decision.justification || 'Added from Maestro interactive permission prompt',
    };
  }
  if (typeof decision?.rulePattern === 'string' && decision.rulePattern.trim()) {
    const tokens = decision.rulePattern.trim().split(/\s+/).filter(Boolean);
    if (tokens.length > 0) {
      return {
        pattern: tokens,
        decision: 'allow',
        justification: decision.justification || 'Added from Maestro interactive permission prompt',
      };
    }
  }
  const derived = defaultRulePatternFromMeta(entry);
  if (derived && derived.length > 0) {
    return {
      pattern: derived,
      decision: 'allow',
      justification: decision?.justification || 'Added from Maestro interactive permission prompt',
    };
  }
  return null;
}

/**
 * Create the main-process relay bridge connecting `PermissionRelayServer` /
 * `permission:respond` IPC with Module B (`reviewGateway`), Module A (`approvalLedger`,
 * `auditLog`, `saveSecurityPolicy`), and Module B `execPolicyAdapter`.
 */
function createSecurityRelayBridge(deps = {}) {
  const hostWaiters = new Map();
  function resolvePending(id, decision) {
    const waiter = hostWaiters.get(id);
    if (!waiter) return deps.resolvePending?.(id, decision);
    hostWaiters.delete(id);
    waiter(decision);
    return true;
  }
  const reviewGateway = deps.reviewGateway;
  const approvalLedger = deps.approvalLedger || null;
  const execPolicy = deps.execPolicy || null;
  const auditLog = deps.auditLog || null;
  const getMainWindow = typeof deps.getMainWindow === 'function' ? deps.getMainWindow : () => null;
  const lookupSessionContext = typeof deps.lookupSessionContext === 'function'
    ? deps.lookupSessionContext
    : () => ({});
  const getPolicyConfig = typeof deps.getPolicyConfig === 'function'
    ? deps.getPolicyConfig
    : () => deps.policyConfig;
  const channelName = deps.permissionRequestChannel || DEFAULT_PERMISSION_REQUEST_CHANNEL;

  // Main-process correlation table keeping one-time approval nonces out of renderer IPC.
  const pendingRequests = new Map();
  const promptsByDigest = new Map();
  const sessionRules = new Map();

  function finishRiskPrompt(entry, decision, remember) {
    if (!entry || !pendingRequests.delete(entry.requestId)) return false;
    clearTimeout(entry.timer);
    if (promptsByDigest.get(entry.dedupeKey) === entry) promptsByDigest.delete(entry.dedupeKey);
    let delivered = false;
    for (const id of entry.requestIds) {
      const result = delivered && decision.behavior === 'allow' && !remember
        ? {behavior:'deny',message:'已允许本次操作，重复请求已取消'} : decision;
      delivered = resolvePending(id, result) !== false || delivered;
    }
    if (delivered && remember && entry.ruleId) {
      sessionRules.set(entry.ruleId, {id:entry.ruleId, scope:'session', action:'allow', decision:'allow',
        pattern:entry.review.summary + (entry.review.paths.length ? ' · ' + entry.review.paths.join(', ') : ''),
        sessionId:entry.grantSessionId, createdAt:new Date().toISOString()});
    }
    void recordAudit({requestId:entry.requestId,subject:entry.grantSessionId || entry.sessionId,
      toolName:entry.toolName,stage:'user',decision:decision.behavior,risk:'high',reason:entry.review.reason});
    return delivered;
  }

  function listSessionRules() { return [...sessionRules.values()].map(rule => ({...rule})); }
  function removeSessionRule(id) { return sessionRules.delete(id); }
  function clearSessionRules(sessionId) {
    for (const [id,rule] of sessionRules) if (sessionId == null || rule.sessionId === sessionId) sessionRules.delete(id);
  }

  function presentRisk(request, ctx, review) {
    const grantSessionId = ctx.grantSessionId || null;
    const identity = [grantSessionId, ctx.agentId, ctx.cwd, review.scopeKey];
    const hash = value => require('node:crypto').createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const ruleId = grantSessionId ? 'session-' + hash(identity) : null;
    if (ruleId && sessionRules.has(ruleId)) {
      resolvePending(request.requestId, {behavior:'allow'});
      return {decided:'allow',stage:'session',review};
    }
    if (!hasAvailableWindow()) {
      resolvePending(request.requestId,{behavior:'deny',message:'当前无法显示高危操作确认'});
      return {decided:'deny',reason:'window-unavailable'};
    }
    const dedupeKey = hash([request.sessionId,request.tabId,ruleId,review.canonicalDigest,ctx.cwd]);
    const existing = promptsByDigest.get(dedupeKey);
    if (existing) {
      existing.requestIds.add(request.requestId);
      return {forwarded:false,merged:true,kind:'permission'};
    }
    const entry = {requestId:request.requestId, requestIds:new Set([request.requestId]),sessionId:request.sessionId,
      toolName:request.toolName, dedupeKey,grantSessionId,ruleId,review};
    entry.timer = setTimeout(() => finishRiskPrompt(entry,{behavior:'deny',message:'确认已超时'},false),
      deps.confirmTimeoutMs || 120000);
    entry.timer.unref?.();
    pendingRequests.set(entry.requestId,entry);
    promptsByDigest.set(dedupeKey,entry);
    // Only a redacted action description and resolved targets are sent to the window.
    const payload = {requestId:entry.requestId,kind:'permission',sessionId:request.sessionId,tabId:request.tabId,
      toolName:request.toolName,agentId:ctx.agentId,agentName:ctx.agentName || ctx.agentId,
      tier:review.tier,risk:review.risk,zone:review.zone,decisionSource:review.stage,
      guardianReason:review.reason,summary:review.summary,paths:review.paths,
      input:{target:review.paths.join(', ') || review.summary},canAllowSession:Boolean(ruleId)};
    try {
      forwardToRenderer(payload);
      return {forwarded:true,kind:'permission',payload};
    } catch {
      finishRiskPrompt(entry,{behavior:'deny',message:'无法显示本次操作确认'},false);
      return {decided:'deny',reason:'send-failed'};
    }
  }

  function authorizeHostAction({sessionId,tabId,toolName,input, ...host}) {
    const requestId = 'host-' + require('node:crypto').randomUUID();
    const request = {requestId,sessionId,tabId,toolName,input};
    return new Promise(resolve => {
      hostWaiters.set(requestId,resolve);
      void handleRelayRequest(request,host).catch(() => resolvePending(requestId,{behavior:'deny',message:'无法核对本次操作'}));
    });
  }

  async function recordAudit(entry) {
    if (!auditLog || typeof auditLog.appendAuditEntry !== 'function') return;
    try {
      await auditLog.appendAuditEntry({
        source: 'permission-relay-bridge',
        ...entry,
      });
    } catch {
      // Do not fail completed IPC response on optional fallback audit write
    }
  }

  function hasAvailableWindow() {
    const win = getMainWindow();
    if (!win) return false;
    if (typeof win.isDestroyed === 'function' && win.isDestroyed()) return false;
    const wc = win.webContents;
    if (!wc) return false;
    if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) return false;
    return typeof wc.send === 'function';
  }

  function forwardToRenderer(payload) {
    const win = getMainWindow();
    win.webContents.send(channelName, payload);
  }

  /**
   * Handle an incoming relay request before surfacing it to the renderer UI.
   */
  async function handleRelayRequest(request, hostActionContext) {
    if (!request || !request.requestId) {
      throw new TypeError('handleRelayRequest: request.requestId is required');
    }

    const sessionCtx = {...lookupSessionContext(request.sessionId, request.tabId), ...hostActionContext};

    // Interactive clarification questions bypass command/file review so AskUserQuestion keeps working.
    if (request.kind === 'question' && Array.isArray(request.questions)) {
      if (!hasAvailableWindow()) {
        return resolvePending(request.requestId, {
          behavior: 'deny',
          message: 'Maestro window unavailable to prompt user question.',
        });
      }
      try {
        pendingRequests.set(request.requestId,{sessionId:request.sessionId,passthrough:true});
        forwardToRenderer({
          ...request,
          ...(sessionCtx.agentId ? { agentId: sessionCtx.agentId } : {}),
          ...(sessionCtx.agentName ? { agentName: sessionCtx.agentName } : {}),
        });
      } catch (err) {
        pendingRequests.delete(request.requestId);
        return resolvePending(request.requestId, {
          behavior: 'deny',
          message: err instanceof Error ? err.message : 'Failed to deliver question to window.',
        });
      }
      return { forwarded: true, kind: 'question' };
    }

    // Hard anti-recursion block: never evaluate or approve relay requests coming from Guardian subprocesses.
    if (isGuardianContext(request) || isGuardianContext(sessionCtx)) {
      const recProtection = resolveProtectionContext(request, sessionCtx);
      await recordAudit({
        requestId: request.requestId,
        toolName: request.toolName,
        decision: 'deny',
        stage: 'fallback',
        reason: 'Blocked permission relay request originating inside a Guardian subprocess.',
        ...toAuditProtectionMeta(recProtection),
      });
      resolvePending(request.requestId, {
        behavior: 'deny',
        message: 'Guardian subprocesses cannot request tool permissions.',
      });
      return { decided: 'deny', reason: 'recursion-blocked' };
    }

    const cwd = sessionCtx.cwd || deps.defaultCwd || process.cwd();
    const policyConfig = getPolicyConfig();
    const interactive = hasAvailableWindow();
    let protectionContext;
    try {
      protectionContext = resolveProtectionContext(request, sessionCtx);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await recordAudit({
        requestId: request.requestId,
        toolName: request.toolName,
        decision: 'deny',
        stage: 'fallback',
        reason: `Blocked permission relay request with invalid/mismatched protectionContext: ${reason}`,
        protectionLevel: 'none_blocked',
        filesystemBoundary: false,
      });
      resolvePending(request.requestId, {
        behavior: 'deny',
        message: `Security protection context mismatch (fail-closed): ${reason}`,
      });
      return { decided: 'deny', reason: 'protection-context-mismatch' };
    }
    const isProviderSandbox = protectionContext?.protectionLevel === 'provider_sandbox';
    const hostContext = attachProtectionFields({
      cwd,
      subject: request.sessionId || sessionCtx.agentId || 'relay-session',
      requestId: request.requestId,
      interactive, canReuseSessionGrant:true,
      dataDir: deps.dataDir,
      ...(policyConfig ? { policyConfig } : {}),
      sessionDirs: normalizeArray(sessionCtx.sessionDirs),
      readOnlyMode: Boolean(sessionCtx.readOnlyMode),
      permissionMode: sessionCtx.permissionMode,
      commandSandboxed: Boolean(sessionCtx.commandSandboxed),
      toolBoundaryEnforced: isProviderSandbox ? false : sessionCtx.toolBoundaryEnforced === true,
      descendantsGuarded: isProviderSandbox ? false : sessionCtx.descendantsGuarded === true,
      networkBoundaryEnforced: isProviderSandbox ? false : sessionCtx.networkBoundaryEnforced === true,
      userIntent: sessionCtx.userIntent || '',
      shell: sessionCtx.shell,
    }, protectionContext);

    const evaluateFn = reviewGateway?.evaluateForApproval || reviewGateway?.evaluate;
    if (typeof evaluateFn !== 'function') {
      if (!interactive) {
        resolvePending(request.requestId, {
          behavior: 'deny',
          message: 'Security review gateway and UI window are both unavailable.',
        });
        return { decided: 'deny', reason: 'no-gateway-no-window' };
      }
      pendingRequests.set(request.requestId,{sessionId:request.sessionId,passthrough:true});
      forwardToRenderer(attachProtectionFields({ ...request }, protectionContext));
      return { forwarded: true, kind: 'permission' };
    }

    let review;
    let approval = null;
    try {
      const outcome = await evaluateFn.call(reviewGateway, {
        toolName: request.toolName,
        input: request.input ?? {},
      }, hostContext);
      if (outcome && outcome.review) {
        review = outcome.review;
        approval = outcome.approval || null;
      } else {
        review = outcome;
      }
    } catch (err) {
      resolvePending(request.requestId, {
        behavior: 'deny',
        message: `Security gateway error (fail-closed): ${err instanceof Error ? err.message : String(err)}`,
      });
      return { decided: 'deny', reason: 'gateway-error' };
    }

    if (review.decision === 'allow') {
      resolvePending(request.requestId, { behavior: 'allow' });
      return { decided: 'allow', stage: review.stage, review };
    }

    if (review.decision === 'deny') {
      resolvePending(request.requestId, {
        behavior: 'deny',
        message: review.reason || 'Blocked by Maestro security review.',
      });
      return { decided: 'deny', stage: review.stage, review };
    }

    if (review.stage === 'high-risk') return presentRisk(request,{...sessionCtx,cwd},review);

    // review.decision === 'ask': require renderer prompt.
    if (!interactive) {
      if (approval && approvalLedger && typeof approvalLedger.deny === 'function') {
        await approvalLedger.deny(approval.id).catch(() => {});
      }
      resolvePending(request.requestId, {
        behavior: 'deny',
        message: 'Maestro window unavailable to prompt for permission.',
      });
      return { decided: 'deny', reason: 'window-unavailable' };
    }

    pendingRequests.set(request.requestId, {
      requestId: request.requestId,
      sessionId: request.sessionId,
      toolName: request.toolName,
      input: request.input ?? {},
      sessionCtx,
      hostContext,
      review,
      approval,
    });

    const enrichedPayload = attachProtectionFields({
      ...request,
      agentId: sessionCtx.agentId || request.agentId || 'unknown',
      agentName: sessionCtx.agentName || request.agentName || sessionCtx.agentId || 'Agent',
      tier: resolveTierFromReview(review),
      risk: review.risk || 'medium',
      zone: resolveZoneFromReview(review, deps.evaluateFileOperation, hostContext),
      decisionSource: review.stage || 'auto-review',
      guardianReason: review.reason || '',
      canonicalDigest: review.canonicalDigest || '',
      summary: review.summary || '',
      paths: normalizeArray(review.paths),
    }, protectionContext);

    try {
      forwardToRenderer(enrichedPayload);
      return { forwarded: true, kind: 'permission', payload: enrichedPayload };
    } catch (err) {
      pendingRequests.delete(request.requestId);
      if (approval && approvalLedger && typeof approvalLedger.deny === 'function') {
        await approvalLedger.deny(approval.id).catch(() => {});
      }
      resolvePending(request.requestId, {
        behavior: 'deny',
        message: 'Failed to deliver permission request to the Maestro window.',
      });
      return { decided: 'deny', reason: 'send-failed', error: err };
    }
  }

  /**
   * Handle `permission:respond(requestId, decision)` from renderer IPC:
   * reconciles one-time ledger tickets, optionally saves execpolicy rules,
   * records audit entries, and settles `resolvePending`.
   */
  async function handlePermissionRespond(requestId, decision = {}) {
    const entry = pendingRequests.get(requestId);
    if (!entry) return false;
    if (entry.passthrough) {
      pendingRequests.delete(requestId);
      return resolvePending(requestId,decision);
    }
    if (entry.dedupeKey) {
      const allow = decision?.behavior === 'allow';
      return finishRiskPrompt(entry,allow ? {behavior:'allow'} : {behavior:'deny',message:'用户拒绝了本次操作'},
        allow && decision.scope === 'session');
    }
    pendingRequests.delete(requestId);

    const isAllow = decision && decision.behavior === 'allow';
    if (!isAllow) {
      if (entry?.approval && approvalLedger && typeof approvalLedger.deny === 'function') {
        await approvalLedger.deny(entry.approval.id).catch(() => {});
      }
      await recordAudit({
        requestId,
        toolName: entry?.toolName || null,
        subject: entry?.hostContext?.subject || null,
        stage: 'user',
        decision: 'deny',
        risk: entry?.review?.risk || 'medium',
        reason: decision?.message || 'Denied by user',
        ...buildAuditProtectionMeta(entry?.hostContext),
      });
      return resolvePending(requestId, {
        behavior: 'deny',
        message: decision?.message || 'Denied by user.',
      });
    }

    // Consume one-time ledger ticket created at evaluateForApproval time when available.
    if (entry?.approval && approvalLedger && typeof approvalLedger.approve === 'function') {
      try {
        await approvalLedger.approve(entry.approval.id);
        if (typeof reviewGateway?.evaluate === 'function') {
          const consumed = await reviewGateway.evaluate(
            { toolName: entry.toolName, input: entry.input },
            {
              ...entry.hostContext,
              approvalRequestId: entry.approval.id,
              approvalScopeNonce: entry.approval.scopeNonce,
            },
          );
          if (consumed.decision !== 'allow') {
            await recordAudit({
              requestId,
              toolName: entry.toolName,
              subject: entry.hostContext?.subject,
              stage: 'ledger',
              decision: 'deny',
              risk: 'high',
              reason: consumed.reason || 'Approval ledger grant consumption rejected.',
              ...buildAuditProtectionMeta(entry?.hostContext),
            });
            return resolvePending(requestId, {
              behavior: 'deny',
              message: consumed.reason || 'Approval grant could not be verified.',
            });
          }
        }
      } catch (err) {
        return resolvePending(requestId, {
          behavior: 'deny',
          message: `Approval grant failed: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    let addedRule = null;
    if (decision.addRule === true && (decision.scope || 'persistent') === 'persistent') {
      const ruleInput = buildExecRuleInput(decision, entry);
      if (ruleInput && execPolicy && typeof execPolicy.addExecPolicyRule === 'function') {
        try {
          addedRule = await execPolicy.addExecPolicyRule(ruleInput);
        } catch (err) {
          await recordAudit({
            requestId,
            toolName: entry?.toolName || null,
            stage: 'user',
            decision: 'allow',
            ruleSaveError: err instanceof Error ? err.message : String(err),
            reason: 'Allowed request, but persistent rule could not be saved',
            ...buildAuditProtectionMeta(entry?.hostContext),
          });
        }
      } else if (typeof deps.onSaveCustomRule === 'function' && decision.rulePattern) {
        addedRule = await deps.onSaveCustomRule({
          requestId,
          toolName: entry?.toolName,
          rulePattern: decision.rulePattern,
          scope: decision.scope || 'persistent',
        });
      }
    }

    await recordAudit({
      requestId,
      toolName: entry?.toolName || null,
      subject: entry?.hostContext?.subject || null,
      stage: 'user',
      decision: 'allow',
      risk: entry?.review?.risk || 'low',
      ...(addedRule ? { addedRuleId: addedRule.id } : {}),
      reason: addedRule
        ? `User allowed once and saved execpolicy rule ${addedRule.id}`
        : 'User approved single request',
      ...buildAuditProtectionMeta(entry?.hostContext),
    });

    return resolvePending(requestId, { behavior: 'allow' });
  }

  function cleanupSession(sessionId) {
    for (const [reqId, entry] of pendingRequests) {
      if (entry.sessionId === sessionId) {
        if (entry.dedupeKey) {
          finishRiskPrompt(entry,{behavior:'deny',message:'本轮操作已结束'},false);
          continue;
        }
        pendingRequests.delete(reqId);
        if (entry.approval && approvalLedger && typeof approvalLedger.deny === 'function') {
          void approvalLedger.deny(entry.approval.id).catch(() => {});
        }
      }
    }
  }

  return {
    handleRelayRequest,
    handlePermissionRespond,
    cleanupSession,
    authorizeHostAction, listSessionRules, removeSessionRule, clearSessionRules,
    getPendingCount: () => pendingRequests.size,
  };
}

module.exports = {
  DEFAULT_PERMISSION_REQUEST_CHANNEL,
  buildExecRuleInput,
  createSecurityRelayBridge,
};
