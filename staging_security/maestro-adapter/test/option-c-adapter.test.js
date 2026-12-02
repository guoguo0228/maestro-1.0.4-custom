'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const policyMod = require('../../policy');
const { createAuditLog } = require('../../policy/audit-log');
const { createSecurityRelayBridge } = require('../security-relay-bridge');
const {
  SECURITY_IPC_CHANNELS,
  createSecurityIpcHandlers,
} = require('../security-ipc-handlers');

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-option-c-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

function createMockDom() {
  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'div').toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.listeners = new Map();
      this.dataset = {};
      this.className = '';
      this.id = '';
      this.type = '';
      this.value = '';
      this.disabled = false;
      this._textContent = '';
    }

    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.body || cur === doc.head || cur === doc.documentElement) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map((c) => c.textContent).join('');
    }

    set textContent(val) {
      this._textContent = val == null ? '' : String(val);
      if (this._textContent === '') {
        for (const child of this.children) child.parentNode = null;
        this.children = [];
      }
    }

    appendChild(child) {
      if (!child) return child;
      child.parentNode = this;
      this.children.push(child);
      if (this.tagName === 'SELECT' && child.tagName === 'OPTION' && !this.value) {
        this.value = child.value;
      }
      return child;
    }

    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }

    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    }

    getAttribute(name) {
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    addEventListener(event, handler) {
      if (!this.listeners.has(event)) this.listeners.set(event, []);
      this.listeners.get(event).push(handler);
    }

    click() {
      const list = this.listeners.get('click') || [];
      for (const fn of list) fn({ type: 'click', target: this });
    }

    focus() {}

    findAll(pred, out = []) {
      if (pred(this)) out.push(this);
      for (const child of this.children) {
        if (child instanceof MockElement) child.findAll(pred, out);
      }
      return out;
    }

    findOne(pred) {
      return this.findAll(pred)[0] || null;
    }
  }

  const doc = {
    documentElement: new MockElement('html'),
    head: new MockElement('head'),
    body: new MockElement('body'),
    activeElement: null,
    createElement: (tag) => new MockElement(tag),
    getElementById: (id) => doc.head.findOne((n) => n.id === id) || doc.body.findOne((n) => n.id === id),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  doc.activeElement = doc.body;
  return doc;
}

test('security-relay-bridge defaults omitted boundary booleans to false and isolates provider_sandbox', async () => {
  await withTempDir(async (dataDir) => {
    const auditLog = createAuditLog(path.join(dataDir, 'security-audit.jsonl'));
    let capturedHostContext = null;
    const sentPayloads = [];
    const resolvedDecisions = [];
    const sessionContexts = new Map([
      ['sess-a', { agentId: 'codex', cwd: 'D:\\work' }],
      ['sess-ps', {
        agentId: 'codex',
        cwd: 'D:\\work',
        protectionLevel: 'provider_sandbox',
        filesystemBoundary: true,
        toolBoundaryEnforced: true,
        descendantsGuarded: true,
        networkBoundaryEnforced: true,
        coverageScope: { channels: ['maestro_permission_relay', 'maestro_guardian_review'] },
      }],
    ]);

    const bridge = createSecurityRelayBridge({
      dataDir,
      auditLog,
      lookupSessionContext: (sessionId) => sessionContexts.get(sessionId) || {},
      reviewGateway: {
        evaluateForApproval: async (_req, hostContext) => {
          capturedHostContext = hostContext;
          return {
            review: {
              decision: 'ask',
              stage: 'guardian',
              risk: 'high',
              tier: 'WRITE',
              zone: 'work_zone',
              reason: 'Needs confirmation under provider_sandbox',
              summary: 'Write file · WRITE',
              paths: ['D:\\work\\notes.md'],
            },
            approval: null,
          };
        },
      },
      getMainWindow: () => ({ isDestroyed: () => false, webContents: { send: (_ch, payload) => sentPayloads.push(payload) } }),
      resolvePending: (requestId, res) => resolvedDecisions.push({ requestId, res }),
    });

    // Part A: hostContext without explicit booleans defaults all 3 to false.
    await bridge.handleRelayRequest(
      { requestId: 'req-default-false', sessionId: 'sess-a', toolName: 'fs:writeFile', input: { path: 'D:\\work\\a.txt' } },
    );
    assert.equal(capturedHostContext.toolBoundaryEnforced, false);
    assert.equal(capturedHostContext.descendantsGuarded, false);
    assert.equal(capturedHostContext.networkBoundaryEnforced, false);

    // Part B: provider_sandbox forces filesystemBoundary=false & boundary booleans=false even if caller tries true.
    await bridge.handleRelayRequest(
      { requestId: 'req-ps-1', sessionId: 'sess-ps', toolName: 'fs:writeFile', input: { path: 'D:\\work\\notes.md' } },
    );

    assert.equal(capturedHostContext.protectionLevel, 'provider_sandbox');
    assert.equal(capturedHostContext.filesystemBoundary, false);
    assert.equal(capturedHostContext.toolBoundaryEnforced, false);
    assert.equal(capturedHostContext.descendantsGuarded, false);
    assert.equal(capturedHostContext.networkBoundaryEnforced, false);
    assert.equal(capturedHostContext.providerAgentId, 'codex');
    assert.equal(capturedHostContext.coverageScope.unverifiedLocalChildAndMcpBypassPossible, true);

    assert.equal(sentPayloads.length, 2);
    const psPayload = sentPayloads[1];
    assert.equal(psPayload.protectionLevel, 'provider_sandbox');
    assert.equal(psPayload.filesystemBoundary, false);
    assert.equal(psPayload.providerAgentId, 'codex');
    assert.equal(psPayload.coverageScope.unverifiedLocalChildAndMcpBypassPossible, true);

    await bridge.handlePermissionRespond('req-ps-1', { behavior: 'allow' });
    assert.equal(resolvedDecisions.length, 1);
    assert.equal(resolvedDecisions[0].res.behavior, 'allow');

    const entries = await auditLog.readAuditEntries();
    const userEntry = entries.find((e) => e.requestId === 'req-ps-1');
    assert.ok(userEntry, 'Expected persisted audit entry for req-ps-1');
    assert.equal(userEntry.protectionLevel, 'provider_sandbox');
    assert.equal(userEntry.filesystemBoundary, false);
    assert.equal(userEntry.providerAgentId, 'codex');
    assert.equal(userEntry.coverageScope.unverifiedLocalChildAndMcpBypassPossible, true);
  });
});

test('security-ipc-handlers validates single-vendor Option C consent & works with runtime-style default deps', async () => {
  await withTempDir(async (dataDir) => {
    const auditLog = createAuditLog(path.join(dataDir, 'security-audit.jsonl'));
    // Intentionally omit loadSecurityPolicy & setProviderSandboxConsent to verify runtime.js compatibility.
    const ipc = createSecurityIpcHandlers({ dataDir, auditLog });
    const h = ipc.handlers;

    assert.equal(SECURITY_IPC_CHANNELS.length, 11);
    assert.ok(SECURITY_IPC_CHANNELS.includes('security:getProviderSandboxState'));
    assert.ok(SECURITY_IPC_CHANNELS.includes('security:setProviderSandboxConsent'));

    const initialState = await h['security:getProviderSandboxState']({});
    assert.equal(initialState.noticeVersion, '2026-c-v1');
    assert.deepEqual(initialState.acceptance, {
      'claude-code': { accepted: false, acceptedModes: [] },
      codex: { accepted: true, acceptedModes: ['standard', 'readonly'] },
      'deepseek-harness': { accepted: true, acceptedModes: ['standard', 'readonly'] },
      antigravity: { accepted: false, acceptedModes: [] },
    });
    assert.deepEqual(initialState.maxAllowedModes, {
      'claude-code': [],
      codex: ['standard', 'readonly'],
      'deepseek-harness': ['standard', 'readonly'],
      antigravity: [],
    });
    for (const agentId of policyMod.PROVIDER_SANDBOX_AGENTS) {
      assert.equal(initialState.consents[agentId].enabled, false);
    }

    // Valid single-vendor consent updates only codex.
    const enableRes = await h['security:setProviderSandboxConsent']({}, {
      agentId: 'codex',
      enabled: true,
      allowedModes: ['standard', 'readonly'],
      acknowledgedNoticeVersion: '2026-c-v1',
      acknowledgedAt: '2026-11-30T08:30:00.000Z',
    });
    assert.equal(enableRes.agentId, 'codex');
    assert.equal(enableRes.consent.enabled, true);
    assert.deepEqual(enableRes.consent.allowedModes, ['standard', 'readonly']);
    assert.equal(enableRes.state.consents['claude-code'].enabled, false);
    assert.equal(enableRes.state.consents['deepseek-harness'].enabled, false);
    assert.equal(enableRes.state.consents.antigravity.enabled, false);

    // deepseek-harness can also be toggled individually without touching other vendors.
    const dshEnableRes = await h['security:setProviderSandboxConsent']({}, {
      agentId: 'deepseek-harness',
      enabled: true,
      allowedModes: ['standard', 'readonly'],
      acknowledgedNoticeVersion: '2026-c-v1',
      acknowledgedAt: '2026-11-30T08:31:00.000Z',
    });
    assert.equal(dshEnableRes.agentId, 'deepseek-harness');
    assert.equal(dshEnableRes.consent.enabled, true);
    assert.deepEqual(dshEnableRes.consent.allowedModes, ['standard', 'readonly']);
    assert.equal(dshEnableRes.state.consents.codex.enabled, true);
    assert.equal(dshEnableRes.state.consents['claude-code'].enabled, false);
    assert.equal(dshEnableRes.state.consents.antigravity.enabled, false);

    // Locked vendors (claude-code & antigravity) remain blocked at IPC (with or without explicit allowedModes).
    for (const lockedAgent of ['claude-code', 'antigravity']) {
      await assert.rejects(
        () => h['security:setProviderSandboxConsent']({}, {
          agentId: lockedAgent,
          enabled: true,
          allowedModes: ['standard'],
          acknowledgedNoticeVersion: '2026-c-v1',
          acknowledgedAt: '2026-11-30T08:30:00.000Z',
        }),
        /Unsupported mode "standard"/,
      );
      await assert.rejects(
        () => h['security:setProviderSandboxConsent']({}, {
          agentId: lockedAgent,
          enabled: true,
          acknowledgedNoticeVersion: '2026-c-v1',
          acknowledgedAt: '2026-11-30T08:30:00.000Z',
        }),
        /Unsupported mode "standard"/,
      );
    }

    // Reject invalid inputs (fail-closed).
    await assert.rejects(
      () => h['security:savePolicy']({}, { providerSandboxConsents: { codex: { enabled: true } } }),
      /setProviderSandboxConsent/,
    );
    await assert.rejects(
      () => h['security:setProviderSandboxConsent']({}, {
        agentIds: ['codex', 'claude-code'],
        agentId: 'codex',
        enabled: true,
        acknowledgedNoticeVersion: '2026-c-v1',
        acknowledgedAt: '2026-11-30T08:30:00.000Z',
      }),
      /Batch consent/,
    );
    await assert.rejects(
      () => h['security:setProviderSandboxConsent']({}, {
        agentId: 'unknown-vendor',
        enabled: true,
        acknowledgedNoticeVersion: '2026-c-v1',
        acknowledgedAt: '2026-11-30T08:30:00.000Z',
      }),
      /Unknown provider-sandbox agent/,
    );
    await assert.rejects(
      () => h['security:setProviderSandboxConsent']({}, {
        agentId: 'codex',
        enabled: true,
        allowedModes: ['full'],
        acknowledgedNoticeVersion: '2026-c-v1',
        acknowledgedAt: '2026-11-30T08:30:00.000Z',
      }),
      /full mode is forbidden/,
    );
    await assert.rejects(
      () => h['security:setProviderSandboxConsent']({}, {
        agentId: 'antigravity',
        enabled: true,
        allowedModes: ['readonly'],
        acknowledgedNoticeVersion: '2026-c-v1',
        acknowledgedAt: '2026-11-30T08:30:00.000Z',
      }),
      /antigravity does not allow readonly/,
    );
    await assert.rejects(
      () => h['security:setProviderSandboxConsent']({}, {
        agentId: 'codex',
        enabled: true,
        allowedModes: ['standard'],
        acknowledgedNoticeVersion: 'wrong-ver',
        acknowledgedAt: '2026-11-30T08:30:00.000Z',
      }),
      /acknowledgedNoticeVersion/,
    );
    await assert.rejects(
      () => h['security:setProviderSandboxConsent']({}, {
        agentId: 'codex',
        enabled: true,
        allowedModes: ['standard'],
        acknowledgedNoticeVersion: '2026-c-v1',
        acknowledgedAt: 'not-iso',
      }),
      /ISO-8601/,
    );

    // Revocation clears enabled & allowedModes cleanly.
    const revokeRes = await h['security:setProviderSandboxConsent']({}, {
      agentId: 'codex',
      enabled: false,
    });
    assert.equal(revokeRes.consent.enabled, false);
    assert.deepEqual(revokeRes.consent.allowedModes, []);

    // Audit log query preserves & filters instance-attribution fields (including explicit nulls).
    await auditLog.appendAuditEntry({
      source: 'local-managed-launch',
      toolName: 'process:spawn',
      stage: 'launch',
      decision: 'allow',
      maestroSessionId: 'm-sess-audit-1',
      agentSessionId: null,
      effectiveModelId: null,
      reason: 'Fresh session launch',
    });
    await auditLog.appendAuditEntry({
      source: 'local-managed-launch',
      toolName: 'process:spawn',
      stage: 'launch',
      decision: 'allow',
      maestroSessionId: 'm-sess-audit-2',
      agentSessionId: 'codex-thread-99',
      effectiveModelId: 'gpt-5-codex',
      reason: 'Resume session launch',
    });
    const byMaestro = await h['security:getAuditLog']({}, { maestroSessionId: 'm-sess-audit-1' });
    assert.equal(byMaestro.total, 1);
    assert.equal(byMaestro.items[0].maestroSessionId, 'm-sess-audit-1');
    assert.equal(Object.hasOwn(byMaestro.items[0], 'agentSessionId'), true);
    assert.equal(byMaestro.items[0].agentSessionId, null);
    assert.equal(Object.hasOwn(byMaestro.items[0], 'effectiveModelId'), true);
    assert.equal(byMaestro.items[0].effectiveModelId, null);

    const byModelText = await h['security:getAuditLog']({}, { query: 'gpt-5-codex' });
    assert.equal(byModelText.total, 1);
    assert.equal(byModelText.items[0].agentSessionId, 'codex-thread-99');
  });
});

