'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  DEFAULT_POLICY_CONFIG,
  evaluateCliSpawnBoundary,
  resolveEffectiveSessionDirs,
} = require('../session-boundary');

const IS_WINDOWS = process.platform === 'win32';
function tempDir(t, prefix = 'dsh-session-boundary-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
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

function findEntry(entries, target) {
  const key = IS_WINDOWS ? target.toLowerCase() : target;
  return entries.find((entry) => (IS_WINDOWS ? entry.path.toLowerCase() : entry.path) === key);
}

test('resolveEffectiveSessionDirs merges default work zone, cwd, session and group dirs', (t) => {
  const dir = tempDir(t);
  const outside = tempDir(t, 'dsh-session-outside-');
  const groupWorkspace = path.join(outside, 'group-workspace');
  const groupChat = path.join(outside, 'group-chat');
  fs.mkdirSync(groupWorkspace);
  fs.mkdirSync(groupChat);
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  const result = resolveEffectiveSessionDirs({
    policyConfig,
    cwd: dir,
    sessionAdditionalDirectories: [
      { path: outside, read: true, write: false, description: 'reference' },
      { path: path.join(outside, 'none'), read: false, write: false },
    ],
    groupWorkspaceDir: groupWorkspace,
    groupChatFolder: groupChat,
  });

  assert.deepEqual(result.policyConfig.workDirs, [dir]);
  assert.ok(findEntry(result.promptDirs, dir));
  const outsideEntry = findEntry(result.promptDirs, outside);
  assert.equal(outsideEntry.read, true);
  assert.equal(outsideEntry.write, false);
  assert.equal(outsideEntry.description, 'reference');
  assert.equal(findEntry(result.promptDirs, groupWorkspace).write, true);
  assert.equal(findEntry(result.promptDirs, groupChat).write, true);
  assert.equal(findEntry(result.promptDirs, path.join(outside, 'none')).write, false);
  assert.ok(result.cliAddDirs.some((entry) => entry.path.toLowerCase() === dir.toLowerCase()));
  assert.equal(findEntry(result.cliAddDirs, outside), undefined);
  assert.equal(findEntry(result.cliAddDirs, path.join(outside, 'none')), undefined);
});

test('resolveEffectiveSessionDirs filters hard redlines and downgrades soft-protected dirs', (t) => {
  const dir = tempDir(t);
  const softDir = path.join(dir, 'soft');
  const policyConfig = customPolicy(dir, softDir, path.join(dir, 'data'));
  const result = resolveEffectiveSessionDirs({
    policyConfig,
    cwd: dir,
    sessionAdditionalDirectories: [
      { path: softDir, read: true, write: true },
      { path: 'C:\\Windows\\Temp\\session-escape', read: true, write: true },
      { path: path.join(dir, 'server.pem'), read: true, write: true },
    ],
  });

  const softEntry = findEntry(result.promptDirs, softDir);
  assert.equal(softEntry.read, true);
  assert.equal(softEntry.write, false);
  assert.equal(findEntry(result.cliAddDirs, softDir), undefined);
  assert.ok(result.downgradedSoftProtected.some((item) => item.toLowerCase() === softDir.toLowerCase()));
  assert.ok(result.filteredRedlines.some((item) => item.toLowerCase().startsWith('c:\\windows')));
  assert.ok(result.filteredRedlines.some((item) => item.toLowerCase().endsWith('server.pem')));
  assert.ok(result.warnings.some((message) => /hard-redline/.test(message)));
  assert.ok(result.warnings.some((message) => /soft-protected/.test(message)));
});

test('explicit project directory is writable and system directories stay outside writable grants', (t) => {
  const project = tempDir(t);
  const result = resolveEffectiveSessionDirs({
    policyConfig: DEFAULT_POLICY_CONFIG,
    sessionAdditionalDirectories: [
      { path: project, read: true, write: true },
      { path: 'C:\\Windows\\Temp\\schema-a-escape', read: true, write: true },
    ],
  });
  const soft = findEntry(result.promptDirs, project);
  assert.equal(soft.read, true);
  assert.equal(soft.write, true);
  assert.equal(findEntry(result.cliAddDirs, project).write, true);
  assert.equal(
    result.filteredRedlines.some((item) => item.toLowerCase().startsWith('c:\\windows')),
    true,
  );
});

test('relative and tilde session directories resolve before dedupe', (t) => {
  const dir = tempDir(t);
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  const result = resolveEffectiveSessionDirs({
    policyConfig,
    cwd: dir,
    sessionAdditionalDirectories: ['./relative-dir', '~/Desktop'],
  });
  assert.ok(findEntry(result.promptDirs, path.join(dir, 'relative-dir')));
  assert.ok(findEntry(result.promptDirs, path.join(os.homedir(), 'Desktop')));
});

test('Windows path dedupe is physical and case-insensitive', (t) => {
  if (!IS_WINDOWS) return t.skip('Windows case-insensitive dedupe');
  const dir = tempDir(t).toUpperCase();
  fs.mkdirSync(dir, { recursive: true });
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  const result = resolveEffectiveSessionDirs({
    policyConfig,
    cwd: dir,
    sessionAdditionalDirectories: [
      { path: dir.toLowerCase(), read: true, write: true },
      { path: dir, read: true, write: true },
    ],
  });
  const matches = result.promptDirs.filter((entry) => entry.path.toLowerCase() === dir.toLowerCase());
  assert.equal(matches.length, 1);
});

test('starting a conversation needs no tool approval even in a protected cwd', (t) => {
  const dir = tempDir(t);
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  const allowed = evaluateCliSpawnBoundary({
    agentId: 'codex',
    permissionMode: 'standard',
    cwd: dir,
    policyConfig,
  });
  assert.equal(allowed.blocked, false);
  assert.equal(allowed.decision, 'allow');
  assert.equal(allowed.requiresConfirmation, false);

  const blocked = evaluateCliSpawnBoundary({
    agentId: 'codex',
    permissionMode: 'standard',
    cwd: 'C:\\Windows\\Temp',
    policyConfig,
  });
  assert.equal(blocked.blocked, false);
  assert.equal(blocked.decision, 'allow');
  assert.deepEqual(blocked.effectiveDirs.filteredRedlines, [blocked.resolvedCwd]);
});

test('a selected directory permits zero-config startup in all modes', (t) => {
  const dir = tempDir(t);
  const outside = tempDir(t, 'dsh-session-outside-');
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));

  const softWrite = evaluateCliSpawnBoundary({ permissionMode: 'standard', cwd: path.join(dir, 'soft'), policyConfig });
  assert.equal(softWrite.blocked, false);
  assert.equal(softWrite.decision, 'allow');
  assert.equal(softWrite.requiresConfirmation, false);

  const softRead = evaluateCliSpawnBoundary({ permissionMode: 'readonly', cwd: path.join(dir, 'soft'), policyConfig });
  assert.equal(softRead.decision, 'allow');
  assert.equal(softRead.requiresConfirmation, false);

  const outsideWrite = evaluateCliSpawnBoundary({ permissionMode: 'full', cwd: outside, policyConfig });
  assert.equal(outsideWrite.decision, 'allow');
  assert.equal(outsideWrite.requiresConfirmation, false);

  const outsideRead = evaluateCliSpawnBoundary({ permissionMode: 'readonly', cwd: outside, policyConfig });
  assert.equal(outsideRead.decision, 'allow');
});

