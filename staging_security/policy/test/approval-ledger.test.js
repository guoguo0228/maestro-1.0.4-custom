'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createAuditLog } = require('../audit-log');
const {
  ApprovalLedgerError,
  createApprovalLedger,
} = require('../approval-ledger');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-approval-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function make(t, extra = {}) {
  const dir = tempDir(t);
  const auditLog = createAuditLog(path.join(dir, 'audit.jsonl'), { maxEntries: 100 });
  const ledger = createApprovalLedger({ dataDir: dir, auditLog, ...extra });
  return { dir, auditLog, ledger };
}

test('one-time approval consumes once and binds tool, arguments, and subject', async (t) => {
  const { ledger } = make(t);
  const args = { path: 'D:\\work\\a.txt', content: 'hello' };
  const record = await ledger.request({
    toolName: 'fs:write',
    args,
    subject: 'session-1',
    tier: 'WRITE',
  });
  assert.match(record.id, /^[0-9a-f]{8}$/);
  assert.equal(record.status, 'pending');

  const duplicate = await ledger.request({
    toolName: 'fs:write',
    args,
    subject: 'session-1',
    tier: 'WRITE',
  });
  assert.equal(duplicate.id, record.id);
  assert.equal((await ledger.listPending()).length, 1);

  assert.equal(await ledger.consume({ toolName: 'fs:write', args, subject: 'session-1' }), null);
  const grant = await ledger.approve(record.id);
  assert.equal(grant.status, 'active');
  assert.equal(grant.maxUses, 1);

  const consumed = await ledger.consume({ toolName: 'fs:write', args, subject: 'session-1' });
  assert.ok(consumed);
  assert.equal(consumed.status, 'consumed');
  assert.equal(consumed.used, 1);
  assert.equal(await ledger.consume({ toolName: 'fs:write', args, subject: 'session-1' }), null);
});

test('an approved:true argument cannot self-approve', async (t) => {
  const { ledger } = make(t);
  const args = { path: 'D:\\work\\a.txt', content: 'x', approved: true };
  const record = await ledger.request({ toolName: 'fs:write', args, tier: 'WRITE' });
  assert.equal(await ledger.consume({ toolName: 'fs:write', args }), null);
  assert.equal(await ledger.getRequest(record.id) !== null, true);
});

test('digest and subject mismatches do not consume a grant', async (t) => {
  const { ledger } = make(t);
  const args = { path: 'D:\\work\\a.txt' };
  const record = await ledger.request({ toolName: 'fs:write', args, subject: 's1', tier: 'WRITE' });
  await ledger.approve(record.id);

  assert.equal(await ledger.consume({ toolName: 'fs:write', args: { ...args, extra: 1 }, subject: 's1' }), null);
  assert.equal(await ledger.consume({ toolName: 'fs:write', args, subject: 's2' }), null);
  assert.ok(await ledger.consume({ toolName: 'fs:write', args, subject: 's1' }));
});

test('denied and expired requests cannot be consumed or approved', async (t) => {
  const { ledger } = make(t, { ttlMs: 20 });
  const args = { path: 'D:\\work\\a.txt' };

  const denied = await ledger.request({ toolName: 'fs:write', args, subject: 'deny', tier: 'WRITE' });
  await ledger.deny(denied.id);
  assert.equal(await ledger.consume({ toolName: 'fs:write', args, subject: 'deny' }), null);

  const expired = await ledger.request({ toolName: 'fs:write', args, subject: 'expire', tier: 'WRITE' });
  await new Promise((resolve) => setTimeout(resolve, 50));
  await assert.rejects(
    () => ledger.approve(expired.id),
    (error) => error instanceof ApprovalLedgerError && error.code === 'EXPIRED',
  );
  assert.equal(await ledger.consume({ toolName: 'fs:write', args, subject: 'expire' }), null);
});

test('tampered grants fail closed and bad request ids are rejected', async (t) => {
  const { ledger } = make(t);
  const args = { path: 'D:\\work\\a.txt' };
  const record = await ledger.request({ toolName: 'fs:write', args, subject: 's', tier: 'WRITE' });
  await ledger.approve(record.id);

  const grantFile = path.join(ledger.grantsDir, `${record.id}.json`);
  const grant = JSON.parse(fs.readFileSync(grantFile, 'utf8'));
  grant.tool = 'fs:delete';
  fs.writeFileSync(grantFile, `${JSON.stringify(grant, null, 2)}\n`);
  assert.equal(await ledger.consume({ toolName: 'fs:write', args, subject: 's' }), null);

  await assert.rejects(
    () => ledger.getRequest('../escape'),
    (error) => error instanceof ApprovalLedgerError && error.code === 'INVALID_REQUEST_ID',
  );
});

test('concurrent consumers spend exactly one grant', async (t) => {
  const { ledger } = make(t);
  const args = { path: 'D:\\work\\a.txt' };
  const record = await ledger.request({ toolName: 'fs:write', args, subject: 'race', tier: 'WRITE' });
  await ledger.approve(record.id);

  const results = await Promise.all([
    ledger.consume({ toolName: 'fs:write', args, subject: 'race' }),
    ledger.consume({ toolName: 'fs:write', args, subject: 'race' }),
  ]);
  assert.equal(results.filter(Boolean).length, 1);
});

test('audit log records the approval lifecycle', async (t) => {
  const { ledger, auditLog } = make(t);
  const args = { path: 'D:\\work\\a.txt' };
  const record = await ledger.request({ toolName: 'fs:write', args, tier: 'WRITE' });
  await ledger.approve(record.id);
  await ledger.consume({ toolName: 'fs:write', args });

  const entries = await auditLog.readAuditEntries({ newestFirst: false });
  const events = entries.map((entry) => entry.event);
  assert.ok(events.includes('approval.requested'));
  assert.ok(events.includes('approval.approved'));
  assert.ok(events.includes('approval.consumed'));
});

test('request and grant capacity limits are enforced', async (t) => {
  const { ledger } = make(t, { maxRequests: 1, maxGrants: 1 });
  const first = await ledger.request({
    toolName: 'fs:write',
    args: { path: 'D:\\work\\a.txt' },
    subject: 'a',
    tier: 'WRITE',
  });
  await assert.rejects(
    () => ledger.request({
      toolName: 'fs:write',
      args: { path: 'D:\\work\\b.txt' },
      subject: 'b',
      tier: 'WRITE',
    }),
    (error) => error instanceof ApprovalLedgerError && error.code === 'REQUEST_CAPACITY',
  );
  await ledger.approve(first.id);
  await assert.rejects(
    () => ledger.request({
      toolName: 'fs:write',
      args: { path: 'D:\\work\\c.txt' },
      subject: 'c',
      tier: 'WRITE',
    }),
    (error) => error instanceof ApprovalLedgerError && error.code === 'REQUEST_CAPACITY',
  );
});
