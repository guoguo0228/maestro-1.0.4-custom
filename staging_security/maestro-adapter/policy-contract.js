'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const COMPRESSION_MAX_BYTES = 1024 * 1024 * 1024; // 1 GiB
const COMPRESSION_MAX_FILES = 50000;
const DEFAULT_DIRECTORY_SIZE_MAX_DEPTH = 20;

const SENSITIVE_FILENAMES = new Set([
  '.env',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.git-credentials',
  '.dockercfg',
  'credentials.json',
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  'id_dsa',
  'ntuser.dat',
]);

const SENSITIVE_EXTENSIONS = ['.pem', '.key', '.pfx', '.p12', '.kdbx'];

function isWindowsPlatform(platform = process.platform) {
  return platform === 'win32';
}

/**
 * Strip Windows extended-length path prefixes (`\\?\` / `\\?\UNC\`) so rules
 * cannot be bypassed via verbatim device syntax.
 */
function stripVerbatimPrefix(rawPath) {
  if (typeof rawPath !== 'string') return '';
  let trimmed = rawPath.trim();
  if (/^\\\\\?\\UNC\\/i.test(trimmed)) {
    return '\\\\' + trimmed.slice(8);
  }
  if (/^\\\\\?\\[A-Za-z]:/.test(trimmed)) {
    return trimmed.slice(4);
  }
  return trimmed;
}

function expandEnvVars(pattern, env = process.env, homeDir = os.homedir()) {
  if (typeof pattern !== 'string') return '';
  const map = {
    USERPROFILE: homeDir,
    HOME: homeDir,
    APPDATA: env.APPDATA || path.join(homeDir, 'AppData', 'Roaming'),
    LOCALAPPDATA: env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local'),
    WINDIR: env.WINDIR || 'C:\\Windows',
    SYSTEMROOT: env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows',
    PROGRAMFILES: env.ProgramFiles || 'C:\\Program Files',
    'PROGRAMFILES(X86)': env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
    PROGRAMDATA: env.ProgramData || 'C:\\ProgramData',
    ...env,
  };
  return pattern.replace(/%([^%]+)%/g, (full, name) => {
    const key = Object.keys(map).find((k) => k.toLowerCase() === name.toLowerCase());
    return key ? map[key] : full;
  });
}

function normalizeComparablePath(targetPath, platform = process.platform) {
  const cleaned = stripVerbatimPrefix(String(targetPath || ''));
  if (!cleaned) return '';
  const pathApi = isWindowsPlatform(platform) ? path.win32 : path.posix;
  let resolved = pathApi.normalize(cleaned);
  // Keep root trailing slash (`D:\` or `/`), strip non-root trailing separators.
  const parsed = pathApi.parse(resolved);
  if (resolved.length > parsed.root.length) {
    resolved = resolved.replace(/[\\/]+$/, '');
  }
  return isWindowsPlatform(platform) ? resolved.toLowerCase() : resolved;
}

/**
 * Resolve `targetPath` through symlinks/junctions even when trailing leaf
 * segments do not yet exist (walk up to deepest existing ancestor, call
 * `realpathSync.native`, then re-attach remaining segments).
 */
function resolveRealPathBestEffort(targetPath, options = {}) {
  const fsImpl = options.fsImpl || fs;
  const platform = options.platform || process.platform;
  const pathApi = isWindowsPlatform(platform) ? path.win32 : path.posix;
  const stripped = stripVerbatimPrefix(String(targetPath || ''));
  if (!stripped) return '';
  const abs = options.baseDir
    ? pathApi.resolve(options.baseDir, stripped)
    : pathApi.resolve(stripped);

  const realpathFn =
    typeof fsImpl.realpathSync?.native === 'function'
      ? fsImpl.realpathSync.native.bind(fsImpl)
      : typeof fsImpl.realpathSync === 'function'
        ? fsImpl.realpathSync.bind(fsImpl)
        : null;

  if (!realpathFn) {
    return pathApi.normalize(abs);
  }

  let cursor = abs;
  const pending = [];
  for (;;) {
    try {
      const real = realpathFn(cursor);
      const cleanReal = stripVerbatimPrefix(real);
      return pending.length > 0
        ? pathApi.join(cleanReal, ...pending.reverse())
        : pathApi.normalize(cleanReal);
    } catch {
      const parent = pathApi.dirname(cursor);
      if (parent === cursor) {
        return pathApi.normalize(abs);
      }
      pending.push(pathApi.basename(cursor));
      cursor = parent;
    }
  }
}

function isPathWithin(targetPath, baseDir, platform = process.platform) {
  const normTarget = normalizeComparablePath(targetPath, platform);
  const normBase = normalizeComparablePath(baseDir, platform);
  if (!normTarget || !normBase) return false;
  if (normTarget === normBase) return true;
  const sep = isWindowsPlatform(platform) ? '\\' : '/';
  const prefix = normBase.endsWith(sep) ? normBase : normBase + sep;
  return normTarget.startsWith(prefix);
}

