'use strict';

/**
 * Unified lazy-initialized Maestro Security Runtime (`work/dist/main/security/runtime.js`).
 *
 * Connects Module A (`./policy`), Module B (`./guardian`), and Module C (`./maestro-adapter`)
 * under a single host singleton while keeping top-level pure helper exports Electron-free so
 * CLI and unit tests can import them without booting Electron main.
 */

const os = require('os');
const path = require('path');

const policyMod = require('./policy');
const { prepareProviderExecution } = require('./guardian/provider-sandbox-executor');
const { createReviewGateway } = require('./guardian/review-gateway');
const { createExecPolicyAdapter } = require('./guardian/execpolicy-adapter');
const { createGuardianReviewer } = require('./guardian/guardian-reviewer');
const {
  locateCodexExecutable,
  createCodexSandboxProbe,
  probeCodexSandbox,
  buildAgentSecurityArgs,
} = require('./guardian/codex-sandbox-probe');
const {
  resolveAgentLaunchPolicy,
  patchAgentDefinitionForSecurity,
  patchAgentCapabilitiesForSecurity,
  stripConflictingSecurityCustomArgs,
} = require('./guardian/agent-launch-adapter');
const {
  isGuardianContext,
  createGatewayGuardianInvoker,
} = require('./maestro-adapter/guardian-invoker');
const { createFsGuard, PolicyBlockedError, CompressionLimitError } = require('./maestro-adapter/fs-guard-wrapper');
const {
  isSensitiveFilename,
  SENSITIVE_FILENAMES,
  SENSITIVE_EXTENSIONS,
} = require('./maestro-adapter/policy-contract');
const {
  walkGuardedFileTree,
  computeGuardedDirectorySize,
  precheckCompressionBudget,
  validateSyncPathGuarded,
} = require('./maestro-adapter/tree-walk-guard');
const { createSecurityRelayBridge } = require('./maestro-adapter/security-relay-bridge');
const { createSecurityIpcHandlers, SECURITY_IPC_CHANNELS } = require('./maestro-adapter/security-ipc-handlers');

const runtimeCache = new Map();

function resolveDefaultDataDir(explicitDataDir) {
  if (typeof explicitDataDir === 'string' && explicitDataDir.trim()) {
    return path.resolve(explicitDataDir.trim());
  }
  try {
    const electron = require('electron');
    if (electron?.app && typeof electron.app.getPath === 'function') {
      const electronUserData = electron.app.getPath('userData');
      if (electronUserData) return path.resolve(electronUserData);
    }
  } catch {
    // Non-Electron runtime (e.g. CLI or unit tests)
  }
  if (process.env.MAESTRO_USER_DATA && process.env.MAESTRO_USER_DATA.trim()) {
    return path.resolve(process.env.MAESTRO_USER_DATA.trim());
  }
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.resolve(path.join(appData, 'Maestro'));
}

function getAgentConfigValues(agentConfigsStore, agentId) {
  if (!agentConfigsStore || !agentId) return {};
  try {
    if (typeof agentConfigsStore.getConfig === 'function') {
      return agentConfigsStore.getConfig(agentId) || {};
    }
    if (typeof agentConfigsStore.get === 'function') {
      const all = agentConfigsStore.get('configs', agentConfigsStore.get(agentId));
      if (all && typeof all === 'object' && all[agentId]) return all[agentId];
      if (all && typeof all === 'object' && !all[agentId]) return all;
    }
  } catch {
    // Ignore optional store lookup issues
  }
  return {};
}

