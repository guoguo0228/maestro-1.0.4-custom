'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  appendAuditEntry,
  clearAuditLog,
  createAuditLog,
  readAuditEntries,
} = require('../audit-log');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-audit-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('default audit caps match the documented 64 KiB / 5,000 / 4 MiB limits', () => {
  const { DEFAULTS } = require('../audit-log');
  assert.equal(DEFAULTS.maxEntryBytes, 64 * 1024);
  assert.equal(DEFAULTS.maxEntries, 5000);
  assert.equal(DEFAULTS.maxBytes, 4 * 1024 * 1024);
});

test('audit log appends, reads newest-first, and trims entry count', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'audit.jsonl');
  const log = createAuditLog(file, { maxEntries: 3, maxBytes: 1024 * 1024 });

  for (let index = 1; index <= 5; index += 1) {
    const result = await log.appendAuditEntry({ event: 'test', index });
    assert.equal(result.ok, true);
  }

  const newest = await log.readAuditEntries();
  assert.deepEqual(newest.map((entry) => entry.index), [5, 4, 3]);
  assert.ok(newest.every((entry) => typeof entry.id === 'string'));
  assert.ok(newest.every((entry) => typeof entry.timestamp === 'string'));

  const oldest = await log.readAuditEntries({ newestFirst: false });
  assert.deepEqual(oldest.map((entry) => entry.index), [3, 4, 5]);

  const page = await log.readAuditEntries({ limit: 1, offset: 1, withMeta: true });
  assert.equal(page.total, 3);
  assert.equal(page.entries.length, 1);
  assert.equal(page.entries[0].index, 4);
});

test('oversized audit entries are rejected and clear truncates the log', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'audit.jsonl');
  const log = createAuditLog(file, { maxEntryBytes: 256, maxEntries: 100 });

  const rejected = await log.appendAuditEntry({ event: 'too-big', payload: 'x'.repeat(500) });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'entry_too_large');

  await log.appendAuditEntry({ event: 'small' });
  assert.equal((await log.readAuditEntries()).length, 1);

  await log.clearAuditLog();
  assert.deepEqual(await log.readAuditEntries(), []);
});

test('concurrent audit appends are serialized without losing entries', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'audit.jsonl');
  const log = createAuditLog(file, { maxEntries: 100, maxBytes: 1024 * 1024 });

  await Promise.all(Array.from({ length: 20 }, (_, index) => (
    log.appendAuditEntry({ event: 'parallel', index })
  )));

  const entries = await log.readAuditEntries({ newestFirst: false });
  assert.equal(entries.length, 20);
  assert.deepEqual(entries.map((entry) => entry.index).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i));
});

test('convenience functions and byte cap work', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'convenience.jsonl');
  await appendAuditEntry(file, { event: 'one' });
  await appendAuditEntry(file, { event: 'two' });
  assert.equal((await readAuditEntries(file)).length, 2);
  await clearAuditLog(file);
  assert.deepEqual(await readAuditEntries(file), []);

  const small = path.join(dir, 'small.jsonl');
  const log = createAuditLog(small, { maxEntries: 100, maxBytes: 220 });
  for (let index = 0; index < 6; index += 1) {
    await log.appendAuditEntry({ event: 'byte-cap', index, padding: 'y'.repeat(40) });
  }
  const content = fs.readFileSync(small, 'utf8');
  assert.ok(Buffer.byteLength(content, 'utf8') <= 260);
  const entries = await log.readAuditEntries({ newestFirst: false });
  assert.ok(entries.length > 0);
  assert.ok(entries[entries.length - 1].index >= 1);
});
