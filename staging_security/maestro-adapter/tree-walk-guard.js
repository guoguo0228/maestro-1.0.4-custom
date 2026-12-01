'use strict';

const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');
const {
  COMPRESSION_MAX_BYTES,
  COMPRESSION_MAX_FILES,
  DEFAULT_DIRECTORY_SIZE_MAX_DEPTH,
  isSensitiveFilename,
  normalizeComparablePath,
  stripVerbatimPrefix,
  resolveRealPathBestEffort,
  normalizeEvaluationResult,
  createDefaultFilePolicyEvaluator,
} = require('./policy-contract');

const ALWAYS_VISIBLE_FILES = new Set(['.maestro']);
const DEFAULT_IGNORE_PATTERNS = ['.git', 'node_modules', '__pycache__', '.venv', 'venv', 'dist'];

class PolicyBlockedError extends Error {
  constructor(evaluation, message) {
    super(message || evaluation?.reason || 'Operation blocked by Maestro security policy');
    this.name = 'PolicyBlockedError';
    this.code = 'MAESTRO_POLICY_DENIED';
    this.evaluation = evaluation;
  }
}

class CompressionLimitError extends Error {
  constructor(message, stats) {
    super(message);
    this.name = 'CompressionLimitError';
    this.code = 'COMPRESSION_LIMIT_EXCEEDED';
    this.stats = stats;
  }
}

function defaultCompileIgnore(patterns) {
  const literals = new Set();
  const globs = [];
  for (const raw of patterns || []) {
    if (typeof raw !== 'string' || !raw) continue;
    if (raw.includes('*') || raw.includes('?')) {
      const escaped = raw
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.');
      globs.push(new RegExp(`^${escaped}$`, 'i'));
    } else {
      literals.add(raw.toLowerCase());
    }
  }
  return (name) => {
    if (literals.has(name.toLowerCase())) return true;
    return globs.some((rx) => rx.test(name));
  };
}

function defaultParseGitignore(content) {
  const out = [];
  for (const line of String(content || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('!')) continue;
    out.push(trimmed.replace(/^\/+|\/+$/g, ''));
  }
  return out;
}

async function resolveDirentKind(entry, fullPath, fsPromises) {
  const isSymlink = typeof entry.isSymbolicLink === 'function' && entry.isSymbolicLink();
  if (!isSymlink) {
    return {
      isDirectory: typeof entry.isDirectory === 'function' && entry.isDirectory(),
      isFile: typeof entry.isFile === 'function' && entry.isFile(),
      isSymlink: false,
      isBrokenSymlink: false,
    };
  }
  try {
    const stat = await fsPromises.stat(fullPath);
    return {
      isDirectory: stat.isDirectory(),
      isFile: !stat.isDirectory(),
      isSymlink: true,
      isBrokenSymlink: false,
    };
  } catch {
    return {
      isDirectory: false,
      isFile: false,
      isSymlink: true,
      isBrokenSymlink: true,
    };
  }
}

function createEvaluator(options = {}) {
  if (typeof options.evaluateFileOperation === 'function') {
    return options.evaluateFileOperation;
  }
  return createDefaultFilePolicyEvaluator(options.policyConfig || {});
}

function evaluateSync(evaluator, opSpec) {
  const raw = evaluator(opSpec);
  return normalizeEvaluationResult(raw, opSpec.targetPath);
}

async function evaluateAsync(evaluator, opSpec) {
  const raw = await evaluator(opSpec);
  return normalizeEvaluationResult(raw, opSpec.targetPath);
}

/**
 * Walk a local directory tree with `realpath` symlink/junction cycle detection
 * and hard-redline directory pruning.
 */