test('SSH starts skip local path checks', (t) => {
  const dir = tempDir(t);
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  const result = evaluateCliSpawnBoundary({
    permissionMode: 'standard',
    cwd: 'C:\\Windows\\Temp',
    policyConfig,
    dataDir: tempDir(t),
    isSshEnabled: true,
  });
  assert.equal(result.blocked, false);
  assert.equal(result.decision, 'allow');
  assert.equal(result.sshSkipped, true);
});

test('additional directories are filtered/downgraded during spawn evaluation', (t) => {
  const dir = tempDir(t);
  const softDir = path.join(dir, 'soft');
  const policyConfig = customPolicy(dir, softDir, path.join(dir, 'data'));
  const result = evaluateCliSpawnBoundary({
    permissionMode: 'standard',
    cwd: dir,
    policyConfig,
    additionalDirs: [
      { path: softDir, read: true, write: true },
      { path: 'C:\\Windows\\Temp\\spawn-escape', read: true, write: true },
    ],
  });
  assert.equal(result.blocked, false);
  assert.equal(result.decision, 'allow');
  assert.ok(result.warnings.some((message) => /soft-protected/.test(message)));
  assert.ok(result.effectiveDirs.filteredRedlines.some((item) => item.toLowerCase().startsWith('c:\\windows')));
  assert.equal(findEntry(result.effectiveDirs.cliAddDirs, softDir), undefined);
});

test('session strings, no-access entries and soft group folders are normalized', (t) => {
  const dir = tempDir(t);
  const softDir = path.join(dir, 'soft-group');
  const noAccess = path.join(dir, 'no-access');
  fs.mkdirSync(noAccess);
  const policyConfig = customPolicy(dir, softDir, path.join(dir, 'data'));
  const result = resolveEffectiveSessionDirs({
    policyConfig,
    cwd: dir,
    sessionAdditionalDirectories: [{ path: noAccess, read: false, write: false }],
    groupChatFolder: softDir,
  });
  assert.equal(findEntry(result.cliAddDirs, noAccess), undefined);
  assert.ok(findEntry(result.promptDirs, noAccess));
  const softGroup = findEntry(result.promptDirs, softDir);
  assert.equal(softGroup.read, true);
  assert.equal(softGroup.write, false);
  assert.equal(findEntry(result.cliAddDirs, softDir), undefined);
});

