'use strict';

/**
 * Directory boundary and file-operation evaluator for Maestro.
 *
 * The module is intentionally synchronous and Electron-free so the main
 * process, CLI, and tests can call it directly. Its path handling ports the
 * important parts of dsh:
 * - resolve physical paths through the deepest existing ancestor;
 * - reject mutable/symlinked roots when authoring policy;
 * - compare containment lexically first, then by filesystem identity
 *   (dev/ino) so Windows 8.3 aliases and case variants cannot escape.
 *
 * This is a policy fence in trusted code, not a kernel sandbox. Callers must
 * still perform the final write through the resolved path.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  readJsonFileSync,
  writeFileAtomicSync,
} = require('./atomic-write');

const {
  createDefaultProviderSandboxConsents,
  isValidIsoTimestamp,
  normalizeProviderSandboxConsents,
  PROVIDER_SANDBOX_AGENTS,
  PROVIDER_SANDBOX_MAX_ALLOWED_MODES,
  PROVIDER_SANDBOX_NOTICE_VERSION,
} = require('./protection-level');

const IS_WINDOWS = process.platform === 'win32';
const HOME = os.homedir();
const APP_DATA = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');
const LOCAL_APP_DATA = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
const PROGRAM_FILES = process.env.ProgramFiles || 'C:\\Program Files';
const PROGRAM_FILES_X86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
const DEFAULT_DATA_DIR = path.join(APP_DATA, 'Maestro');
const DEFAULT_HARD_REDLINE_DIRS = [
  'C:\\Windows',
  'C:\\System32',
  'C:\\SysWOW64',
  PROGRAM_FILES,
  PROGRAM_FILES_X86,
  path.join(PROGRAM_FILES, 'Maestro 1.0.4'),
  path.join(PROGRAM_FILES_X86, 'Maestro 1.0.4'),
  path.join(PROGRAM_FILES, 'Maestro'),
  path.join(PROGRAM_FILES_X86, 'Maestro'),
  path.join(APP_DATA, 'Maestro'),
  path.join(LOCAL_APP_DATA, 'Maestro'),
  path.join(HOME, '.ssh'),
  path.join(HOME, '.codex'),
  path.join(HOME, '.gemini'),
  path.join(HOME, '.aws'),
  path.join(HOME, '.azure'),
  path.join(HOME, '.kube'),
  path.join(HOME, '.config', 'gcloud'),
  path.join(HOME, '.docker'),
  path.join(APP_DATA, 'Microsoft', 'Credentials'),
  path.join(LOCAL_APP_DATA, 'Microsoft', 'Credentials'),
  path.join(APP_DATA, 'Microsoft', 'Vault'),
  path.join(LOCAL_APP_DATA, 'Microsoft', 'Vault'),
  path.join(LOCAL_APP_DATA, 'Google', 'Chrome', 'User Data'),
  path.join(APP_DATA, 'Google', 'Chrome', 'User Data'),
  path.join(LOCAL_APP_DATA, 'Microsoft', 'Edge', 'User Data'),
  path.join(APP_DATA, 'Microsoft', 'Edge', 'User Data'),
  path.join(LOCAL_APP_DATA, 'Chromium', 'User Data'),
  path.join(APP_DATA, 'Chromium', 'User Data'),
  path.join(LOCAL_APP_DATA, 'BraveSoftware', 'Brave-Browser', 'User Data'),
  path.join(APP_DATA, 'BraveSoftware', 'Brave-Browser', 'User Data'),
];

const DEFAULT_HARD_REDLINE_PATTERNS = [
  '.env',
  '.env.*',
  '*.pem',
  '*.key',
  'id_rsa*',
  'id_ed25519*',
  '*.pfx',
  '*.p12',
  '*credentials*',
  '*.kdbx',
  '*.keystore',
  '*.jks',
];

const DEFAULT_POLICY_CONFIG = Object.freeze({
  version: 2,
  defaultPermissionMode: 'standard',
  highRiskConfirmEnabled: true,
  workDirs: Object.freeze([]),
  softProtectedDirs: Object.freeze([]),
  hardRedlineDirs: Object.freeze([...DEFAULT_HARD_REDLINE_DIRS]),
  hardRedlinePatterns: Object.freeze([...DEFAULT_HARD_REDLINE_PATTERNS]),
  customSyncPaths: Object.freeze([]),
  dataDir: DEFAULT_DATA_DIR,
  // Phase 2 security settings. Unknown/missing fields from older policy files
  // resolve to these defaults; hard redline directories/patterns remain
  // additive in normalizePolicy/saveSecurityPolicy.
  autoReviewEnabled: true,
  dshRelaxWorkspaceSandbox: false,
  guardianEnabled: true,
  guardianAgentId: '',
  guardianModelId: '',
  guardianTimeoutMs: 30000,
  recycleBinEnabled: true,
  directorySizeMaxDepth: 20,
  compressionMaxBytes: 1024 * 1024 * 1024,
  compressionMaxFiles: 50000,
  failClosedMode: 'deny',
  providerSandboxConsents: Object.freeze(createDefaultProviderSandboxConsents()),
});

const TIERS = Object.freeze(['READ', 'WRITE', 'DESTRUCTIVE', 'UNKNOWN']);
const DECISIONS = Object.freeze(['allow', 'deny', 'ask']);
const ZONES = Object.freeze(['work_zone', 'session_dir', 'soft_protected', 'hard_redline', 'outside']);

function uniqueStrings(values) {
  const seen = new Set();
  const result = [];
  for (const value of values) {
    if (typeof value !== 'string' || value.trim() === '') continue;
    const normalized = IS_WINDOWS ? value.toLowerCase() : value;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(value);
  }
  return result;
}

function asStringArray(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

function securityPolicyPath(dataDir) {
  return path.join(path.resolve(dataDir || DEFAULT_DATA_DIR), 'security-policy.json');
}

function normalizeHardDirs(config, dataDir) {
  const customSyncPaths = asStringArray(config.customSyncPaths);
  return uniqueStrings([
    ...DEFAULT_HARD_REDLINE_DIRS,
    ...asStringArray(config.hardRedlineDirs),
    path.resolve(dataDir || DEFAULT_DATA_DIR),
    ...customSyncPaths,
  ]);
}

function normalizeBoolean(value, fallback) {
  return typeof value === 'boolean' ? value : fallback;
}

function normalizeInteger(value, min, max, fallback) {
  const number = typeof value === 'number'
    ? value
    : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(number)));
}

function normalizeIdentifier(value, fallback = '') {
  if (value === null) return '';
  if (typeof value !== 'string') return fallback;
  return value.trim().slice(0, 200);
}

function normalizeFailClosed(value, fallback = 'deny') {
  return value === 'deny' || value === 'ask' ? value : fallback;
}

function normalizeSecuritySettings(raw, fallback = DEFAULT_POLICY_CONFIG) {
  const supplied = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return {
    defaultPermissionMode: ['standard', 'full'].includes(supplied.defaultPermissionMode)
      ? supplied.defaultPermissionMode : (fallback.defaultPermissionMode || 'standard'),
    highRiskConfirmEnabled: normalizeBoolean(supplied.highRiskConfirmEnabled,
      normalizeBoolean(supplied.autoReviewEnabled, fallback.highRiskConfirmEnabled ?? true)),
    autoReviewEnabled: normalizeBoolean(supplied.autoReviewEnabled, fallback.autoReviewEnabled),
    dshRelaxWorkspaceSandbox: normalizeBoolean(supplied.dshRelaxWorkspaceSandbox,
      fallback.dshRelaxWorkspaceSandbox === true),
    guardianEnabled: normalizeBoolean(supplied.guardianEnabled, fallback.guardianEnabled),
    guardianAgentId: normalizeIdentifier(supplied.guardianAgentId, fallback.guardianAgentId || ''),
    guardianModelId: normalizeIdentifier(supplied.guardianModelId, fallback.guardianModelId || ''),
    guardianTimeoutMs: normalizeInteger(
      supplied.guardianTimeoutMs,
      1000,
      300000,
      fallback.guardianTimeoutMs,
    ),
    recycleBinEnabled: normalizeBoolean(supplied.recycleBinEnabled, fallback.recycleBinEnabled),
    directorySizeMaxDepth: normalizeInteger(
      supplied.directorySizeMaxDepth,
      1,
      20,
      fallback.directorySizeMaxDepth,
    ),
    compressionMaxBytes: normalizeInteger(
      supplied.compressionMaxBytes,
      1,
      1024 * 1024 * 1024,
      fallback.compressionMaxBytes,
    ),
    compressionMaxFiles: normalizeInteger(
      supplied.compressionMaxFiles,
      1,
      50000,
      fallback.compressionMaxFiles,
    ),
    failClosedMode: normalizeFailClosed(supplied.failClosedMode, fallback.failClosedMode || 'deny'),
  };
}

// The v1 writer always serialized these two work roots, even for a fresh policy.
// Migrate only the recognizable shipped layout. Partial or hand-authored configs
// keep their listed roots; users can still choose a drive explicitly in v2.
function migrateBundledDirectories(raw) {
  if (!IS_WINDOWS || raw.version !== 1 || raw.workZones || !raw.providerSandboxConsents ||
      !Array.isArray(raw.workDirs) || !Array.isArray(raw.softProtectedDirs)) return raw;
  const legacyNames = new Set(['maestro_104_custom', 'maestro-1.0.4-custom']);
  const shippedSoft = raw.softProtectedDirs.filter(dir => typeof dir === 'string' &&
    path.basename(path.dirname(dir)).toLowerCase() === 'maestro-workspace' &&
    legacyNames.has(path.basename(dir).toLowerCase()));
  if (new Set(shippedSoft.map(dir => path.basename(dir).toLowerCase())).size !== 2) return raw;
  const oldRoots = new Set(['d:' + path.sep, path.join(HOME, 'Desktop').toLowerCase()]);
  return { ...raw, workDirs: raw.workDirs.filter(dir => typeof dir === 'string' &&
    !oldRoots.has(path.normalize(dir).toLowerCase())),
    softProtectedDirs: raw.softProtectedDirs.filter(dir => !shippedSoft.includes(dir)) };
}

function normalizePolicy(raw = {}, dataDir = DEFAULT_DATA_DIR, fallbackSettings = DEFAULT_POLICY_CONFIG) {
  const supplied = migrateBundledDirectories(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {});
  const workDirs = uniqueStrings([
    ...DEFAULT_POLICY_CONFIG.workDirs,
    ...asStringArray(supplied.workZones ?? supplied.workDirs),
  ]);
  const softProtectedDirs = uniqueStrings(
    Array.isArray(supplied.softProtectedDirs)
      ? supplied.softProtectedDirs
      : DEFAULT_POLICY_CONFIG.softProtectedDirs,
  );
  const hardRedlinePatterns = uniqueStrings([
    ...DEFAULT_HARD_REDLINE_PATTERNS,
    ...asStringArray(supplied.hardRedlinePatterns),
  ]);
  const fallbackConsents = fallbackSettings && typeof fallbackSettings === 'object'
    ? fallbackSettings.providerSandboxConsents
    : undefined;
  return {
    version: 2,
    workDirs,
    softProtectedDirs,
    hardRedlineDirs: normalizeHardDirs(supplied, dataDir),
    hardRedlinePatterns,
    customSyncPaths: asStringArray(supplied.customSyncPaths),
    protectedStoragePath: typeof supplied.protectedStoragePath === 'string' ? supplied.protectedStoragePath : '',
    dataDir: path.resolve(dataDir || supplied.dataDir || DEFAULT_DATA_DIR),
    ...normalizeSecuritySettings(supplied, fallbackSettings),
    providerSandboxConsents: normalizeProviderSandboxConsents(
      supplied.providerSandboxConsents,
      fallbackConsents || DEFAULT_POLICY_CONFIG.providerSandboxConsents,
    ),
  };
}

/**
 * Load and normalize the user-editable security policy. A malformed file is
 * surfaced to the caller rather than silently weakened.
 * @param {string} [dataDir]
 * @returns {ReturnType<typeof normalizePolicy>}
 */