function createElectronApprovalDialogHandler(getMainWindow) {
  return async (promptEval, opSpec = {}) => {
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (!win || (typeof win.isDestroyed === 'function' && win.isDestroyed())) {
      return false;
    }
    try {
      const electron = require('electron');
      const dialog = electron?.dialog;
      if (!dialog || typeof dialog.showMessageBox !== 'function') {
        return false;
      }
      const targetLabel = promptEval?.resolvedTarget || opSpec.targetPath || '(未命名路径)';
      const destLabel = promptEval?.resolvedDest || opSpec.destPath || '';
      const opLabel = opSpec.permanent ? '永久删除（跳过回收站）' : (opSpec.operation || '文件系统操作');
      const detailLines = [
        `操作类型：${opLabel}`,
        `目标路径：${targetLabel}`,
        ...(destLabel ? [`目的路径：${destLabel}`] : []),
        `安全区域：${promptEval?.zone || 'outside'} · 风险分级：${promptEval?.tier || 'UNKNOWN'}`,
        ...(promptEval?.reason ? [`原因：${promptEval.reason}`] : []),
      ];
      const res = await dialog.showMessageBox(win, {
        type: opSpec.permanent || promptEval?.tier === 'DESTRUCTIVE' ? 'warning' : 'question',
        buttons: ['拒绝 / 取消', '确认执行本次操作'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        title: 'Maestro 安全边界确认',
        message: '该文件操作需要明确人工确认',
        detail: detailLines.join('\n'),
      });
      return res?.response === 1;
    } catch {
      return false;
    }
  };
}

function resolveRelayMode(source) {
  if (source?.permissionMode != null) {
    return ['readonly', 'standard', 'full'].includes(source.permissionMode) ? source.permissionMode : 'readonly';
  }
  if (source?.readOnlyMode === true) return 'readonly';
  if (source?.yoloMode === true) return 'full';
  if (source?.readOnlyMode === false || source?.yoloMode === false) return 'standard';
}

// ProcessManager emits spawn synchronously after registration. Keying by the registered
// process keeps a queued turn, failed launch or reused session ID from updating a live turn.
const observedManagers = new WeakSet();
const launchModes = new WeakMap();
const groupSessionKeys = new WeakMap();
function observeProcessManager(manager) {
  if (typeof manager?.on !== 'function' || typeof manager.get !== 'function' || observedManagers.has(manager)) return;
  manager.on('spawn', config => {
    const proc = manager.get(config.sessionId);
    if (proc && !launchModes.has(proc)) {
      if (typeof config.grantSessionId === 'string' && config.grantSessionId) {
        groupSessionKeys.set(proc, config.grantSessionId);
      }
      const mode = resolveRelayMode(config);
      if (mode) launchModes.set(proc, mode);
    }
  });
  observedManagers.add(manager);
}

function createDefaultSessionLookup(state) {
  return (sessionId, tabId) => {
    const pm = typeof state.getProcessManager === 'function' ? state.getProcessManager() : null;
    const proc = pm && typeof pm.get === 'function' && sessionId ? pm.get(sessionId) : null;
    const store = typeof state.getSessionsStore === 'function' ? state.getSessionsStore() : null;
    let session = null;
    if (store && typeof store.get === 'function' && typeof sessionId === 'string' && sessionId) {
      const sessions = store.get('sessions', []);
      if (Array.isArray(sessions)) {
        for (const item of sessions) {
          if (item?.id === sessionId) { session = item; break; }
          if (item?.id && sessionId.startsWith(`${item.id}-`) &&
              item.id.length > (session?.id.length ?? 0)) session = item;
        }
      }
    }
    const cwd = proc?.cwd || session?.cwd || session?.projectRoot || state.defaultCwd || process.cwd();
    const additionalDirs = Array.isArray(session?.additionalDirectories)
      ? session.additionalDirectories
      : [];
    const sessionDirs = [...new Set([cwd, ...additionalDirs.map(dir =>
      typeof dir === 'string' ? dir : dir?.path)].filter(Boolean))];
    const tabs = Array.isArray(session?.aiTabs) ? session.aiTabs : [];
    const tabPrefix = session && `${session.id}-ai-`;
    const encodedTabId = tabPrefix && sessionId.startsWith(tabPrefix) ? sessionId.slice(tabPrefix.length) : undefined;
    const processTabId = proc?.tabId ?? encodedTabId;
    const targetTabId = processTabId ?? tabId;
    const tabMismatch = (tabId != null && processTabId != null && tabId !== processTabId) ||
      (encodedTabId != null && encodedTabId !== processTabId);
    const tab = targetTabId ? tabs.find(t => t?.id === targetTabId) : tabs.length === 1 ? tabs[0] : undefined;
    const boundMode = launchModes.get(proc) ?? resolveRelayMode(proc);
    const permissionMode = tabMismatch ? 'readonly' : boundMode ?? resolveRelayMode(tab) ??
      (targetTabId && !tab ? 'readonly' : resolveRelayMode(session) ?? 'standard');
    let recentUserIntent = '';
    if (!tabMismatch && tab) {
      const logs = Array.isArray(tab?.logs) ? tab.logs : [];
      for (let i = logs.length - 1; i >= 0; i -= 1) {
        if (logs[i]?.source === 'user' && typeof logs[i]?.text === 'string' && logs[i].text.trim()) {
          recentUserIntent = logs[i].text.trim().slice(0, 600);
          break;
        }
      }
    }
    return {
      cwd,
      grantSessionId: !tabMismatch && (groupSessionKeys.get(proc) || (session?.id &&
        (!targetTabId || tab) && JSON.stringify([session.id, tab?.id || null]))) || undefined,
      agentId: proc?.toolType || session?.toolType || 'claude-code',
      agentName: session?.name || proc?.toolType || 'Claude Code',
      sessionDirs,
      permissionMode,
      readOnlyMode: permissionMode === 'readonly',
      commandSandboxed: false,
      recentUserIntent,
    };
  };
}

function createSecurityRuntime(options = {}) {
  const dataDir = resolveDefaultDataDir(options.dataDir);
  const state = {
    getMainWindow: typeof options.getMainWindow === 'function' ? options.getMainWindow : () => null,
    lookupSessionContext: typeof options.lookupSessionContext === 'function' ? options.lookupSessionContext : null,
    resolvePending: typeof options.resolvePending === 'function' ? options.resolvePending : null,
    defaultCwd: options.defaultCwd || os.homedir(),
    getAgentDetector: typeof options.getAgentDetector === 'function' ? options.getAgentDetector : () => null,
    getProcessManager: typeof options.getProcessManager === 'function' ? options.getProcessManager : () => null,
    getSettingsStore: typeof options.getSettingsStore === 'function' ? options.getSettingsStore : () => null,
    getAgentConfigsStore: typeof options.getAgentConfigsStore === 'function' ? options.getAgentConfigsStore : () => null,
    getSessionsStore: typeof options.getSessionsStore === 'function' ? options.getSessionsStore : () => null,
  };

  observeProcessManager(state.getProcessManager());

  function getPolicy() {
    return policyMod.loadSecurityPolicy(dataDir);
  }

  function savePolicy(patch) {
    return policyMod.saveSecurityPolicy(dataDir, patch);
  }

  const auditLog = policyMod.createAuditLog(path.join(dataDir, 'security-audit.jsonl'));
  const approvalLedger = policyMod.createApprovalLedger({ dataDir, auditLog });
  const execPolicy = createExecPolicyAdapter({ dataDir });
  const codexSandboxProbe = options.codexSandboxProbe || createCodexSandboxProbe({
    useDefaultProfile: true,
  });

  const gatewayInvoker = createGatewayGuardianInvoker({
    requireNoTools: true,
    allowUnverifiedAgent: false,
    timeoutMs: 20000,
    getDetectedAgents: () => {
      const detector = state.getAgentDetector();
      return Array.isArray(detector?.cachedAgents) ? detector.cachedAgents : [];
    },
    groomContextOnce: async (spawnSpec) => {
      const pm = state.getProcessManager();
      const detector = state.getAgentDetector();
      if (!pm || !detector) {
        throw new Error('Guardian runtime dependencies (processManager / agentDetector) are not ready');
      }
      const { groomContext } = require('../utils/context-groomer');
      const agentConfigsStore = state.getAgentConfigsStore();
      return groomContext(
        {
          projectRoot: spawnSpec.projectRoot,
          agentType: spawnSpec.agentType,
          prompt: spawnSpec.prompt,
          agentSessionId: undefined,
          readOnlyMode: true,
          disableTools: true,
          timeoutMs: spawnSpec.timeoutMs,
          modelId: spawnSpec.modelId,
          acceptWorkspaceTrust: false,
          sessionCustomEnvVars: spawnSpec.sessionCustomEnvVars,
          agentConfigValues: getAgentConfigValues(agentConfigsStore, spawnSpec.agentType),
        },
        pm,
        detector,
      );
    },
  });

  const guardianInvoker = typeof options.guardianInvoker === 'function'
    ? options.guardianInvoker
    : async (gatewayRequest = {}) => {
        const policy = getPolicy();
        const detector = state.getAgentDetector();
        if (detector && typeof detector.detectAgents === 'function' &&
            (!Array.isArray(detector.cachedAgents) || detector.cachedAgents.length === 0)) {
          await detector.detectAgents().catch(() => []);
        }
        return gatewayInvoker({
          ...gatewayRequest,
          ...(policy.guardianAgentId ? { guardianAgentId: policy.guardianAgentId } : {}),
          ...(policy.guardianModelId ? { guardianModelId: policy.guardianModelId } : {}),
          timeoutMs: Number.isFinite(gatewayRequest.timeoutMs)
            ? gatewayRequest.timeoutMs
            : (policy.guardianTimeoutMs || 20000),
        });
      };

  const guardianReviewer = createGuardianReviewer({
    invoker: guardianInvoker,
    timeoutMs: getPolicy().guardianTimeoutMs || 20000,
  });

  const reviewGateway = createReviewGateway({
    dataDir,
    approvalLedger,
    execPolicy,
    appendAuditEntry: (entry) => auditLog.appendAuditEntry(entry),
    invoker: guardianInvoker,
  });

  const approvalHandler = typeof options.approvalHandler === 'function'
    ? options.approvalHandler
    : createElectronApprovalDialogHandler(() => state.getMainWindow());

  const fsGuard = createFsGuard({
    manualFileManager: true,
    dataDir,
    getPolicyConfig: getPolicy,
    evaluateFileOperation: policyMod.evaluateFileOperation,
    reviewGateway,
    approvalLedger,
    auditLog,
    defaultCwd: state.defaultCwd,
    approvalHandler,
  });

  const defaultSessionLookup = createDefaultSessionLookup(state);
  const resolvePendingFn = (requestId, decision) => {
    if (typeof state.resolvePending === 'function') {
      return state.resolvePending(requestId, decision);
    }
    const registry = require('../permission-relay/registry');
    return registry.resolvePending(requestId, decision);
  };

  const securityRelayBridge = createSecurityRelayBridge({
    dataDir,
    resolvePending: resolvePendingFn,
    reviewGateway,
    approvalLedger,
    execPolicy,
    auditLog,
    getPolicyConfig: getPolicy,
    getMainWindow: () => state.getMainWindow(),
    lookupSessionContext: (sessionId, tabId) =>
      (state.lookupSessionContext || defaultSessionLookup)(sessionId, tabId),
    defaultCwd: state.defaultCwd,
    evaluateFileOperation: policyMod.evaluateFileOperation,
    saveSecurityPolicy: policyMod.saveSecurityPolicy,
  });

  const securityIpcHandlers = createSecurityIpcHandlers({
    sessionRules: securityRelayBridge,
    dataDir,
    loadSecurityPolicy: policyMod.loadSecurityPolicy,
    saveSecurityPolicy: policyMod.saveSecurityPolicy,
    auditLog,
    approvalLedger,
    execPolicy,
    codexSandboxProbe,
  });

  function updateDependencies(next = {}) {
    if (typeof next.getMainWindow === 'function') state.getMainWindow = next.getMainWindow;
    if (typeof next.lookupSessionContext === 'function') state.lookupSessionContext = next.lookupSessionContext;
    if (typeof next.resolvePending === 'function') state.resolvePending = next.resolvePending;
    if (typeof next.defaultCwd === 'string' && next.defaultCwd) state.defaultCwd = next.defaultCwd;
    if (typeof next.getAgentDetector === 'function') state.getAgentDetector = next.getAgentDetector;
    if (typeof next.getProcessManager === 'function') {
      state.getProcessManager = next.getProcessManager;
      observeProcessManager(state.getProcessManager());
    }
    if (typeof next.getSettingsStore === 'function') state.getSettingsStore = next.getSettingsStore;
    if (typeof next.getAgentConfigsStore === 'function') state.getAgentConfigsStore = next.getAgentConfigsStore;
    if (typeof next.getSessionsStore === 'function') state.getSessionsStore = next.getSessionsStore;
  }

  return {
    dataDir,
    get defaultCwd() { return state.defaultCwd; },
    getPolicy,
    savePolicy,
    auditLog,
    approvalLedger,
    execPolicy,
    guardianInvoker,
    prepareSecurityLaunch: request => prepareProviderExecution(request, {
      dataDir, auditLog, codexSandboxProbe, getProcessManager: state.getProcessManager,
    }),
    guardianReviewer,
    reviewGateway,
    codexSandboxProbe,
    fsGuard,
    securityRelayBridge,
    authorizeHostCommand({ sessionId, tabId, cwd, shell, command }) {
      const lookup = state.lookupSessionContext || defaultSessionLookup;
      const context = lookup(sessionId, tabId) || {};
      return securityRelayBridge.authorizeHostAction({
        sessionId, tabId, cwd, grantSessionId: context.grantSessionId, agentId: context.agentId,
        permissionMode: context.permissionMode || 'standard',
        sessionDirs: context.sessionDirs || [cwd], shell, toolName: 'run_command', input: { command },
      });
    },
    securityIpcHandlers,
    evaluateFileOperation: policyMod.evaluateFileOperation,
    classifyToolAction: policyMod.classifyToolAction,
    resolveEffectiveSessionDirs: policyMod.resolveEffectiveSessionDirs,
    evaluateCliSpawnBoundary: policyMod.evaluateCliSpawnBoundary,
    resolveAgentLaunchPolicy,
    patchAgentDefinitionForSecurity,
    patchAgentCapabilitiesForSecurity,
    stripConflictingSecurityCustomArgs,
    buildAgentSecurityArgs,
    isGuardianContext,
    walkGuardedFileTree,
    computeGuardedDirectorySize,
    precheckCompressionBudget,
    validateSyncPathGuarded,
    updateDependencies,
  };
}

function getSecurityRuntime(options = {}) {
  const dataDir = resolveDefaultDataDir(options.dataDir);
  let runtime = runtimeCache.get(dataDir);
  if (!runtime) {
    runtime = createSecurityRuntime({ ...options, dataDir });
    runtimeCache.set(dataDir, runtime);
  } else {
    runtime.updateDependencies(options);
  }
  return runtime;
}

module.exports = {
  // Singleton runtime
  getSecurityRuntime,
  createSecurityRuntime,
  // Electron-free policy & boundary exports
  ...policyMod,
  // Agent & sandbox launch exports
  locateCodexExecutable,
  createCodexSandboxProbe,
  probeCodexSandbox,
  buildAgentSecurityArgs,
  resolveAgentLaunchPolicy,
  patchAgentDefinitionForSecurity,
  patchAgentCapabilitiesForSecurity,
  stripConflictingSecurityCustomArgs,
  // Guardian & FS / tree guard exports
  isGuardianContext,
  walkGuardedFileTree,
  computeGuardedDirectorySize,
  precheckCompressionBudget,
  validateSyncPathGuarded,
  PolicyBlockedError,
  CompressionLimitError,
  isSensitiveFilename,
  SENSITIVE_FILENAMES,
  SENSITIVE_EXTENSIONS,
  SECURITY_IPC_CHANNELS,
};