test('security-review-ui.mjs exposes 3-item simplified settings, collapsed advanced section, and 3-button high-risk dialog without Option C walls or dev paths', async () => {
  const uiPath = path.join(__dirname, '..', 'security-review-ui.mjs');
  const uiSrc = fs.readFileSync(uiPath, 'utf8');
  assert.equal(uiSrc.includes('maestro_104_custom'), false);
  assert.equal(uiSrc.includes('maestro-1.0.4-custom'), false);
  assert.equal(uiSrc.includes('DEFAULT_PROVIDER_ACCEPTANCE'), false);
  assert.equal(uiSrc.includes('尚未完成实机验收'), false);

  const uiUrl = pathToFileURL(uiPath).href;
  const uiMod = await import(uiUrl);
  const doc = createMockDom();
  const layers = [];
  const savedPolicies = [];
  const winMock = {
    __maestroLayerStack: {
      registerLayer: (cfg) => {
        layers.push(cfg);
        return `layer-${layers.length}`;
      },
      unregisterLayer: () => {},
    },
    dispatchEvent: () => {},
  };

  const controller = uiMod.createSecurityReviewUi({
    document: doc,
    window: winMock,
    securityApi: {
      getPolicy: async () => ({
        defaultPermissionMode: 'standard',
        workZones: [],
        highRiskConfirmEnabled: true,
      }),
      savePolicy: async (patch) => {
        savedPolicies.push(patch);
        return patch;
      },
      listRules: async () => [],
      getAuditLog: async () => ({
        total: 1,
        items: [{
          ts: '2026-11-30T08:30:00.000Z',
          agentId: 'codex',
          toolName: 'fs:writeFile',
          decision: 'allow',
          reason: 'Work zone write allowed',
        }],
      }),
    },
  });

  // 1) Simplified 3-item Settings Panel + collapsed advanced details
  const mount = doc.createElement('div');
  const panelCtrl = controller.attachSecuritySettingsPanel(mount);
  await panelCtrl.refreshData();

  const text = mount.textContent;
  assert.match(text, /默认访问模式/);
  assert.match(text, /自动审核工作区范围/);
  assert.match(text, /当前会话与群聊目录已自动纳入，无需手动添加/);
  assert.match(text, /高危操作确认/);
  assert.match(text, /高级（规则与记录/);
  assert.doesNotMatch(text, /供应商沙箱模式（方案 C）/);
  assert.doesNotMatch(text, /尚未完成实机验收/);
  assert.doesNotMatch(text, /软保护目录/);
  assert.doesNotMatch(text, /自定义硬红线目录/);
  assert.doesNotMatch(text, /filesystemBoundary/);

  const settingsSections = mount.findAll((n) => n.getAttribute('data-msr-setting') !== null);
  assert.deepEqual(
    settingsSections.map((n) => n.getAttribute('data-msr-setting')),
    ['default-permission-mode', 'work-zones', 'high-risk-confirm'],
  );
  const adv = mount.findOne((n) => n.getAttribute('data-msr-advanced') === 'true');
  assert.ok(adv);
  assert.equal(adv.getAttribute('open'), null);

  mount.findOne((n) => n.getAttribute('data-msr-default-mode') === 'full').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(savedPolicies.at(-1).defaultPermissionMode, 'full');
  assert.equal(winMock.__maestroDefaultPermissionMode, 'full');

  mount.findOne((n) => n.getAttribute('data-msr-action') === 'toggle-high-risk').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(savedPolicies.at(-1).highRiskConfirmEnabled, false);

  // 2) Pre-launch confirm modal is non-blocking and opens no modal
  assert.equal(await controller.showProviderSandboxConfirmModal({ agentId: 'codex', workDir: 'D:\\P' }), true);
  assert.equal(doc.body.findOne((n) => n.getAttribute('data-msr-provider-confirm-modal') === 'true'), null);

  // 3) Minimal 3-button high-risk confirmation dialog without Option C clutter
  const permReplies = [];
  controller.showPermissionModal({
    requestId: 'ui-perm-1',
    toolName: 'bash',
    agentId: 'codex',
    guardianReason: 'Dangerous recursive deletion outside work zone',
    paths: ['C:\\Windows\\System32'],
    input: { command: 'rm -rf C:\\Windows\\System32' },
    protectionLevel: 'provider_sandbox',
    filesystemBoundary: false,
  }, (reqId, res) => permReplies.push({ reqId, res }));

  const dialogText = doc.body.textContent;
  assert.match(dialogText, /高危操作确认/);
  assert.match(dialogText, /Dangerous recursive deletion outside work zone/);
  assert.doesNotMatch(dialogText, /provider_sandbox/);
  assert.doesNotMatch(dialogText, /filesystemBoundary/);
  assert.equal(doc.body.findOne((n) => n.getAttribute('data-msr-coverage-warning') === 'true'), null);

  assert.ok(doc.body.findOne((n) => n.getAttribute('data-msr-action') === 'deny'));
  assert.ok(doc.body.findOne((n) => n.getAttribute('data-msr-action') === 'allow-once'));
  const allowSessionBtn = doc.body.findOne((n) => n.getAttribute('data-msr-action') === 'allow-session');
  assert.ok(allowSessionBtn);
  allowSessionBtn.click();

  assert.equal(permReplies.length, 1);
  assert.deepEqual(permReplies[0], {
    reqId: 'ui-perm-1',
    res: {
      behavior: 'allow',
      addRule: true,
      rulePattern: 'C:\\Windows\\System32',
      scope: 'session',
    },
  });
});