function loadStorageSelectionPolicy(dataDir = DEFAULT_DATA_DIR) {
  const resolvedDataDir = path.resolve(dataDir);
  const filePath = securityPolicyPath(resolvedDataDir);
  const raw = readJsonFileSync(filePath, null);
  return normalizePolicy({ ...(raw || {}), protectedStoragePath: '' }, resolvedDataDir);
}

// Desktop, headless CLI and staging share the same physical-path validator.
// Supply the underlying policy explicitly: selecting a store must neither read
// the bootstrap again nor treat its own derived agent redline as a system path.
function withActiveStorageProtection(policy) {
  let boot;
  try {
    boot = JSON.parse(fs.readFileSync(path.join(policy.dataDir, 'maestro-bootstrap.json'), 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return policy;
    throw error;
  }
  if (typeof boot?.customSyncPath !== 'string' || !boot.customSyncPath.trim()) return policy;
  const shared = path.basename(path.dirname(__dirname)) === 'staging_security'
    ? require('../../work/dist/shared/syncPath') : require('../../../shared/syncPath');
  const checked = shared.validateSyncPathGuarded(boot.customSyncPath, undefined, {
    verifyWritable: false, policyConfig: policy,
  });
  if (!checked.valid || !fs.existsSync(checked.resolvedPath)) return policy;
  return { ...policy, protectedStoragePath: checked.resolvedPath,
    hardRedlineDirs: uniqueStrings([...policy.hardRedlineDirs, checked.resolvedPath]) };
}

function loadAgentSecurityPolicy(dataDir = DEFAULT_DATA_DIR) {
  return safeAgentWorkZones(withActiveStorageProtection(loadStorageSelectionPolicy(dataDir)));
}

function loadSecurityPolicy(dataDir = DEFAULT_DATA_DIR) {
  const base = loadStorageSelectionPolicy(dataDir);
  const agent = safeAgentWorkZones(withActiveStorageProtection(base));
  // Legacy host storage selection submits a plain WRITE against the directory
  // itself. Only that precise operation can receive outside/ask. The entire
  // active store is denied to every explicit agent policy.
  return { ...base, workDirs: agent.workDirs, protectedStoragePath: agent.protectedStoragePath };
}

function agentPolicyFromSnapshot(snapshot, dataDir) {
  const policy = normalizePolicy(snapshot, dataDir || snapshot.dataDir);
  if (policy.protectedStoragePath) {
    policy.hardRedlineDirs = uniqueStrings([...policy.hardRedlineDirs, policy.protectedStoragePath]);
  }
  return policy;
}

function validateWorkZones(values, policy) {
  if (!Array.isArray(values)) throw new TypeError('自动审核目录必须是路径列表。');
  const roots = values.map(value => {
    if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')) {
      throw new TypeError('自动审核目录必须是绝对路径。');
    }
    if (IS_WINDOWS) {
      const windowsPath = value.replace(/\//g, '\\');
      const localDrive = /^[a-z]:\\/i.test(windowsPath);
      const share = /^\\\\([^\\]+)\\([^\\]+)/.exec(windowsPath);
      const ordinaryShare = share && !['.', '?'].includes(share[1]) && !share[2].endsWith('$');
      if ((!localDrive && !ordinaryShare) || windowsPath.slice(2).includes(':') ||
          windowsPath.split('\\').some(part => /[. ]$/.test(part))) {
        throw new TypeError('自动审核目录不能使用设备路径、管理共享或含糊的 Windows 路径。');
      }
    }
    let physical;
    try {
      physical = fs.realpathSync.native(value);
      if (!fs.statSync(physical).isDirectory()) throw new Error();
    } catch {
      throw new TypeError('自动审核目录不存在、无法访问或不是文件夹。');
    }
    const systemRoot = IS_WINDOWS ? path.parse(process.env.SystemRoot || 'C:\\Windows').root : '/';
    if (isPathUnder(systemRoot, physical)) throw new TypeError('系统盘根目录不能加入自动审核范围。');
    if (matchHardRedline(physical, policy)) {
      throw new TypeError('系统、凭据或 Maestro 存储受保护目录不能加入自动审核范围。');
    }
    return physical;
  });
  return uniqueStrings(roots);
}

// A policy written by an older build can contain a system root or a directory
// that has since become a junction. Keep the raw file intact, but never use an
// invalid persisted grant for a launch or a file operation.
function safeAgentWorkZones(policy) {
  const safe = [];
  for (const dir of policy.workDirs) {
    try { safe.push(...validateWorkZones([dir], policy)); }
    catch (error) { if (!(error instanceof TypeError)) throw error; }
  }
  return { ...policy, workDirs: uniqueStrings(safe) };
}

function hasOwn(value, key) {
  return Boolean(value) && Object.prototype.hasOwnProperty.call(value, key);
}

function assertProviderSandboxConsentPatch(agentId, raw, currentConsent) {
  if (!PROVIDER_SANDBOX_AGENTS.includes(agentId)) {
    throw new TypeError(`Unknown provider-sandbox agent: ${String(agentId)}`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError(`providerSandboxConsents.${agentId} must be an object`);
  }
  if (hasOwn(raw, 'protectionLevel') && raw.protectionLevel !== 'provider_sandbox') {
    throw new TypeError('provider sandbox consent must use protectionLevel provider_sandbox');
  }
  if (hasOwn(raw, 'requireConfirmOnResumeAndDelegation')
    && raw.requireConfirmOnResumeAndDelegation !== true) {
    throw new TypeError('provider sandbox consent cannot disable resume/delegation confirmation');
  }
  if (hasOwn(raw, 'allowedModes')) {
    if (!Array.isArray(raw.allowedModes)) {
      throw new TypeError('providerSandboxConsents.allowedModes must be an array');
    }
    if (raw.allowedModes.includes('full')) {
      throw new TypeError('provider sandbox consent does not allow full mode');
    }
    if (agentId === 'antigravity' && raw.allowedModes.includes('readonly')) {
      throw new TypeError('Antigravity readonly is not allowed in provider sandbox');
    }
  }
  if (raw.enabled === true) {
    const merged = { ...(currentConsent || {}), ...raw };
    if (merged.acknowledgedNoticeVersion !== PROVIDER_SANDBOX_NOTICE_VERSION) {
      throw new TypeError('provider sandbox enable requires the current acknowledgedNoticeVersion');
    }
    if (!isValidIsoTimestamp(merged.acknowledgedAt)) {
      throw new TypeError('provider sandbox enable requires a valid acknowledgedAt ISO timestamp');
    }
    const maximum = PROVIDER_SANDBOX_MAX_ALLOWED_MODES[agentId] || [];
    const modes = Array.isArray(merged.allowedModes) ? merged.allowedModes : [];
    const validModes = modes.filter((mode) => (
      typeof mode === 'string'
      && mode !== 'full'
      && maximum.includes(mode)
      && !(agentId === 'antigravity' && mode === 'readonly')
    ));
    if (validModes.length === 0) {
      throw new TypeError('provider sandbox enable requires at least one allowed mode');
    }
  }
}

function assertProviderSandboxPatch(supplied, current) {
  if (hasOwn(supplied, 'enableAllProviders')) {
    throw new TypeError('enableAllProviders is not allowed; enable one provider at a time');
  }
  if (!hasOwn(supplied, 'providerSandboxConsents')) return;
  const patch = supplied.providerSandboxConsents;
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new TypeError('providerSandboxConsents must be an object');
  }
  const currentConsents = current.providerSandboxConsents || {};
  let newlyEnabled = 0;
  for (const [agentId, raw] of Object.entries(patch)) {
    if (!PROVIDER_SANDBOX_AGENTS.includes(agentId)) {
      throw new TypeError(`Unknown provider-sandbox agent: ${agentId}`);
    }
    assertProviderSandboxConsentPatch(agentId, raw, currentConsents[agentId]);
    if (raw.enabled === true && currentConsents[agentId]?.enabled !== true) {
      newlyEnabled += 1;
    }
  }
  if (newlyEnabled > 1) {
    throw new TypeError('provider sandbox cannot enable multiple providers in one patch');
  }
}

/**
 * Merge a patch into the policy file. Hard redlines and work-zone defaults are
 * additive; soft-protected directories may be explicitly replaced/removed.
 * @param {string} dataDir
 * @param {object} patch
 */
function saveSecurityPolicy(dataDir, patch = {}) {
  if (typeof dataDir !== 'string' || dataDir.trim() === '') {
    throw new TypeError('saveSecurityPolicy: dataDir must be a non-empty string');
  }
  const resolvedDataDir = path.resolve(dataDir);
  const current = loadStorageSelectionPolicy(resolvedDataDir);
  const active = withActiveStorageProtection(current).protectedStoragePath;
  const supplied = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};
  if (hasOwn(supplied, 'dshRelaxWorkspaceSandbox') && typeof supplied.dshRelaxWorkspaceSandbox !== 'boolean') {
    throw new TypeError('DeepSeek Harness 沙箱选项必须是布尔值。');
  }
  assertProviderSandboxPatch(supplied, current);
  const providerSandboxConsents = hasOwn(supplied, 'providerSandboxConsents')
    ? { ...current.providerSandboxConsents, ...supplied.providerSandboxConsents }
    : current.providerSandboxConsents;
  const next = normalizePolicy({
    ...current,
    ...supplied,
    protectedStoragePath: '',
    highRiskConfirmEnabled: supplied.highRiskConfirmEnabled ?? supplied.autoReviewEnabled ??
      current.highRiskConfirmEnabled,
    workDirs: asStringArray(supplied.workZones ?? supplied.workDirs ?? current.workDirs),
    hardRedlineDirs: uniqueStrings([
      ...current.hardRedlineDirs,
      ...asStringArray(supplied.hardRedlineDirs).filter(dir => !active || path.relative(dir, active) !== ''),
    ]),
    hardRedlinePatterns: uniqueStrings([
      ...current.hardRedlinePatterns,
      ...asStringArray(supplied.hardRedlinePatterns),
    ]),
    softProtectedDirs: Array.isArray(supplied.softProtectedDirs)
      ? supplied.softProtectedDirs
      : current.softProtectedDirs,
    customSyncPaths: Array.isArray(supplied.customSyncPaths)
      ? supplied.customSyncPaths
      : current.customSyncPaths,
    providerSandboxConsents,
  }, resolvedDataDir, current);
  const effective = withActiveStorageProtection(next);
  if (active && !effective.protectedStoragePath) {
    throw new TypeError('此策略会阻止 Maestro 打开活动存储目录。');
  }
  if (hasOwn(supplied, 'workZones') || hasOwn(supplied, 'workDirs')) {
    const input = hasOwn(supplied, 'workZones') ? supplied.workZones : supplied.workDirs;
    next.workDirs = validateWorkZones(input, effective);
    if (hasOwn(supplied, 'workZones') && hasOwn(supplied, 'workDirs') && supplied.workDirs !== input) {
      const aliases = validateWorkZones(supplied.workDirs, effective);
      if (aliases.length !== next.workDirs.length || aliases.some((dir, i) => path.relative(dir, next.workDirs[i]) !== '')) {
        throw new TypeError('自动审核目录 workZones 和 workDirs 不一致。');
      }
    }
    effective.workDirs = next.workDirs;
  }
  const { protectedStoragePath, ...persisted } = next;
  writeFileAtomicSync(securityPolicyPath(resolvedDataDir), `${JSON.stringify(persisted, null, 2)}\n`, {
    mode: 0o600,
    durable: true,
  });
  return safeAgentWorkZones(effective);
}

/**
 * Change exactly one provider's Scheme C consent. Enabling requires explicit
 * current notice/version/timestamp evidence; disabling revokes immediately.
 */
function setProviderSandboxConsent(dataDir, agentId, consentPatch = {}) {
  if (!PROVIDER_SANDBOX_AGENTS.includes(agentId)) {
    throw new TypeError(`Unknown provider-sandbox agent: ${String(agentId)}`);
  }
  if (!consentPatch || typeof consentPatch !== 'object' || Array.isArray(consentPatch)) {
    throw new TypeError('setProviderSandboxConsent: consentPatch must be an object');
  }
  const patch = { ...consentPatch };
  if (patch.enabled !== true) {
    patch.enabled = false;
    patch.allowedModes = [];
  }
  return saveSecurityPolicy(dataDir, {
    providerSandboxConsents: { [agentId]: patch },
  });
}


/**
 * Canonical work roots for a call: configured work dirs plus explicit session
 * directories. Session dirs are grants to this call, not persisted defaults.
 */
function getEffectiveAdditionalDirs(policyConfig, sessionDirs = []) {
  const policy = normalizePolicy(policyConfig || {}, policyConfig?.dataDir);
  const roots = uniqueStrings([
    ...policy.workDirs,
    ...asStringArray(sessionDirs),
  ]);
  const resolved = [];
  for (const root of roots) {
    try {
      const physical = resolvePhysicalPath(root);
      if (physical) resolved.push(physical);
    } catch {
      // A missing/invalid root matches nothing; callers can surface it in UI.
    }
  }
  return uniqueStrings(resolved);
}

function resolveExistingOrAncestor(absolutePath) {
  let current = absolutePath;
  const missing = [];
  for (;;) {
    try {
      const physical = fs.realpathSync.native(current);
      return path.join(physical, ...missing.reverse());
    } catch (error) {
      if (!error || (error.code !== 'ENOENT' && error.code !== 'ENOTDIR')) {
        // EACCES and other faults still get a lexical answer; the subsequent
        // containment check will fail closed or ask. Never invent a parent.
        return path.resolve(absolutePath);
      }
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(absolutePath);
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

/**
 * Resolve a path through the deepest existing ancestor, so a missing leaf or a
 * symlink/junction ancestor cannot be evaluated by its raw spelling.
 * @param {string} input
 * @returns {string}
 */
function resolvePhysicalPath(input) {
  if (typeof input !== 'string' || input.trim() === '' || input.includes('\0')) {
    throw new TypeError('path must be a non-empty string without NUL bytes');
  }
  // Do not collapse `..` before resolving: realpath on an existing path applies
  // the filesystem's own symlink/junction traversal order. For a missing leaf,
  // dirname() walks up while preserving raw segments until an existing ancestor
  // can be resolved.
  const absolute = path.isAbsolute(input) ? input : path.resolve(input);
  return resolveExistingOrAncestor(absolute);
}

function comparable(pathValue) {
  const normalized = path.normalize(pathValue);
  return IS_WINDOWS ? normalized.toLowerCase() : normalized;
}

function lexicalIsUnder(child, parent) {
  const relative = path.relative(comparable(parent), comparable(child));
  if (relative === '') return true;
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function statIdentity(pathValue) {
  try {
    const stat = fs.statSync(pathValue, { bigint: true });
    return { dev: stat.dev, ino: stat.ino };
  } catch {
    return null;
  }
}

function identityIsUnder(child, parent) {
  const rootIdentity = statIdentity(parent);
  if (!rootIdentity) return false;
  let current = child;
  for (;;) {
    const identity = statIdentity(current);
    if (identity && identity.dev === rootIdentity.dev && identity.ino === rootIdentity.ino) {
      return true;
    }
    const next = path.dirname(current);
    if (next === current) return false;
    current = next;
  }
}

/**
 * Whether `child` is equal to or inside `parent`, accepting both physical paths.
 * Lexical comparison is case-folded on Windows; if it misses, the filesystem
 * identity of existing ancestors is compared (8.3 names, junction aliases).
 */
function isPathUnder(child, parent) {
  if (typeof child !== 'string' || typeof parent !== 'string') return false;
  let resolvedChild;
  let resolvedParent;
  try {
    resolvedChild = resolvePhysicalPath(child);
    resolvedParent = resolvePhysicalPath(parent);
  } catch {
    return false;
  }
  if (lexicalIsUnder(resolvedChild, resolvedParent)) return true;
  return identityIsUnder(resolvedChild, resolvedParent);
}

function isUnderAny(pathValue, roots) {
  for (const root of roots || []) {
    if (typeof root !== 'string' || root.trim() === '') continue;
    if (isPathUnder(pathValue, root)) return root;
  }
  return null;
}

function isUnderProtectedPath(target, prefixes) {
  return isUnderAny(target, prefixes) !== null;
}

function globToRegExp(pattern) {
  let source = '^';
  for (const char of String(pattern)) {
    if (char === '*') source += '[^\\\\/]*';
    else if (char === '?') source += '[^\\\\/]';
    else source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`${source}$`, 'i');
}

function matchSensitiveName(filePath, patterns) {
  const base = path.basename(filePath);
  if (/^\.env\.(example|sample|template)$/i.test(base)) return null;
  for (const pattern of patterns || []) {
    if (globToRegExp(pattern).test(base)) return pattern;
  }
  return null;
}

function matchHardRedline(filePath, policy, under = isUnderAny) {
  if (IS_WINDOWS) {
    const top = filePath.slice(path.parse(filePath).root.length).split(path.sep)[0];
    if (/^(?:\$RECYCLE\.BIN|System Volume Information|Config\.Msi|Recovery|PerfLogs)$/i.test(top)) {
      return { match: `system:${top}`, zone: 'hard_redline' };
    }
  }
  const dir = under(filePath, policy.hardRedlineDirs);
  if (dir) return { match: `dir:${dir}`, zone: 'hard_redline' };
  const pattern = matchSensitiveName(filePath, policy.hardRedlinePatterns);
  if (pattern) return { match: `pattern:${pattern}`, zone: 'hard_redline' };
  return null;
}

function classifyOnePath(filePath, role, policy, sessionDirs, under = isUnderAny, plainDirectoryWrite = false) {
  const hard = matchHardRedline(filePath, policy, under);
  if (hard) return { zone: 'hard_redline', redlineMatch: hard.match, role };
  const storage = policy.protectedStoragePath;
  if (storage && under(filePath, [storage])) {
    if (plainDirectoryWrite && path.relative(filePath, storage) === '') return { zone: 'outside', role };
    return { zone: 'hard_redline', redlineMatch: `dir:${storage}`, role };
  }
  const soft = under(filePath, policy.softProtectedDirs);
  if (soft) return { zone: 'soft_protected', role, match: soft };
  const session = under(filePath, sessionDirs);
  if (session) return { zone: 'session_dir', role, match: session };
  const work = under(filePath, policy.workDirs);
  if (work) return { zone: 'work_zone', role, match: work };
  return { zone: 'outside', role };
}

function normalizeOperation(operation) {
  const raw = typeof operation === 'string' ? operation.trim().toLowerCase() : '';
  const short = raw.split(/[:.]/).filter(Boolean).pop() || raw;
  const aliases = {
    read: 'read',
    readfile: 'read',
    tree: 'read',
    readdirtree: 'read',
    count: 'read',
    countitems: 'read',
    size: 'read',
    directorysize: 'read',
    list: 'read',
    listfiles: 'read',
    readdir: 'read',
    stat: 'read',
    exists: 'read',
    search: 'read',
    glob: 'read',
    grep: 'read',
    write: 'write',
    writefile: 'write',
    writeimagefile: 'write',
    compress: 'write',
    compressfolder: 'write',
    archive: 'write',
    zip: 'write',
    append: 'write',
    appendfile: 'write',
    create: 'write',
    createfile: 'write',
    mkdir: 'write',
    truncate: 'delete',
    delete: 'delete',
    deletemany: 'delete',
    remove: 'delete',
    removefile: 'delete',
    unlink: 'delete',
    rmdir: 'delete',
    rm: 'delete',
    trash: 'delete',
    trashitem: 'delete',
    rename: 'rename',
    renamefile: 'rename',
    move: 'move',
    movefile: 'move',
    mv: 'move',
    copy: 'copy',
    copyfile: 'copy',
    cp: 'copy',
    chmod: 'write',
    chown: 'write',
    link: 'write',
    symlink: 'write',
  };
  return aliases[short] || 'unknown';
}

function tierForOperation(operation, params = {}) {
  const rank = { READ: 0, WRITE: 1, DESTRUCTIVE: 2, UNKNOWN: 3 };
  let tier = 'UNKNOWN';
  switch (operation) {
    case 'read': tier = 'READ'; break;
    case 'write': tier = 'WRITE'; break;
    case 'delete': tier = 'DESTRUCTIVE'; break;
    case 'rename':
    case 'move':
    case 'copy': tier = 'WRITE'; break;
    default: tier = 'UNKNOWN'; break;
  }
  if (params.overwrite === true || params.force === true) tier = 'DESTRUCTIVE';
  if (TIERS.includes(params.tier) && rank[params.tier] > rank[tier]) {
    // A caller may strengthen the operation's tier, never weaken it.
    tier = params.tier;
  }
  return tier;
}

function isTwoPathOperation(operation) {
  return operation === 'copy' || operation === 'move' || operation === 'rename';
}

function sourceAndDestination(params, operation) {
  const source = params.path
    || params.filePath
    || params.sourcePath
    || params.source
    || params.targetPath;
  let destination = params.destPath
    || params.destinationPath
    || params.destination
    || params.toPath
    || params.dest;
  if (destination === undefined && isTwoPathOperation(operation) && params.targetPath) {
    destination = params.targetPath;
  }
  return { source, destination };
}

function operationRoles(operation, hasDestination) {
  if (operation === 'read') return { source: 'read', destination: null };
  if (operation === 'copy') return { source: 'read', destination: 'write' };
  if (operation === 'move' || operation === 'rename') {
    return { source: 'remove', destination: 'write' };
  }
  if (operation === 'delete') return { source: 'remove', destination: null };
  return { source: 'write', destination: hasDestination ? 'write' : null };
}

/**
 * Evaluate one file operation against the configured boundary.
 *
 * @param {object} params
 * @param {string} params.operation
 * @param {string} [params.path]
 * @param {string} [params.sourcePath]
 * @param {string} [params.targetPath]
 * @param {string} [params.destPath]
 * @param {'READ'|'WRITE'|'DESTRUCTIVE'|'UNKNOWN'} [params.tier]
 * @param {object} [params.policyConfig]
 * @param {string} [params.dataDir]
 * @param {string[]} [params.sessionDirs]
 * @param {boolean} [params.overwrite]
 * @param {boolean} [params.force]
 * @returns {{allowed:boolean,decision:'allow'|'deny'|'ask',tier:string,zone:string,reason:string,resolvedTarget:string,resolvedDest?:string,redlineMatch?:string}}
 */
function evaluateFileOperation(params = {}) {
  const operation = normalizeOperation(params.operation || params.op);
  const policy = normalizePolicy(
    params.policyConfig || loadAgentSecurityPolicy(params.dataDir),
    params.dataDir || params.policyConfig?.dataDir,
  );
  const sessionDirs = [params.cwd, ...asStringArray(params.sessionDirs || policy.sessionDirs)].filter(Boolean);
  const { source, destination } = sourceAndDestination(params, operation);
  if (typeof source !== 'string' || source.trim() === '') {
    return {
      allowed: false,
      decision: 'deny',
      tier: 'UNKNOWN',
      zone: 'outside',
      reason: 'missing source path',
      resolvedTarget: '',
    };
  }
  if (isTwoPathOperation(operation) && (typeof destination !== 'string' || destination.trim() === '')) {
    return {
      allowed: false,
      decision: 'deny',
      tier: 'UNKNOWN',
      zone: 'outside',
      reason: `${operation} requires both source and destination paths`,
      resolvedTarget: source,
    };
  }

  let resolvedTarget;
  let resolvedDest;
  try {
    resolvedTarget = resolvePhysicalPath(source);
    if (typeof destination === 'string' && destination.trim() !== '') {
      resolvedDest = resolvePhysicalPath(destination);
    }
  } catch (error) {
    return {
      allowed: false,
      decision: 'deny',
      tier: 'UNKNOWN',
      zone: 'outside',
      reason: `path resolution failed: ${error && error.message ? error.message : String(error)}`,
      resolvedTarget: source,
    };
  }

  const tier = operation === 'unknown' ? 'UNKNOWN' : tierForOperation(operation, params);
  const roles = operationRoles(operation, resolvedDest !== undefined);
  // A rename or recursive removal of an ancestor also changes the store.
  // Check both endpoints before asking the destructive-action reviewer.
  const storage = policy.protectedStoragePath;
  if (storage && ((roles.source === 'remove' || params.overwrite === true) && isPathUnder(storage, resolvedTarget) ||
      resolvedDest && isPathUnder(storage, resolvedDest))) {
    return decideResolvedOperation(tier, [{ zone: 'hard_redline', redlineMatch: 'dir:' + storage }],
      resolvedTarget, resolvedDest);
  }
  const plainDirectoryWrite = operation === 'write' && tier === 'WRITE' && resolvedDest === undefined;
  const reports = [classifyOnePath(resolvedTarget, roles.source, policy, sessionDirs, isUnderAny, plainDirectoryWrite)];
  if (resolvedDest !== undefined && roles.destination) {
    reports.push(classifyOnePath(resolvedDest, roles.destination, policy, sessionDirs));
  }

  return decideResolvedOperation(tier, reports, resolvedTarget, resolvedDest);
}

function decideResolvedOperation(tier, reports, resolvedTarget, resolvedDest) {
  const hard = reports.find((report) => report.zone === 'hard_redline');
  if (hard) {
    return {
      allowed: false,
      decision: 'deny',
      tier,
      zone: 'hard_redline',
      reason: `hard redline: ${hard.redlineMatch || 'protected location'}`,
      resolvedTarget,
      ...(resolvedDest !== undefined ? { resolvedDest } : {}),
      ...(hard.redlineMatch ? { redlineMatch: hard.redlineMatch } : {}),
    };
  }

  const zonePriority = { work_zone: 1, session_dir: 2, outside: 3, soft_protected: 4, hard_redline: 5 };
  const zone = reports.reduce(
    (worst, report) => (zonePriority[report.zone] > zonePriority[worst] ? report.zone : worst),
    'work_zone',
  );

  if (tier === 'UNKNOWN') {
    return {
      allowed: false,
      decision: 'deny',
      tier,
      zone,
      reason: 'unknown operation/tier is not auto-approved',
      resolvedTarget,
      ...(resolvedDest !== undefined ? { resolvedDest } : {}),
    };
  }

  const outside = reports.find((report) => report.zone === 'outside');
  if (outside && tier !== 'READ') {
    return {
      allowed: false,
      decision: 'ask',
      tier,
      zone,
      reason: 'path is outside the configured work zone',
      resolvedTarget,
      ...(resolvedDest !== undefined ? { resolvedDest } : {}),
    };
  }

  const softWrite = reports.find(
    (report) => report.zone === 'soft_protected' && report.role !== 'read',
  );
  if (softWrite) {
    return {
      allowed: false,
      decision: 'ask',
      tier,
      zone,
      reason: 'soft-protected path requires review or confirmation',
      resolvedTarget,
      ...(resolvedDest !== undefined ? { resolvedDest } : {}),
    };
  }

  if (tier === 'DESTRUCTIVE') {
    return {
      allowed: false,
      decision: 'ask',
      tier,
      zone,
      reason: 'destructive operation requires review or confirmation',
      resolvedTarget,
      ...(resolvedDest !== undefined ? { resolvedDest } : {}),
    };
  }

  return {
    allowed: true,
    decision: 'allow',
    tier,
    zone,
    reason: 'inside configured work zone',
    resolvedTarget,
    ...(resolvedDest !== undefined ? { resolvedDest } : {}),
  };
}

// A snapshot belongs to one directory listing. Mutating operations never use it.
async function createTreeReadEvaluator(policyConfig, sessionDirs = []) {
  const policy = policyConfig
    ? normalizePolicy(policyConfig, policyConfig.dataDir)
    : loadAgentSecurityPolicy(process.env.MAESTRO_USER_DATA);
  const roots = [...new Set([...policy.hardRedlineDirs, ...policy.softProtectedDirs,
    ...policy.workDirs, ...sessionDirs, ...(policy.protectedStoragePath ? [policy.protectedStoragePath] : [])])];
  const prepared = new Map();
  const ancestors = new Map();
  const rootPaths = new Map();

  async function identity(target) {
    try {
      const { dev, ino } = await fs.promises.stat(target, { bigint: true });
      return dev + ':' + ino;
    } catch {
      return null;
    }
  }

  // Missing default roots are common. Resolve their nearest existing ancestor
  // once, preserving the physical location of a junction above a missing leaf.
  function rootPath(target) {
    if (!rootPaths.has(target)) {
      rootPaths.set(target, fs.promises.realpath(target).catch(async error => {
        const parent = path.dirname(target);
        if (!['ENOENT', 'ENOTDIR'].includes(error.code) || parent === target) return target;
        return path.join(await rootPath(parent), path.basename(target));
      }));
    }
    return rootPaths.get(target);
  }

  await Promise.all(roots.map(async root => {
    const physical = await rootPath(path.resolve(root));
    prepared.set(root, { physical, id: await identity(physical) });
  }));

  return async function evaluateTreeEntry(spec) {
    if (!['tree', 'read'].includes(spec.operation) || spec.destPath || spec.destination) {
      throw new TypeError('Directory scan context supports only single-path reads');
    }
    let physical;
    try {
      // Resolve the entry live; a dirent can become a junction after readdir.
      physical = await fs.promises.realpath(spec.targetPath);
    } catch {
      return { allowed: false, decision: 'deny', tier: 'READ', zone: 'outside',
        resolvedTarget: spec.targetPath, reason: 'Cannot resolve directory entry' };
    }
    const ids = new Set();
    let current = physical;
    for (;;) {
      const cachedParent = current !== physical && !spec.isSymlink;
      let id = cachedParent ? ancestors.get(current) : undefined;
      if (id === undefined) {
        id = await identity(current);
        if (cachedParent || (spec.isDirectory && current === physical)) ancestors.set(current, id);
      }
      if (id !== null) ids.add(id);
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
    function under(target, candidates) {
      return candidates.find(root => {
        const entry = prepared.get(root);
        return lexicalIsUnder(target, entry.physical) || ids.has(entry.id);
      });
    }
    const report = classifyOnePath(physical, 'read', policy, sessionDirs, under);
    return decideResolvedOperation('READ', [report], physical);
  };
}

module.exports = {
  DEFAULT_DATA_DIR,
  DEFAULT_POLICY_CONFIG,
  DECISIONS,
  TIERS,
  ZONES,
  evaluateFileOperation,
  createTreeReadEvaluator,
  getEffectiveAdditionalDirs,
  isPathUnder,
  isUnderAny,
  isUnderProtectedPath,
  matchSensitiveName,
  loadSecurityPolicy,
  loadAgentSecurityPolicy,
  agentPolicyFromSnapshot,
  loadStorageSelectionPolicy,
  normalizePolicy,
  resolvePhysicalPath,
  saveSecurityPolicy,
  securityPolicyPath,
  setProviderSandboxConsent,
};