function defaultBoundaryConfig(options = {}) {
  const env = options.env || process.env;
  const homeDir = options.homeDir || env.USERPROFILE || os.homedir();
  const appData = env.APPDATA || path.win32.join(homeDir, 'AppData', 'Roaming');
  const localAppData = env.LOCALAPPDATA || path.win32.join(homeDir, 'AppData', 'Local');

  return {
    workZones: [],
    softProtectedPaths: [],
    hardRedlinePaths: [
      env.WINDIR || 'C:\\Windows',
      env.ProgramFiles || 'C:\\Program Files',
      env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
      env.ProgramData || 'C:\\ProgramData',
      'C:\\Program Files\\Maestro 1.0.4',
      options.userDataDir || path.win32.join(appData, 'Maestro'),
      path.win32.join(homeDir, '.ssh'),
      path.win32.join(homeDir, '.aws'),
      path.win32.join(homeDir, '.gnupg'),
      path.win32.join(homeDir, '.codex'),
      path.win32.join(homeDir, '.gemini'),
      path.win32.join(homeDir, 'NTUSER.DAT'),
      path.win32.join(localAppData, 'Google', 'Chrome', 'User Data'),
      path.win32.join(localAppData, 'Microsoft', 'Edge', 'User Data'),
      path.win32.join(appData, 'Mozilla', 'Firefox', 'Profiles'),
    ],
  };
}

function isSensitiveFilename(resolvedPath, platform = process.platform) {
  const pathApi = isWindowsPlatform(platform) ? path.win32 : path.posix;
  const base = pathApi.basename(resolvedPath).toLowerCase();
  if (!base) return false;
  if (SENSITIVE_FILENAMES.has(base)) return true;
  if (base.startsWith('.env.') && !/^\.env\.(example|template|sample)$/.test(base)) {
    return true;
  }
  return SENSITIVE_EXTENSIONS.some((ext) => base.endsWith(ext));
}

function inferTier(operation) {
  const op = String(operation || '').toLowerCase();
  if (['read', 'readdir', 'tree', 'stat', 'count', 'size', 'search', 'list'].includes(op)) {
    return 'READ';
  }
  if (['write', 'mkdir', 'copy', 'rename', 'compress', 'create', 'edit'].includes(op)) {
    return 'WRITE';
  }
  if (['delete', 'deletemany', 'unlink', 'rm', 'rmdir', 'trash', 'purge'].includes(op)) {
    return 'DESTRUCTIVE';
  }
  return 'UNKNOWN';
}

function normalizeEvaluationResult(raw, fallbackTarget = '') {
  if (!raw || typeof raw !== 'object') {
    return {
      allowed: false,
      decision: 'deny',
      tier: 'UNKNOWN',
      zone: 'outside',
      reason: 'Policy evaluator returned an empty or invalid response.',
      resolvedTarget: fallbackTarget,
    };
  }
  const decision = raw.decision === 'allow' || raw.decision === 'deny' || raw.decision === 'ask'
    ? raw.decision
    : (raw.allowed ? 'allow' : 'deny');
  return {
    allowed: decision === 'allow' && raw.allowed !== false,
    decision,
    tier: raw.tier || 'UNKNOWN',
    zone: raw.zone || 'outside',
    reason: raw.reason || (decision === 'allow' ? 'Allowed by policy' : 'Blocked by security policy'),
    resolvedTarget: raw.resolvedTarget || fallbackTarget,
    ...(raw.resolvedDest ? { resolvedDest: raw.resolvedDest } : {}),
    ...(raw.redlineMatch ? { redlineMatch: raw.redlineMatch } : {}),
  };
}

/**
 * Schema A Option A default/fallback file-policy evaluator matching Module A's
 * `evaluateFileOperation` contract. Used automatically when no external Module A
 * evaluator is injected.
 */
