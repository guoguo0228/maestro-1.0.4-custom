'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  readJsonFileSync,
  withFileLock,
  writeFileAtomic,
  writeFileAtomicSync,
  writeJsonAtomicSync,
} = require('../atomic-write');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-atomic-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('writeFileAtomic replaces content and leaves no temp sibling', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'nested', 'data.json');
  const first = await writeFileAtomic(file, '{"a":1}\n');
  assert.equal(first.path, file);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"a":1}\n');

  await writeFileAtomic(file, '{"a":2}\n', { durable: true });
  assert.equal(fs.readFileSync(file, 'utf8'), '{"a":2}\n');
  assert.deepEqual(
    fs.readdirSync(path.dirname(file)).filter((name) => name.endsWith('.tmp')),
    [],
  );
});

test('sync atomic write and JSON helpers work', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'state.json');
  writeJsonAtomicSync(file, { ok: true });
  assert.deepEqual(readJsonFileSync(file), { ok: true });
  writeFileAtomicSync(file, 'plain');
  assert.equal(fs.readFileSync(file, 'utf8'), 'plain');
});

test('withFileLock serializes concurrent read-modify-write cycles', async (t) => {
  const dir = tempDir(t);
  const counter = path.join(dir, 'counter.txt');
  fs.writeFileSync(counter, '0');
  const lockBase = path.join(dir, 'counter');

  await Promise.all(Array.from({ length: 12 }, () => withFileLock(lockBase, async () => {
    const current = Number.parseInt(fs.readFileSync(counter, 'utf8'), 10);
    await new Promise((resolve) => setTimeout(resolve, 3));
    fs.writeFileSync(counter, String(current + 1));
  })));

  assert.equal(fs.readFileSync(counter, 'utf8'), '12');
  assert.equal(fs.existsSync(`${lockBase}.lock`), false);
});

test('writeFileAtomic retries transient Windows rename interference', async (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'retry.txt');
  const originalRename = fs.promises.rename;
  let attempts = 0;
  fs.promises.rename = async (...args) => {
    attempts += 1;
    if (attempts <= 2) {
      const error = new Error('simulated sharing violation');
      error.code = 'EPERM';
      throw error;
    }
    return originalRename.apply(fs.promises, args);
  };
  try {
    await writeFileAtomic(file, 'retried', { baseDelayMs: 1 });
    assert.equal(fs.readFileSync(file, 'utf8'), 'retried');
    assert.equal(attempts, 3);
  } finally {
    fs.promises.rename = originalRename;
  }
});

test('withFileLock retries transient Windows EPERM/EACCES/EBUSY', async (t) => {
  const dir = tempDir(t);
  const lockBase = path.join(dir, 'transient');
  const lockPath = `${lockBase}.lock`;
  const originalOpen = fs.promises.open;
  const originalUnlink = fs.promises.unlink;
  const openCodes = ['EPERM', 'EBUSY', 'EACCES'];
  const unlinkCodes = ['EPERM', 'EBUSY'];
  fs.promises.open = async (target, ...rest) => {
    const code = target === lockPath ? openCodes.shift() : undefined;
    if (code) {
      const error = new Error(`simulated ${code}`);
      error.code = code;
      throw error;
    }
    return originalOpen.call(fs.promises, target, ...rest);
  };
  fs.promises.unlink = async (target) => {
    const code = target === lockPath ? unlinkCodes.shift() : undefined;
    if (code) {
      const error = new Error(`simulated ${code}`);
      error.code = code;
      throw error;
    }
    return originalUnlink.call(fs.promises, target);
  };
  try {
    let ran = false;
    await withFileLock(lockBase, async () => {
      ran = true;
    }, { waitMs: 2000 });
    assert.equal(ran, true);
    assert.equal(openCodes.length, 0);
    assert.equal(unlinkCodes.length, 0);
    assert.equal(fs.existsSync(lockPath), false);
  } finally {
    fs.promises.open = originalOpen;
    fs.promises.unlink = originalUnlink;
  }
});

test('withFileLock retries transient errors while inspecting/reclaiming a stale lock', async (t) => {
  const dir = tempDir(t);
  const lockBase = path.join(dir, 'stale-transient');
  const lockPath = `${lockBase}.lock`;
  fs.writeFileSync(lockPath, `999999\n${Date.now() - 120000}\nold-token\n`);
  const originalStat = fs.promises.stat;
  const originalRead = fs.promises.readFile;
  const originalRename = fs.promises.rename;
  let statFailed = false;
  let readFailed = false;
  let renameFailed = false;
  fs.promises.stat = async (target, ...rest) => {
    if (target === lockPath && !statFailed) {
      statFailed = true;
      const error = new Error('simulated EPERM stat');
      error.code = 'EPERM';
      throw error;
    }
    return originalStat.call(fs.promises, target, ...rest);
  };
  fs.promises.readFile = async (target, ...rest) => {
    if (target === lockPath && !readFailed) {
      readFailed = true;
      const error = new Error('simulated EBUSY read');
      error.code = 'EBUSY';
      throw error;
    }
    return originalRead.call(fs.promises, target, ...rest);
  };
  fs.promises.rename = async (from, to, ...rest) => {
    if (from === lockPath && to.includes('.claim') && !renameFailed) {
      renameFailed = true;
      const error = new Error('simulated EACCES rename');
      error.code = 'EACCES';
      throw error;
    }
    return originalRename.call(fs.promises, from, to, ...rest);
  };
  try {
    let ran = false;
    await withFileLock(lockBase, async () => {
      ran = true;
    }, { waitMs: 2000, staleMs: 1000 });
    assert.equal(ran, true);
    assert.equal(statFailed, true);
    assert.equal(readFailed, true);
    assert.equal(renameFailed, true);
    assert.equal(fs.existsSync(lockPath), false);
  } finally {
    fs.promises.stat = originalStat;
    fs.promises.readFile = originalRead;
    fs.promises.rename = originalRename;
  }
});

test('withFileLock reclaims a stale lock owned by a dead PID', async (t) => {
  const dir = tempDir(t);
  const lockBase = path.join(dir, 'stale');
  fs.writeFileSync(
    `${lockBase}.lock`,
    `999999\n${Date.now() - 120000}\nold-token\n`,
  );

  let ran = false;
  await withFileLock(lockBase, async () => {
    ran = true;
  }, { waitMs: 1000, staleMs: 1000 });

  assert.equal(ran, true);
  assert.equal(fs.existsSync(`${lockBase}.lock`), false);
});