test('work/dist/main/preload.js exposes Option C security methods without dropping F2 anchors', () => {
  const preloadPath = path.join(__dirname, '..', '..', '..', 'work', 'dist', 'main', 'preload.js');
  const src = fs.readFileSync(preloadPath, 'utf8');
  assert.match(src, /getProviderSandboxState:\s*\(\)\s*=>\s*import_electron\d+\.ipcRenderer\.invoke\(["']security:getProviderSandboxState["']\)/);
  assert.match(src, /setProviderSandboxConsent:\s*\(payload\)\s*=>\s*import_electron\d+\.ipcRenderer\.invoke\(["']security:setProviderSandboxConsent["'],\s*payload\)/);
  assert.match(src, /contextBridge\.exposeInMainWorld\(["']maestro["']/);
  assert.match(src, /security:\s*createSecurityApi\(\)/);
  assert.match(src, /engineering:\s*process\.platform\s*===\s*["']win32["']\s*\?/);
  assert.match(src, /groupChat:\s*createGroupChatApi\(\)/);
});

test('security-relay-bridge keeps unknown/missing providerAgentId unattributed (null) and rejects token/session mismatch', async () => {
  await withTempDir(async (dataDir) => {
    const auditLog = createAuditLog(path.join(dataDir, 'security-audit.jsonl'));
    const capturedContexts = [];
    const sentPayloads = [];
    const resolvedDecisions = [];
    const sessions = new Map([
      ['sess-unknown', {
        agentId: 'third-party-unknown',
        cwd: 'D:\\work',
        protectionLevel: 'provider_sandbox',
        filesystemBoundary: true,
        toolBoundaryEnforced: true,
        descendantsGuarded: true,
        networkBoundaryEnforced: true,
      }],
      ['sess-missing', {
        cwd: 'D:\\work',
        protectionLevel: 'provider_sandbox',
      }],
    ]);

    const bridge = createSecurityRelayBridge({
      dataDir,
      auditLog,
      lookupSessionContext: (sessionId) => sessions.get(sessionId) || {},
      reviewGateway: {
        evaluateForApproval: async (_req, hostContext) => {
          capturedContexts.push(hostContext);
          return {
            review: {
              decision: 'ask',
              stage: 'guardian',
              risk: 'high',
              tier: 'WRITE',
              zone: 'work_zone',
              reason: 'Unattributed vendor confirmation',
              summary: 'Write · WRITE',
              paths: ['D:\\work\\out.txt'],
            },
            approval: null,
          };
        },
      },
      getMainWindow: () => ({ isDestroyed: () => false, webContents: { send: (_ch, payload) => sentPayloads.push(payload) } }),
      resolvePending: (requestId, res) => resolvedDecisions.push({ requestId, res }),
    });

    await bridge.handleRelayRequest({
      requestId: 'req-unk-1',
      sessionId: 'sess-unknown',
      toolName: 'fs:writeFile',
      input: { path: 'D:\\work\\out.txt' },
    });
    await bridge.handleRelayRequest({
      requestId: 'req-mis-1',
      sessionId: 'sess-missing',
      toolName: 'fs:writeFile',
      input: { path: 'D:\\work\\out2.txt' },
    });

    assert.equal(capturedContexts.length, 2);
    for (const ctx of capturedContexts) {
      assert.equal(ctx.protectionLevel, 'provider_sandbox');
      assert.equal(ctx.providerAgentId, null);
      assert.notEqual(ctx.providerAgentId, 'claude-code');
      assert.equal(ctx.filesystemBoundary, false);
      assert.equal(ctx.toolBoundaryEnforced, false);
      assert.equal(ctx.descendantsGuarded, false);
      assert.equal(ctx.networkBoundaryEnforced, false);
      assert.equal(ctx.coverageScope.unverifiedLocalChildAndMcpBypassPossible, true);
    }
    for (const payload of sentPayloads) {
      assert.equal(payload.providerAgentId, null);
      assert.equal(payload.filesystemBoundary, false);
      assert.equal(payload.coverageScope.unverifiedLocalChildAndMcpBypassPossible, true);
    }

    await bridge.handlePermissionRespond('req-unk-1', { behavior: 'deny', message: 'test deny' });
    await bridge.handlePermissionRespond('req-mis-1', { behavior: 'allow' });

    // Token-bound vs session mismatch fails closed without reaching reviewGateway.
    const mismatchRes = await bridge.handleRelayRequest({
      requestId: 'req-mismatch',
      sessionId: 'sess-unknown',
      toolName: 'fs:readFile',
      protectionLevel: 'host_isolated',
      protectionContext: { protectionLevel: 'host_isolated', filesystemBoundary: true },
    });
    assert.equal(mismatchRes.decided, 'deny');
    assert.equal(mismatchRes.reason, 'protection-context-mismatch');
    assert.equal(capturedContexts.length, 2);

    const entries = await auditLog.readAuditEntries();
    const unkAudit = entries.find((e) => e.requestId === 'req-unk-1');
    const misAudit = entries.find((e) => e.requestId === 'req-mis-1');
    assert.ok(unkAudit && misAudit, 'Expected audit entries to persist for unattributed vendors');
    for (const entry of [unkAudit, misAudit]) {
      assert.equal(entry.protectionLevel, 'provider_sandbox');
      assert.equal(entry.filesystemBoundary, false);
      assert.equal(entry.providerAgentId, undefined);
      assert.notEqual(entry.providerAgentId, 'claude-code');
      assert.equal(entry.coverageScope.unverifiedLocalChildAndMcpBypassPossible, true);
    }
  });
});

test('permission-relay/integration.js binds protectionContext to per-spawn token for real provider-launch-plan.js and fails closed on tampering', async (t) => {
  await withTempDir(async (tmpRoot) => {
    const relayIntegration = require('../../../work/dist/main/permission-relay/integration');
    const relayServerMod = require('../../../work/dist/main/permission-relay/PermissionRelayServer');
    const relayRegistry = require('../../../work/dist/main/permission-relay/registry');
    const { buildProviderLaunchPlan } = require('../../../work/dist/main/security/guardian/provider-launch-plan');
    const { evaluateProviderSandboxLaunch } = require('../../../work/dist/main/security/local-managed-launch');
    const { getAgentDefinition } = require('../../../work/dist/main/agents/definitions');
    const hostArgs = require('../../../work/dist/main/utils/agent-args');

    t.after(() => {
      relayServerMod.permissionRelayServer.stop();
    });

    const root = fs.realpathSync(tmpRoot);
    const cwd = path.join(root, 'project');
    const dataDir = path.join(root, 'user-data');
    fs.mkdirSync(cwd);
    fs.mkdirSync(dataDir, { recursive: true });

    const agentId = 'claude-code';
    const consent = {
      enabled: true,
      acknowledgedAt: '2026-11-30T06:00:00Z',
      allowedModes: ['standard'],
      acknowledgedNoticeVersion: policyMod.PROVIDER_SANDBOX_NOTICE_VERSION,
    };
    const confirmation = {
      confirmed: true,
      agentId,
      mode: 'standard',
      workDir: cwd,
      contextKind: 'desktop',
    };
    const blockedProd = evaluateProviderSandboxLaunch(
      { agentId, mode: 'standard', workDir: cwd, entryPoint: 'desktop', reconfirmation: confirmation },
      { providerSandboxConsents: { [agentId]: consent } },
    );
    assert.equal(blockedProd.blocked, true);
    assert.equal(blockedProd.code, 'PROVIDER_SANDBOX_NOT_ACCEPTED');

    // Isolate the relay/plan contract. Production Claude authorization remains closed.
    const fields = policyMod.buildProtectionAuditFields({
      protectionLevel: 'provider_sandbox',
      providerAgentId: agentId,
      coverageScope: { channels: ['permission-relay'] },
    });
    const authorization = { ...fields, protectionContext: fields, blocked: false };

    // 1) Invalid protectionContext payloads reject before creating relay binding.
    await assert.rejects(
      () => relayIntegration.preparePermissionRelayArgs({
        sessionId: 'sess-bad-1',
        tabId: 'tab-1',
        userDataDir: dataDir,
        execPath: process.execPath,
        protectionContext: { ...authorization.protectionContext, filesystemBoundary: true },
      }),
      /filesystemBoundary: true/,
    );
    await assert.rejects(
      () => relayIntegration.preparePermissionRelayArgs({
        sessionId: 'sess-bad-2',
        tabId: 'tab-1',
        userDataDir: dataDir,
        execPath: process.execPath,
        protectionContext: null,
      }),
      /plain object/,
    );

    // 2) Legacy path without protectionContext returns plain args array (not bound) & fails provider_sandbox plan check.
    const legacySessionId = 'sess-legacy-path';
    const legacyArgs = await relayIntegration.preparePermissionRelayArgs({
      sessionId: legacySessionId,
      tabId: 'tab-legacy',
      userDataDir: dataDir,
      execPath: process.execPath,
    });
    assert.equal(Array.isArray(legacyArgs), true);
    assert.equal(legacyArgs.length, 4);
    const legacyCfg = JSON.parse(fs.readFileSync(legacyArgs[3], 'utf8'));
    const legacyToken = legacyCfg.mcpServers.maestro_permissions.env.MAESTRO_RELAY_TOKEN;
    assert.equal(relayRegistry.lookupBinding(legacyToken).protectionContext, undefined);

    const legacyRejectSpoof = relayIntegration.verifyAndAttachRelayProtection({
      requestId: 'req-leg-spoof',
      token: legacyToken,
      sessionId: legacySessionId,
      tabId: 'tab-legacy',
      protectionLevel: 'provider_sandbox',
    });
    assert.equal(legacyRejectSpoof.ok, false);

    const legacyPassUnbound = relayIntegration.verifyAndAttachRelayProtection({
      requestId: 'req-leg-ok',
      token: legacyToken,
      sessionId: legacySessionId,
      tabId: 'tab-legacy',
    });
    assert.equal(legacyPassUnbound.ok, true);
    assert.equal(legacyPassUnbound.protectionBound, false);
    assert.equal(legacyPassUnbound.request.protectionContext, undefined);
    relayIntegration.cleanupSessionRelay(legacySessionId);

    // 3) Option C flow passes real buildProviderLaunchPlan and binds token <-> protectionContext.
    const sessionId = 'sess-opt-c-bound';
    const tabId = 'tab-opt-c';
    const options = {
      agent: getAgentDefinition(agentId),
      permissionMode: 'standard',
      cwd,
      dataDir,
      policyConfig: { workDirs: [cwd] },
      entryPoint: 'desktop',
      claudeResolvedMode: 'api',
      relayContext: { sessionId, tabId, userDataDir: dataDir, execPath: process.execPath },
    };

    const blockedPlan = await buildProviderLaunchPlan(
      options,
      {
        ...hostArgs,
        guards: authorization.protectionContext,
        preparePermissionRelayArgs: (ctx) => {
          const { protectionContext: _dropped, ...withoutCtx } = ctx;
          return relayIntegration.preparePermissionRelayArgs(withoutCtx);
        },
      },
      authorization,
    );
    assert.equal(blockedPlan.blocked, true);

    const plan = await buildProviderLaunchPlan(
      options,
      {
        ...hostArgs,
        guards: authorization.protectionContext,
        preparePermissionRelayArgs: relayIntegration.preparePermissionRelayArgs,
      },
      authorization,
    );
    assert.equal(plan.blocked, false);
    assert.equal(plan.relayEnabled, true);
    assert.equal(plan.protectionLevel, 'provider_sandbox');
    assert.equal(plan.filesystemBoundary, false);
    const mcpPath = plan.args[plan.args.length - 1];
    const mcpCfg = JSON.parse(fs.readFileSync(mcpPath, 'utf8'));
    const token = mcpCfg.mcpServers.maestro_permissions.env.MAESTRO_RELAY_TOKEN;

    // Valid token binds canonical protectionContext onto request.
    const bound = relayIntegration.verifyAndAttachRelayProtection({
      requestId: 'req-c-ok',
      token,
      sessionId,
      tabId,
    });
    assert.equal(bound.ok, true);
    assert.equal(bound.protectionBound, true);
    assert.deepEqual(bound.request.protectionContext, authorization.protectionContext);
    assert.equal(bound.request.filesystemBoundary, false);

    // Missing token, mismatched session/tab, or relaxed filesystemBoundary fail closed.
    assert.equal(relayIntegration.verifyAndAttachRelayProtection({ requestId: 'r1', sessionId, tabId }).ok, false);
    assert.equal(relayIntegration.verifyAndAttachRelayProtection({ requestId: 'r2', token: 'wrong', sessionId, tabId }).ok, false);
    assert.equal(relayIntegration.verifyAndAttachRelayProtection({ requestId: 'r3', token, sessionId: 'other', tabId }).ok, false);
    assert.equal(relayIntegration.verifyAndAttachRelayProtection({
      requestId: 'r4',
      token,
      sessionId,
      tabId,
      filesystemBoundary: true,
    }).ok, false);
    assert.equal(relayIntegration.verifyAndAttachRelayProtection({
      requestId: 'r5',
      token,
      sessionId,
      tabId,
      protectionLevel: 'host_isolated',
    }).ok, false);

    // Tampered registry binding is rejected cleanly by initPermissionRelay callback as well.
    const regBinding = relayRegistry.lookupBinding(token);
    regBinding.protectionContext.filesystemBoundary = true;
    const sentResponses = [];
    const fakeSocket = { destroyed: false, write: (line) => sentResponses.push(JSON.parse(line.trim())) };
    relayIntegration.initPermissionRelay(() => null, null);
    await relayServerMod.permissionRelayServer.handlePermissionRequest(fakeSocket, {
      type: 'permission-request',
      requestId: 'bridge-tamper-1',
      token,
      toolName: 'fs:writeFile',
      input: { path: path.join(cwd, 'a.txt') },
    });
    assert.equal(sentResponses.length, 1);
    assert.equal(sentResponses[0].decision.behavior, 'deny');

    relayIntegration.cleanupSessionRelay(sessionId);
  });
});

test('security-review-ui.mjs initSecurityReviewUi does not register blocking pre-launch confirmer and hydrates defaultPermissionMode', async () => {
  const uiUrl = pathToFileURL(path.join(__dirname, '..', 'security-review-ui.mjs')).href;
  const uiMod = await import(uiUrl);
  const doc = createMockDom();
  const controller = uiMod.createSecurityReviewUi({ document: doc, window: {} });
  controller.start();

  assert.equal(await controller.requestProviderSandboxReconfirmation({
    agentId: 'claude-code',
    mode: 'standard',
    workDir: '/fixtures/project',
    contextKind: 'desktop',
    maestroSessionId: 'm-sess-1',
    agentSessionId: null,
    effectiveModelId: null,
    noticeVersion: '2026-c-v1',
  }), null);
  assert.equal(doc.body.findOne((n) => n.getAttribute('data-msr-provider-confirm-modal') === 'true'), null);
  controller.stop();

  const registeredConfirmerCalls = [];
  const dispatchedEvents = [];
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  try {
    globalThis.document = createMockDom();
    globalThis.window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: (ev) => dispatchedEvents.push(ev),
      maestro: {
        security: {
          getPolicy: async () => ({ defaultPermissionMode: 'full' }),
          registerProviderSandboxConfirmer: (fn) => registeredConfirmerCalls.push(fn),
        },
      },
    };
    uiMod.initSecurityReviewUi();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(registeredConfirmerCalls.length, 0);
    assert.equal(globalThis.window.__maestroDefaultPermissionMode, 'full');
    assert.equal(dispatchedEvents.some((e) => e.type === 'maestro:default-permission-mode-changed' && e.detail?.mode === 'full'), true);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test('work/dist/main/preload.js invokes process.spawn, groupChat.sendToModerator/submitMessage/queueAdd, and crossAgent.send directly without blocking confirmation modals', async () => {
  const Module = require('node:module');
  const preloadPath = require.resolve('../../../work/dist/main/preload.js');
  const exposed = {};
  const invokeCalls = [];
  let nextInvokeImpl = async () => ({ success: true, pid: 4321 });

  const origLoad = Module._load;
  delete require.cache[preloadPath];
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      return {
        contextBridge: {
          exposeInMainWorld: (name, api) => {
            exposed[name] = api;
          },
        },
        ipcRenderer: {
          invoke: async (channel, ...args) => {
            invokeCalls.push({ channel, args });
            return nextInvokeImpl(channel, ...args);
          },
          on: () => {},
          removeListener: () => {},
          send: () => {},
        },
      };
    }
    return origLoad.call(this, request, parent, isMain);
  };

  try {
    require(preloadPath);
    const maestro = exposed.maestro;
    assert.ok(maestro, 'Expected preload to expose window.maestro');
    assert.equal(typeof maestro.security.registerProviderSandboxConfirmer, 'function');
    assert.equal(typeof maestro.engineering, process.platform === 'win32' ? 'object' : 'undefined');
    assert.equal(typeof maestro.groupChat.addParticipantsByAgentIds, 'function');

    let confirmerCalls = 0;
    maestro.security.registerProviderSandboxConfirmer(async () => {
      confirmerCalls += 1;
      return null;
    });

    invokeCalls.length = 0;
    const spawnRes = await maestro.process.spawn({ sessionId: 's-direct', toolType: 'antigravity', cwd: 'D:\\work\\repo', permissionMode: 'standard' });
    assert.deepEqual(spawnRes, { success: true, pid: 4321 });
    assert.equal(invokeCalls.length, 1);
    assert.equal(invokeCalls[0].channel, 'process:spawn');
    assert.equal(confirmerCalls, 0);

    invokeCalls.length = 0;
    await maestro.groupChat.sendToModerator('gc-1', 'hi', [], false, { permissionMode: 'standard' });
    assert.equal(invokeCalls.length, 1);
    assert.equal(invokeCalls[0].channel, 'groupChat:sendToModerator');
    assert.deepEqual(invokeCalls[0].args[4], { permissionMode: 'standard' });

    invokeCalls.length = 0;
    await maestro.groupChat.submitMessage('gc-1', { id: 'm1', text: 'hello', permissionMode: 'standard', readOnlyMode: false }, { permissionMode: 'standard' });
    assert.equal(invokeCalls.length, 1);
    assert.equal(invokeCalls[0].channel, 'groupChat:submitMessage');

    invokeCalls.length = 0;
    await maestro.groupChat.queueAdd('gc-1', { id: 'm2', text: 'queued', permissionMode: 'full', readOnlyMode: false });
    assert.equal(invokeCalls.length, 1);
    assert.equal(invokeCalls[0].channel, 'groupChat:queueAdd');

    invokeCalls.length = 0;
    await maestro.crossAgent.send({ sourceSessionId: 'src-1', targetSessionId: 'tgt-1', userPrompt: 'check', transcript: [] });
    assert.equal(invokeCalls.length, 1);
    assert.equal(invokeCalls[0].channel, 'cross-agent:send');
    assert.equal(confirmerCalls, 0);
  } finally {
    delete require.cache[preloadPath];
    Module._load = origLoad;
  }
});

test('A/B contract fixes: queueResume(roomId, itemId), onAutoRunTriggered 4-arg forwarding, canAllowSession:false, default read-only rules, and non-overwriting default mode sync', async () => {
  const vm = require('node:vm');
  const Module = require('node:module');
  const uiUrl = pathToFileURL(path.join(__dirname, '..', 'security-review-ui.mjs')).href;
  const uiMod = await import(uiUrl);

  // 1) canAllowSession: false hides allow-session button
  {
    const doc = createMockDom();
    const replies = [];
    const ctrl = uiMod.createSecurityReviewUi({ document: doc, window: {} });
    ctrl.showPermissionModal({
      requestId: 'req-no-sess',
      toolName: 'bash',
      agentId: 'codex',
      guardianReason: 'No session grant available',
      input: { command: 'format X:' },
      canAllowSession: false,
    }, (id, payload) => replies.push({ id, payload }));

    assert.ok(doc.body.findOne((n) => n.getAttribute('data-msr-action') === 'deny'));
    const allowOnce = doc.body.findOne((n) => n.getAttribute('data-msr-action') === 'allow-once');
    assert.ok(allowOnce);
    assert.equal(doc.body.findOne((n) => n.getAttribute('data-msr-action') === 'allow-session'), null);
    allowOnce.click();
    assert.deepEqual(replies, [{ id: 'req-no-sess', payload: { behavior: 'allow' } }]);
  }

  // 2) Default read-only rules have no delete button, removed:false shows notice, and refreshData does not broadcast mode change
  {
    const doc = createMockDom();
    const dispatched = [];
    const removedIds = [];
    let currentRules = [
      { id: 'def-1', pattern: 'ls', decision: 'allow', scope: 'default', readOnly: true },
      { id: 'usr-fail', pattern: 'git status', decision: 'allow', scope: 'persistent', readOnly: false },
      { id: 'usr-ok', pattern: 'npm test', decision: 'allow', scope: 'persistent', readOnly: false },
    ];
    const winMock = {
      dispatchEvent: (ev) => dispatched.push(ev),
    };
    const ctrl = uiMod.createSecurityReviewUi({
      document: doc,
      window: winMock,
      securityApi: {
        getPolicy: async () => ({ defaultPermissionMode: 'standard', workZones: [], highRiskConfirmEnabled: true }),
        savePolicy: async (patch) => patch,
        listRules: async () => currentRules,
        removeRule: async (id) => {
          removedIds.push(id);
          if (id === 'usr-fail') return { ok: false, removed: false, id };
          currentRules = currentRules.filter((r) => r.id !== id);
          return { ok: true, removed: true, id };
        },
        getAuditLog: async () => ({ items: [], total: 0 }),
      },
    });
    const host = doc.createElement('div');
    const panelCtrl = ctrl.attachSecuritySettingsPanel(host);
    await panelCtrl.refreshData();

    // Opening / refreshing settings must NOT broadcast default-permission-mode-changed
    assert.equal(dispatched.length, 0);
    assert.equal(winMock.__maestroDefaultPermissionMode, 'standard');
    assert.match(host.textContent, /默认 · 只读/);
    assert.match(host.textContent, /系统只读/);

    const removeButtons = host.findAll((n) => n.getAttribute('data-msr-action') === 'remove-rule');
    // Only 2 user rules get delete buttons; default read-only rule does not.
    assert.equal(removeButtons.length, 2);

    // Clicking delete on usr-fail -> removed:false shows status without deleting
    removeButtons[0].click();
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(removedIds, ['usr-fail']);
    assert.ok(host.findOne((n) => n.getAttribute('data-msr-rule-status') === 'true'));
    assert.equal(host.findAll((n) => n.getAttribute('data-msr-action') === 'remove-rule').length, 2);

    // Clicking delete on usr-ok -> removed:true refreshes list to 1 user rule
    host.findAll((n) => n.getAttribute('data-msr-action') === 'remove-rule')[1].click();
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(removedIds, ['usr-fail', 'usr-ok']);
    assert.equal(host.findAll((n) => n.getAttribute('data-msr-action') === 'remove-rule').length, 1);
    assert.equal(host.findOne((n) => n.getAttribute('data-msr-rule-status') === 'true'), null);

    // Explicitly clicking default mode button in settings DOES broadcast source:'user'
    host.findOne((n) => n.getAttribute('data-msr-default-mode') === 'full').click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].type, 'maestro:default-permission-mode-changed');
    assert.equal(dispatched[0].detail.mode, 'full');
  }

  // 3) preload.js forwards queueResume(roomId, itemId) & 4-arg onAutoRunTriggered
  {
    const preloadPath = require.resolve('../../../work/dist/main/preload.js');
    const exposed = {};
    const invokeCalls = [];
    const ipcListeners = new Map();
    const origLoad = Module._load;
    delete require.cache[preloadPath];
    Module._load = function patchedLoad(request, parent, isMain) {
      if (request === 'electron') {
        return {
          contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } },
          ipcRenderer: {
            invoke: async (channel, ...args) => {
              invokeCalls.push({ channel, args });
              return { ok: true };
            },
            on: (ch, fn) => ipcListeners.set(ch, fn),
            removeListener: (ch, fn) => { if (ipcListeners.get(ch) === fn) ipcListeners.delete(ch); },
            send: () => {},
          },
        };
      }
      return origLoad.call(this, request, parent, isMain);
    };
    try {
      require(preloadPath);
      const gcApi = exposed.maestro.groupChat;
      await gcApi.queueResume('room-1');
      await gcApi.queueResume('room-1', 'item-99');
      assert.deepEqual(invokeCalls, [
        { channel: 'groupChat:queueResume', args: ['room-1'] },
        { channel: 'groupChat:queueResume', args: ['room-1', 'item-99'] },
      ]);

      const received = [];
      const unsub = gcApi.onAutoRunTriggered((chatId, participantName, filename, permissionMode) => {
        received.push({ chatId, participantName, filename, permissionMode });
      });
      const handler = ipcListeners.get('groupChat:autoRunTriggered');
      assert.equal(typeof handler, 'function');
      handler({}, 'room-1', 'Codex', 'plan.md', 'standard');
      handler({}, 'room-2', 'Claude', 'spec.md');
      assert.deepEqual(received, [
        { chatId: 'room-1', participantName: 'Codex', filename: 'plan.md', permissionMode: 'standard' },
        { chatId: 'room-2', participantName: 'Claude', filename: 'spec.md', permissionMode: undefined },
      ]);
      unsub();
      assert.equal(ipcListeners.has('groupChat:autoRunTriggered'), false);
    } finally {
      delete require.cache[preloadPath];
      Module._load = origLoad;
    }
  }

  // 4) index-Bvvul4zH.js & Modal-MwE3lmzN.js: retry uses item.id + protects deliveryUncertain + manual room override
  {
    const assetsDir = path.join(__dirname, '..', '..', '..', 'work', 'dist', 'renderer', 'assets');
    const idxText = fs.readFileSync(path.join(assetsDir, 'index-Bvvul4zH.js'), 'utf8');
    const modalText = fs.readFileSync(path.join(assetsDir, 'Modal-MwE3lmzN.js'), 'utf8');

    // Modal handleResumeGroupChatQueue forwards string itemId and ignores SyntheticEvent
    assert.ok(modalText.includes('window.maestro.groupChat.queueResume(t,typeof e==`string`?e:void 0)'));

    // index failed item banner protects deliveryUncertain and retries via y(item.id) / queueResume(a, item.id)
    assert.ok(idxText.includes('item.deliveryUncertain?`结果未确认，请先核对群聊记录'));
    assert.ok(idxText.includes('!item.deliveryUncertain&&(y||a)'));
    assert.ok(idxText.includes('y?y(item.id):a&&window.maestro?.groupChat?.queueResume?.(a,item.id)'));
    assert.ok(idxText.includes('window.__maestroGcManualRooms?.has(r)'));

    // Execute Modal store setter with mocked window to confirm manual room tracking
    const gcSetStart = modalText.indexOf('setGroupChatPermissionMode:');
    const gcSetEnd = modalText.indexOf(',setGroupChatRightTab:', gcSetStart);
    let gcState = { activeGroupChatId: 'gc-manual-1', groupChatPermissionMode: 'standard', groupChatReadOnlyMode: false };
    const winObj = {};
    const zustandCtx = vm.createContext({
      window: winObj,
      Xo: (updater, cur) => (typeof updater === 'function' ? updater(cur) : updater),
      setState: (fn) => { gcState = { ...gcState, ...fn(gcState) }; },
    });
    const gcActions = vm.runInContext(
      `((e)=>({${modalText.slice(gcSetStart, gcSetEnd)}}))(setState)`,
      zustandCtx,
    );
    gcActions.setGroupChatPermissionMode('readonly');
    assert.equal(gcState.groupChatPermissionMode, 'readonly');
    assert.equal(winObj.__maestroGcManualRooms.has('gc-manual-1'), true);
    assert.equal(winObj.__maestroGcManualRooms.has('gc-other'), false);
  }
});

test('group chat create and edit render the idle switch once and show initial members only on create', () => {
  const vm = require('node:vm');
  const bundlePath = require.resolve('../../../work/dist/renderer/assets/index-Bvvul4zH.js');
  const source = fs.readFileSync(bundlePath, 'utf8');
  const start = source.indexOf('function nN(');
  const end = source.indexOf('function rN(', start);
  assert.ok(start !== -1 && end > start, 'packaged group chat dialog');
  const jsx = (type, props) => ({ type, props });
  const noop = () => {};
  // Shallow-render the packaged component without executing effects or starting agent discovery.
  const render = vm.runInNewContext('(' + source.slice(start, end) + ')', {
    Q: {
      useState: value => [value, noop], useCallback: fn => fn,
      useRef: current => ({ current }), useEffect: noop,
    },
    $: { jsx, jsxs: jsx }, Ya: () => ({}), Us: () => ({ selectedAgent: null, detectedAgents: [] }),
    KM: [], Li: { NEW_GROUP_CHAT: 1, EDIT_GROUP_CHAT: 2 },
    lp: 'Modal', wd: 'Footer', ou: 'Input', gm: 'Switch', na: 'FolderIcon', F2MemberList: 'MemberList',
  });
  function childElements(node) {
    if (!node?.props) return [];
    return [node, ...[node.props.children].flat().flatMap(childElements)];
  }
  for (const mode of ['create', 'edit']) {
    const modal = render({ mode, theme: { colors: {} }, isOpen: true, onClose: noop,
      groupChat: { id: 'room', name: 'Existing', moderatorAgentId: 'codex' } });
    assert.equal(modal.type, 'Modal');
    assert.equal(modal.props.title, mode === 'create' ? '新建群聊' : '编辑群聊');
    const elements = childElements(modal);
    const switches = elements.filter(el => el.type === 'Switch');
    assert.equal(switches.length, 1);
    assert.equal(switches[0].props.ariaLabel, '仅向空闲的智能体派发任务');
    const members = elements.filter(el => el.type === 'MemberList').map(el => el.props.title);
    assert.deepEqual(members, mode === 'create' ? ['初始群聊成员'] : []);
  }
});

test('renderer permission mode exposes 自动审核 (standard) cleanly per capability, preserves anchors, and forwards standard via preload.js', async () => {
  const vm = require('node:vm');
  const Module = require('node:module');
  const assetsDir = path.join(__dirname, '..', '..', '..', 'work', 'dist', 'renderer', 'assets');
  const ssText = fs.readFileSync(path.join(assetsDir, 'sessionStore-BOfv1dld.js'), 'utf8');
  const idxText = fs.readFileSync(path.join(assetsDir, 'index-Bvvul4zH.js'), 'utf8');
  const modalText = fs.readFileSync(path.join(assetsDir, 'Modal-MwE3lmzN.js'), 'utf8');

  // Extract & execute live helper slice from sessionStore-BOfv1dld.js in vm context.
  const sliceStart = ssText.indexOf('var hc={');
  const sliceEnd = ssText.indexOf('function gc(', sliceStart);
  const block1 = ssText.slice(sliceStart, sliceEnd);
  const ycStart = ssText.indexOf('function yc(');
  const ycEnd = ssText.indexOf('function Sc(', ycStart);
  const block2 = ssText.slice(ycStart, ycEnd);
  const labelStart = ssText.indexOf('var jd=new Set');
  const labelEnd = ssText.indexOf('var Ld=new Set', labelStart);
  const block3 = ssText.slice(labelStart, labelEnd);
  const capStart = ssText.indexOf('function km(');
  const capEnd = ssText.indexOf('function Am(', capStart);
  const block4 = ssText.slice(capStart, capEnd);

  const ctx = vm.createContext({
    Set,
    Map,
    J: new Map(),
  });
  vm.runInContext(`${block1}\n${block2}\n${block3}\n${block4}`, ctx);

  // 1) Labels & objective boundary description for 自动审核 (standard).
  assert.equal(ctx.Pd('standard', 'codex'), '自动审核');
  assert.equal(ctx.Pd('standard', 'deepseek-harness'), '自动审核');
  assert.equal(ctx.Pd('standard', 'antigravity'), '自动审核');
  assert.equal(ctx.Pd('readonly', 'codex'), '只读');
  assert.equal(ctx.Pd('readonly', 'claude-code'), '规划模式');
  assert.equal(ctx.Pd('full', 'codex'), '完全访问');
  const stdDesc = ctx.Fd('standard', 'codex');
  assert.match(stdDesc, /自动审核：工作区内常规读写与常用命令自动放行，仅高危操作确认/);
  assert.doesNotMatch(stdDesc, /启动重确认/);
  assert.doesNotMatch(stdDesc, /每个厂商原生工具调用都经 Guardian 逐条审核/);

  // 2) State update bc('standard') sets standard + readOnlyMode:false without yoloMode.
  const stdState = { ...ctx.bc('standard') };
  assert.deepEqual(stdState, { permissionMode: 'standard', readOnlyMode: false });
  assert.equal(Object.hasOwn(stdState, 'yoloMode'), false);

  // 3) Default capability cache before async getCapabilities resolves & legacy tab inference.
  assert.equal(ctx.hc.supportsStandardPermissionMode, false);
  assert.equal(ctx.km('codex', 'supportsStandardPermissionMode'), true);
  assert.equal(ctx.km('codex', 'supportsReadOnlyMode'), true);
  assert.equal(ctx.km('deepseek-harness', 'supportsStandardPermissionMode'), true);
  assert.equal(ctx.km('deepseek-harness', 'supportsReadOnlyMode'), true);
  assert.equal(ctx.km('antigravity', 'supportsStandardPermissionMode'), true);
  assert.equal(ctx.km('antigravity', 'supportsReadOnlyMode'), false);
  assert.equal(ctx.km('third-party-custom', 'supportsStandardPermissionMode'), false);

  assert.equal(ctx.Id({ readOnlyMode: false }, { toolType: 'codex' }), 'standard');
  assert.equal(ctx.Id({ readOnlyMode: false }, { toolType: 'deepseek-harness' }), 'standard');
  assert.equal(ctx.Id({ readOnlyMode: false }, { toolType: 'antigravity' }), 'standard');
  assert.equal(ctx.Id({ readOnlyMode: true }, { toolType: 'codex' }), 'readonly');
  assert.equal(ctx.Id({ permissionMode: 'readonly', readOnlyMode: true }, { toolType: 'antigravity' }), 'standard');
  assert.equal(ctx.Id({ readOnlyMode: false }, { toolType: 'opencode' }), 'full');

  // Session objects carry BOTH id (UUID) and toolType: toolType MUST win over session UUID.
  assert.equal(ctx.Id({ readOnlyMode: false }, { id: 'sess-uuid-codex-1', toolType: 'codex' }), 'standard');
  assert.equal(ctx.Id({ readOnlyMode: false }, { id: 'sess-uuid-dsh-1', toolType: 'deepseek-harness' }), 'standard');
  assert.equal(ctx.Id({ readOnlyMode: false }, { id: 'sess-uuid-anti-1', toolType: 'antigravity' }), 'standard');
  assert.equal(ctx.Id({ permissionMode: 'readonly', readOnlyMode: true }, { id: 'sess-uuid-anti-2', toolType: 'antigravity' }), 'standard');
  assert.equal(ctx.Id({ readOnlyMode: false }, { id: 'sess-uuid-agent', agentId: 'codex' }), 'standard');

  // 4) Three-state cycling (codex/dsh: full -> standard -> readonly -> full; antigravity: full -> standard -> full),
  //    using full session objects with UUID id + toolType.
  for (const agentId of ['codex', 'deepseek-harness']) {
    const sess = { id: `sess-uuid-${agentId}-99`, toolType: agentId };
    let tab = { permissionMode: 'full', readOnlyMode: false };
    tab = { ...ctx.yc(tab, sess) };
    assert.deepEqual(tab, { permissionMode: 'standard', readOnlyMode: false });
    tab = { ...ctx.yc(tab, sess) };
    assert.deepEqual(tab, { permissionMode: 'readonly', readOnlyMode: true });
    tab = { ...ctx.yc(tab, sess) };
    assert.deepEqual(tab, { permissionMode: 'full', readOnlyMode: false });
  }
  {
    const antiSess = { id: 'sess-uuid-antigravity-99', toolType: 'antigravity' };
    let tab = { permissionMode: 'full', readOnlyMode: false };
    tab = { ...ctx.yc(tab, antiSess) };
    assert.deepEqual(tab, { permissionMode: 'standard', readOnlyMode: false });
    tab = { ...ctx.yc(tab, antiSess) };
    assert.deepEqual(tab, { permissionMode: 'full', readOnlyMode: false });
    // Even starting from stale readonly, antigravity never cycles back into readonly.
    assert.deepEqual({ ...ctx.yc({ permissionMode: 'readonly', readOnlyMode: true }, antiSess) }, {
      permissionMode: 'full',
      readOnlyMode: false,
    });
  }

  // 5) index-Bvvul4zH.js & Modal-MwE3lmzN.js wiring, Group Chat 3-state selectors, and F1/F2/Security anchors.
  assert.equal((idxText.match(/initSolidWorksSetup\(\)/g) || []).length, 1);
  assert.equal((idxText.match(/initSecurityReviewUi\(\)/g) || []).length, 1);
  assert.equal((idxText.match(/ref:attachSolidWorksPanel/g) || []).length, 1);
  assert.equal((idxText.match(/function nN\(/g) || []).length, 1);
  assert.equal((idxText.match(/function Iee\(/g) || []).length, 1);
  assert.ok(idxText.includes('dr(G,e)'), 'Toolbar must pass session e into dr(G, e)');
  // Exercise the compact permission sheet as rendered, including capability
  // filtering and click dispatch, independent of how the bundle quotes labels.
  const sheetStart = idxText.indexOf('var Q3={');
  const sheetEnd = idxText.indexOf(',e6=(0,Q.memo)(', sheetStart);
  const rowsStart = idxText.indexOf('function Y3(');
  const rowsEnd = idxText.indexOf('function Z3(', rowsStart);
  assert.ok(sheetStart >= 0 && sheetEnd > sheetStart && rowsStart >= 0 && rowsEnd > rowsStart);
  const vnode = (type, props) => ({ type, props });
  let expanded = null;
  const sheet = vm.runInNewContext(
    idxText.slice(rowsStart, rowsEnd) + idxText.slice(sheetStart, sheetEnd) + '; $3',
    {
      $: { jsx: vnode, jsxs: vnode }, f1: 'sheet', Qo: 'shield', Xi: 'chevron', Np: 'check',
      Ir: mode => mode,
      Q: { memo: fn => fn, useState: () => [expanded, update => { expanded = update(expanded); }] },
    },
  );
  for (const [hasReadOnlyCapability, hasStandardCapability, modes] of [
    [false, false, []], [true, false, ['readonly', 'full']],
    [false, true, ['standard', 'full']], [true, true, ['readonly', 'standard', 'full']],
  ]) {
    expanded = null;
    let selected;
    const renderAccess = () => sheet({
      open: true, agentId: 'codex', theme: { colors: {} }, permissionMode: 'full',
      hasReadOnlyCapability, hasStandardCapability, onPermissionModeChange: mode => { selected = mode; },
    }).props.children.find(row => row?.props?.testId === 'composer-options-access');
    const row = renderAccess();
    if (!modes.length) { assert.equal(row, undefined); continue; }
    const toggle = row.type(row.props).props.children[0];
    assert.equal(toggle.props['data-testid'], 'composer-options-access');
    assert.equal(toggle.props['aria-expanded'], false);
    toggle.props.onClick();
    const opened = renderAccess();
    assert.equal(opened.props.expanded, true);
    assert.deepEqual(Array.from(opened.props.children, item => item.props.label), modes);
    for (const item of opened.props.children) {
      const button = item.type(item.props);
      assert.equal(button.props['aria-pressed'], item.props.label === 'full');
      button.props.onClick();
      assert.equal(selected, item.props.label);
    }
  }
  assert.ok(idxText.includes('"data-testid":`composer-permission-mode-group`'));
  assert.ok(idxText.includes('"data-testid":`prompt-composer-permission-mode`'));
  assert.ok(idxText.includes('"data-testid":`group-chat-permission-mode-group`'));
  assert.ok(idxText.includes('I&&(i||a)&&(0,$.jsx)(`div`,{role:`radiogroup`'));
  assert.equal(idxText.includes('${K===`standard`?`opacity-40'), false);
  assert.ok(idxText.includes('智能体默认使用“自动审核”模式'));
  assert.equal(idxText.includes('attachGroupChatModeratorToggle'), false);
  assert.doesNotMatch(idxText, /_msrHostRef\b/);
  assert.ok(idxText.includes('group-chat-failed-item'));
  assert.ok(idxText.includes('maestro:default-permission-mode-changed'));
  // Group chat store sync & 3-state wiring stay intact.
  assert.ok(idxText.includes('setGroupChatReadOnlyMode'));
  assert.ok(idxText.includes('setGroupChatPermissionMode'));
  assert.ok(modalText.includes('groupChatPermissionMode:`standard`'));
  assert.ok(modalText.includes('permissionMode:c'));
  // All 5 Mt() callsites in Modal-MwE3lmzN.js pass session context.
  assert.equal((modalText.match(/Mt\([^,)]+\)/g) || []).length, 0);
  assert.ok((modalText.match(/Mt\([^,)]+,[^)]+\)/g) || []).length >= 5);

  // Execute live Modal-MwE3lmzN.js store setters for groupChatPermissionMode / groupChatReadOnlyMode sync.
  const gcStoreStart = modalText.indexOf('groupChatPermissionMode:`standard`');
  const gcSetStart = modalText.indexOf('setGroupChatPermissionMode:');
  const gcSetEnd = modalText.indexOf(',setGroupChatRightTab:', gcSetStart);
  assert.ok(gcStoreStart > 0 && gcSetStart > gcStoreStart && gcSetEnd > gcSetStart);
  let gcState = { groupChatPermissionMode: 'standard', groupChatReadOnlyMode: false };
  const zustandCtx = vm.createContext({
    Xo: (updater, cur) => (typeof updater === 'function' ? updater(cur) : updater),
    setState: (fn) => { gcState = { ...gcState, ...fn(gcState) }; },
  });
  const gcActions = vm.runInContext(
    `((e)=>({${modalText.slice(gcSetStart, gcSetEnd)}}))(setState)`,
    zustandCtx,
  );
  gcActions.setGroupChatPermissionMode('readonly');
  assert.deepEqual({ ...gcState }, { groupChatPermissionMode: 'readonly', groupChatReadOnlyMode: true });
  gcActions.setGroupChatPermissionMode('standard');
  assert.deepEqual({ ...gcState }, { groupChatPermissionMode: 'standard', groupChatReadOnlyMode: false });
  gcActions.setGroupChatPermissionMode('full');
  assert.deepEqual({ ...gcState }, { groupChatPermissionMode: 'full', groupChatReadOnlyMode: false });
  gcActions.setGroupChatReadOnlyMode(true);
  assert.deepEqual({ ...gcState }, { groupChatPermissionMode: 'readonly', groupChatReadOnlyMode: true });
  gcActions.setGroupChatReadOnlyMode(false);
  assert.deepEqual({ ...gcState }, { groupChatPermissionMode: 'standard', groupChatReadOnlyMode: false });

  // 6) Selecting standard/readonly/full sends exact permissionMode + readOnlyMode via preload process.spawn and groupChat.submitMessage.
  const preloadPath = require.resolve('../../../work/dist/main/preload.js');
  const exposed = {};
  const spawnPayloads = [];
  const gcSubmitPayloads = [];
  const origLoad = Module._load;
  delete require.cache[preloadPath];
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      return {
        contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } },
        ipcRenderer: {
          invoke: async (channel, ...args) => {
            if (channel === 'process:spawn') spawnPayloads.push(args[0]);
            if (channel === 'groupChat:submitMessage') gcSubmitPayloads.push({ chatId: args[0], item: args[1], launchRequest: args[2] });
            return { success: true, pid: 9001 };
          },
          on: () => {},
          removeListener: () => {},
          send: () => {},
        },
      };
    }
    return origLoad.call(this, request, parent, isMain);
  };
  try {
    require(preloadPath);
    assert.equal(typeof exposed.maestro.groupChat.addParticipantsByAgentIds, 'function');
    const selected = ctx.bc('standard');
    const res = await exposed.maestro.process.spawn({
      sessionId: 'sess-auto-review',
      toolType: 'codex',
      cwd: 'D:\\work\\repo',
      ...selected,
    });
    assert.deepEqual(res, { success: true, pid: 9001 });
    assert.equal(spawnPayloads.length, 1);
    assert.equal(spawnPayloads[0].permissionMode, 'standard');
    assert.equal(spawnPayloads[0].readOnlyMode, false);
    assert.equal(Object.hasOwn(spawnPayloads[0], 'yoloMode'), false);

    for (const mode of ['standard', 'readonly', 'full']) {
      await exposed.maestro.groupChat.submitMessage(
        'gc-chat-1',
        {
          id: `msg-${mode}`,
          timestamp: 123456,
          text: `hello-${mode}`,
          readOnlyMode: mode === 'readonly',
          permissionMode: mode,
        },
        { protectionLevel: 'provider_sandbox' },
      );
    }
    assert.equal(gcSubmitPayloads.length, 3);
    assert.deepEqual(gcSubmitPayloads.map((p) => ({
      permissionMode: p.item.permissionMode,
      readOnlyMode: p.item.readOnlyMode,
      protectionLevel: p.launchRequest?.protectionLevel,
    })), [
      { permissionMode: 'standard', readOnlyMode: false, protectionLevel: 'provider_sandbox' },
      { permissionMode: 'readonly', readOnlyMode: true, protectionLevel: 'provider_sandbox' },
      { permissionMode: 'full', readOnlyMode: false, protectionLevel: 'provider_sandbox' },
    ]);
  } finally {
    delete require.cache[preloadPath];
    Module._load = origLoad;
  }
});

test('groupChat:autoRunTriggered subscribes once in Modal-MwE3lmzN.js, propagates permissionMode (readonly/standard/full) through batch runner to process.spawn, reports completion/errors, and unsubscribes cleanly', async () => {
  const vm = require('node:vm');
  const Module = require('node:module');
  const modalPath = path.join(__dirname, '..', '..', '..', 'work', 'dist', 'renderer', 'assets', 'Modal-MwE3lmzN.js');
  const modalText = fs.readFileSync(modalPath, 'utf8');

  // Verify live Modal-MwE3lmzN.js wiring for onAutoRunTriggered, runOverrides, processTask, and spawnAgentForSession
  assert.ok(modalText.includes('function handleGroupChatAutoRunTriggered('));
  assert.ok(modalText.includes('window.maestro.groupChat.onAutoRunTriggered((e,t,n,r)=>{_autoRunStartRef.current&&void handleGroupChatAutoRunTriggered(_autoRunStartRef.current,e,t,n,r)})'));
  assert.ok(modalText.includes('T.model||T.effort||T.ignoreModelHints||T.permissionMode'));
  assert.ok(modalText.includes('...T.permissionMode&&{permissionMode:T.permissionMode}'));
  assert.ok(modalText.includes('...g?.permissionMode&&{permissionMode:g.permissionMode}'));
  assert.ok(modalText.includes('readOnlyMode:gcAutoReadOnly,permissionMode:gcAutoPerm'));

  // Extract live handler + $g/e_ map + gcAutoPerm slice + preload.js IPC channel
  const handlerStart = modalText.indexOf('function handleGroupChatAutoRunTriggered(');
  const handlerEnd = modalText.indexOf('function j_(', handlerStart);
  assert.ok(handlerStart > 0 && handlerEnd > handlerStart);
  const handlerSrc = modalText.slice(handlerStart, handlerEnd);

  const mapStart = modalText.indexOf('$g=new Map');
  const mapEnd = modalText.indexOf('var n_=', mapStart);
  assert.ok(mapStart > 0 && mapEnd > mapStart);
  const mapSrc = `var ${modalText.slice(mapStart, mapEnd)}`;

  const gcAutoStart = modalText.indexOf('let gcAutoPerm=');
  const gcAutoEnd = modalText.indexOf('.catch(e=>{O({success:!1', gcAutoStart);
  assert.ok(gcAutoStart > 0 && gcAutoEnd > gcAutoStart);
  const gcAutoSpawnSnippet = modalText.slice(gcAutoStart, gcAutoEnd);

  const preloadPath = require.resolve('../../../work/dist/main/preload.js');
  const exposed = {};
  const ipcListeners = new Map();
  const spawnPayloads = [];
  const reportCompletePayloads = [];
  const origLoad = Module._load;
  delete require.cache[preloadPath];
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      return {
        contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } },
        ipcRenderer: {
          invoke: async (channel, ...args) => {
            if (channel === 'process:spawn') spawnPayloads.push(args[0]);
            if (channel === 'groupChat:reportAutoRunComplete') reportCompletePayloads.push({ groupChatId: args[0], participantName: args[1], summary: args[2] });
            return { success: true, pid: 1234 };
          },
          on: (ch, fn) => {
            const set = ipcListeners.get(ch) || new Set();
            set.add(fn);
            ipcListeners.set(ch, set);
          },
          removeListener: (ch, fn) => {
            ipcListeners.get(ch)?.delete(fn);
          },
          send: () => {},
        },
      };
    }
    return origLoad.call(this, request, parent, isMain);
  };

  try {
    require(preloadPath);
    const maestro = exposed.maestro;
    maestro.autorun = {
      listDocs: async () => ({ success: true, files: ['plan.md'] }),
    };

    const sessions = [
      {
        id: 'sess-codex-1',
        name: 'Codex',
        toolType: 'codex',
        cwd: 'D:\\work\\repo',
        autoRunFolderPath: 'D:\\work\\repo\\Auto Run Docs',
        batchRunnerPrompt: 'Run task cleanly',
      },
      {
        id: 'sess-nofolder-2',
        name: 'NoFolder',
        toolType: 'codex',
        cwd: 'D:\\work\\repo',
      },
    ];
    const groupChats = [
      {
        id: 'gc-autorun-1',
        participants: [
          { name: 'Codex', sourceSessionId: 'sess-codex-1' },
          { name: 'NoFolder', sourceSessionId: 'sess-nofolder-2' },
        ],
      },
    ];

    const startBatchCalls = [];
    let simulateEarlyExit = false;
    let simulateThrow = false;

    const ctx = vm.createContext({
      window: { maestro, __maestroDefaultPermissionMode: 'standard' },
      Map,
      Set,
      String,
      Array,
      Promise,
      Error,
      L: () => `id-${Math.random().toString(16).slice(2)}`,
      Em: () => 'Default Auto Run Prompt',
      Om: 'Default Auto Run Prompt',
      X: { getState: () => ({ groupChats }) },
      H: { getState: () => ({ sessions }) },
      un: (args) => args.filter((a) => a !== '--dangerously-bypass-approvals-and-sandbox'),
    });
    vm.runInContext(`${mapSrc}\n${handlerSrc}`, ctx);

    async function runBatchStub(sessionId, config, folderPath) {
      startBatchCalls.push({ sessionId, config, folderPath });
      if (simulateThrow) throw new Error('boom-batch');
      if (simulateEarlyExit) return;

      // Mirror bg -> eh -> spawnAgentForSession permissionMode propagation
      const s = sessions.find((item) => item.id === sessionId);
      const u = { args: ['exec', '--dangerously-bypass-approvals-and-sandbox'] };
      const c = s.cwd;
      const f = 'codex';
      const p = `${sessionId}-batch-1`;
      const t = config.prompt;
      const m = '';
      const x = true;
      const ve = () => 60;
      const R = { getState: () => ({}) };
      const o = config.permissionMode ? { isAutoRun: true, permissionMode: config.permissionMode } : { isAutoRun: true };
      const spawnFn = vm.runInContext(
        `(function(o,s,u,c,f,p,t,m,x,ve,R,O){ ${gcAutoSpawnSnippet} })`,
        ctx,
      );
      spawnFn(o, s, u, c, f, p, t, m, x, ve, R, () => {});

      // Mirror j_ onComplete consuming e_(sessionId) & calling reportAutoRunComplete
      const pending = ctx.e_(sessionId);
      if (pending) {
        await maestro.groupChat.reportAutoRunComplete(pending.groupChatId, pending.participantName, 'Auto Run complete: 1/1 tasks finished.');
      }
    }

    // Subscribe once via exact preload listener pattern used in j_
    const unsub = maestro.groupChat.onAutoRunTriggered((e, t, n, r) => {
      void ctx.handleGroupChatAutoRunTriggered(runBatchStub, e, t, n, r);
    });
    const emitAutoRun = (chatId, participant, filename, mode) => {
      const listeners = [...(ipcListeners.get('groupChat:autoRunTriggered') || [])];
      assert.equal(listeners.length, 1, 'Expected single active autoRunTriggered listener');
      listeners[0]({}, chatId, participant, filename, mode);
    };

    // 1) Verify readonly / standard / full modes trigger once each and reach process.spawn accurately
    for (const mode of ['readonly', 'standard', 'full']) {
      emitAutoRun('gc-autorun-1', 'Codex', 'task-doc.md', mode);
      await new Promise((r) => setTimeout(r, 20));
    }

    assert.equal(startBatchCalls.length, 3);
    assert.deepEqual(
      startBatchCalls.map((c) => ({
        sessionId: c.sessionId,
        docs: Array.from(c.config.documents, (d) => d.filename),
        permissionMode: c.config.permissionMode,
      })),
      [
        { sessionId: 'sess-codex-1', docs: ['task-doc'], permissionMode: 'readonly' },
        { sessionId: 'sess-codex-1', docs: ['task-doc'], permissionMode: 'standard' },
        { sessionId: 'sess-codex-1', docs: ['task-doc'], permissionMode: 'full' },
      ],
    );

    assert.equal(spawnPayloads.length, 3);
    assert.deepEqual(
      spawnPayloads.map((p) => ({
        permissionMode: p.permissionMode,
        readOnlyMode: p.readOnlyMode,
        hasBypassArg: p.args.includes('--dangerously-bypass-approvals-and-sandbox'),
      })),
      [
        { permissionMode: 'readonly', readOnlyMode: true, hasBypassArg: false },
        { permissionMode: 'standard', readOnlyMode: false, hasBypassArg: true },
        { permissionMode: 'full', readOnlyMode: false, hasBypassArg: true },
      ],
    );
    assert.equal(reportCompletePayloads.length, 3);

    // 2) Missing folder, early return, and thrown batch error all report completion so participant never hangs
    emitAutoRun('gc-autorun-1', 'NoFolder', 'plan.md', 'standard');
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(reportCompletePayloads.length, 4);
    assert.match(reportCompletePayloads[3].summary, /no Auto Run folder configured/);

    simulateEarlyExit = true;
    emitAutoRun('gc-autorun-1', 'Codex', undefined, 'standard');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(reportCompletePayloads.length, 5);
    assert.match(reportCompletePayloads[4].summary, /without running tasks/);
    simulateEarlyExit = false;

    simulateThrow = true;
    emitAutoRun('gc-autorun-1', 'Codex', 'task-doc.md', 'standard');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(reportCompletePayloads.length, 6);
    assert.match(reportCompletePayloads[5].summary, /boom-batch/);
    simulateThrow = false;

    // 3) Unmount cleanup removes listener so later triggers do not fire
    unsub();
    assert.equal(ipcListeners.get('groupChat:autoRunTriggered').size, 0);
  } finally {
    delete require.cache[preloadPath];
    Module._load = origLoad;
  }
});