function createDefaultFilePolicyEvaluator(config = {}) {
  const defaults = defaultBoundaryConfig(config);
  const env = config.env || process.env;
  const homeDir = config.homeDir || env.USERPROFILE || os.homedir();
  const platform = config.platform || process.platform;
  const fsImpl = config.fsImpl || fs;

  const expandList = (list) =>
    (Array.isArray(list) ? list : [])
      .map((item) => expandEnvVars(item, env, homeDir))
      .filter(Boolean)
      .map((item) => resolveRealPathBestEffort(item, { fsImpl, platform }));

  const workZones = expandList([...defaults.workZones, ...(config.extraWorkZones || [])]);
  const hardRedlines = expandList([...defaults.hardRedlinePaths, ...(config.extraHardRedlines || [])]);
  const softProtected = expandList([...defaults.softProtectedPaths, ...(config.extraSoftProtectedPaths || [])]);

  function inspectSinglePath(rawPath, sessionDir, tier) {
    const resolved = resolveRealPathBestEffort(rawPath, { fsImpl, platform });
    if (!resolved) {
      return {
        resolved: '',
        zone: 'outside',
        decision: 'deny',
        reason: 'Empty or unresolvable target path.',
      };
    }

    for (const redline of hardRedlines) {
      if (isPathWithin(resolved, redline, platform)) {
        return {
          resolved,
          zone: 'hard_redline',
          decision: 'deny',
          redlineMatch: redline,
          reason: `Hard redline protected path: ${redline}`,
        };
      }
    }

    if (isSensitiveFilename(resolved, platform)) {
      return {
        resolved,
        zone: 'hard_redline',
        decision: 'deny',
        redlineMatch: resolved,
        reason: `Sensitive credential file is protected by hard redline: ${path.basename(resolved)}`,
      };
    }

    if (config.syncPathMode && isPathWithin(resolved, homeDir, platform) && !workZones.some((w) => isPathWithin(resolved, w, platform))) {
      const appData = expandEnvVars('%APPDATA%', env, homeDir);
      const localAppData = expandEnvVars('%LOCALAPPDATA%', env, homeDir);
      if (isPathWithin(resolved, appData, platform) || isPathWithin(resolved, localAppData, platform)) {
        return {
          resolved,
          zone: 'hard_redline',
          decision: 'deny',
          redlineMatch: resolved,
          reason: 'Application credential/profile data cannot be used as a sync storage directory.',
        };
      }
    }

    for (const soft of softProtected) {
      if (isPathWithin(resolved, soft, platform)) {
        if (tier === 'READ') {
          return {
            resolved,
            zone: 'soft_protected',
            decision: 'allow',
            reason: 'Read inside soft-protected asset directory is permitted.',
          };
        }
        return {
          resolved,
          zone: 'soft_protected',
          decision: 'ask',
          reason: `Target is inside soft-protected asset directory (${soft}); confirmation required before modification.`,
        };
      }
    }

    if (sessionDir) {
      const resolvedSession = resolveRealPathBestEffort(sessionDir, { fsImpl, platform });
      if (isPathWithin(resolved, resolvedSession, platform)) {
        return {
          resolved,
          zone: 'session_dir',
          decision: 'allow',
          reason: 'Target is within the active session directory.',
        };
      }
    }

    if (workZones.some((zone) => isPathWithin(resolved, zone, platform))) {
      return {
        resolved,
        zone: 'work_zone',
        decision: 'allow',
        reason: 'Target is within configured Schema A work zone.',
      };
    }

    if (tier === 'READ' && config.allowReadOutsideWorkZone) {
      return {
        resolved,
        zone: 'outside',
        decision: 'allow',
        reason: 'Read permitted by configuration.',
      };
    }

    return {
      resolved,
      zone: 'outside',
      decision: 'ask',
      reason: `Target is outside configured work zones (${resolved}); confirmation required.`,
    };
  }

  return function evaluateFileOperation(opSpec = {}) {
    const tier = opSpec.tier || inferTier(opSpec.operation);
    const primary = inspectSinglePath(opSpec.targetPath, opSpec.sessionDir, tier);
    let secondary = null;
    if (opSpec.destPath) {
      secondary = inspectSinglePath(opSpec.destPath, opSpec.sessionDir, 'WRITE');
    }

    const severityRank = { deny: 3, ask: 2, allow: 1 };
    const chosen = secondary && severityRank[secondary.decision] > severityRank[primary.decision]
      ? secondary
      : primary;

    return {
      allowed: chosen.decision === 'allow',
      decision: chosen.decision,
      tier,
      zone: chosen.zone,
      reason: chosen.reason,
      resolvedTarget: primary.resolved,
      ...(secondary ? { resolvedDest: secondary.resolved } : {}),
      ...(chosen.redlineMatch ? { redlineMatch: chosen.redlineMatch } : {}),
    };
  };
}

module.exports = {
  COMPRESSION_MAX_BYTES,
  COMPRESSION_MAX_FILES,
  DEFAULT_DIRECTORY_SIZE_MAX_DEPTH,
  SENSITIVE_FILENAMES,
  SENSITIVE_EXTENSIONS,
  stripVerbatimPrefix,
  expandEnvVars,
  normalizeComparablePath,
  resolveRealPathBestEffort,
  isPathWithin,
  defaultBoundaryConfig,
  isSensitiveFilename,
  inferTier,
  normalizeEvaluationResult,
  createDefaultFilePolicyEvaluator,
};
