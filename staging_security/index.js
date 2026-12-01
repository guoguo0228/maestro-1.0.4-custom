'use strict';

/**
 * Unified Security Facade (`work/dist/main/security/index.js`).
 * Re-exports `runtime.js` alongside submodule namespaces so callers can import
 * either `require('../security')` or `require('../security/runtime')`.
 */

const runtime = require('./runtime');
const { authorizeLocalManagedLaunch } = require('./local-managed-launch');
const policy = require('./policy');
const reviewGatewayMod = require('./guardian/review-gateway');
const execPolicyMod = require('./guardian/execpolicy-adapter');
const guardianReviewerMod = require('./guardian/guardian-reviewer');
const codexSandboxProbeMod = require('./guardian/codex-sandbox-probe');
const agentLaunchAdapterMod = require('./guardian/agent-launch-adapter');
const guardianInvokerMod = require('./maestro-adapter/guardian-invoker');
const fsGuardMod = require('./maestro-adapter/fs-guard-wrapper');
const treeWalkGuardMod = require('./maestro-adapter/tree-walk-guard');
const securityRelayBridgeMod = require('./maestro-adapter/security-relay-bridge');
const securityIpcHandlersMod = require('./maestro-adapter/security-ipc-handlers');

module.exports = {
  ...runtime,
  authorizeLocalManagedLaunch,
  // Plain Node send checks this facade before detection, prompt building or spawn.
  evaluateCliSpawnBoundary(params) {
    const boundary = runtime.evaluateCliSpawnBoundary(params);
    if (boundary.resolvedCwd && !params.isSshEnabled &&
        policy.isPathUnder(boundary.resolvedCwd, params.dataDir || policy.DEFAULT_DATA_DIR)) {
      return { ...boundary, blocked: true, decision: 'deny', requiresConfirmation: false,
        reason: 'Working directory is inside the Maestro user-data hard redline.' };
    }
    const gate = authorizeLocalManagedLaunch({ ...params, mode: params?.permissionMode,
      workDir: boundary.resolvedCwd, entryPoint: 'maestro-cli' });
    if (!gate?.blocked) return boundary;
    return { ...gate, agentId: params.agentId, resolvedCwd: boundary.resolvedCwd, warnings: [],
      reason: boundary.blocked ? gate.reason + ' ' + boundary.reason : gate.reason };
  },
  policy,
  reviewGatewayMod,
  execPolicyMod,
  guardianReviewerMod,
  codexSandboxProbeMod,
  agentLaunchAdapterMod,
  guardianInvokerMod,
  fsGuardMod,
  treeWalkGuardMod,
  securityRelayBridgeMod,
  securityIpcHandlersMod,
};
