'use strict';

const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');
const {
  COMPRESSION_MAX_BYTES,
  COMPRESSION_MAX_FILES,
  DEFAULT_DIRECTORY_SIZE_MAX_DEPTH,
  normalizeEvaluationResult,
  createDefaultFilePolicyEvaluator,
} = require('./policy-contract');
const {
  PolicyBlockedError,
  CompressionLimitError,
  walkGuardedFileTree,
  computeGuardedDirectorySize,
  precheckCompressionBudget,
} = require('./tree-walk-guard');

const DIRECTORY_SIZE_CACHE_MS = 2000;
const IMAGE_FETCH_TIMEOUT_MS = 15000;
const IMAGE_FETCH_MAX_BYTES = 25 * 1024 * 1024; // 25 MiB guard

const OP_TO_TOOL_NAME = {
  read: 'fs:readFile',
  readDir: 'fs:readDir',
  tree: 'fs:readDirTree',
  stat: 'fs:stat',
  count: 'fs:countItems',
  write: 'fs:writeFile',
  mkdir: 'fs:mkdir',
  rename: 'fs:rename',
  copy: 'fs:copyPath',
  delete: 'fs:delete',
  compress: 'fs:compressFolder',
};

function loadDefaultEgressGuard() {
  const candidates = [
    path.join(__dirname, '..', '..', 'work', 'dist', 'main', 'plugins', 'net-egress-guard.js'),
    path.join(__dirname, '..', '..', 'plugins', 'net-egress-guard.js'),
    path.join(__dirname, '..', 'plugins', 'net-egress-guard.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const mod = require(candidate);
      if (typeof mod.createEgressGuard === 'function') {
        return mod.createEgressGuard();
      }
    }
  }
  return null;
}

function getElectronTrashItem() {
  try {
    const electron = require('electron');
    if (electron?.shell && typeof electron.shell.trashItem === 'function') {
      return electron.shell.trashItem.bind(electron.shell);
    }
  } catch {
    // Not running under Electron main process
  }
  return null;
}

function isApprovedResponse(res) {
  if (res === true) return true;
  if (res && typeof res === 'object') {
    return res.approved === true || res.allowed === true || res.behavior === 'allow';
  }
  return false;
}

function buildGatewayRequestForLocalOp(opSpec, resolvedTarget, resolvedDest) {
  const op = opSpec.operation;
  const toolName = opSpec.toolName || OP_TO_TOOL_NAME[op] || `fs:${op || 'stat'}`;
  const target = resolvedTarget || path.resolve(String(opSpec.targetPath || ''));

  if (op === 'rename' || op === 'copy') {
    return {
      toolName,
      input: {
        sourcePath: target,
        destPath: resolvedDest || path.resolve(String(opSpec.destPath || '')),
        ...(opSpec.overwrite !== undefined ? { overwrite: Boolean(opSpec.overwrite) } : {}),
      },
    };
  }

  if (op === 'compress') {
    return {
      toolName,
      input: {
        path: target,
        ...(resolvedDest || opSpec.archiveDestination
          ? { destPath: resolvedDest || opSpec.archiveDestination }
          : {}),
      },
    };
  }

  return {
    toolName,
    input: {
      path: target,
      ...(opSpec.recursive !== undefined ? { recursive: Boolean(opSpec.recursive) } : {}),
      // Force permanent delete through elevated/destructive gateway handling without unknown keys
      ...(opSpec.permanent === true ? { force: true } : {}),
    },
  };
}

async function resolveUniqueZipPath(basePath, exists = fs.existsSync) {
  let candidate = `${basePath}.zip`;
  let suffix = 0;
  while (await exists(candidate)) {
    suffix += 1;
    if (suffix > 9999) {
      throw new Error(`Could not find an unused archive name for ${basePath}.zip`);
    }
    candidate = `${basePath}-${suffix}.zip`;
  }
  return candidate;
}

/**
 * Create a filesystem IPC guard wrapper implementing:
 * - Boundary / hard-redline / soft-protected evaluation via Module A's `evaluateFileOperation`
 * - Physical path pass-through (`resolvedTarget` / `resolvedDest`) to eliminate TOCTOU races
 * - Optional Module B `reviewGateway` + `approvalLedger` + Module A `auditLog` escalation
 * - Recycle Bin default routing for `fs:delete` / `fs:deleteMany`
 * - Strict `net-egress-guard` SSRF protection for `fs:fetchImageAsBase64`
 * - Depth 20 recursive directory sizing (`fs:directorySize`) with cycle/redline pruning
 * - 1 GiB / 50,000 file limit enforcement for `fs:compressFolder`
 */
