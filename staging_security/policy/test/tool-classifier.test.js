'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  canonicalDigest,
  classifyToolAction,
  extractCommands,
  extractPaths,
  summarize,
} = require('../tool-classifier');

test('known file tools map to stable tiers', () => {
  const read = classifyToolAction({ toolName: 'fs:read', args: { path: 'D:\\work\\a.txt' } });
  assert.equal(read.tier, 'READ');
  assert.equal(read.requiresReview, false);
  assert.deepEqual(read.paths, ['D:\\work\\a.txt']);

  const write = classifyToolAction({ toolName: 'fs:write', args: { filePath: 'D:\\work\\a.txt', content: 'x' } });
  assert.equal(write.tier, 'WRITE');
  assert.equal(write.requiresReview, true);

  const remove = classifyToolAction({ toolName: 'fs:deleteMany', args: { paths: ['D:\\work\\a.txt'] } });
  assert.equal(remove.tier, 'DESTRUCTIVE');
  assert.equal(remove.requiresReview, true);

  const trash = classifyToolAction({ toolName: 'fs:trash', args: { path: 'D:\\work\\a.txt' } });
  assert.equal(trash.tier, 'DESTRUCTIVE');
});

test('parameter-sensitive writes upgrade to DESTRUCTIVE', () => {
  const overwrite = classifyToolAction({
    toolName: 'write_file',
    args: { path: 'D:\\work\\a.txt', content: 'x', overwrite: true },
  });
  assert.equal(overwrite.tier, 'DESTRUCTIVE');
  assert.match(overwrite.reason, /overwrite|force|recursion/);

  const recursive = classifyToolAction({
    toolName: 'fs:delete',
    args: { path: 'D:\\work', recursive: true },
  });
  assert.equal(recursive.tier, 'DESTRUCTIVE');
});

test('unknown tools and unknown MCP tools are never auto-approved', () => {
  const unknown = classifyToolAction({ toolName: 'mcp__other__do_everything', args: { path: 'D:\\work' } });
  assert.equal(unknown.tier, 'UNKNOWN');
  assert.equal(unknown.requiresReview, true);
  assert.match(unknown.reason, /unregistered/);

  const unknownWithCallerTier = classifyToolAction({
    toolName: 'mcp__other__read_file',
    args: {},
    tier: 'READ',
  });
  assert.equal(unknownWithCallerTier.tier, 'UNKNOWN');
});

test('file-manager tree/count/compress tool aliases map to stable tiers', () => {
  for (const toolName of [
    'fs:readDirTree', 'fs:countItems', 'fs:directorySize', 'fs:tree', 'fs:count', 'fs:size',
  ]) {
    assert.equal(classifyToolAction({ toolName, args: {} }).tier, 'READ', toolName);
  }
  for (const toolName of [
    'fs:compressFolder', 'fs:compress', 'fs:writeImageFile', 'writeImageFile',
  ]) {
    assert.equal(classifyToolAction({ toolName, args: {} }).tier, 'WRITE', toolName);
  }
});

test('known MCP filesystem aliases classify from the suffix', () => {
  const read = classifyToolAction({
    toolName: 'mcp__filesystem__read_file',
    args: { path: 'D:\\work\\a.txt' },
  });
  assert.equal(read.tier, 'READ');
});

test('dangerous commands and sensitive paths upgrade to DESTRUCTIVE', () => {
  const command = classifyToolAction({
    toolName: 'run_command',
    args: { command: 'Remove-Item -Recurse -Force D:\\work\\*' },
  });
  assert.equal(command.tier, 'DESTRUCTIVE');
  assert.equal(command.commands.length, 1);

  const sensitive = classifyToolAction({
    toolName: 'fs:read',
    args: { path: 'D:\\work\\.ssh\\id_rsa' },
  });
  assert.equal(sensitive.tier, 'DESTRUCTIVE');

  const keyFile = classifyToolAction({
    toolName: 'fs:read',
    args: { path: 'D:\\work\\server.pem' },
  });
  assert.equal(keyFile.tier, 'DESTRUCTIVE');
});

test('paths, commands, digest and summary are deterministic', () => {
  const args = {
    sourcePath: 'D:\\work\\a.txt',
    targetPath: 'D:\\work\\b.txt',
    command: ['pwsh', '-NoProfile', '-Command', 'Get-ChildItem'],
  };
  assert.deepEqual(extractPaths(args), ['D:\\work\\a.txt', 'D:\\work\\b.txt']);
  assert.deepEqual(extractCommands(args), ['pwsh -NoProfile -Command Get-ChildItem']);

  assert.equal(
    canonicalDigest('tool', { a: 1, b: [2, 3] }),
    canonicalDigest('tool', { b: [2, 3], a: 1 }),
  );
  assert.notEqual(
    canonicalDigest('tool', { a: 1 }),
    canonicalDigest('tool', { a: 2 }),
  );
  assert.ok(summarize({ a: 'x'.repeat(3000) }).length <= 1201);
});