async function walkGuardedFileTree(rootPath, options = {}) {
  const fsSync = options.fsImpl || fs;
  const fsPromises = options.fsPromises || fsSync.promises || fsp;
  const maxDepth = Number.isFinite(options.maxDepth)
    ? Math.max(1, Math.min(20, Math.floor(options.maxDepth)))
    : DEFAULT_DIRECTORY_SIZE_MAX_DEPTH;
  const maxEntries = Number.isFinite(options.maxEntries) && options.maxEntries > 0
    ? Math.floor(options.maxEntries)
    : 100000;
  const alwaysVisible = options.alwaysVisibleFiles || ALWAYS_VISIBLE_FILES;
  const signal = options.signal;
  signal?.throwIfAborted();
  const expanded = new Set(options.expandedPaths || []);
  const evaluator = options.createReadEvaluator
    ? await options.createReadEvaluator(options.policyConfig, options.sessionDir ? [options.sessionDir] : [])
    : createEvaluator(options);
  let yieldAt = performance.now() + 8;
  const parseGitignore = options.parseGitignoreContent || defaultParseGitignore;

  const rootEval = await evaluateAsync(evaluator, {
    operation: 'tree',
    targetPath: rootPath,
    sessionDir: options.sessionDir,
    policyConfig: options.policyConfig,
  });
  if (rootEval.decision === 'deny' || (!rootEval.allowed && rootEval.decision !== 'ask')) {
    throw new PolicyBlockedError(rootEval);
  }

  const logicalRoot = rootPath;
  rootPath = rootEval.resolvedTarget || rootPath;
  signal?.throwIfAborted();
  let effectivePatterns = Array.isArray(options.ignorePatterns)
    ? [...options.ignorePatterns]
    : [...DEFAULT_IGNORE_PATTERNS];
  if (options.honorGitignore) {
    try {
      const ignorePath = path.join(rootPath, '.gitignore');
      const ignoreEval = await evaluateAsync(evaluator, {
        operation: 'read', targetPath: ignorePath, policyConfig: options.policyConfig, isSymlink: true,
      });
      const content = ignoreEval.allowed && await fsPromises.readFile(ignoreEval.resolvedTarget || ignorePath, 'utf-8');
      if (content) effectivePatterns = [...effectivePatterns, ...parseGitignore(content)];
    } catch {
      // Optional .gitignore missing or unreadable
    }
  }
  const ignoreMatcher = typeof options.shouldIgnore === 'function'
    ? (name) => options.shouldIgnore(name, effectivePatterns)
    : defaultCompileIgnore(effectivePatterns);

  const visitedDirs = new Set();
  const prunedPaths = [];
  const state = {
    filesFound: 0,
    directoriesScanned: 0,
    truncated: false,
  };

  async function tryRealPath(targetPath) {
    try {
      return await fsPromises.realpath(targetPath);
    } catch {
      return resolveRealPathBestEffort(targetPath, { fsImpl: fsSync });
    }
  }

  const rootReal = await tryRealPath(rootPath);
  visitedDirs.add(normalizeComparablePath(rootReal));

  async function walkDir(dirPath, relPrefix, depth, logicalDir) {
    signal?.throwIfAborted();
    if ((depth >= maxDepth && !expanded.has(relPrefix)) || depth >= 20 || state.truncated) return [];
    let entries;
    try {
      entries = await fsPromises.readdir(dirPath, { withFileTypes: true });
    } catch {
      return [];
    }

    const nodes = [];
    for (const entry of entries) {
      if (performance.now() >= yieldAt) {
        await new Promise(resolve => setImmediate(resolve));
        yieldAt = performance.now() + 8;
      }
      signal?.throwIfAborted();
      if (state.filesFound >= maxEntries) {
        state.truncated = true;
        break;
      }
      const name = typeof entry.name === 'string' ? entry.name.normalize('NFC') : String(entry.name);
      if (!alwaysVisible.has(name) && ignoreMatcher(name)) continue;

      const physicalPath = path.join(dirPath, entry.name);
      const fullPath = path.join(logicalDir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;
      const kind = await resolveDirentKind(entry, physicalPath, fsPromises);

      const resolvedTarget = kind.isSymlink && !options.createReadEvaluator ? await tryRealPath(physicalPath) : physicalPath;
      const entryEval = await evaluateAsync(evaluator, {
        operation: kind.isDirectory ? 'tree' : 'read',
        targetPath: resolvedTarget,
        sessionDir: options.sessionDir,
        policyConfig: options.policyConfig,
        isDirectory: kind.isDirectory,
        isSymlink: kind.isSymlink,
      });

      if (entryEval.zone === 'hard_redline' || entryEval.decision === 'deny' || (kind.isSymlink && !entryEval.allowed && entryEval.decision === 'ask')) {
        prunedPaths.push({ path: fullPath, resolvedTarget: entryEval.resolvedTarget || resolvedTarget, reason: entryEval.reason });
        continue;
      }

      if (kind.isDirectory) {
        const physicalDir = options.createReadEvaluator ? entryEval.resolvedTarget : await tryRealPath(physicalPath);
        const canonicalDir = normalizeComparablePath(physicalDir);
        if (visitedDirs.has(canonicalDir)) {
          prunedPaths.push({ path: fullPath, resolvedTarget: canonicalDir, reason: 'cycle' });
          continue;
        }
        visitedDirs.add(canonicalDir);
        state.directoriesScanned += 1;
        const children = await walkDir(physicalDir, relPath, depth + 1, fullPath);
        nodes.push({
          name,
          path: relPath,
          fullPath,
          type: 'folder',
          ...(kind.isSymlink ? { isSymlink: true } : {}),
          children,
        });
      } else {
        state.filesFound += 1;
        nodes.push({
          name,
          path: relPath,
          fullPath,
          type: 'file',
          ...(kind.isSymlink ? { isSymlink: true } : {}),
          ...(kind.isBrokenSymlink ? { isBrokenSymlink: true } : {}),
        });
      }
    }
    return nodes;
  }

  const tree = await walkDir(rootPath, '', 0, logicalRoot);
  signal?.throwIfAborted();
  return {
    tree,
    truncated: state.truncated,
    filesFound: state.filesFound,
    directoriesScanned: state.directoriesScanned,
    prunedPaths,
  };
}

/**
 * Recursively measure a local directory with `realpath` cycle detection,
 * hard-redline directory pruning, and depth cap defaulting to 20.
 * When `maxBytes` / `maxFiles` are passed, aborts early with `CompressionLimitError`.
 */
async function computeGuardedDirectorySize(dirPath, options = {}) {
  const fsSync = options.fsImpl || fs;
  const fsPromises = options.fsPromises || fsSync.promises || fsp;
  const maxDepth = Number.isFinite(options.maxDepth)
    ? Math.max(1, Math.min(20, Math.floor(options.maxDepth)))
    : DEFAULT_DIRECTORY_SIZE_MAX_DEPTH;
  const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : Infinity;
  const maxFiles = Number.isFinite(options.maxFiles) ? options.maxFiles : Infinity;
  const evaluator = createEvaluator(options);
  const parseGitignore = options.parseGitignoreContent || defaultParseGitignore;

  const rootEval = await evaluateAsync(evaluator, {
    operation: 'stat',
    targetPath: dirPath,
    sessionDir: options.sessionDir,
    policyConfig: options.policyConfig,
    isDirectory: true,
  });
  if (rootEval.decision === 'deny') {
    throw new PolicyBlockedError(rootEval);
  }

  let effectivePatterns = Array.isArray(options.ignorePatterns)
    ? [...options.ignorePatterns]
    : [...DEFAULT_IGNORE_PATTERNS];
  if (options.honorGitignore) {
    try {
      const content = await fsPromises.readFile(path.join(dirPath, '.gitignore'), 'utf-8');
      if (content) effectivePatterns = [...effectivePatterns, ...parseGitignore(content)];
    } catch {
      // Optional .gitignore
    }
  }
  const ignoreMatcher = options.respectIgnore === false
    ? () => false
    : typeof options.shouldIgnore === 'function'
      ? (name) => options.shouldIgnore(name, effectivePatterns)
      : defaultCompileIgnore(effectivePatterns);

  let totalSize = 0;
  let fileCount = 0;
  let folderCount = 0;
  const visitedDirs = new Set();
  const prunedPaths = [];

  async function tryRealPath(targetPath) {
    try {
      return await fsPromises.realpath(targetPath);
    } catch {
      return resolveRealPathBestEffort(targetPath, { fsImpl: fsSync });
    }
  }

  visitedDirs.add(normalizeComparablePath(await tryRealPath(dirPath)));

  async function walkSize(currentPath, depth) {
    if (depth >= maxDepth) return;
    let entries;
    try {
      entries = await fsPromises.readdir(currentPath, { withFileTypes: true });
    } catch {
      return;
    }

    const filePaths = [];
    const subDirs = [];

    for (const entry of entries) {
      if (!ALWAYS_VISIBLE_FILES.has(entry.name) && ignoreMatcher(entry.name)) continue;
      const fullPath = path.join(currentPath, entry.name);
      const kind = await resolveDirentKind(entry, fullPath, fsPromises);
      if (options.rejectSymlinks && (kind.isSymlink || kind.isBrokenSymlink)) {
        const resolvedLinkTarget = await tryRealPath(fullPath);
        prunedPaths.push({ path: fullPath, resolvedTarget: resolvedLinkTarget, reason: 'symlink-rejected' });
        continue;
      }
      if (options.rejectSensitive && isSensitiveFilename(fullPath)) {
        prunedPaths.push({ path: fullPath, resolvedTarget: fullPath, reason: 'sensitive-file-rejected' });
        continue;
      }
      const resolvedTarget = kind.isSymlink ? await tryRealPath(fullPath) : fullPath;
      const entryEval = await evaluateAsync(evaluator, {
        operation: 'stat',
        targetPath: resolvedTarget,
        sessionDir: options.sessionDir,
        policyConfig: options.policyConfig,
        isDirectory: kind.isDirectory,
      });

      if (
        entryEval.zone === 'hard_redline' ||
        entryEval.decision === 'deny' ||
        (options.rejectUnapproved && !entryEval.allowed && entryEval.decision !== 'allow')
      ) {
        prunedPaths.push({ path: fullPath, resolvedTarget, reason: entryEval.reason });
        continue;
      }

      if (kind.isDirectory) {
        const canonical = normalizeComparablePath(await tryRealPath(fullPath));
        if (visitedDirs.has(canonical)) {
          prunedPaths.push({ path: fullPath, resolvedTarget: canonical, reason: 'cycle' });
          continue;
        }
        visitedDirs.add(canonical);
        folderCount += 1;
        subDirs.push(fullPath);
      } else if (kind.isFile) {
        fileCount += 1;
        if (fileCount > maxFiles) {
          throw new CompressionLimitError(
            `Compression exceeds maximum file count limit (${maxFiles} files).`,
            { totalSize, fileCount, folderCount, maxBytes, maxFiles },
          );
        }
        filePaths.push(fullPath);
      }
    }

    if (filePaths.length > 0) {
      const stats = await Promise.all(
        filePaths.map((p) => fsPromises.stat(p).catch(() => null)),
      );
      for (const st of stats) {
        if (st && Number.isFinite(st.size)) {
          totalSize += st.size;
          if (totalSize > maxBytes) {
            throw new CompressionLimitError(
              `Compression exceeds maximum size limit (${Math.round(maxBytes / (1024 * 1024))} MB).`,
              { totalSize, fileCount, folderCount, maxBytes, maxFiles },
            );
          }
        }
      }
    }

    for (const sub of subDirs) {
      await walkSize(sub, depth + 1);
    }
  }

  await walkSize(dirPath, 0);
  return { totalSize, fileCount, folderCount, maxDepth, prunedPaths };
}

/**
 * Pre-flight compression check enforcing 1 GiB / 50,000 file caps before running zip.
 */
async function precheckCompressionBudget(folderPath, options = {}) {
  const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : COMPRESSION_MAX_BYTES;
  const maxFiles = Number.isFinite(options.maxFiles) ? options.maxFiles : COMPRESSION_MAX_FILES;
  return computeGuardedDirectorySize(folderPath, {
    ...options,
    respectIgnore: options.respectIgnore ?? false,
    rejectSymlinks: options.rejectSymlinks ?? true,
    rejectSensitive: options.rejectSensitive ?? true,
    rejectUnapproved: options.rejectUnapproved ?? true,
    maxDepth: options.maxDepth ?? 64,
    maxBytes,
    maxFiles,
  });
}

function defaultIsInsideInstallDir(customPath, installDir) {
  if (!customPath || !installDir) return false;
  const normCustom = normalizeComparablePath(customPath);
  const normInstall = normalizeComparablePath(installDir);
  if (normCustom === normInstall) return true;
  const sep = normInstall.includes('\\') ? '\\' : '/';
  const prefix = normInstall.endsWith(sep) ? normInstall : normInstall + sep;
  return normCustom.startsWith(prefix);
}

// Resolve the nearest existing directory. Only a missing entry can be appended
// to its parent. An existing but broken link or an inaccessible ancestor fails.
function resolveStorageDirectory(target, fsImpl, pathApi) {
  let cursor = pathApi.resolve(target);
  const suffix = [];
  for (;;) {
    try {
      fsImpl.lstatSync(cursor);
    } catch (error) {
      const parent = pathApi.dirname(cursor);
      if (error.code !== 'ENOENT' || parent === cursor) throw error;
      suffix.push(pathApi.basename(cursor));
      cursor = parent;
      continue;
    }
    const physical = (fsImpl.realpathSync.native || fsImpl.realpathSync)(cursor);
    if (!fsImpl.statSync(physical).isDirectory()) throw new Error('Expected a directory');
    return pathApi.join(stripVerbatimPrefix(physical), ...suffix.reverse());
  }
}

/**
 * Validate a custom sync storage path, resolving symlinks/junctions via `realpath`
 * and blocking OS/Maestro/credential/hard-redline locations before probing disk.
 */
function validateSyncPathGuarded(customPath, options = {}) {
  const fsImpl = options.fsImpl || fs;
  const platform = options.platform || process.platform;
  const pathApi = platform === 'win32' ? path.win32 : path.posix;

  if (!customPath || typeof customPath !== 'string' || !customPath.trim()) {
    return { valid: false, reason: 'Path must be a non-empty string' };
  }

  const trimmed = customPath.trim();
  const isWinAbs = /^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.startsWith('\\\\');
  const isPosixAbs = trimmed.startsWith('/');
  if ((platform === 'win32' && !isWinAbs && !isPosixAbs) || (platform !== 'win32' && !pathApi.isAbsolute(trimmed))) {
    return { valid: false, reason: 'Path must be an absolute path' };
  }

  let resolvedPath;
  try {
    resolvedPath = resolveStorageDirectory(trimmed, fsImpl, pathApi);
  } catch {
    return { valid: false, reason: 'Storage path is inaccessible, broken or not a directory' };
  }
  if (options.isValidResolvedPath && !options.isValidResolvedPath(resolvedPath)) {
    return { valid: false, resolvedPath, reason: 'Resolved storage path is reserved' };
  }
  const parsed = pathApi.parse(resolvedPath);
  if (!parsed.root || normalizeComparablePath(resolvedPath, platform) === normalizeComparablePath(parsed.root, platform)) {
    return {
      valid: false,
      resolvedPath,
      reason: 'Cannot select filesystem root as storage directory',
    };
  }

  let physicalInstallDir;
  if (options.installDir) {
    try {
      physicalInstallDir = resolveStorageDirectory(options.installDir, fsImpl, pathApi);
    } catch {
      return { valid: false, reason: 'Cannot resolve the application install directory' };
    }
  }
  if (physicalInstallDir && defaultIsInsideInstallDir(resolvedPath, physicalInstallDir)) {
    return {
      valid: false,
      resolvedPath,
      reason: 'Cannot store data inside the Maestro application install directory',
    };
  }

  const evaluator = typeof options.evaluateFileOperation === 'function'
    ? options.evaluateFileOperation
    : createDefaultFilePolicyEvaluator({
        ...(options.policyConfig || {}),
        syncPathMode: true,
        fsImpl,
        platform,
      });

  const evaluation = evaluateSync(evaluator, {
    operation: 'write',
    targetPath: resolvedPath,
    policyConfig: options.policyConfig,
  });

  if (evaluation.zone === 'hard_redline' || evaluation.decision === 'deny') {
    return {
      valid: false,
      resolvedPath,
      decision: evaluation.decision,
      zone: evaluation.zone,
      redlineMatch: evaluation.redlineMatch,
      reason: evaluation.reason || 'Cannot select protected system or credential directory as sync storage',
    };
  }

  // The user's choice of a store is not a grant to any agent. Keep every
  // other policy decision, including requests concerning soft-protected paths.
  const outsideStorage = evaluation.decision === 'ask' && evaluation.zone === 'outside' &&
    evaluation.tier === 'WRITE' && !evaluation.redlineMatch;
  if (!evaluation.allowed && !outsideStorage) {
    return {
      valid: false,
      resolvedPath,
      decision: evaluation.decision,
      zone: evaluation.zone,
      reason: evaluation.reason || 'Sync directory is outside approved work zones and requires confirmation',
    };
  }

  if (options.verifyWritable !== false) {
    let createdProbeDir = false;
    let createdProbeFile = false;
    const probeFile = pathApi.join(resolvedPath, `.maestro-sync-probe-${process.pid}-${Date.now()}`);
    try {
      if (!fsImpl.existsSync(resolvedPath)) {
        fsImpl.mkdirSync(resolvedPath, { recursive: true });
        createdProbeDir = true;
      }
      const fd = fsImpl.openSync(probeFile, 'wx');
      createdProbeFile = true;
      fsImpl.closeSync(fd);
      fsImpl.unlinkSync(probeFile);
      createdProbeFile = false;
      if (createdProbeDir && options.keepCreatedDir === false) {
        fsImpl.rmdirSync(resolvedPath);
      }
    } catch (error) {
      try {
        if (createdProbeFile) fsImpl.unlinkSync(probeFile);
      } catch {
        // Ignore cleanup failure
      }
      return {
        valid: false,
        resolvedPath,
        reason: `Directory is not writable: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  return {
    valid: true,
    resolvedPath,
    decision: evaluation.decision,
    zone: evaluation.zone,
  };
}

module.exports = {
  ALWAYS_VISIBLE_FILES,
  DEFAULT_IGNORE_PATTERNS,
  PolicyBlockedError,
  CompressionLimitError,
  walkGuardedFileTree,
  computeGuardedDirectorySize,
  precheckCompressionBudget,
  validateSyncPathGuarded,
};
