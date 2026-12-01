'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  DEFAULT_POLICY_CONFIG,
  evaluateFileOperation,
  getEffectiveAdditionalDirs,
  isPathUnder,
  loadSecurityPolicy,
  resolvePhysicalPath,
  saveSecurityPolicy,
  securityPolicyPath,
} = require('../path-boundary');

const IS_WINDOWS = process.platform === 'win32';
function tempDir(t, prefix = 'dsh-boundary-test-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function customPolicy(workRoot, softDir, dataDir) {
  return {
    workDirs: [workRoot],
    softProtectedDirs: [softDir],
    hardRedlineDirs: ['C:\\Windows'],
    hardRedlinePatterns: ['.env', '*.pem'],
    dataDir,
  };
}

test('fresh workspace follows the selected project and normal reference reads need no prompt', t => {
  const cwd = tempDir(t);
  const dataDir = tempDir(t);
  const external = tempDir(t);
  const policyConfig = loadSecurityPolicy(dataDir);
  assert.deepEqual(policyConfig.workDirs, []);
  assert.deepEqual(policyConfig.softProtectedDirs, []);
  for (const name of ['src/app.js', '.env.example', '.env.sample', '.env.template']) {
    const ev = evaluateFileOperation({ cwd, operation: 'write', path: path.join(cwd, name), policyConfig });
    assert.equal(ev.decision, 'allow', name);
    assert.equal(ev.zone, 'session_dir');
  }
  const ref = evaluateFileOperation({cwd, operation:'read', path:path.join(external, 'reference.md'), policyConfig});
  assert.equal(ref.decision, 'allow');
  assert.equal(ref.zone, 'outside');
});

test('hard redlines deny reads and writes', (t) => {
  const dir = tempDir(t);
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  const cases = [
    'C:\\Windows\\Temp\\dsh-boundary.txt',
    'C:\\Program Files\\dsh-boundary.txt',
    path.join(dir, '.env'),
    path.join(dir, 'server.pem'),
  ];
  for (const target of cases) {
    const result = evaluateFileOperation({ operation: 'write', path: target, policyConfig });
    assert.equal(result.decision, 'deny', target);
    assert.equal(result.zone, 'hard_redline', target);
    assert.ok(result.redlineMatch, target);
  }
  const read = evaluateFileOperation({
    operation: 'read',
    path: 'C:\\Windows\\System32\\drivers\\etc\\hosts',
    policyConfig,
  });
  assert.equal(read.decision, 'deny');
  assert.equal(read.zone, 'hard_redline');
});

test('outside work zone requires review; destructive work-zone actions require review', (t) => {
  const dir = tempDir(t);
  const outside = tempDir(t, 'dsh-outside-');
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));

  const outsideWrite = evaluateFileOperation({
    operation: 'write',
    path: path.join(outside, 'file.txt'),
    policyConfig,
  });
  assert.equal(outsideWrite.decision, 'ask');
  assert.equal(outsideWrite.zone, 'outside');

  const outsideRead = evaluateFileOperation({
    operation: 'read',
    path: path.join(outside, 'file.txt'),
    policyConfig,
  });
  assert.equal(outsideRead.decision, 'allow');

  fs.writeFileSync(path.join(dir, 'file.txt'), 'x');
  const destructive = evaluateFileOperation({
    operation: 'delete',
    path: path.join(dir, 'file.txt'),
    policyConfig,
  });
  assert.equal(destructive.decision, 'ask');
  assert.equal(destructive.tier, 'DESTRUCTIVE');
});

test('copy and rename check both source and destination', (t) => {
  const dir = tempDir(t);
  const outside = tempDir(t, 'dsh-outside-');
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  const source = path.join(dir, 'source.txt');
  fs.writeFileSync(source, 'x');

  const copyToHard = evaluateFileOperation({
    operation: 'copy',
    sourcePath: source,
    targetPath: 'C:\\Windows\\Temp\\dsh-copy.txt',
    policyConfig,
  });
  assert.equal(copyToHard.decision, 'deny');
  assert.equal(copyToHard.zone, 'hard_redline');

  const copyToSoft = evaluateFileOperation({
    operation: 'copy',
    sourcePath: source,
    targetPath: path.join(dir, 'soft', 'copy.txt'),
    policyConfig,
  });
  assert.equal(copyToSoft.decision, 'ask');

  const copyToOutside = evaluateFileOperation({
    operation: 'copy',
    sourcePath: source,
    targetPath: path.join(outside, 'copy.txt'),
    policyConfig,
  });
  assert.equal(copyToOutside.decision, 'ask');

  const copyFromSoft = evaluateFileOperation({
    operation: 'copy',
    sourcePath: path.join(dir, 'soft', 'source.txt'),
    targetPath: path.join(dir, 'copy-from-soft.txt'),
    policyConfig,
  });
  assert.equal(copyFromSoft.decision, 'allow');

  const moveFromSoft = evaluateFileOperation({
    operation: 'move',
    sourcePath: path.join(dir, 'soft', 'source.txt'),
    targetPath: path.join(dir, 'moved.txt'),
    policyConfig,
  });
  assert.equal(moveFromSoft.decision, 'ask');
  assert.equal(moveFromSoft.zone, 'soft_protected');

  const renameFromSoft = evaluateFileOperation({
    operation: 'rename',
    sourcePath: path.join(dir, 'soft', 'source.txt'),
    targetPath: path.join(dir, 'renamed.txt'),
    policyConfig,
  });
  assert.equal(renameFromSoft.decision, 'ask');
});

