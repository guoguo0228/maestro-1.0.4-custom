'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const policyMod = require('../../policy');
const { createReviewGateway } = require('../../guardian/review-gateway');
const { createExecPolicyAdapter } = require('../../guardian/execpolicy-adapter');
const { createGatewayGuardianInvoker } = require('../guardian-invoker');
const { createFsGuard, PolicyBlockedError } = require('../fs-guard-wrapper');
const { createSecurityRelayBridge } = require('../security-relay-bridge');
const { createSecurityIpcHandlers, SECURITY_IPC_CHANNELS } = require('../security-ipc-handlers');
const { generateReleaseManifest } = require('../packaging-draft/generate_release_manifest');

async function withTempDir(fn) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'maestro-adapter-xmod-'));
  try {
    return await fn(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

test('cross-module relay bridge integrates Modules A, B, and C end-to-end (allow, deny, ask + ledger + addRule)', async () => {
  await withTempDir(async (tmpRoot) => {
    const dataDir = path.join(tmpRoot, 'data');
    const workDir = path.join(tmpRoot, 'work');
    const softDir = path.join(tmpRoot, 'soft-assets');
    await fsp.mkdir(dataDir, { recursive: true });
    await fsp.mkdir(workDir, { recursive: true });
    await fsp.mkdir(softDir, { recursive: true });

    const policyConfig = policyMod.saveSecurityPolicy(dataDir, {
      workDirs: [workDir],
      softProtectedDirs: [softDir],
    });
    const auditPath = path.join(dataDir, 'security-audit.jsonl');
    const auditLog = policyMod.createAuditLog(auditPath);
    const approvalLedger = policyMod.createApprovalLedger({ dataDir, auditLog });
    const execPolicy = createExecPolicyAdapter({
      dataDir,
      defaultRulesPath: null,
      codexPath: null,
    });

    const gatewayInvoker = createGatewayGuardianInvoker({
      getDetectedAgents: () => [{ id: 'claude-code', available: true, noToolsArgs: ['--tools', ''] }],
      invokeAgent: async () => JSON.stringify({
        risk: 'medium',
        userAuthorization: 'medium',
        decision: 'ask',
        reason: 'Cross-module Guardian recommends interactive check',
      }),
    });

    const gateway = createReviewGateway({
      dataDir,
      invoker: gatewayInvoker,
      execPolicy,
      approvalLedger,
      appendAuditEntry: (entry) => auditLog.appendAuditEntry(entry),
      timeoutMs: 3000,
    });

    const sentToRenderer = [];
    const settled = new Map();
    const bridge = createSecurityRelayBridge({
      dataDir,
      reviewGateway: gateway,
      approvalLedger,
      execPolicy,
      auditLog,
      evaluateFileOperation: policyMod.evaluateFileOperation,
      policyConfig,
      resolvePending: (id, dec) => {
        settled.set(id, dec);
        return true;
      },
      getMainWindow: () => ({
        isDestroyed: () => false,
        webContents: {
          isDestroyed: () => false,
          send: (ch, payload) => sentToRenderer.push({ ch, payload }),
        },
      }),
      lookupSessionContext: () => ({
        cwd: workDir,
        agentId: 'claude-code',
        agentName: 'Claude Code',
        commandSandboxed: true,
      }),
    });

    // 1. Work-zone regular write auto-allows at boundary stage without renderer prompt
    const okRes = await bridge.handleRelayRequest({
      requestId: 'req-work-write',
      sessionId: 'sess-1',
      toolName: 'fs:writeFile',
      input: { path: path.join(workDir, 'out.txt'), content: 'hello' },
    });
    assert.equal(okRes.decided, 'allow');
    assert.equal(okRes.stage, 'boundary');
    assert.equal(sentToRenderer.length, 0);

    // 2. Hard-redline read (.env) auto-denies without prompting UI
    const badRes = await bridge.handleRelayRequest({
      requestId: 'req-env-deny',
      sessionId: 'sess-1',
      toolName: 'fs:readFile',
      input: { path: path.join(workDir, '.env') },
    });
    assert.equal(badRes.decided, 'deny');
    assert.equal(settled.get('req-env-deny').behavior, 'deny');
    assert.equal(sentToRenderer.length, 0);

    // 3. Guardian recursion attempt from Guardian subprocess fails immediately
    const recRes = await bridge.handleRelayRequest({
      requestId: 'req-rec',
      sessionId: 'sess-rec',
      isGuardianSubprocess: true,
      toolName: 'fs:writeFile',
      input: { path: path.join(workDir, 'evil.txt'), content: 'x' },
    });
    assert.equal(recRes.decided, 'deny');
    assert.equal(recRes.reason, 'recursion-blocked');

    // 4. Shell command requiring ask triggers real Guardian + approvalLedger + renderer prompt + addRule
    const shellToolName = process.platform === 'win32' ? 'powershell' : 'bash';
    const askRes = await bridge.handleRelayRequest({
      requestId: 'req-cmd-ask',
      sessionId: 'sess-1',
      toolName: shellToolName,
      input: { command: 'git status' },
    });
    assert.equal(askRes.forwarded, true);
    assert.equal(sentToRenderer.length, 1);
    const uiPayload = sentToRenderer[0].payload;
    assert.equal(uiPayload.agentId, 'claude-code');
    assert.equal(uiPayload.decisionSource, 'guardian');
    assert.equal(uiPayload.tier, 'WRITE');
    assert.equal(uiPayload.zone, 'work_zone');
    assert.equal(uiPayload.approvalScopeNonce, undefined); // Never leaked to renderer

    // Approve + save persistent rule `git status`
    await bridge.handlePermissionRespond('req-cmd-ask', {
      behavior: 'allow',
      addRule: true,
      rulePattern: ['git', 'status'],
      scope: 'persistent',
    });
    assert.equal(settled.get('req-cmd-ask').behavior, 'allow');

    // 5. Re-running `git status` now auto-allows at `execpolicy` stage without waking Guardian or UI
    const repeatRes = await bridge.handleRelayRequest({
      requestId: 'req-cmd-repeat',
      sessionId: 'sess-1',
      toolName: shellToolName,
      input: { command: 'git status' },
    });
    assert.equal(repeatRes.decided, 'allow');
    assert.equal(repeatRes.stage, 'execpolicy');

    const auditEntries = await auditLog.readAuditEntries();
    assert.ok(auditEntries.length >= 4);
  });
});

test('createFsGuard escalates soft-protected write through real Module B gateway & consumes one-time ledger grant', async () => {
  await withTempDir(async (tmpRoot) => {
    const dataDir = path.join(tmpRoot, 'data');
    const workDir = path.join(tmpRoot, 'work');
    const softDir = path.join(tmpRoot, 'soft');
    await fsp.mkdir(dataDir, { recursive: true });
    await fsp.mkdir(workDir, { recursive: true });
    await fsp.mkdir(softDir, { recursive: true });

    const policyConfig = policyMod.saveSecurityPolicy(dataDir, {
      workDirs: [workDir],
      softProtectedDirs: [softDir],
    });
    const auditLog = policyMod.createAuditLog(path.join(dataDir, 'audit.jsonl'));
    const approvalLedger = policyMod.createApprovalLedger({ dataDir, auditLog });
    const gateway = createReviewGateway({
      dataDir,
      approvalLedger,
      appendAuditEntry: (entry) => auditLog.appendAuditEntry(entry),
      invoker: async () => JSON.stringify({
        risk: 'medium',
        userAuthorization: 'medium',
        decision: 'ask',
        reason: 'Confirm soft-protected write',
      }),
    });

    const guard = createFsGuard({
      dataDir,
      policyConfig,
      evaluateFileOperation: policyMod.evaluateFileOperation,
      reviewGateway: gateway,
      approvalLedger,
      auditLog,
      defaultCwd: workDir,
      approvalHandler: async (ev) => ev.zone === 'soft_protected' && Boolean(ev.approval?.id),
    });

    const target = path.join(softDir, 'patch.txt');
    const writeH = guard.wrapHandler('fs:writeFile', async (_e, resolvedPath, content) => {
      await fsp.writeFile(resolvedPath, content, 'utf8');
      return { success: true };
    });

    const res = await writeH({}, target, 'safe-patch');
    assert.equal(res.success, true);
    assert.equal(await fsp.readFile(target, 'utf8'), 'safe-patch');
  });
});

test('createSecurityIpcHandlers serves all 9 security:* channels against Modules A & B', async () => {
  await withTempDir(async (tmpRoot) => {
    const dataDir = path.join(tmpRoot, 'data');
    await fsp.mkdir(dataDir, { recursive: true });
    policyMod.saveSecurityPolicy(dataDir, { workDirs: [tmpRoot] });

    const auditLog = policyMod.createAuditLog(path.join(dataDir, 'security-audit.jsonl'));
    const approvalLedger = policyMod.createApprovalLedger({ dataDir, auditLog });
    const execPolicy = createExecPolicyAdapter({
      dataDir,
      defaultRulesPath: null,
      codexPath: null,
    });

    const registered = new Map();
    const ipc = createSecurityIpcHandlers({
      dataDir,
      loadSecurityPolicy: policyMod.loadSecurityPolicy,
      saveSecurityPolicy: policyMod.saveSecurityPolicy,
      auditLog,
      approvalLedger,
      execPolicy,
      codexSandboxProbe: { check: async () => ({ status: 'ready', source: 'live', detail: 'ok', checkedAt: 123 }) },
    });
    ipc.register({ handle: (ch, fn) => registered.set(ch, fn) });

    assert.equal(SECURITY_IPC_CHANNELS.length, 11);
    for (const ch of SECURITY_IPC_CHANNELS) {
      assert.equal(typeof registered.get(ch), 'function', `Missing handler ${ch}`);
    }

    const updated = await registered.get('security:savePolicy')({}, {
      guardianTimeoutMs: 12000,
      customHardRedlines: ['D:\\Restricted'],
    });
    assert.equal(updated.guardianTimeoutMs, 12000);
    assert.ok(updated.hardRedlineDirs.some((d) => d.includes('Restricted')));

    const rule = await registered.get('security:addRule')({}, {
      rulePattern: 'npm test',
      decision: 'allow',
    });
    assert.match(rule.id, /^[a-f0-9]{64}$/);

    const rules = await registered.get('security:listRules')({});
    assert.equal(rules.length, 1);

    const status = await registered.get('security:getStatus')({});
    assert.equal(status.sandbox.status, 'ready');
    assert.equal(status.ruleCount, 1);
    assert.ok(status.auditCount >= 2);

    const logsPage = await registered.get('security:getAuditLog')({}, { page: 1, pageSize: 5 });
    assert.ok(logsPage.items.length >= 2);

    const rmRes = await registered.get('security:removeRule')({}, rule.id);
    assert.equal(rmRes.removed, true);

    const clr = await registered.get('security:clearAuditLog')({});
    assert.equal(clr.cleared, true);
    const logsAfter = await registered.get('security:getAuditLog')({});
    assert.equal(logsAfter.total, 0);
  });
});

test('packaging-draft generates externalResources manifest and all PS1 drafts parse cleanly', async () => {
  await withTempDir(async (tmpRoot) => {
    const releaseDir = path.join(tmpRoot, 'release');
    await fsp.mkdir(path.join(releaseDir, 'resources', 'solidworks-mcp'), { recursive: true });
    await fsp.mkdir(path.join(releaseDir, 'resources', 'prompts', 'core'), { recursive: true });
    await fsp.writeFile(path.join(releaseDir, 'app.asar'), 'asar-stub');
    await fsp.writeFile(path.join(releaseDir, 'resources', 'solidworks-mcp', 'server.py'), 'print("ok")');
    await fsp.writeFile(path.join(releaseDir, 'resources', 'prompts', 'core', '_file-access-rules.md'), '# rules');
    await fsp.writeFile(path.join(releaseDir, 'resources', 'maestro-cli.js'), '// cli');

    const { manifest } = generateReleaseManifest({
      releaseDir,
      requireAppAsar: true,
      requireSolidworksMcp: true,
      requireExternalResources: true,
    });
    assert.equal(manifest.schemaVersion, 2);
    assert.equal(manifest.resources.solidworksMcp.fileCount, 1);
    assert.equal(manifest.resources.externalResources.fileCount, 2);
    assert.deepEqual(
      manifest.resources.externalResources.files.map((f) => f.path).sort(),
      ['maestro-cli.js', 'prompts/core/_file-access-rules.md'],
    );
  });

  if (process.platform === 'win32') {
    const draftDir = path.resolve(__dirname, '../packaging-draft');
    const psScript = `
      $errors = $null
      $tokens = $null
      foreach ($name in @('Install-MaestroCustom.ps1','Verify-MaestroCustom.ps1','Rollback-MaestroCustom.ps1')) {
        $p = Join-Path '${draftDir.replace(/'/g, "''")}' $name
        [void][System.Management.Automation.Language.Parser]::ParseFile($p, [ref]$tokens, [ref]$errors)
        if ($errors.Count -gt 0) {
          Write-Error "$name parse error: $($errors[0].Message)"
          exit 1
        }
      }
      Write-Output 'PS1_PARSE_OK'
    `;
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', psScript], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    assert.ok(r.stdout.includes('PS1_PARSE_OK'));
  }
});

test('createFsGuard fs:compressFolder pins resolvedUniqueZipPath and descendantsGuarded through real Module B gateway', async () => {
  await withTempDir(async (tmpRoot) => {
    const dataDir = path.join(tmpRoot, 'data');
    const workDir = path.join(tmpRoot, 'work');
    const bundleDir = path.join(workDir, 'bundle');
    await fsp.mkdir(dataDir, { recursive: true });
    await fsp.mkdir(bundleDir, { recursive: true });
    await fsp.writeFile(path.join(bundleDir, 'main.txt'), 'hello', 'utf8');
    // Existing archive forces resolveUniqueZipPath -> bundle-1.zip
    await fsp.writeFile(path.join(workDir, 'bundle.zip'), 'occupied', 'utf8');

    let runtimePolicy = policyMod.saveSecurityPolicy(dataDir, {
      workDirs: [workDir],
      autoReviewEnabled: true,
    });
    const auditLog = policyMod.createAuditLog(path.join(dataDir, 'audit.jsonl'));
    const approvalLedger = policyMod.createApprovalLedger({ dataDir, auditLog });
    const gateway = createReviewGateway({
      dataDir,
      approvalLedger,
      appendAuditEntry: (entry) => auditLog.appendAuditEntry(entry),
      invoker: async () => JSON.stringify({
        risk: 'low',
        userAuthorization: 'medium',
        decision: 'allow',
        reason: 'Archive within work_zone approved',
      }),
    });

    let approvalCount = 0;
    const guard = createFsGuard({
      dataDir,
      getPolicyConfig: () => runtimePolicy,
      evaluateFileOperation: policyMod.evaluateFileOperation,
      reviewGateway: gateway,
      approvalLedger,
      auditLog,
      defaultCwd: workDir,
      approvalHandler: async (ev) => {
        approvalCount += 1;
        return Boolean(ev.approval?.id);
      },
    });

    let archivedDest = null;
    const compressH = guard.wrapHandler('fs:compressFolder', async (_e, safeDir, opts) => {
      archivedDest = opts?.resolvedDestPath;
      return { success: true, safeDir, destPath: archivedDest };
    });

    const res = await compressH({}, bundleDir, {});
    assert.equal(res.success, true);
    assert.equal(archivedDest, path.join(workDir, 'bundle-1.zip'));
    assert.equal(approvalCount, 0);

    // Adding a sensitive .env inside bundleDir must be blocked before archiving
    await fsp.writeFile(path.join(bundleDir, '.env'), 'SECRET=leak', 'utf8');
    await assert.rejects(
      () => compressH({}, bundleDir, {}),
      (err) => err instanceof PolicyBlockedError,
    );
  });
});