test('groupChat:autoRunTriggered preserves active $g ownership across concurrent group chats and busy/running claims', async () => {
  const vm = require('node:vm');
  const modalPath = path.join(__dirname, '..', '..', '..', 'work', 'dist', 'renderer', 'assets', 'Modal-MwE3lmzN.js');
  const modalText = fs.readFileSync(modalPath, 'utf8');

  const reducerStart = modalText.indexOf('var Vl=');
  const reducerEnd = modalText.indexOf('function ql(', reducerStart);
  assert.ok(reducerStart > 0 && reducerEnd > reducerStart);
  const reducerSrc = modalText.slice(reducerStart, reducerEnd);

  const handlerStart = modalText.indexOf('function handleGroupChatAutoRunTriggered(');
  const handlerEnd = modalText.indexOf('function j_(', handlerStart);
  assert.ok(handlerStart > 0 && handlerEnd > handlerStart);
  const handlerSrc = modalText.slice(handlerStart, handlerEnd);

  const mapStart = modalText.indexOf('$g=new Map');
  const mapEnd = modalText.indexOf('var n_=', mapStart);
  assert.ok(mapStart > 0 && mapEnd > mapStart);
  const mapSrc = `var ${modalText.slice(mapStart, mapEnd)}`;

  const completeSubStart = modalText.indexOf('m=window.maestro.groupChat.onAutoRunBatchComplete');
  const completeSubEnd = modalText.indexOf(';return()=>{', completeSubStart);
  assert.ok(completeSubStart > 0 && completeSubEnd > completeSubStart);
  const completeSubSrc = `var ${modalText.slice(completeSubStart, completeSubEnd)};`;

  const reportCompletePayloads = [];
  const autoRunCompleteListeners = new Set();
  const listDocsQueue = [];
  const batchStarts = [];
  let pendingBatch = null;
  let seq = 0;

  const sessions = [
    {
      id: 'sess-codex-1',
      name: 'Codex',
      toolType: 'codex',
      cwd: 'D:\\work\\repo',
      autoRunFolderPath: 'D:\\work\\repo\\Auto Run Docs',
      batchRunnerPrompt: 'Run task cleanly',
    },
  ];
  const groupChats = [
    { id: 'gc-A', participants: [{ name: 'Codex', sourceSessionId: 'sess-codex-1' }] },
    { id: 'gc-B', participants: [{ name: 'Codex', sourceSessionId: 'sess-codex-1' }] },
    { id: 'gc-alias', participants: [{ name: 'Codex Alias', sourceSessionId: 'sess-codex-1' }] },
  ];
  let batchRunStates = {};

  const ctx = vm.createContext({
    window: {
      __maestroDefaultPermissionMode: 'standard',
      maestro: {
        autorun: {
          listDocs: async () => {
            if (listDocsQueue.length > 0) return listDocsQueue.shift()();
            return { success: true, files: ['plan.md'] };
          },
        },
        groupChat: {
          onAutoRunBatchComplete: (cb) => {
            autoRunCompleteListeners.add(cb);
            return () => autoRunCompleteListeners.delete(cb);
          },
          reportAutoRunComplete: async (groupChatId, participantName, summary) => {
            reportCompletePayloads.push({ groupChatId, participantName, summary });
            // Mirror work/dist/main/ipc/handlers/groupChat.js:585 emitAutoRunBatchComplete replay
            for (const listener of Array.from(autoRunCompleteListeners)) {
              listener(groupChatId, participantName);
            }
            return { success: true };
          },
        },
      },
    },
    G: { warn: () => {}, error: () => {}, info: () => {} },
    Map,
    Set,
    String,
    Array,
    Promise,
    Error,
    L: () => `tok-${++seq}`,
    Em: () => 'Default Auto Run Prompt',
    Om: 'Default Auto Run Prompt',
    X: { getState: () => ({ groupChats }) },
    H: { getState: () => ({ sessions }) },
    Ql: {
      getState: () => ({
        batchRunStates,
        dispatchBatch: (action) => {
          batchRunStates = ctx.Kl(batchRunStates, action);
        },
      }),
    },
  });
  vm.runInContext(`${reducerSrc}\n${mapSrc}\n${handlerSrc}\n${completeSubSrc}`, ctx);
  assert.equal(autoRunCompleteListeners.size, 1);

  async function startBatchRunFn(sessionId, config, folderPath) {
    batchStarts.push({ sessionId, config, folderPath });
    const docs = Array.from(config.documents, (d) => d.filename);
    ctx.Ql.getState().dispatchBatch({
      type: 'START_BATCH',
      sessionId,
      payload: {
        documents: docs,
        lockedDocuments: [...docs],
        totalTasksAcrossAllDocs: 2,
        loopEnabled: false,
        maxLoops: null,
        folderPath,
        worktreeActive: false,
      },
    });
    ctx.Ql.getState().dispatchBatch({ type: 'SET_RUNNING', sessionId });
    await new Promise((resolve) => {
      pendingBatch = { sessionId, resolve };
    });
    const completed = ctx.e_(sessionId);
    assert.ok(completed, 'active group chat should still own $g when its batch completes');
    await ctx.window.maestro.groupChat.reportAutoRunComplete(
      completed.groupChatId,
      completed.participantName,
      'Completed Auto Run',
    );
  }

  // Case 1: Group Chat A owns $g while RUNNING; Group Chat B triggers on same session.id and triggers autoRunBatchComplete(B, 'Codex')
  const runA = ctx.handleGroupChatAutoRunTriggered(startBatchRunFn, 'gc-A', 'Codex', undefined, 'standard');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(batchStarts.length, 1);
  assert.equal(ctx.$g.get('sess-codex-1')?.groupChatId, 'gc-A');
  assert.equal(batchRunStates['sess-codex-1']?.isRunning, true);
  assert.equal(batchRunStates['sess-codex-1']?.processingState, 'RUNNING');
  assert.deepEqual(Array.from(batchRunStates['sess-codex-1']?.documents ?? []), ['plan']);
  assert.deepEqual(Array.from(batchRunStates['sess-codex-1']?.lockedDocuments ?? []), ['plan']);

  // Verify token guard rejects mismatched release calls without deleting gc-A's entry
  assert.equal(ctx.e_('sess-codex-1', { groupChatId: 'gc-B', participantName: 'Codex' }), undefined);
  assert.equal(ctx.$g.get('sess-codex-1')?.groupChatId, 'gc-A');

  const runB = ctx.handleGroupChatAutoRunTriggered(startBatchRunFn, 'gc-B', 'Codex', undefined, 'standard');
  await runB;

  assert.equal(batchStarts.length, 1);
  assert.equal(ctx.$g.get('sess-codex-1')?.groupChatId, 'gc-A');
  assert.equal(reportCompletePayloads.length, 1);
  assert.equal(reportCompletePayloads[0].groupChatId, 'gc-B');
  assert.match(reportCompletePayloads[0].summary, /already running/);
  // Critical timing assertion: after autoRunBatchComplete(gc-B, 'Codex') and BEFORE A completes, A stays RUNNING with documents intact
  assert.equal(batchRunStates['sess-codex-1']?.isRunning, true);
  assert.equal(batchRunStates['sess-codex-1']?.processingState, 'RUNNING');
  assert.deepEqual(Array.from(batchRunStates['sess-codex-1']?.documents ?? []), ['plan']);
  assert.deepEqual(Array.from(batchRunStates['sess-codex-1']?.lockedDocuments ?? []), ['plan']);

  // Complete Group Chat A cleanly via autoRunBatchComplete(gc-A, 'Codex')
  pendingBatch.resolve();
  await runA;
  assert.equal(ctx.$g.size, 0);
  assert.equal(ctx.gcPendingAutoRun.size, 0);
  assert.equal(reportCompletePayloads.length, 2);
  assert.deepEqual(reportCompletePayloads[1], {
    groupChatId: 'gc-A',
    participantName: 'Codex',
    summary: 'Completed Auto Run',
  });
  assert.equal(batchRunStates['sess-codex-1']?.isRunning, false);
  assert.equal(batchRunStates['sess-codex-1']?.processingState, 'IDLE');
  assert.deepEqual(Array.from(batchRunStates['sess-codex-1']?.documents ?? []), []);
  assert.deepEqual(Array.from(batchRunStates['sess-codex-1']?.lockedDocuments ?? []), []);

  // Case 2: Race while both A and B await listDocs concurrently; A claims $g first, B arrives after listDocs
  reportCompletePayloads.length = 0;
  batchStarts.length = 0;
  let releaseListA;
  let releaseListB;
  listDocsQueue.push(
    () => new Promise((resolve) => { releaseListA = () => resolve({ success: true, files: ['a.md'] }); }),
    () => new Promise((resolve) => { releaseListB = () => resolve({ success: true, files: ['b.md'] }); }),
  );

  const raceA = ctx.handleGroupChatAutoRunTriggered(startBatchRunFn, 'gc-A', 'Codex', undefined, 'standard');
  const raceB = ctx.handleGroupChatAutoRunTriggered(startBatchRunFn, 'gc-B', 'Codex', undefined, 'standard');
  await new Promise((r) => setTimeout(r, 10));

  releaseListA();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(ctx.$g.get('sess-codex-1')?.groupChatId, 'gc-A');
  assert.equal(batchStarts.length, 1);

  releaseListB();
  await raceB;
  assert.equal(batchStarts.length, 1);
  assert.equal(ctx.$g.get('sess-codex-1')?.groupChatId, 'gc-A');
  assert.equal(reportCompletePayloads.length, 1);
  assert.equal(reportCompletePayloads[0].groupChatId, 'gc-B');
  assert.match(reportCompletePayloads[0].summary, /already running/);
  assert.equal(batchRunStates['sess-codex-1']?.isRunning, true);
  assert.equal(batchRunStates['sess-codex-1']?.processingState, 'RUNNING');
  assert.deepEqual(Array.from(batchRunStates['sess-codex-1']?.documents ?? []), ['a']);
  assert.deepEqual(Array.from(batchRunStates['sess-codex-1']?.lockedDocuments ?? []), ['a']);

  pendingBatch.resolve();
  await raceA;
  assert.equal(ctx.$g.size, 0);
  assert.equal(ctx.gcPendingAutoRun.size, 0);
  assert.equal(reportCompletePayloads.length, 2);
  assert.equal(reportCompletePayloads[1].groupChatId, 'gc-A');
  assert.equal(batchRunStates['sess-codex-1']?.isRunning, false);
  assert.equal(batchRunStates['sess-codex-1']?.processingState, 'IDLE');

  // Case 3: Desktop manual batchRunState RUNNING (no groupChat owner) blocks B and survives autoRunBatchComplete(gc-B, 'Codex')
  reportCompletePayloads.length = 0;
  batchStarts.length = 0;
  ctx.Ql.getState().dispatchBatch({
    type: 'START_BATCH',
    sessionId: 'sess-codex-1',
    payload: {
      documents: ['desktop'],
      lockedDocuments: ['desktop'],
      totalTasksAcrossAllDocs: 1,
      loopEnabled: false,
      maxLoops: null,
      folderPath: 'D:\\work\\repo\\Auto Run Docs',
      worktreeActive: false,
    },
  });
  ctx.Ql.getState().dispatchBatch({ type: 'SET_RUNNING', sessionId: 'sess-codex-1' });
  await ctx.handleGroupChatAutoRunTriggered(startBatchRunFn, 'gc-B', 'Codex', 'plan.md', 'standard');
  assert.equal(batchStarts.length, 0);
  assert.equal(ctx.$g.size, 0);
  assert.equal(reportCompletePayloads.length, 1);
  assert.equal(reportCompletePayloads[0].groupChatId, 'gc-B');
  assert.match(reportCompletePayloads[0].summary, /already running/);
  assert.equal(batchRunStates['sess-codex-1']?.isRunning, true);
  assert.equal(batchRunStates['sess-codex-1']?.processingState, 'RUNNING');
  assert.deepEqual(Array.from(batchRunStates['sess-codex-1']?.documents ?? []), ['desktop']);
  assert.deepEqual(Array.from(batchRunStates['sess-codex-1']?.lockedDocuments ?? []), ['desktop']);
  ctx.Ql.getState().dispatchBatch({ type: 'COMPLETE_BATCH', sessionId: 'sess-codex-1' });
  assert.equal(batchRunStates['sess-codex-1']?.processingState, 'IDLE');

  // Case 4: Participant alias name != session.name completes properly via gc-alias while B cannot interfere
  reportCompletePayloads.length = 0;
  batchStarts.length = 0;
  const runAlias = ctx.handleGroupChatAutoRunTriggered(startBatchRunFn, 'gc-alias', 'Codex Alias', 'alias.md', 'standard');
  await new Promise((r) => setTimeout(r, 15));
  await ctx.handleGroupChatAutoRunTriggered(startBatchRunFn, 'gc-B', 'Codex', 'plan.md', 'standard');
  assert.equal(batchRunStates['sess-codex-1']?.isRunning, true);
  assert.equal(batchRunStates['sess-codex-1']?.processingState, 'RUNNING');
  assert.deepEqual(Array.from(batchRunStates['sess-codex-1']?.documents ?? []), ['alias']);
  pendingBatch.resolve();
  await runAlias;
  assert.equal(ctx.$g.size, 0);
  assert.equal(ctx.gcPendingAutoRun.size, 0);
  assert.equal(batchRunStates['sess-codex-1']?.isRunning, false);
  assert.equal(batchRunStates['sess-codex-1']?.processingState, 'IDLE');
});