test('Windows 8.3 aliases are canonicalized before the redline check', (t) => {
  if (!IS_WINDOWS) return t.skip('Windows 8.3 alias test');
  if (!fs.existsSync('C:\\PROGRA~1')) return t.skip('8.3 short name unavailable');
  const result = evaluateFileOperation({
    operation: 'write',
    path: 'C:\\PROGRA~1\\dsh-boundary-8dot3.txt',
    policyConfig: DEFAULT_POLICY_CONFIG,
  });
  assert.equal(result.decision, 'deny');
  assert.equal(result.zone, 'hard_redline');
  assert.ok(result.resolvedTarget.toLowerCase().startsWith('c:\\program files'));
});

test('junctions are resolved before classification', (t) => {
  if (!IS_WINDOWS) return t.skip('Windows junction test');
  const dir = tempDir(t);
  const outside = tempDir(t, 'dsh-junction-target-');
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  const junction = path.join(dir, 'junction');
  try {
    fs.symlinkSync(outside, junction, 'junction');
  } catch (error) {
    if (error && (error.code === 'EPERM' || error.code === 'EACCES')) {
      return t.skip(`junction unavailable: ${error.code}`);
    }
    throw error;
  }
  try {
    const result = evaluateFileOperation({
      operation: 'write',
      path: path.join(junction, 'escaped.txt'),
      policyConfig,
    });
    assert.equal(result.zone, 'outside');
    assert.equal(result.decision, 'ask');
    assert.ok(result.resolvedTarget.toLowerCase().startsWith(outside.toLowerCase()));
  } finally {
    try {
      fs.rmdirSync(junction);
    } catch {
      try {
        fs.unlinkSync(junction);
      } catch {
        // The temp root cleanup handles any residual link.
      }
    }
  }
});

test('case-folded containment and physical resolution work', (t) => {
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, 'Sub'));
  assert.equal(isPathUnder(path.join(dir, 'Sub', 'file.txt'), path.join(dir, 'sub')), IS_WINDOWS);
  assert.equal(isPathUnder(path.join(dir, 'other.txt'), path.join(dir, 'sub')), false);
  assert.equal(resolvePhysicalPath(path.join(dir, 'Sub', 'missing.txt')).toLowerCase(),
    path.join(fs.realpathSync.native(dir), 'Sub', 'missing.txt').toLowerCase());
});

test('security policy save/load preserves fixed hard redlines and supports work/session roots', (t) => {
  const dir = tempDir(t);
  const customWork = tempDir(t);
  const sessionDir = path.join(dir, 'session');
  fs.mkdirSync(sessionDir);
  const policyFile = securityPolicyPath(dir);
  assert.equal(fs.existsSync(policyFile), false);

  const saved = saveSecurityPolicy(dir, {
    workDirs: [customWork],
    softProtectedDirs: [],
    hardRedlineDirs: [path.join(dir, 'extra-hard')],
    customSyncPaths: [path.join(dir, 'sync')],
  });
  assert.ok(saved.workDirs.some((item) => item.toLowerCase() === customWork.toLowerCase()));
  assert.deepEqual(saved.workDirs, [customWork]);
  assert.ok(saved.hardRedlineDirs.some((item) => item.toLowerCase() === 'c:\\windows'));
  assert.deepEqual(saved.softProtectedDirs, []);
  assert.equal(fs.existsSync(policyFile), true);

  const loaded = loadSecurityPolicy(dir);
  assert.ok(loaded.hardRedlineDirs.some((item) => item.toLowerCase() === 'c:\\windows'));
  assert.ok(loaded.hardRedlineDirs.some((item) => item.toLowerCase() === path.join(dir, 'extra-hard').toLowerCase()));

  const effective = getEffectiveAdditionalDirs(loaded, [sessionDir]);
  assert.ok(effective.some((item) => item.toLowerCase() === customWork.toLowerCase()));
  assert.ok(effective.some((item) => item.toLowerCase() === sessionDir.toLowerCase()));
  assert.deepEqual(fs.readdirSync(dir).filter((name) => name.endsWith('.tmp')), []);
});

