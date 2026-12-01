'use strict';

/**
 * Session/launch boundary helpers.
 *
 * `resolveEffectiveSessionDirs` turns the many places a directory can come from
 * (Schema A defaults, user work dirs, per-session grants, group workspace,
 * group chat folder) into two views:
 *   - `promptDirs`: the full read/write nuance rendered into the system prompt;
 *   - `cliAddDirs`: only roots safe to hand to a native `--add-dir`.
 *
 * A hard redline is filtered before either view. A soft-protected directory is
 * always downgraded to read-only and is never put in `cliAddDirs`, so a session
 * grant cannot silently widen write access to Maestro's own source tree.
 *
 * Pure CommonJS; no Electron or renderer imports.
 */

const os = require('node:os');
const path = require('node:path');

const {
  evaluateFileOperation,
  isUnderAny,
  DEFAULT_POLICY_CONFIG,
  loadSecurityPolicy,
  normalizePolicy,
  resolvePhysicalPath,
} = require('./path-boundary');

const READ_ONLY_MODES = new Set(['readonly', 'read-only', 'read_only']);

function expandHome(raw) {
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    return path.join(os.homedir(), raw.slice(2));
  }
  return raw;
}

function normalizeInput(input, cwd) {
  if (typeof input === 'string') {
    const expanded = expandHome(input.trim());
    if (!expanded) return null;
    const absolute = path.isAbsolute(expanded)
      ? expanded
      : path.resolve(cwd || process.cwd(), expanded);
    return { path: absolute, read: true, write: true, description: '' };
  }
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return null;
  const rawPath = input.path ?? input.dir ?? input.directory;
  if (typeof rawPath !== 'string' || rawPath.trim() === '') return null;
  const expanded = expandHome(rawPath.trim());
  const absolute = path.isAbsolute(expanded)
    ? expanded
    : path.resolve(cwd || process.cwd(), expanded);
  return {
    path: absolute,
    read: input.read === true,
    write: input.write === true,
    description: typeof input.description === 'string' ? input.description.trim() : '',
  };
}

function pathKey(physicalPath) {
  return process.platform === 'win32' ? physicalPath.toLowerCase() : physicalPath;
}

function resolveEffectiveSessionDirs(params = {}) {
  const dataDir = params.dataDir || params.policyConfig?.dataDir;
  const policy = params.policyConfig
    ? normalizePolicy(params.policyConfig, dataDir)
    : loadSecurityPolicy(dataDir);

  const candidates = [];
  for (const workDir of policy.workDirs || []) {
    const normalized = normalizeInput(workDir, params.cwd);
    if (normalized) candidates.push({ ...normalized, source: 'work_zone' });
  }
  if (params.cwd !== undefined) {
    const cwd = normalizeInput(params.cwd, params.cwd);
    if (cwd) candidates.push({ ...cwd, source: 'cwd' });
  }
  for (const entry of params.sessionAdditionalDirectories || []) {
    const normalized = normalizeInput(entry, params.cwd);
    if (normalized) candidates.push({ ...normalized, source: 'session' });
  }
  for (const raw of [params.groupWorkspaceDir, params.groupChatFolder]) {
    if (raw === undefined || raw === null || raw === '') continue;
    const normalized = normalizeInput(raw, params.cwd);
    if (normalized) candidates.push({ ...normalized, source: 'group' });
  }

  const entries = new Map();
  const filteredRedlines = [];
  const downgradedSoftProtected = [];
  const warnings = [];
  const warningSet = new Set();

  const warn = (message) => {
    if (!warningSet.has(message)) {
      warningSet.add(message);
      warnings.push(message);
    }
  };

  for (const candidate of candidates) {
    let physical;
    try {
      physical = resolvePhysicalPath(candidate.path);
    } catch (error) {
      warn(`skipped unresolvable session directory: ${candidate.path} (${error && error.message ? error.message : String(error)})`);
      continue;
    }

    const evaluation = evaluateFileOperation({
      operation: 'read',
      path: physical,
      policyConfig: policy,
      dataDir,
    });
    if (evaluation.zone === 'hard_redline') {
      filteredRedlines.push(physical);
      warn(`filtered hard-redline directory: ${physical}`);
      continue;
    }

    const soft = isUnderAny(physical, policy.softProtectedDirs) !== null;
    const key = pathKey(physical);
    const existing = entries.get(key);
    if (existing) {
      existing.read = existing.read || candidate.read;
      existing.write = existing.write || candidate.write;
      existing.soft = existing.soft || soft;
      if (!existing.description && candidate.description) existing.description = candidate.description;
      if (candidate.source === 'cwd') existing.sources.add('cwd');
      else existing.sources.add(candidate.source);
      continue;
    }

    entries.set(key, {
      path: physical,
      read: candidate.read,
      write: candidate.write,
      description: candidate.description,
      soft,
      sources: new Set([candidate.source]),
    });
  }

  const promptDirs = [];
  const cliAddDirs = [];
  for (const entry of entries.values()) {
    if (entry.soft) {
      entry.read = true;
      entry.write = false;
      if (!downgradedSoftProtected.includes(entry.path)) downgradedSoftProtected.push(entry.path);
      warn(`soft-protected directory downgraded to read-only: ${entry.path}`);
    }
    const publicEntry = {
      path: entry.path,
      read: entry.read,
      write: entry.write,
      ...(entry.description ? { description: entry.description } : {}),
    };
    promptDirs.push(publicEntry);
    if (entry.write) cliAddDirs.push({ ...publicEntry });
  }

  return {
    promptDirs,
    cliAddDirs,
    cliDirPaths: cliAddDirs.map((entry) => entry.path),
    filteredRedlines: [...new Set(filteredRedlines)],
    downgradedSoftProtected: [...new Set(downgradedSoftProtected)],
    warnings,
    policyConfig: policy,
  };
}