function createFsGuard(options = {}) {
  const fsSync = options.fsImpl || fs;
  const fsPromises = options.fsPromises || fsSync.promises || fsp;
  const evaluator = typeof options.evaluateFileOperation === 'function'
    ? options.evaluateFileOperation
    : createDefaultFilePolicyEvaluator({
        ...(options.policyConfig || {}),
        fsImpl: fsSync,
      });

  const reviewGateway = options.reviewGateway || null;
  const approvalLedger = options.approvalLedger || null;
  const auditLog = options.auditLog || null;
  const dataDir = options.dataDir || options.policyConfig?.dataDir;

  const getPolicyConfig = typeof options.getPolicyConfig === 'function'
    ? options.getPolicyConfig
    : () => options.policyConfig;

  const getDirectorySizeMaxDepth = () => {
    if (Number.isFinite(options.directorySizeMaxDepth)) {
      return Math.max(1, Math.min(20, Math.floor(options.directorySizeMaxDepth)));
    }
    const cfg = getPolicyConfig();
    if (cfg && Number.isFinite(cfg.directorySizeMaxDepth)) {
      return Math.max(1, Math.min(20, Math.floor(cfg.directorySizeMaxDepth)));
    }
    return DEFAULT_DIRECTORY_SIZE_MAX_DEPTH;
  };

  const getCompressionMaxBytes = () => {
    if (Number.isFinite(options.compressionMaxBytes)) return options.compressionMaxBytes;
    const cfg = getPolicyConfig();
    return cfg && Number.isFinite(cfg.compressionMaxBytes) ? cfg.compressionMaxBytes : COMPRESSION_MAX_BYTES;
  };

  const getCompressionMaxFiles = () => {
    if (Number.isFinite(options.compressionMaxFiles)) return options.compressionMaxFiles;
    const cfg = getPolicyConfig();
    return cfg && Number.isFinite(cfg.compressionMaxFiles) ? cfg.compressionMaxFiles : COMPRESSION_MAX_FILES;
  };

  const isDefaultRecycleBin = () => {
    if (typeof options.defaultRecycleBin === 'boolean') return options.defaultRecycleBin;
    const cfg = getPolicyConfig();
    return cfg && typeof cfg.recycleBinEnabled === 'boolean' ? cfg.recycleBinEnabled : true;
  };

  const requirePermanentApproval = options.requirePermanentApproval !== false;
  const trashItemFn = typeof options.trashItem === 'function'
    ? options.trashItem
    : getElectronTrashItem();
  const egressGuard = options.egressGuard || loadDefaultEgressGuard();
  const logger = options.logger || console;
  const onAudit = typeof options.onAudit === 'function' ? options.onAudit : null;

  const directorySizeCache = new Map();

  async function emitAudit(entry) {
    const record = { ts: new Date().toISOString(), source: 'fs-guard', ...entry };
    if (onAudit) {
      try {
        onAudit(record);
      } catch {
        // Never break fs calls on audit hook errors
      }
    }
    if (auditLog && typeof auditLog.appendAuditEntry === 'function') {
      try {
        await auditLog.appendAuditEntry(record);
      } catch {
        // Never fail closed here for an already-decided read unless configured at gateway
      }
    }
  }

  async function runGatewayEscalation(opSpec, evaluation) {
    if (!reviewGateway || typeof reviewGateway.evaluateForApproval !== 'function') {
      return null;
    }
    const resolvedTarget = evaluation.resolvedTarget || path.resolve(String(opSpec.targetPath || ''));
    const resolvedDest = evaluation.resolvedDest ||
      (opSpec.destPath ? path.resolve(String(opSpec.destPath)) : undefined);
    const gwRequest = buildGatewayRequestForLocalOp(opSpec, resolvedTarget, resolvedDest);
    const requestId = opSpec.requestId || `fs-${crypto.randomUUID()}`;
    const subject = opSpec.subject || 'fs-ipc';
    const cwd = path.isAbsolute(String(opSpec.sessionDir || ''))
      ? opSpec.sessionDir
      : (path.isAbsolute(String(options.defaultCwd || '')) ? options.defaultCwd : path.dirname(resolvedTarget));
    const currentPolicyConfig = opSpec.policyConfig || getPolicyConfig();

    const gwContext = {
      cwd,
      subject,
      requestId,
      interactive: typeof options.approvalHandler === 'function',
      dataDir,
      policyConfig: currentPolicyConfig,
      sessionDirs: opSpec.sessionDir ? [opSpec.sessionDir] : [],
      toolBoundaryEnforced: true,
      descendantsGuarded: opSpec.operation === 'compress'
        ? opSpec.descendantsGuarded === true
        : true,
      ...(opSpec.archiveDestination ? { archiveDestination: opSpec.archiveDestination } : {}),
    };

    const { review, approval } = await reviewGateway.evaluateForApproval(gwRequest, gwContext);

    if (review.decision === 'deny') {
      return {
        ...evaluation,
        allowed: false,
        decision: 'deny',
        reason: review.reason || evaluation.reason,
        gatewayStage: review.stage,
      };
    }

    if (review.decision === 'allow') {
      return {
        ...evaluation,
        allowed: true,
        decision: 'allow',
        reason: review.reason || evaluation.reason,
        gatewayStage: review.stage,
      };
    }

    // review.decision === 'ask'
    if (typeof options.approvalHandler === 'function') {
      const promptEval = {
        ...evaluation,
        allowed: false,
        decision: 'ask',
        tier: review.tier || evaluation.tier,
        risk: review.risk,
        reason: review.reason || evaluation.reason,
        gatewayStage: review.stage,
        ...(approval ? { approval } : {}),
      };
      const reply = await options.approvalHandler(promptEval, opSpec);
      if (isApprovedResponse(reply)) {
        if (approval && approvalLedger && typeof approvalLedger.approve === 'function') {
          await approvalLedger.approve(approval.id);
          if (typeof reviewGateway.evaluate === 'function') {
            const consumed = await reviewGateway.evaluate(gwRequest, {
              ...gwContext,
              approvalRequestId: approval.id,
              approvalScopeNonce: approval.scopeNonce,
            });
            if (consumed.decision !== 'allow') {
              return {
                ...evaluation,
                allowed: false,
                decision: 'deny',
                reason: consumed.reason || 'One-time approval ledger verification failed.',
                gatewayStage: consumed.stage,
              };
            }
          }
        }
        return {
          ...evaluation,
          allowed: true,
          decision: 'allow',
          reason: 'Approved via security confirmation and ledger.',
          gatewayStage: 'ledger',
        };
      }
      if (approval && approvalLedger && typeof approvalLedger.deny === 'function') {
        await approvalLedger.deny(approval.id).catch(() => {});
      }
    }

    return {
      ...evaluation,
      allowed: false,
      decision: 'ask',
      reason: review.reason || evaluation.reason,
      gatewayStage: review.stage,
    };
  }

  async function authorizeLocalOp(opSpec) {
    // This instance is constructed in main for filesystem IPC. No renderer flag
    // can select it for an agent permission request.
    if (options.manualFileManager) {
      return { allowed: true, decision: 'allow', resolvedTarget: path.resolve(opSpec.targetPath) };
    }
    const currentPolicyConfig = opSpec.policyConfig || getPolicyConfig();
    const rawEval = await evaluator({
      ...opSpec,
      policyConfig: currentPolicyConfig,
    });
    const evaluation = normalizeEvaluationResult(rawEval, opSpec.targetPath);

    const needsPermanentConfirmation = Boolean(
      opSpec.permanent === true && requirePermanentApproval && !opSpec.permanentApproved,
    );

    if (evaluation.decision === 'deny') {
      await emitAudit({ ...opSpec, evaluation, outcome: 'denied' });
      throw new PolicyBlockedError(evaluation);
    }

    const shouldInvokeGateway = Boolean(
      reviewGateway && (
        options.alwaysUseGateway === true ||
        evaluation.decision === 'ask' ||
        needsPermanentConfirmation ||
        evaluation.zone === 'soft_protected' ||
        evaluation.zone === 'outside' ||
        opSpec.operation === 'compress'
      ),
    );

    if (shouldInvokeGateway) {
      const gwOutcome = await runGatewayEscalation(opSpec, evaluation);
      if (gwOutcome) {
        if (gwOutcome.decision === 'allow' && !needsPermanentConfirmation) {
          await emitAudit({ ...opSpec, evaluation: gwOutcome, outcome: 'approved' });
          return gwOutcome;
        }
        if (gwOutcome.decision === 'allow' && needsPermanentConfirmation && gwOutcome.gatewayStage === 'ledger') {
          await emitAudit({ ...opSpec, evaluation: gwOutcome, outcome: 'approved' });
          return gwOutcome;
        }
        if (gwOutcome.decision !== 'allow') {
          await emitAudit({ ...opSpec, evaluation: gwOutcome, outcome: 'blocked_gateway' });
          throw new PolicyBlockedError(gwOutcome);
        }
      }
    }

    if (evaluation.decision === 'ask' || needsPermanentConfirmation) {
      const promptEval = needsPermanentConfirmation && evaluation.decision === 'allow'
        ? {
            ...evaluation,
            allowed: false,
            decision: 'ask',
            tier: 'DESTRUCTIVE',
            reason: 'Permanent deletion bypasses Recycle Bin and requires explicit confirmation.',
          }
        : evaluation;

      if (typeof options.approvalHandler === 'function') {
        const reply = await options.approvalHandler(promptEval, opSpec);
        if (isApprovedResponse(reply)) {
          await emitAudit({ ...opSpec, evaluation: promptEval, outcome: 'approved' });
          return { ...promptEval, allowed: true, decision: 'allow' };
        }
      }

      await emitAudit({ ...opSpec, evaluation: promptEval, outcome: 'blocked_unapproved' });
      throw new PolicyBlockedError(promptEval);
    }

    await emitAudit({ ...opSpec, evaluation, outcome: 'allowed' });
    return evaluation;
  }

  async function deleteSingleLocalPath(targetPath, delOptions = {}, delegatePermanentDelete = null) {
    const usePermanent = delOptions.permanent === true || !isDefaultRecycleBin();
    const evaluation = await authorizeLocalOp({
      operation: 'delete',
      targetPath,
      recursive: delOptions.recursive ?? true,
      permanent: usePermanent,
      permanentApproved: delOptions.permanentApproved === true,
      sessionDir: delOptions.sessionDir,
    });

    const resolvedTarget = evaluation.resolvedTarget || path.resolve(targetPath);
    const stat = await fsPromises.lstat(resolvedTarget);

    if (!usePermanent) {
      if (typeof trashItemFn !== 'function') {
        throw new Error('Recycle Bin deletion is unavailable in this environment (trashItem missing).');
      }
      await trashItemFn(resolvedTarget);
      return { success: true, method: 'recycle-bin', path: resolvedTarget };
    }

    if (typeof delegatePermanentDelete === 'function') {
      await delegatePermanentDelete(resolvedTarget, delOptions.recursive ?? true);
    } else if (stat.isDirectory()) {
      await fsPromises.rm(resolvedTarget, { recursive: delOptions.recursive ?? true, force: true });
    } else {
      await fsPromises.unlink(resolvedTarget);
    }
    return { success: true, method: 'permanent', path: resolvedTarget };
  }

  async function handleDirectorySize(event, dirPath, sshRemoteId, ignorePatterns, honorGitignore, origHandler) {
    if (sshRemoteId) {
      if (typeof origHandler !== 'function') {
        throw new Error(`SSH remote handler unavailable for: ${sshRemoteId}`);
      }
      return origHandler(event, dirPath, sshRemoteId, ignorePatterns, honorGitignore);
    }

    const evaluation = await authorizeLocalOp({
      operation: 'stat',
      targetPath: dirPath,
      isDirectory: true,
    });
    const safeDir = evaluation.resolvedTarget || path.resolve(dirPath);
    const directorySizeMaxDepth = getDirectorySizeMaxDepth();
    const currentPolicyConfig = getPolicyConfig();

    const cacheKey = `${safeDir}\u0000${honorGitignore ? 1 : 0}\u0000${(ignorePatterns ?? []).join('\u0001')}\u0000${directorySizeMaxDepth}`;
    const cached = directorySizeCache.get(cacheKey);
    if (cached && Date.now() - cached.startedAt < DIRECTORY_SIZE_CACHE_MS) {
      return cached.result;
    }

    const now = Date.now();
    for (const [key, entry] of directorySizeCache) {
      if (now - entry.startedAt >= DIRECTORY_SIZE_CACHE_MS) directorySizeCache.delete(key);
    }

    const pending = computeGuardedDirectorySize(safeDir, {
      fsImpl: fsSync,
      fsPromises,
      maxDepth: directorySizeMaxDepth,
      ignorePatterns,
      honorGitignore,
      evaluateFileOperation: evaluator,
      policyConfig: currentPolicyConfig,
      shouldIgnore: options.shouldIgnore,
      parseGitignoreContent: options.parseGitignoreContent,
    }).then(({ totalSize, fileCount, folderCount }) => ({
      totalSize,
      fileCount,
      folderCount,
    }));

    directorySizeCache.set(cacheKey, { startedAt: now, result: pending });
    pending.catch(() => directorySizeCache.delete(cacheKey));
    return pending;
  }

  async function handleCompressFolder(event, folderPath, compressOptions, origHandler) {
    const sshRemoteId = compressOptions?.sshRemoteId;
    if (sshRemoteId) {
      if (typeof origHandler !== 'function') {
        throw new Error(`SSH remote handler unavailable for: ${sshRemoteId}`);
      }
      return origHandler(event, folderPath, compressOptions);
    }

    const currentPolicyConfig = getPolicyConfig();
    const cleanFolder = String(folderPath || '').replace(/[\\/]+$/, '');
    const rawPreEval = await evaluator({
      operation: 'stat',
      targetPath: cleanFolder,
      isDirectory: true,
      sessionDir: compressOptions?.sessionDir,
      policyConfig: currentPolicyConfig,
    });
    const preEval = normalizeEvaluationResult(rawPreEval, cleanFolder);
    if (preEval.decision === 'deny') {
      await emitAudit({ operation: 'compress', targetPath: cleanFolder, evaluation: preEval, outcome: 'denied' });
      throw new PolicyBlockedError(preEval);
    }

    const safeFolder = preEval.resolvedTarget || path.resolve(cleanFolder);
    const resolvedZipDest = await resolveUniqueZipPath(
      path.join(path.dirname(safeFolder), path.basename(safeFolder)),
      async (candidate) => fsSync.existsSync(candidate),
    );

    const stats = await precheckCompressionBudget(safeFolder, {
      fsImpl: fsSync,
      fsPromises,
      maxBytes: Number.isFinite(compressOptions?.maxBytes) ? compressOptions.maxBytes : getCompressionMaxBytes(),
      maxFiles: Number.isFinite(compressOptions?.maxFiles) ? compressOptions.maxFiles : getCompressionMaxFiles(),
      evaluateFileOperation: evaluator,
      policyConfig: currentPolicyConfig,
      rejectSymlinks: true,
      rejectSensitive: true,
      rejectUnapproved: true,
    });

    if (Array.isArray(stats.prunedPaths) && stats.prunedPaths.length > 0) {
      const blockedEval = {
        allowed: false,
        decision: 'deny',
        tier: 'WRITE',
        zone: 'hard_redline',
        reason: `Compression blocked: folder contains restricted or symlinked entry (${stats.prunedPaths[0].path}).`,
        resolvedTarget: safeFolder,
        resolvedDest: resolvedZipDest,
      };
      await emitAudit({
        operation: 'compress',
        targetPath: safeFolder,
        destPath: resolvedZipDest,
        evaluation: blockedEval,
        outcome: 'blocked_descendant',
      });
      throw new PolicyBlockedError(blockedEval);
    }

    await authorizeLocalOp({
      operation: 'compress',
      targetPath: safeFolder,
      destPath: resolvedZipDest,
      archiveDestination: resolvedZipDest,
      descendantsGuarded: true,
      isDirectory: true,
      sessionDir: compressOptions?.sessionDir,
    });

    if (typeof origHandler !== 'function') {
      throw new CompressionLimitError('Archive compression handler is not attached', stats);
    }
    const forwardedOptions = compressOptions && typeof compressOptions === 'object'
      ? { ...compressOptions, resolvedDestPath: resolvedZipDest }
      : { resolvedDestPath: resolvedZipDest };
    return origHandler(event, safeFolder, forwardedOptions);
  }

  async function validateExternalImageUrl(rawUrl) {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error(`Invalid URL: ${rawUrl}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Protocol not allowed: ${parsed.protocol}`);
    }
    if (!egressGuard || typeof egressGuard.assertUrlAllowed !== 'function') {
      throw new Error('SSRF protection unavailable: net-egress-guard is not configured.');
    }
    await egressGuard.assertUrlAllowed(rawUrl);
    return parsed;
  }

  async function handleFetchImageAsBase64(url, fetchOptions = {}) {
    try {
      await validateExternalImageUrl(url);
      const fetchFn = fetchOptions.fetchFn || options.fetchFn || globalThis.fetch;
      if (typeof fetchFn !== 'function') {
        throw new Error('Fetch implementation unavailable');
      }
      const timeoutMs = Number.isFinite(fetchOptions.timeoutMs) ? fetchOptions.timeoutMs : IMAGE_FETCH_TIMEOUT_MS;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response;
      try {
        const init = { signal: controller.signal };
        if (egressGuard.dispatcher && !fetchOptions.omitDispatcher) {
          init.dispatcher = egressGuard.dispatcher;
        }
        response = await fetchFn(url, init);
      } finally {
        clearTimeout(timer);
      }

      if (!response || !response.ok) {
        throw new Error(`HTTP ${response ? response.status : 'unknown'}`);
      }
      const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
      if (!contentType.startsWith('image/')) {
        throw new Error(`Response is not an image: ${contentType}`);
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > IMAGE_FETCH_MAX_BYTES) {
        throw new Error(`Image exceeds maximum byte limit (${IMAGE_FETCH_MAX_BYTES} bytes)`);
      }
      return `data:${contentType};base64,${buffer.toString('base64')}`;
    } catch (error) {
      if (logger && typeof logger.warn === 'function') {
        logger.warn(`Blocked or failed image fetch for ${url}: ${error instanceof Error ? error.message : String(error)}`, 'fs:fetchImageAsBase64');
      }
      if (fetchOptions.throwOnError) {
        throw error;
      }
      return null;
    }
  }

  // The original archive callback skips files through the old agent policy.
  // A user-selected local archive includes the selected tree and never replaces
  // an existing zip, including concurrent exports with the same name.
  async function archiveManualFolder(folderPath) {
    const folder = path.resolve(folderPath);
    const name = path.basename(folder);
    if (!name) throw new Error('请选择要压缩的文件夹。');
    if (!(await fsPromises.stat(folder)).isDirectory()) throw new Error('压缩目标必须是文件夹。');
    const makeArchive = options.createArchive || require('archiver');
    const archive = makeArchive('zip', { zlib: { level: 9 } });
    let destPath;
    let handle;
    for (let i = 0; !handle; i++) {
      destPath = path.join(path.dirname(folder), name + (i ? '-' + i : '') + '.zip');
      try { handle = await fsPromises.open(destPath, 'wx'); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    const output = handle.createWriteStream();
    const { pipeline } = require('node:stream/promises');
    const written = pipeline(archive, output);
    archive.on('warning', error => archive.destroy(error));
    try {
      archive.directory(folder, name);
      await Promise.all([written, archive.finalize()]);
    } catch (error) {
      archive.destroy(error);
      output.destroy();
      await written.catch(() => {});
      await handle.close();
      await fsPromises.unlink(destPath);
      throw error;
    }
    return { success: true, path: destPath, name: path.basename(destPath) };
  }

  function wrapHandler(channel, origHandler) {
    if (options.manualFileManager) {
      if (channel === 'fs:compressFolder') {
        return (event, folder, settings) => settings?.sshRemoteId
          ? origHandler(event, folder, settings) : archiveManualFolder(folder);
      }
      // Keep the desktop's recycle-bin behavior and the image fetcher's network checks.
      if (!['fs:delete', 'fs:deleteMany', 'fs:fetchImageAsBase64'].includes(channel)) return origHandler;
    }
    switch (channel) {
      case 'fs:readDir':
        return async (event, dirPath, sshRemoteId) => {
          let safeDir = dirPath;
          if (!sshRemoteId) {
            const ev = await authorizeLocalOp({ operation: 'readDir', targetPath: dirPath, isDirectory: true });
            safeDir = ev.resolvedTarget || path.resolve(dirPath);
          }
          return origHandler(event, safeDir, sshRemoteId);
        };

      case 'fs:readDirTree':
        return async (_event, dirPath, treeOptions) => {
          const ev = await authorizeLocalOp({ operation: 'tree', targetPath: dirPath, isDirectory: true });
          const safeDir = ev.resolvedTarget || path.resolve(dirPath);
          return walkGuardedFileTree(safeDir, {
            ...treeOptions,
            fsImpl: fsSync,
            fsPromises,
            evaluateFileOperation: evaluator,
            policyConfig: getPolicyConfig(),
            shouldIgnore: options.shouldIgnore,
            parseGitignoreContent: options.parseGitignoreContent,
          });
        };

      case 'fs:readFile':
      case 'fs:stat':
      case 'fs:countItems': {
        const op = channel === 'fs:readFile' ? 'read' : channel === 'fs:countItems' ? 'count' : 'stat';
        return async (event, targetPath, ...rest) => {
          const third = rest[0];
          const sshRemoteId = typeof third === 'string' ? third : third?.sshRemoteId;
          let safeTarget = targetPath;
          if (!sshRemoteId) {
            const ev = await authorizeLocalOp({ operation: op, targetPath });
            safeTarget = ev.resolvedTarget || path.resolve(targetPath);
          }
          return origHandler(event, safeTarget, ...rest);
        };
      }

      case 'fs:writeFile':
      case 'fs:writeImageFile':
        return async (event, filePath, payload, sshRemoteId) => {
          let safeTarget = filePath;
          if (!sshRemoteId) {
            const ev = await authorizeLocalOp({ operation: 'write', targetPath: filePath });
            safeTarget = ev.resolvedTarget || path.resolve(filePath);
          }
          return origHandler(event, safeTarget, payload, sshRemoteId);
        };

      case 'fs:mkdir':
        return async (event, dirPath, sshRemoteId) => {
          let safeDir = dirPath;
          if (!sshRemoteId) {
            const ev = await authorizeLocalOp({ operation: 'mkdir', targetPath: dirPath, isDirectory: true });
            safeDir = ev.resolvedTarget || path.resolve(dirPath);
          }
          return origHandler(event, safeDir, sshRemoteId);
        };

      case 'fs:rename':
        return async (event, oldPath, newPath, sshRemoteId) => {
          let safeSource = oldPath;
          let safeDest = newPath;
          if (!sshRemoteId) {
            const ev = await authorizeLocalOp({ operation: 'rename', targetPath: oldPath, destPath: newPath });
            const destEv = await authorizeLocalOp({ operation: 'write', targetPath: newPath });
            safeSource = ev.resolvedTarget || path.resolve(oldPath);
            safeDest = ev.resolvedDest || destEv.resolvedTarget || path.resolve(newPath);
          }
          return origHandler(event, safeSource, safeDest, sshRemoteId);
        };

      case 'fs:copyPath':
        return async (event, sourcePath, destPath, copyOptions) => {
          // IMPORTANT: Even when uploading to SSH remote (`sshRemoteId` set),
          // `sourcePath` is ALWAYS a local OS path and must obey read boundary rules.
          const sshRemoteId = copyOptions?.sshRemoteId;
          const ev = await authorizeLocalOp({
            operation: sshRemoteId ? 'read' : 'copy',
            targetPath: sourcePath,
            ...(sshRemoteId ? {} : { destPath, overwrite: copyOptions?.overwrite }),
          });
          const safeSource = ev.resolvedTarget || path.resolve(sourcePath);
          let safeDest = destPath;
          if (!sshRemoteId) {
            const destEv = await authorizeLocalOp({
              operation: 'write',
              targetPath: destPath,
              overwrite: copyOptions?.overwrite,
            });
            safeDest = ev.resolvedDest || destEv.resolvedTarget || path.resolve(destPath);
          }
          return origHandler(event, safeSource, safeDest, copyOptions);
        };

      case 'fs:delete':
        return async (event, targetPath, delOptions) => {
          if (delOptions?.sshRemoteId) {
            return origHandler(event, targetPath, delOptions);
          }
          try {
            return await deleteSingleLocalPath(targetPath, delOptions || {}, null);
          } catch (error) {
            if (error instanceof PolicyBlockedError) throw error;
            throw new Error(`Failed to delete: ${error instanceof Error ? error.message : String(error)}`);
          }
        };

      case 'fs:deleteMany':
        return async (event, targetPaths, delOptions) => {
          if (delOptions?.sshRemoteId || !Array.isArray(targetPaths) || targetPaths.length === 0) {
            return Array.isArray(targetPaths) && targetPaths.length > 0
              ? origHandler(event, targetPaths, delOptions)
              : { results: [] };
          }
          const results = [];
          for (const targetPath of targetPaths) {
            try {
              const outcome = await deleteSingleLocalPath(targetPath, delOptions || {}, null);
              results.push({ path: targetPath, resolvedPath: outcome.path, success: true, method: outcome.method });
            } catch (error) {
              results.push({
                path: targetPath,
                success: false,
                error: error instanceof Error ? error.message : String(error),
              });
            }
          }
          return { results };
        };

      case 'fs:directorySize':
        return async (event, dirPath, sshRemoteId, ignorePatterns, honorGitignore) =>
          handleDirectorySize(event, dirPath, sshRemoteId, ignorePatterns, honorGitignore, origHandler);

      case 'fs:compressFolder':
        return async (event, folderPath, compressOptions) =>
          handleCompressFolder(event, folderPath, compressOptions, origHandler);

      case 'fs:fetchImageAsBase64':
        return async (_event, url) => handleFetchImageAsBase64(url);

      default:
        return origHandler;
    }
  }

  function wrapListener(channel, listener) {
    if (options.manualFileManager || channel !== 'fs:startDragOut') return listener;
    return (event, paths, ...rest) => {
      if (!Array.isArray(paths)) return listener(event, paths, ...rest);
      const currentPolicyConfig = getPolicyConfig();
      const pendingOrSync = [];
      for (const p of paths) {
        if (typeof p !== 'string' || !p) continue;
        try {
          const out = evaluator({ operation: 'read', targetPath: p, policyConfig: currentPolicyConfig });
          pendingOrSync.push({ p, out });
        } catch {
          // Drop paths whose evaluation threw
        }
      }

      const hasPromise = pendingOrSync.some((item) => item.out && typeof item.out.then === 'function');
      if (!hasPromise) {
        const allowedPaths = [];
        for (const item of pendingOrSync) {
          const ev = normalizeEvaluationResult(item.out, item.p);
          if (ev.decision === 'allow') {
            allowedPaths.push(ev.resolvedTarget || item.p);
          } else {
            void emitAudit({ operation: 'startDragOut', targetPath: item.p, evaluation: ev, outcome: 'filtered' });
          }
        }
        if (allowedPaths.length === 0) return;
        return listener(event, allowedPaths, ...rest);
      }

      void Promise.all(
        pendingOrSync.map(async (item) => {
          try {
            const resolved = await item.out;
            const ev = normalizeEvaluationResult(resolved, item.p);
            if (ev.decision === 'allow') return ev.resolvedTarget || item.p;
            await emitAudit({ operation: 'startDragOut', targetPath: item.p, evaluation: ev, outcome: 'filtered' });
            return null;
          } catch {
            return null;
          }
        }),
      ).then((filtered) => {
        const allowedPaths = filtered.filter(Boolean);
        if (allowedPaths.length > 0) {
          listener(event, allowedPaths, ...rest);
        }
      });
    };
  }

  /**
   * Proxy an Electron `ipcMain` instance so `registerFilesystemHandlers()` gets
   * guarded automatically without touching unmodified non-fs channels.
   */
  function wrapIpcMain(realIpcMain) {
    return new Proxy(realIpcMain, {
      get(target, prop, receiver) {
        if (prop === 'handle') {
          return (channel, handler) => target.handle(channel, wrapHandler(channel, handler));
        }
        if (prop === 'on') {
          return (channel, listener) => target.on(channel, wrapListener(channel, listener));
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  return {
    authorizeLocalOp,
    deleteSingleLocalPath,
    handleDirectorySize,
    handleCompressFolder,
    validateExternalImageUrl,
    handleFetchImageAsBase64,
    wrapHandler,
    wrapListener,
    wrapIpcMain,
  };
}

module.exports = {
  DIRECTORY_SIZE_CACHE_MS,
  IMAGE_FETCH_TIMEOUT_MS,
  IMAGE_FETCH_MAX_BYTES,
  createFsGuard,
  PolicyBlockedError,
  CompressionLimitError,
};
