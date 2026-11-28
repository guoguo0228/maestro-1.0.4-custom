'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const toml = require('../lib/codex-toml');

const PY = 'C:\\Tools\\venv\\Scripts\\python.exe';
const SERVER = 'C:\\Maestro\\resources\\solidworks-mcp\\mcp-server\\server.py';

test('empty config: writes one table + env table and round-trips', () => {
  const text = toml.upsertSolidWorks('', { pythonPath: PY, serverPath: SERVER });
  assert.equal((text.match(/\[mcp_servers\.solidworks\]/g) || []).length, 1);
  assert.equal((text.match(/\[mcp_servers\.solidworks\.env\]/g) || []).length, 1);
  assert.match(text, /command = 'C:\\Tools\\venv\\Scripts\\python\.exe'/);
  assert.match(text, /startup_timeout_sec = 60/);
  assert.match(text, /tool_timeout_sec = 300/);
  assert.match(text, /PYTHONUTF8 = "1"/);
  assert.match(text, /PYTHONDONTWRITEBYTECODE = "1"/);

  const parsed = toml.readSolidWorks(text);
  assert.equal(parsed.found, true);
  assert.equal(parsed.command, PY);
  assert.deepEqual(parsed.args, [SERVER]);
  assert.equal(parsed.startupTimeoutSec, 60);
  assert.equal(parsed.toolTimeoutSec, 300);
});

test('existing manual table: updates in place, preserves comments, order and custom timeouts', () => {
  const original = [
    '# user config',
    'model = "o3"',
    '',
    '[mcp_servers.solidworks]',
    "command = 'C:\\Old\\python.exe'",
    "args = ['C:\\Old\\server.py']",
    'startup_timeout_sec = 90',
    'tool_timeout_sec = 600',
    '',
    '[mcp_servers.solidworks.env]',
    'PYTHONUTF8 = "1"',
    '',
    '[profiles.work]',
    'a = 1',
  ].join('\n');
  const text = toml.upsertSolidWorks(original, { pythonPath: PY, serverPath: SERVER });
  assert.match(text, /# user config/);
  assert.match(text, /model = "o3"/);
  assert.match(text, /\[profiles\.work\]\na = 1/);
  assert.equal((text.match(/\[mcp_servers\.solidworks\]/g) || []).length, 1);
  assert.equal((text.match(/\[mcp_servers\.solidworks\.env\]/g) || []).length, 1);
  assert.doesNotMatch(text, /C:\\Old\\python\.exe/);
  const parsed = toml.readSolidWorks(text);
  assert.equal(parsed.command, PY);
  assert.equal(parsed.startupTimeoutSec, 90);
  assert.equal(parsed.toolTimeoutSec, 600);
});

test('CRLF config keeps CRLF and does not duplicate headers on repeated upserts', () => {
  const original = '# header\r\n[mcp_servers.solidworks]\r\ncommand = "x"\r\nargs = []\r\n';
  const first = toml.upsertSolidWorks(original, { pythonPath: PY, serverPath: SERVER });
  const second = toml.upsertSolidWorks(first, { pythonPath: PY, serverPath: SERVER });
  assert.ok(second.includes('\r\n'));
  assert.equal((second.match(/\[mcp_servers\.solidworks\]/g) || []).length, 1);
  assert.equal((second.match(/\[mcp_servers\.solidworks\.env\]/g) || []).length, 1);
});

test('remove: deletes both tables, keeps unrelated content, idempotent', () => {
  const original = [
    '[mcp_servers.other]',
    'command = "y"',
    '',
    '[mcp_servers.solidworks]',
    'command = "x"',
    'args = []',
    '',
    '[mcp_servers.solidworks.env]',
    'PYTHONUTF8 = "1"',
    '',
    '[profiles]',
    'a = 1',
  ].join('\n');
  const { text, removed } = toml.removeSolidWorks(original);
  assert.equal(removed, true);
  assert.doesNotMatch(text, /solidworks/);
  assert.match(text, /\[mcp_servers\.other\]/);
  assert.match(text, /\[profiles\]/);

  const again = toml.removeSolidWorks(text);
  assert.equal(again.removed, false);
  assert.equal(again.text.trim(), text.trim());
});

test('inline mcp_servers.solidworks assignment is rejected instead of corrupted', () => {
  const original = 'mcp_servers.solidworks = { command = "x", args = [] }\n';
  assert.throws(
    () => toml.upsertSolidWorks(original, { pythonPath: PY, serverPath: SERVER }),
    (error) => error.code === 'TOML_INLINE_TABLE_UNSUPPORTED',
  );
});

test('existing env keys are preserved while adding PYTHONDONTWRITEBYTECODE', () => {
  const original = [
    '[mcp_servers.solidworks]',
    'command = "a"',
    'args = ["b"]',
    '',
    '[mcp_servers.solidworks.env]',
    'PYTHONUTF8 = "1"',
    'SW_MCP_APPROVAL = "server"',
  ].join('\n');
  const text = toml.upsertSolidWorks(original, { pythonPath: PY, serverPath: SERVER });
  assert.match(text, /SW_MCP_APPROVAL = "server"/);
  assert.match(text, /PYTHONDONTWRITEBYTECODE = "1"/);
  assert.equal((text.match(/PYTHONUTF8/g) || []).length, 1);
});

test('existing table without the bytecode key is still parsed as present', () => {
  const original = [
    '[mcp_servers.solidworks]',
    'command = "a"',
    'args = ["b"]',
    '',
    '[mcp_servers.solidworks.env]',
    'PYTHONUTF8 = "1"',
  ].join('\n');
  const parsed = toml.readSolidWorks(original);
  assert.equal(parsed.found, true);
  assert.equal(parsed.env.PYTHONDONTWRITEBYTECODE, null);
});

test('duplicate manual headers are collapsed to a single table', () => {
  const original = [
    '[mcp_servers.solidworks]',
    'command = "a"',
    'args = []',
    '',
    '[mcp_servers.solidworks]',
    'command = "b"',
    'args = []',
  ].join('\n');
  const text = toml.upsertSolidWorks(original, { pythonPath: PY, serverPath: SERVER });
  assert.equal((text.match(/\[mcp_servers\.solidworks\]/g) || []).length, 1);
  assert.equal((text.match(/\[mcp_servers\.solidworks\.env\]/g) || []).length, 1);
  const parsed = toml.readSolidWorks(text);
  assert.equal(parsed.command, PY);
});