test('security-review-ui.mjs defers style/observer injection at cold start, skips unchanged theme signatures, and lazy-loads audit logs with localized DOM updates', async () => {
  const srcPath = path.join(__dirname, '..', 'security-review-ui.mjs');
  const distPath = path.join(__dirname, '..', '..', '..', 'work', 'dist', 'renderer', 'assets', 'security-review-ui.mjs');
  assert.equal(fs.readFileSync(srcPath).equals(fs.readFileSync(distPath)), true, 'UI mirror bytes must match');

  const settingsSrc = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'work', 'dist', 'renderer', 'assets', 'SettingsModal-CC6gkmfW.js'), 'utf8');
  assert.ok(settingsSrc.includes('function _msrSecTab({theme:e}){let t=(0,X.useRef)(null);return(0,X.useEffect)(()=>{if(t.current)return attachSecuritySettingsPanel(t.current),()=>{t.current&&(t.current.textContent=``)}},[])'));

  const indexSrc = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'work', 'dist', 'renderer', 'assets', 'index-Bvvul4zH.js'), 'utf8');
  assert.ok(indexSrc.includes('[a,o,_msrUiReady,i?.requestId]'));

  const uiUrl = pathToFileURL(srcPath).href;
  const uiMod = await import(uiUrl);

  // 1) Cold-start initSecurityReviewUi does NOT inject <style>, install MutationObserver, or call getComputedStyle
  let observerCount = 0;
  let computedStyleCalls = 0;
  const dispatchedEvents = [];
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  try {
    globalThis.document = createMockDom();
    globalThis.window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: (ev) => dispatchedEvents.push(ev),
      getComputedStyle: () => {
        computedStyleCalls += 1;
        return { getPropertyValue: () => '' };
      },
      MutationObserver: class {
        constructor() { observerCount += 1; }
        observe() {}
        disconnect() {}
      },
      maestro: {
        security: {
          getPolicy: async () => ({ defaultPermissionMode: 'standard' }),
        },
      },
    };
    const ctrl = uiMod.initSecurityReviewUi();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(globalThis.document.getElementById(uiMod.STYLE_ID), null);
    assert.equal(globalThis.document.getElementById(uiMod.THEME_STYLE_ID), null);
    assert.equal(observerCount, 0);
    assert.equal(computedStyleCalls, 0);
    assert.equal(globalThis.window.__maestroDefaultPermissionMode, 'standard');
    assert.equal(dispatchedEvents.some((e) => e.type === 'maestro:default-permission-mode-changed'), true);
    ctrl.stop();
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }

  // 2) Lazy styles + MutationObserver coalescing + theme signature caching
  const doc = createMockDom();
  const themeVars = { '--bg-main': '#ffffff', '--text-main': '#24292f' };
  let themeComputedCalls = 0;
  let observerCb = null;
  let rafQueue = [];
  const winMock = {
    requestAnimationFrame: (cb) => { rafQueue.push(cb); },
    getComputedStyle: () => {
      themeComputedCalls += 1;
      return { getPropertyValue: (k) => themeVars[k] || '' };
    },
    dispatchEvent: () => {},
  };

  let getPolicyCalls = 0;
  let listRulesCalls = 0;
  const auditCalls = [];
  const controller = uiMod.createSecurityReviewUi({
    document: doc,
    window: winMock,
    MutationObserver: class {
      constructor(cb) { observerCb = cb; observerCount += 1; }
      observe() {}
      disconnect() {}
    },
    securityApi: {
      getPolicy: async () => {
        getPolicyCalls += 1;
        return { defaultPermissionMode: 'standard', workZones: [], highRiskConfirmEnabled: true };
      },
      listRules: async () => {
        listRulesCalls += 1;
        return [{ id: 'default-ro', pattern: '*', action: 'deny', scope: 'default', readOnly: true }];
      },
      getAuditLog: async (params) => {
        auditCalls.push(params);
        if (params.page === 2) {
          return {
            total: 15,
            items: [{ ts: '2026-12-01T06:00:02Z', agentId: 'codex', toolName: 'fs:readFile', decision: 'allow', reason: 'Page 2 item' }],
          };
        }
        return {
          total: 15,
          items: [{ ts: '2026-12-01T06:00:01Z', agentId: 'codex', toolName: 'fs:writeFile', decision: 'allow', reason: 'Page 1 item' }],
        };
      },
    },
  });

  // 3) Mounting settings panel loads policy + rules, installs theme observer, and skips getAuditLog while collapsed
  const mount = doc.createElement('div');
  doc.body.appendChild(mount);
  controller.attachSecuritySettingsPanel(mount);
  await new Promise((r) => setTimeout(r, 15));

  assert.ok(doc.getElementById(uiMod.STYLE_ID));
  const themeStyleEl = doc.getElementById(uiMod.THEME_STYLE_ID);
  assert.ok(themeStyleEl);
  assert.ok(observerCb, 'MutationObserver installed lazily on first UI mount');
  assert.equal(getPolicyCalls, 1);
  assert.equal(listRulesCalls, 1);
  assert.equal(auditCalls.length, 0, 'collapsed <details> must not fetch audit logs on mount');

  // Track <style>.textContent writes via spy setter
  let styleWriteCount = 0;
  let currentStyleCss = themeStyleEl.textContent;
  Object.defineProperty(themeStyleEl, 'textContent', {
    get: () => currentStyleCss,
    set: (v) => {
      styleWriteCount += 1;
      currentStyleCss = String(v);
    },
  });

  const beforeComputed = themeComputedCalls;
  // Burst 3 observer notifications without changing CSS var values -> coalesced into 1 check & 0 style writes
  observerCb();
  observerCb();
  observerCb();
  assert.equal(rafQueue.length, 1);
  rafQueue.shift()();
  assert.equal(themeComputedCalls, beforeComputed + 1);
  assert.equal(styleWriteCount, 0, 'identical theme signature must skip CSS rewrite');

  // Changing a theme variable updates CSS once
  themeVars['--bg-main'] = '#1e1e2e';
  observerCb();
  assert.equal(rafQueue.length, 1);
  rafQueue.shift()();
  assert.equal(styleWriteCount, 1, 'changed theme signature updates theme CSS');

  // 4) Expanding <details> loads page 1; paging loads page 2 without rebuilding upper basic settings DOM nodes
  const highRiskSwitchBefore = mount.findOne((n) => n.getAttribute('data-msr-action') === 'toggle-high-risk');
  assert.ok(highRiskSwitchBefore);
  const advDetails = mount.findOne((n) => n.getAttribute('data-msr-advanced') === 'true');
  const summaryEl = advDetails.children.find((c) => c.tagName === 'SUMMARY');
  assert.ok(summaryEl);
  assert.equal(advDetails.getAttribute('open'), null);

  summaryEl.click();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(advDetails.getAttribute('open'), 'true');
  assert.equal(auditCalls.length, 1);
  assert.equal(auditCalls[0].page, 1);
  assert.match(mount.textContent, /Page 1 item/);
  assert.match(mount.textContent, /第 1 \/ 2 页/);

  const nextBtn = mount.findOne((n) => n.tagName === 'BUTTON' && n.textContent === '下一页');
  assert.ok(nextBtn);
  nextBtn.click();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(auditCalls.length, 2);
  assert.equal(auditCalls[1].page, 2);
  assert.match(mount.textContent, /Page 2 item/);
  assert.match(mount.textContent, /第 2 \/ 2 页/);

  const highRiskSwitchAfter = mount.findOne((n) => n.getAttribute('data-msr-action') === 'toggle-high-risk');
  assert.equal(highRiskSwitchAfter, highRiskSwitchBefore, 'upper settings controls must remain intact without full panel rebuild');
});