function evaluateCliSpawnBoundary(params = {}) {
  if (params.isSshEnabled === true) {
    return {
      agentId: params.agentId,
      blocked: false,
      decision: 'allow',
      requiresConfirmation: false,
      sshSkipped: true,
      resolvedCwd: null,
      warnings: ['SSH remote path is not checked against the local filesystem boundary'],
    };
  }

  const dataDir = params.dataDir || params.policyConfig?.dataDir;

  if (typeof params.cwd !== 'string' || params.cwd.trim() === '' || params.cwd.includes('\0')) {
    return {
      agentId: params.agentId,
      blocked: true,
      decision: 'deny',
      requiresConfirmation: false,
      resolvedCwd: null,
      reason: 'working directory is empty, relative, or contains NUL',
      warnings: [],
    };
  }
  if (!path.isAbsolute(params.cwd)) {
    return {
      agentId: params.agentId,
      blocked: true,
      decision: 'deny',
      requiresConfirmation: false,
      resolvedCwd: null,
      reason: 'working directory must be an absolute local path',
      warnings: [],
    };
  }

  const policy = params.policyConfig
    ? normalizePolicy(params.policyConfig, dataDir)
    : loadSecurityPolicy(dataDir);

  let resolvedCwd;
  try {
    resolvedCwd = resolvePhysicalPath(params.cwd);
  } catch (error) {
    return {
      agentId: params.agentId,
      blocked: true,
      decision: 'deny',
      requiresConfirmation: false,
      resolvedCwd: null,
      reason: `working directory cannot be resolved: ${error && error.message ? error.message : String(error)}`,
      warnings: [],
    };
  }

  const effectiveDirs = resolveEffectiveSessionDirs({
    policyConfig: policy,
    dataDir,
    cwd: resolvedCwd,
    sessionAdditionalDirectories: params.additionalDirs || [],
  });
  // Selecting a cwd starts a conversation. Tool effects are evaluated at execution time.
  return {
    agentId: params.agentId,
    blocked: false,
    decision: 'allow',
    requiresConfirmation: false,
    resolvedCwd,
    reason: 'Session working directory resolved',
    warnings: effectiveDirs.warnings,
    effectiveDirs,
  };
}

module.exports = {
  DEFAULT_POLICY_CONFIG,
  READ_ONLY_MODES,
  evaluateCliSpawnBoundary,
  resolveEffectiveSessionDirs,
};