test('group directory hard redlines are filtered', (t) => {
  const dir = tempDir(t);
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  const result = resolveEffectiveSessionDirs({
    policyConfig,
    cwd: dir,
    groupWorkspaceDir: 'C:\\Windows\\Temp\\group-hard',
  });
  assert.ok(result.filteredRedlines.some((item) => item.toLowerCase().startsWith('c:\\windows')));
  assert.equal(result.promptDirs.some((entry) => entry.path.toLowerCase().startsWith('c:\\windows')), false);
});

test('automatic review settings survive session resolution', (t) => {
  const dir = tempDir(t);
  const policyConfig = {
    ...customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data')),
    autoReviewEnabled: false,
    guardianEnabled: false,
    guardianTimeoutMs: 12345,
    directorySizeMaxDepth: 7,
    failClosedMode: 'ask',
  };
  const result = resolveEffectiveSessionDirs({ policyConfig, cwd: dir });
  assert.equal(result.policyConfig.autoReviewEnabled, false);
  assert.equal(result.policyConfig.guardianEnabled, false);
  assert.equal(result.policyConfig.guardianTimeoutMs, 12345);
  assert.equal(result.policyConfig.directorySizeMaxDepth, 7);
  assert.equal(result.policyConfig.failClosedMode, 'ask');
});

test('8.3 cwd resolves to its physical location before computing writable grants', (t) => {
  if (!IS_WINDOWS || !fs.existsSync('C:\\PROGRA~1')) return t.skip('8.3 alias unavailable');
  const dir = tempDir(t);
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  const result = evaluateCliSpawnBoundary({
    permissionMode: 'standard',
    cwd: 'C:\\PROGRA~1\\dsh-session-8dot3',
    policyConfig,
  });
  assert.equal(result.blocked, false);
  assert.equal(result.decision, 'allow');
  assert.equal(findEntry(result.effectiveDirs.cliAddDirs, result.resolvedCwd), undefined);
});

test('SSH skips local validation of additional directories too', (t) => {
  const result = evaluateCliSpawnBoundary({
    permissionMode: 'standard',
    cwd: 'C:\\Windows\\Temp',
    additionalDirs: [{ path: 'C:\\Windows\\Temp\\hard', read: true, write: true }],
    dataDir: tempDir(t),
    isSshEnabled: true,
  });
  assert.equal(result.decision, 'allow');
  assert.equal(result.sshSkipped, true);
});

test('fresh policy includes no machine-specific implicit work directories', () => {
  const result = resolveEffectiveSessionDirs({ policyConfig: DEFAULT_POLICY_CONFIG });
  assert.deepEqual(result.promptDirs, []);
});

test('spawn boundary returns resolved cwd and agent identity', (t) => {
  const dir = tempDir(t);
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  const result = evaluateCliSpawnBoundary({
    agentId: 'codex',
    permissionMode: 'standard',
    cwd: dir,
    policyConfig,
  });
  assert.equal(result.agentId, 'codex');
  assert.equal(result.resolvedCwd.toLowerCase(), fs.realpathSync.native(dir).toLowerCase());
});

test('readonly sessions may start in a protected cwd without granting write access', (t) => {
  const dir = tempDir(t);
  const policyConfig = customPolicy(dir, path.join(dir, 'soft'), path.join(dir, 'data'));
  const result = evaluateCliSpawnBoundary({
    permissionMode: 'readonly',
    cwd: 'C:\\Windows\\Temp',
    policyConfig,
  });
  assert.equal(result.blocked, false);
  assert.equal(result.decision, 'allow');
  assert.equal(findEntry(result.effectiveDirs.cliAddDirs, result.resolvedCwd), undefined);
});

test('invalid or relative cwd is rejected', (t) => {
  const dataDir = tempDir(t);
  assert.equal(evaluateCliSpawnBoundary({ cwd: '', dataDir }).blocked, true);
  assert.equal(evaluateCliSpawnBoundary({ cwd: 'relative\\path', dataDir }).blocked, true);
  assert.equal(evaluateCliSpawnBoundary({ cwd: `D:\\bad${String.fromCharCode(0)}path`, dataDir }).blocked, true);
});

test('DEFAULT_POLICY_CONFIG is exported for consumers', () => {
  assert.deepEqual(DEFAULT_POLICY_CONFIG.workDirs, []);
  assert.equal(DEFAULT_POLICY_CONFIG.autoReviewEnabled, true);
});
