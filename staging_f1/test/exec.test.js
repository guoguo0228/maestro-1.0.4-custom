'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { run, quoteForCmd, buildCmdCommandLine } = require('../lib/exec');

async function tempDir(prefix = 'maestro-exec-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

test('quoteForCmd quotes spaces/quotes and leaves simple args untouched', () => {
  assert.equal(quoteForCmd('mcp'), 'mcp');
  assert.equal(quoteForCmd('C:\\Program Files\\x'), '"C:\\Program Files\\x"');
  assert.equal(quoteForCmd('a"b'), '"a""b"');
  assert.equal(buildCmdCommandLine('C:\\a b\\x.cmd', ['mcp', 'list']), '"C:\\a b\\x.cmd" mcp list');
});

test('run: .cmd under a path with spaces receives arguments with spaces', async () => {
  if (process.platform !== 'win32') return;
  const root = await tempDir();
  try {
    const dir = path.join(root, 'space dir');
    await fs.mkdir(dir, { recursive: true });
    const shim = path.join(dir, 'echo args.cmd');
    await fs.writeFile(shim, '@echo off\r\necho %*\r\n', 'utf8');
    const result = await run(shim, ['mcp', 'list', '--json', 'C:\\Program Files\\x y'], { timeoutMs: 15000 });
    assert.equal(result.ok, true, result.stderr || result.error?.message);
    assert.match(result.stdout, /mcp list --json/);
    assert.match(result.stdout, /C:\\Program Files\\x y/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
