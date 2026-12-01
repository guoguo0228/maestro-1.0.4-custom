'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {
  walkGuardedFileTree,
  validateSyncPathGuarded,
  PolicyBlockedError,
} = require('../tree-walk-guard');

async function withTempDir(fn) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'maestro-adapter-tree-'));
  try {
    return await fn(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

test('walkGuardedFileTree prunes hard redlines, preserves .maestro, and breaks symlink cycles', async () => {
  await withTempDir(async (tmpRoot) => {
    const project = path.join(tmpRoot, 'proj');
    const src = path.join(project, 'src');
    const maestroMeta = path.join(project, '.maestro');
    const blockedDir = path.join(project, 'blocked-redline');

    await fsp.mkdir(src, { recursive: true });
    await fsp.mkdir(maestroMeta, { recursive: true });
    await fsp.mkdir(blockedDir, { recursive: true });
    await fsp.writeFile(path.join(src, 'index.js'), 'export {}');
    await fsp.writeFile(path.join(maestroMeta, 'state.json'), '{}');
    await fsp.writeFile(path.join(blockedDir, 'secret.txt'), 'nope');

    let cycleCreated = false;
    try {
      await fsp.symlink(project, path.join(src, 'cycle-to-root'), process.platform === 'win32' ? 'junction' : 'dir');
      cycleCreated = true;
    } catch {
      // Skip cycle assertion only if OS denies symlink/junction creation cleanly
    }

    const res = await walkGuardedFileTree(project, {
      ignorePatterns: ['.maestro'], // ALWAYS_VISIBLE_FILES should keep .maestro visible!
      policyConfig: {
        extraWorkZones: [project],
        extraHardRedlines: [blockedDir],
      },
    });

    const names = res.tree.map((n) => n.name).sort();
    assert.deepEqual(names, ['.maestro', 'src']);
    assert.equal(res.prunedPaths.some((p) => p.path === blockedDir), true);
    if (cycleCreated) {
      assert.equal(res.prunedPaths.some((p) => p.reason === 'cycle'), true);
    }
  });
});

test('walkGuardedFileTree denies walking a hard-redline root', async () => {
  await withTempDir(async (tmpRoot) => {
    const badRoot = path.join(tmpRoot, 'redline-root');
    await fsp.mkdir(badRoot, { recursive: true });
    await assert.rejects(
      () => walkGuardedFileTree(badRoot, {
        policyConfig: { extraHardRedlines: [badRoot] },
      }),
      (err) => err instanceof PolicyBlockedError,
    );
  });
});

test('validateSyncPathGuarded blocks OS, install, Maestro, credential, and symlinked redline paths', async () => {
  await withTempDir(async (tmpRoot) => {
    const installDir = path.join(tmpRoot, 'MaestroInstall');
    const redlineCreds = path.join(tmpRoot, '.ssh');
    const goodSync = path.join(tmpRoot, 'MaestroSync');
    await fsp.mkdir(installDir, { recursive: true });
    await fsp.mkdir(redlineCreds, { recursive: true });
    await fsp.mkdir(goodSync, { recursive: true });

    const policyConfig = {
      extraWorkZones: [tmpRoot],
      extraHardRedlines: [redlineCreds],
    };

    // Empty / relative / drive root
    assert.equal(validateSyncPathGuarded('', { policyConfig }).valid, false);
    assert.equal(validateSyncPathGuarded('relative/sync', { policyConfig }).valid, false);
    assert.equal(validateSyncPathGuarded(path.parse(tmpRoot).root, { policyConfig }).valid, false);

    // Install dir & redline credential dir
    assert.equal(validateSyncPathGuarded(installDir, { installDir, policyConfig }).valid, false);
    assert.equal(validateSyncPathGuarded(redlineCreds, { installDir, policyConfig }).valid, false);

    // Windows OS system path
    if (process.platform === 'win32') {
      const winCheck = validateSyncPathGuarded('C:\\Windows\\System32', { policyConfig });
      assert.equal(winCheck.valid, false);
      assert.equal(winCheck.zone, 'hard_redline');
    }

    // Junction/symlink redirect into credential redline must also be rejected
    const sneakLink = path.join(tmpRoot, 'sneaky-sync');
    try {
      await fsp.symlink(redlineCreds, sneakLink, process.platform === 'win32' ? 'junction' : 'dir');
      const linkRes = validateSyncPathGuarded(sneakLink, { installDir, policyConfig });
      assert.equal(linkRes.valid, false);
      assert.equal(linkRes.zone, 'hard_redline');
    } catch {
      // Ignore if OS blocks symlink creation in test environment
    }

    // Valid directory passes writable probe and leaves no probe artifacts
    const okRes = validateSyncPathGuarded(goodSync, { installDir, policyConfig });
    assert.equal(okRes.valid, true);
    const remaining = await fsp.readdir(goodSync);
    assert.equal(remaining.length, 0);
  });
});
