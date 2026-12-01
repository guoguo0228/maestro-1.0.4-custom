'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {
  COMPRESSION_MAX_BYTES,
  COMPRESSION_MAX_FILES,
  DEFAULT_DIRECTORY_SIZE_MAX_DEPTH,
} = require('../policy-contract');
const {
  createFsGuard,
  PolicyBlockedError,
  CompressionLimitError,
} = require('../fs-guard-wrapper');

async function withTempDir(fn) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'maestro-adapter-fs-'));
  try {
    return await fn(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

test('createFsGuard defaults local fs:delete and fs:deleteMany to Recycle Bin (trashItem)', async () => {
  await withTempDir(async (tmpRoot) => {
    const fileA = path.join(tmpRoot, 'a.txt');
    const fileB = path.join(tmpRoot, 'b.txt');
    await fsp.writeFile(fileA, 'alpha');
    await fsp.writeFile(fileB, 'beta');

    const trashed = [];
    const guard = createFsGuard({
      policyConfig: { extraWorkZones: [tmpRoot] },
      trashItem: async (p) => {
        trashed.push(p);
        // Simulate OS moving item out of directory without permanent fs.rm inside deleteSingleLocalPath
        await fsp.rename(p, `${p}.in-trash`);
      },
    });

    const delSingle = guard.wrapHandler('fs:delete', async () => {
      throw new Error('original permanent delete should not run');
    });
    const r1 = await delSingle({}, fileA, {});
    assert.equal(r1.success, true);
    assert.equal(r1.method, 'recycle-bin');
    assert.equal(trashed.length, 1);
    assert.equal(fs.existsSync(fileA), false);
    assert.equal(fs.existsSync(`${fileA}.in-trash`), true);

    const delMany = guard.wrapHandler('fs:deleteMany', async () => ({ results: [] }));
    const r2 = await delMany({}, [fileB, path.join(tmpRoot, 'missing.txt')], {});
    assert.equal(r2.results.length, 2);
    assert.equal(r2.results[0].success, true);
    assert.equal(r2.results[0].method, 'recycle-bin');
    assert.equal(r2.results[1].success, false);
  });
});

test('fs:delete requires explicit permanent approval when options.permanent === true', async () => {
  await withTempDir(async (tmpRoot) => {
    const target = path.join(tmpRoot, 'perm.txt');
    await fsp.writeFile(target, 'data');

    const guardNoApprove = createFsGuard({
      policyConfig: { extraWorkZones: [tmpRoot] },
      trashItem: async () => {},
    });
    const handlerNoApprove = guardNoApprove.wrapHandler('fs:delete', async () => ({ success: true }));
    await assert.rejects(
      () => handlerNoApprove({}, target, { permanent: true }),
      (err) => err instanceof PolicyBlockedError,
    );
    assert.equal(fs.existsSync(target), true);

    const guardApproved = createFsGuard({
      policyConfig: { extraWorkZones: [tmpRoot] },
      approvalHandler: async (ev) => ev.tier === 'DESTRUCTIVE',
    });
    const handlerApproved = guardApproved.wrapHandler('fs:delete', async () => ({ success: true }));
    const res = await handlerApproved({}, target, { permanent: true });
    assert.equal(res.success, true);
    assert.equal(res.method, 'permanent');
    assert.equal(fs.existsSync(target), false);
  });
});

test('boundary checks block hard redlines, verbatim paths, sensitive files, and local copyPath SSH uploads', async () => {
  await withTempDir(async (tmpRoot) => {
    const credDir = path.join(tmpRoot, 'creds');
    const softDir = path.join(tmpRoot, 'soft-custom');
    const workDir = path.join(tmpRoot, 'work');
    await fsp.mkdir(credDir, { recursive: true });
    await fsp.mkdir(softDir, { recursive: true });
    await fsp.mkdir(workDir, { recursive: true });

    const secretFile = path.join(credDir, 'secret.txt');
    const dotenvFile = path.join(workDir, '.env');
    await fsp.writeFile(secretFile, 'top-secret');
    await fsp.writeFile(dotenvFile, 'API_KEY=123');

    const approvals = [];
    const guard = createFsGuard({
      policyConfig: {
        extraWorkZones: [workDir],
        extraHardRedlines: [credDir],
        extraSoftProtectedPaths: [softDir],
      },
      approvalHandler: async (ev, op) => {
        approvals.push({ zone: ev.zone, op: op.operation });
        return ev.zone === 'soft_protected';
      },
    });

    const readHandler = guard.wrapHandler('fs:readFile', async (_e, p) => fs.readFileSync(p, 'utf8'));
    const writeHandler = guard.wrapHandler('fs:writeFile', async () => ({ success: true }));
    const copyHandler = guard.wrapHandler('fs:copyPath', async () => ({ success: true }));

    await assert.rejects(
      () => readHandler({}, secretFile),
      (err) => err instanceof PolicyBlockedError,
    );

    if (process.platform === 'win32') {
      await assert.rejects(
        () => readHandler({}, '\\\\?\\C:\\Windows\\System32\\drivers\\etc\\hosts'),
        (err) => err instanceof PolicyBlockedError,
      );
    }

    await assert.rejects(
      () => readHandler({}, dotenvFile),
      (err) => err instanceof PolicyBlockedError,
    );

    // Even when uploading over SSH, local sourcePath is checked against hard redlines
    await assert.rejects(
      () => copyHandler({}, secretFile, '/remote/tmp/secret.txt', { sshRemoteId: 'ssh-1' }),
      (err) => err instanceof PolicyBlockedError,
    );

    // Soft-protected write goes through approvalHandler (`ask` -> approved)
    const softWriteRes = await writeHandler({}, path.join(softDir, 'notes.md'), 'hi');
    assert.equal(softWriteRes.success, true);
    assert.deepEqual(approvals, [{ zone: 'soft_protected', op: 'write' }]);
  });
});

test('fs:directorySize raises depth cap from 10 to 20 and prunes cycles and redlines', async () => {
  assert.equal(DEFAULT_DIRECTORY_SIZE_MAX_DEPTH, 20);
  await withTempDir(async (tmpRoot) => {
    const workDir = path.join(tmpRoot, 'deep-work');
    const redlineDir = path.join(workDir, 'secret-redline');
    let cur = workDir;
    for (let d = 0; d < 15; d += 1) {
      cur = path.join(cur, `lvl${d}`);
    }
    await fsp.mkdir(cur, { recursive: true });
    await fsp.writeFile(path.join(cur, 'deep.bin'), Buffer.alloc(64));

    await fsp.mkdir(redlineDir, { recursive: true });
    await fsp.writeFile(path.join(redlineDir, 'should-not-count.bin'), Buffer.alloc(1024));

    // Create symlink loop if platform permits (fallback gracefully if EPERM without Dev Mode)
    const loopLink = path.join(workDir, 'loop');
    try {
      await fsp.symlink(workDir, loopLink, process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      // Non-fatal on locked Windows environments without Developer Mode
    }

    const guard = createFsGuard({
      policyConfig: {
        extraWorkZones: [workDir],
        extraHardRedlines: [redlineDir],
      },
    });

    const sizeHandler = guard.wrapHandler('fs:directorySize', async () => {
      throw new Error('must not call original 10-depth handler');
    });

    const stats = await sizeHandler({}, workDir, undefined, [], false);
    assert.equal(stats.totalSize, 64);
    assert.equal(stats.fileCount, 1);
    assert.equal(stats.folderCount, 15);
  });
});

test('fs:compressFolder enforces 1 GB / 50,000 file defaults and rejects oversized folders', async () => {
  assert.equal(COMPRESSION_MAX_BYTES, 1024 * 1024 * 1024);
  assert.equal(COMPRESSION_MAX_FILES, 50000);

  await withTempDir(async (tmpRoot) => {
    const folder = path.join(tmpRoot, 'bundle');
    await fsp.mkdir(folder, { recursive: true });
    await fsp.writeFile(path.join(folder, '1.bin'), Buffer.alloc(60));
    await fsp.writeFile(path.join(folder, '2.bin'), Buffer.alloc(60));

    let archived = false;
    const guard = createFsGuard({
      policyConfig: { extraWorkZones: [tmpRoot] },
      compressionMaxBytes: 100,
      compressionMaxFiles: 5,
    });

    const compressHandler = guard.wrapHandler('fs:compressFolder', async () => {
      archived = true;
      return { success: true, path: `${folder}.zip`, name: 'bundle.zip' };
    });

    await assert.rejects(
      () => compressHandler({}, folder, {}),
      (err) => err instanceof CompressionLimitError && err.code === 'COMPRESSION_LIMIT_EXCEEDED',
    );
    assert.equal(archived, false);

    // Fits within larger explicit cap
    const okRes = await compressHandler({}, folder, { maxBytes: 500, maxFiles: 10 });
    assert.equal(okRes.success, true);
    assert.equal(archived, true);
  });
});

test('fs:fetchImageAsBase64 delegates SSRF validation strictly to real net-egress-guard', async () => {
  const { createEgressGuard } = require('../../../work/dist/main/plugins/net-egress-guard.js');
  const egressGuard = createEgressGuard({
    makeDispatcher: () => undefined,
    resolve: async (host) => {
      if (host === 'rebind.internal.test') return ['93.184.216.34', '10.0.0.5'];
      return ['93.184.216.34'];
    },
  });

  const guard = createFsGuard({
    egressGuard,
    logger: { warn: () => {} },
    fetchFn: async (url) => ({
      ok: true,
      status: 200,
      headers: { get: (h) => (h.toLowerCase() === 'content-type' ? (url.endsWith('.html') ? 'text/html' : 'image/png') : '') },
      arrayBuffer: async () => Uint8Array.from([137, 80, 78, 71]).buffer,
    }),
  });

  const handler = guard.wrapHandler('fs:fetchImageAsBase64', async () => null);
  assert.equal(await handler({}, 'file:///C:/Windows/win.ini'), null);
  assert.equal(await handler({}, 'http://127.0.0.1:8080/a.png'), null);
  assert.equal(await handler({}, 'http://169.254.169.254/latest/meta-data'), null);
  assert.equal(await handler({}, 'http://[::ffff:127.0.0.1]/a.png'), null);
  assert.equal(await handler({}, 'http://rebind.internal.test/a.png'), null);
  assert.equal(await handler({}, 'https://example.com/page.html'), null);

  const dataUrl = await handler({}, 'https://example.com/logo.png');
  assert.equal(dataUrl, 'data:image/png;base64,iVBORw==');
});

test('fs:startDragOut filters out redline paths synchronously', () => {
  const guard = createFsGuard({
    policyConfig: {
      extraWorkZones: ['D:\\SafeZone'],
      extraHardRedlines: ['D:\\SafeZone\\Secret'],
    },
  });

  let delivered = null;
  const listener = guard.wrapListener('fs:startDragOut', (_ev, paths) => {
    delivered = paths;
  });

  listener({}, ['D:\\SafeZone\\ok.txt', 'D:\\SafeZone\\Secret\\key.txt', 'C:\\Windows\\win.ini']);
  assert.deepEqual(delivered, ['D:\\SafeZone\\ok.txt']);
});

test('wrapIpcMain intercepts fs:* channels and honors async injected Module A evaluateFileOperation', async () => {
  await withTempDir(async (tmpRoot) => {
    const allowedDir = path.join(tmpRoot, 'allowed');
    await fsp.mkdir(allowedDir, { recursive: true });
    await fsp.writeFile(path.join(allowedDir, 'doc.txt'), 'ok');

    const asyncCalls = [];
    const guard = createFsGuard({
      evaluateFileOperation: async (opSpec) => {
        asyncCalls.push(opSpec.operation);
        const denied = String(opSpec.targetPath || '').includes('blocked');
        return {
          allowed: !denied,
          decision: denied ? 'deny' : 'allow',
          tier: 'WRITE',
          zone: denied ? 'hard_redline' : 'work_zone',
          reason: denied ? 'Module A denied' : 'Module A allowed',
          resolvedTarget: opSpec.targetPath,
        };
      },
    });

    const handlers = new Map();
    const listeners = new Map();
    const mockIpc = {
      handle: (ch, fn) => handlers.set(ch, fn),
      on: (ch, fn) => listeners.set(ch, fn),
    };
    const wrappedIpc = guard.wrapIpcMain(mockIpc);

    let draggedAsync = null;
    wrappedIpc.handle('fs:mkdir', async (_e, p) => ({ mkdir: p }));
    wrappedIpc.handle('fs:rename', async (_e, a, b) => ({ renamed: [a, b] }));
    wrappedIpc.handle('fs:readDirTree', async () => ({ unexpected: true }));
    wrappedIpc.on('fs:startDragOut', (_e, paths) => {
      draggedAsync = paths;
    });

    await assert.rejects(
      () => handlers.get('fs:mkdir')({}, path.join(tmpRoot, 'blocked-dir')),
      (err) => err instanceof PolicyBlockedError,
    );
    await assert.rejects(
      () => handlers.get('fs:rename')({}, path.join(allowedDir, 'doc.txt'), path.join(tmpRoot, 'blocked.txt')),
      (err) => err instanceof PolicyBlockedError,
    );
    const treeRes = await handlers.get('fs:readDirTree')({}, allowedDir, {});
    assert.equal(treeRes.filesFound, 1);
    assert.equal(treeRes.tree[0].name, 'doc.txt');

    listeners.get('fs:startDragOut')({}, [path.join(allowedDir, 'doc.txt'), path.join(tmpRoot, 'blocked.txt')]);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(draggedAsync, [path.join(allowedDir, 'doc.txt')]);
    assert.ok(asyncCalls.includes('mkdir'));
    assert.ok(asyncCalls.includes('rename'));
  });
});

test('TOCTOU guard passes resolvedTarget and resolvedDest to wrapped handlers', async () => {
  await withTempDir(async (tmpRoot) => {
    const rawSource = path.join(tmpRoot, 'alias', '..', 'raw.txt');
    const physSource = path.join(tmpRoot, 'physical-src.txt');
    const rawDest = path.join(tmpRoot, 'alias', '..', 'dest.txt');
    const physDest = path.join(tmpRoot, 'physical-dest.txt');
    const seen = [];

    const guard = createFsGuard({
      evaluateFileOperation: (opSpec) => ({
        allowed: true,
        decision: 'allow',
        tier: 'WRITE',
        zone: 'work_zone',
        reason: 'ok',
        resolvedTarget: opSpec.targetPath === rawSource ? physSource : physDest,
        ...(opSpec.destPath ? { resolvedDest: physDest } : {}),
      }),
    });

    const readH = guard.wrapHandler('fs:readFile', async (_e, p) => {
      seen.push(['readFile', p]);
      return 'content';
    });
    const renameH = guard.wrapHandler('fs:rename', async (_e, s, d) => {
      seen.push(['rename', s, d]);
      return { success: true };
    });
    const copySshH = guard.wrapHandler('fs:copyPath', async (_e, s, d) => {
      seen.push(['copySsh', s, d]);
      return { success: true };
    });

    await readH({}, rawSource);
    await renameH({}, rawSource, rawDest);
    await copySshH({}, rawSource, '/remote/path.txt', { sshRemoteId: 'ssh-1' });

    assert.deepEqual(seen, [
      ['readFile', physSource],
      ['rename', physSource, physDest],
      ['copySsh', physSource, '/remote/path.txt'],
    ]);
  });
});

test('fs:compressFolder rejects folders containing .env or symlinks and honors dynamic getPolicyConfig', async () => {
  await withTempDir(async (tmpRoot) => {
    const folder = path.join(tmpRoot, 'project');
    await fsp.mkdir(folder, { recursive: true });
    await fsp.writeFile(path.join(folder, 'readme.txt'), 'ok', 'utf8');
    await fsp.writeFile(path.join(folder, '.env'), 'SECRET=123', 'utf8');

    let runtimePolicy = {
      extraWorkZones: [tmpRoot],
      recycleBinEnabled: true,
      directorySizeMaxDepth: 20,
      compressionMaxBytes: 1024 * 1024,
      compressionMaxFiles: 100,
    };
    const seenPolicyCalls = [];
    const guard = createFsGuard({
      getPolicyConfig: () => runtimePolicy,
      evaluateFileOperation: (opSpec) => {
        seenPolicyCalls.push(opSpec.policyConfig?.compressionMaxBytes);
        return {
          allowed: true,
          decision: 'allow',
          tier: opSpec.operation === 'compress' ? 'WRITE' : 'READ',
          zone: 'work_zone',
          reason: 'work_zone allowed',
          resolvedTarget: opSpec.targetPath,
          ...(opSpec.destPath ? { resolvedDest: opSpec.destPath } : {}),
        };
      },
    });

    const compressHandler = guard.wrapHandler('fs:compressFolder', async () => {
      throw new Error('must not archive folder containing .env');
    });

    await assert.rejects(
      () => compressHandler({}, folder, {}),
      (err) => err instanceof PolicyBlockedError && /restricted or symlinked/i.test(err.message),
    );

    // Removing .env and changing getPolicyConfig dynamically should take effect immediately
    await fsp.unlink(path.join(folder, '.env'));
    runtimePolicy = {
      ...runtimePolicy,
      compressionMaxBytes: 42,
    };

    await fsp.writeFile(path.join(folder, 'archive.zip'), 'existing', 'utf8');
    // Pre-create folder.zip so resolveUniqueZipPath chooses folder-1.zip
    await fsp.writeFile(path.join(tmpRoot, 'project.zip'), 'existing', 'utf8');
    let passedOpts = null;
    const okHandler = guard.wrapHandler('fs:compressFolder', async (_e, safeDir, opts) => {
      passedOpts = { safeDir, resolvedDestPath: opts?.resolvedDestPath };
      return { success: true, path: opts?.resolvedDestPath };
    });

    const okRes = await okHandler({}, folder, { maxBytes: 4096 });
    assert.equal(okRes.success, true);
    assert.equal(passedOpts.resolvedDestPath, path.join(tmpRoot, 'project-1.zip'));
    assert.ok(seenPolicyCalls.includes(42));
  });
});