test('caller-provided tiers can strengthen but never weaken the operation floor', (t) => {
  const dir = tempDir(t);
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  const downgradedDelete = evaluateFileOperation({
    operation: 'delete',
    path: path.join(dir, 'file.txt'),
    tier: 'READ',
    policyConfig,
  });
  assert.equal(downgradedDelete.tier, 'DESTRUCTIVE');
  assert.equal(downgradedDelete.decision, 'ask');

  const strengthenedWrite = evaluateFileOperation({
    operation: 'write',
    path: path.join(dir, 'file.txt'),
    tier: 'DESTRUCTIVE',
    policyConfig,
  });
  assert.equal(strengthenedWrite.tier, 'DESTRUCTIVE');
  assert.equal(strengthenedWrite.decision, 'ask');
});

test('file-manager tree/count/compress operations map to read/write', (t) => {
  const dir = tempDir(t);
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  for (const operation of ['fs:readDirTree', 'fs:countItems', 'fs:directorySize', 'fs:tree', 'fs:count', 'fs:size']) {
    const result = evaluateFileOperation({ operation, path: path.join(dir, 'entry'), policyConfig });
    assert.equal(result.tier, 'READ', operation);
    assert.equal(result.decision, 'allow', operation);
  }
  for (const operation of ['fs:compressFolder', 'fs:compress', 'fs:archive', 'fs:zip', 'fs:writeImageFile']) {
    const result = evaluateFileOperation({ operation, path: path.join(dir, 'out'), policyConfig });
    assert.equal(result.tier, 'WRITE', operation);
    assert.equal(result.decision, 'allow', operation);
  }
});

test('auto-review and resource-limit settings persist backward-compatibly', (t) => {
  const dir = tempDir(t);
  const defaults = loadSecurityPolicy(dir);
  assert.equal(defaults.autoReviewEnabled, true);
  assert.equal(defaults.guardianEnabled, true);
  assert.equal(defaults.guardianTimeoutMs, 30000);
  assert.equal(defaults.recycleBinEnabled, true);
  assert.equal(defaults.directorySizeMaxDepth, 20);
  assert.equal(defaults.compressionMaxBytes, 1024 * 1024 * 1024);
  assert.equal(defaults.compressionMaxFiles, 50000);
  assert.equal(defaults.failClosedMode, 'deny');

  const saved = saveSecurityPolicy(dir, {
    autoReviewEnabled: false,
    guardianEnabled: false,
    guardianAgentId: ' agent-1 ',
    guardianModelId: 'model-1',
    guardianTimeoutMs: 12345,
    recycleBinEnabled: false,
    directorySizeMaxDepth: 8,
    compressionMaxBytes: 2048,
    compressionMaxFiles: 12,
    failClosedMode: 'ask',
  });
  assert.equal(saved.autoReviewEnabled, false);
  assert.equal(saved.guardianAgentId, 'agent-1');
  assert.equal(saved.guardianTimeoutMs, 12345);
  assert.equal(saved.failClosedMode, 'ask');

  const preserved = saveSecurityPolicy(dir, { softProtectedDirs: [] });
  assert.equal(preserved.autoReviewEnabled, false);
  assert.equal(preserved.guardianModelId, 'model-1');
  assert.equal(preserved.guardianTimeoutMs, 12345);

  const clamped = saveSecurityPolicy(dir, {
    guardianTimeoutMs: 1,
    directorySizeMaxDepth: 99,
    compressionMaxBytes: 9e15,
    compressionMaxFiles: 99999,
    failClosedMode: 'allow',
  });
  assert.equal(clamped.guardianTimeoutMs, 1000);
  assert.equal(clamped.directorySizeMaxDepth, 20);
  assert.equal(clamped.compressionMaxBytes, 1024 * 1024 * 1024);
  assert.equal(clamped.compressionMaxFiles, 50000);
  assert.equal(clamped.failClosedMode, 'ask');

  const legacyDir = tempDir(t, 'dsh-legacy-policy-');
  fs.writeFileSync(
    path.join(legacyDir, 'security-policy.json'),
    `${JSON.stringify({ workDirs: [dir] })}\n`,
  );
  const legacy = loadSecurityPolicy(legacyDir);
  assert.equal(legacy.autoReviewEnabled, true);
  assert.equal(legacy.failClosedMode, 'deny');

  const hardened = saveSecurityPolicy(dir, { hardRedlineDirs: [], hardRedlinePatterns: [] });
  assert.ok(hardened.hardRedlineDirs.some((item) => item.toLowerCase() === 'c:\\windows'));
  assert.ok(hardened.hardRedlinePatterns.includes('.env'));
});

test('unknown operations fail closed', (t) => {
  const dir = tempDir(t);
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  const result = evaluateFileOperation({ operation: 'teleport', path: path.join(dir, 'x'), policyConfig });
  assert.equal(result.tier, 'UNKNOWN');
  assert.equal(result.decision, 'deny');
  assert.equal(result.allowed, false);
});
