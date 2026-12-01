'use strict';

/**
 * Atomic file replacement + cross-process writer locking.
 *
 * Ported in spirit from dsh-atomic-write:
 * - a fresh, guessable-sibling temp file opened with `wx` (never follows a
 *   symlink planted at the temp path);
 * - rename over the target so readers see either the old or the new body;
 * - bounded backoff for Windows EACCES/EBUSY/EPERM rename interference;
 * - PID lock file for read-modify-write cycles.
 *
 * This module is deliberately dependency-free and safe to require from the
 * Maestro main process, the CLI, and node:test.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');

const RETRYABLE_RENAME_CODES = new Set(['EACCES', 'EBUSY', 'EPERM']);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sleepSync(ms) {
  // A tiny synchronous backoff for writeFileAtomicSync; the atomics wait is
  // preferable to a busy loop and does not spin the event loop.
  const cell = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(cell, 0, 0, ms);
}

function tempPathFor(filePath) {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  return path.join(
    dir,
    `.${base}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`,
  );
}

function ensureParentSync(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

async function ensureParent(filePath) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
}

async function renameWithRetry(tempPath, targetPath, options = {}) {
  const retries = Number.isInteger(options.retries) ? options.retries : 7;
  const baseDelayMs = Number.isFinite(options.baseDelayMs) ? options.baseDelayMs : 10;
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      await fsp.rename(tempPath, targetPath);
      return;
    } catch (error) {
      lastError = error;
      if (!RETRYABLE_RENAME_CODES.has(error && error.code) || attempt === retries) {
        throw error;
      }
      // 10, 20, 40 ... 640 ms. Keep the total bounded (~1.3 s by default).
      await sleep(baseDelayMs * (2 ** attempt));
    }
  }
  throw lastError;
}

function renameWithRetrySync(tempPath, targetPath, options = {}) {
  const retries = Number.isInteger(options.retries) ? options.retries : 7;
  const baseDelayMs = Number.isFinite(options.baseDelayMs) ? options.baseDelayMs : 10;
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      fs.renameSync(tempPath, targetPath);
      return;
    } catch (error) {
      lastError = error;
      if (!RETRYABLE_RENAME_CODES.has(error && error.code) || attempt === retries) {
        throw error;
      }
      sleepSync(baseDelayMs * (2 ** attempt));
    }
  }
  throw lastError;
}

function removeTempSync(tempPath) {
  try {
    fs.rmSync(tempPath, { force: true });
  } catch {
    // Best effort: the target was not replaced, so a leftover sibling is
    // preferable to masking the original write/rename error.
  }
}

async function removeTemp(tempPath) {
  try {
    await fsp.rm(tempPath, { force: true });
  } catch {
    // Best effort.
  }
}

/**
 * Replace `filePath` with `data` atomically.
 *
 * @param {string} filePath target path
 * @param {string|Buffer} data complete new contents
 * @param {{mode?: number, durable?: boolean, retries?: number, baseDelayMs?: number}} [options]
 * @returns {Promise<{path: string, bytes: number}>}
 */
async function writeFileAtomic(filePath, data, options = {}) {
  if (typeof filePath !== 'string' || filePath.length === 0) {
    throw new TypeError('writeFileAtomic: filePath must be a non-empty string');
  }
  const targetPath = path.resolve(filePath);
  await ensureParent(targetPath);
  const tempPath = tempPathFor(targetPath);
  const mode = Number.isInteger(options.mode) ? options.mode : 0o600;
  let handle;
  try {
    handle = await fsp.open(tempPath, 'wx', mode);
    await handle.writeFile(data);
    if (options.durable === true) await handle.sync();
    await handle.close();
    handle = null;
    await renameWithRetry(tempPath, targetPath, options);
    return { path: targetPath, bytes: Buffer.byteLength(data) };
  } catch (error) {
    if (handle) {
      try {
        await handle.close();
      } catch {
        // Ignore close failure; the original error is authoritative.
      }
    }
    await removeTemp(tempPath);
    throw error;
  }
}

/**
 * Synchronous variant used by the policy loader/saver.
 *
 * @param {string} filePath
 * @param {string|Buffer} data
 * @param {{mode?: number, durable?: boolean, retries?: number, baseDelayMs?: number}} [options]
 * @returns {{path: string, bytes: number}}
 */
function writeFileAtomicSync(filePath, data, options = {}) {
  if (typeof filePath !== 'string' || filePath.length === 0) {
    throw new TypeError('writeFileAtomicSync: filePath must be a non-empty string');
  }
  const targetPath = path.resolve(filePath);
  ensureParentSync(targetPath);
  const tempPath = tempPathFor(targetPath);
  const mode = Number.isInteger(options.mode) ? options.mode : 0o600;
  let fd;
  try {
    fd = fs.openSync(tempPath, 'wx', mode);
    fs.writeFileSync(fd, data);
    if (options.durable === true) fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    renameWithRetrySync(tempPath, targetPath, options);
    return { path: targetPath, bytes: Buffer.byteLength(data) };
  } catch (error) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close failure.
      }
    }
    removeTempSync(tempPath);
    throw error;
  }
}

function readJsonFileSync(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback;
    throw error;
  }
}

async function readJsonFile(filePath, fallback = null) {
  try {
    return JSON.parse(await fsp.readFile(filePath, 'utf8'));
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback;
    throw error;
  }
}

function writeJsonAtomicSync(filePath, value, options = {}) {
  return writeFileAtomicSync(filePath, `${JSON.stringify(value, null, 2)}\n`, {
    durable: true,
    ...options,
  });
}

async function writeJsonAtomic(filePath, value, options = {}) {
  return writeFileAtomic(filePath, `${JSON.stringify(value, null, 2)}\n`, {
    durable: true,
    ...options,
  });
}

function processIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to another user; EINVAL and
    // ESRCH mean it is not a live PID this process can signal.
    return Boolean(error && error.code === 'EPERM');
  }
}

function parseLockRecord(content) {
  const lines = String(content || '').split(/\r?\n/);
  const pid = Number.parseInt(lines[0], 10);
  const createdAt = Number.parseInt(lines[1], 10);
  const token = lines.slice(2).join('\n').trim();
  return {
    pid: Number.isInteger(pid) ? pid : null,
    createdAt: Number.isFinite(createdAt) ? createdAt : null,
    token,
  };
}

const TRANSIENT_LOCK_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

function isTransientLockError(error) {
  return Boolean(error && TRANSIENT_LOCK_CODES.has(error.code));
}

async function retryLockDelay(deadline, delay, error) {
  if (Date.now() >= deadline) {
    if (error && isTransientLockError(error)) {
      const timeout = new Error(`timed out retrying transient lock error: ${error.message}`);
      timeout.code = 'ELOCKTIMEOUT';
      timeout.cause = error;
      throw timeout;
    }
    throw error;
  }
  await sleep(delay);
  return Math.min(100, Math.round(delay * 1.5));
}

async function acquireLock(lockPath, token, options = {}) {
  const waitMs = Number.isFinite(options.waitMs) ? options.waitMs : 5000;
  const staleMs = Number.isFinite(options.staleMs) ? options.staleMs : 30000;
  const deadline = Date.now() + waitMs;
  let delay = 10;

  for (;;) {
    if (options.signal && options.signal.aborted) {
      const error = new Error('file lock acquisition aborted');
      error.name = 'AbortError';
      error.code = 'ABORT_ERR';
      throw error;
    }
    try {
      const handle = await fsp.open(lockPath, 'wx', 0o600);
      try {
        await handle.writeFile(`${process.pid}\n${Date.now()}\n${token}\n`);
      } finally {
        await handle.close();
      }
      return;
    } catch (error) {
      if (isTransientLockError(error)) {
        // Windows returns EPERM/EACCES/EBUSY while another process is closing
        // or deleting the lock. Retry until the caller's deadline instead of
        // surfacing a transient sharing violation.
        delay = await retryLockDelay(deadline, delay, error);
        continue;
      }
      if (!error || error.code !== 'EEXIST') throw error;
    }

    // The lock exists. Reclaim it only when it is old AND its recorded PID is
    // no longer alive. Renaming the stale lock makes reclaim winner-take-all.
    let stat;
    let record;
    try {
      stat = await fsp.stat(lockPath);
      record = parseLockRecord(await fsp.readFile(lockPath, 'utf8'));
    } catch (error) {
      if (error && error.code === 'ENOENT') continue;
      if (isTransientLockError(error)) {
        delay = await retryLockDelay(deadline, delay, error);
        continue;
      }
      throw error;
    }
    const age = Date.now() - (record.createdAt || stat.mtimeMs);
    const dead = record.pid !== null && !processIsAlive(record.pid);
    if (age > staleMs && dead) {
      const claimPath = `${lockPath}.${token}.claim`;
      try {
        await fsp.rename(lockPath, claimPath);
        await removeTemp(claimPath);
        continue;
      } catch (error) {
        if (error && (error.code === 'ENOENT' || error.code === 'EEXIST')) {
          // Another contender reclaimed it; retry from the top.
          continue;
        }
        if (isTransientLockError(error)) {
          delay = await retryLockDelay(deadline, delay, error);
          continue;
        }
        throw error;
      }
    }

    if (Date.now() >= deadline) {
      const timeout = new Error(`timed out acquiring file lock: ${lockPath}`);
      timeout.code = 'ELOCKTIMEOUT';
      throw timeout;
    }
    await sleep(delay);
    delay = Math.min(100, Math.round(delay * 1.5));
  }
}

async function releaseLock(lockPath, token, options = {}) {
  const waitMs = Number.isFinite(options.waitMs) ? options.waitMs : 5000;
  const deadline = Date.now() + waitMs;
  let delay = 10;
  for (;;) {
    let content;
    try {
      content = await fsp.readFile(lockPath, 'utf8');
    } catch (error) {
      if (error && error.code === 'ENOENT') return;
      if (isTransientLockError(error)) {
        delay = await retryLockDelay(deadline, delay, error);
        continue;
      }
      throw error;
    }
    const record = parseLockRecord(content);
    if (record.token !== token) return;
    try {
      await fsp.unlink(lockPath);
      return;
    } catch (error) {
      if (error && error.code === 'ENOENT') return;
      if (isTransientLockError(error)) {
        delay = await retryLockDelay(deadline, delay, error);
        continue;
      }
      throw error;
    }
  }
}

/**
 * Serialize a read-modify-write cycle across processes.
 *
 * @template T
 * @param {string} lockBase path whose `.lock` sibling is the mutex
 * @param {() => T|Promise<T>} fn
 * @param {{waitMs?: number, staleMs?: number, signal?: AbortSignal}} [options]
 * @returns {Promise<T>}
 */
async function withFileLock(lockBase, fn, options = {}) {
  if (typeof lockBase !== 'string' || lockBase.length === 0) {
    throw new TypeError('withFileLock: lockBase must be a non-empty string');
  }
  if (typeof fn !== 'function') throw new TypeError('withFileLock: fn must be a function');
  const lockPath = `${path.resolve(lockBase)}.lock`;
  await fsp.mkdir(path.dirname(lockPath), { recursive: true });
  const token = `${process.pid}.${Date.now()}.${crypto.randomBytes(8).toString('hex')}`;
  await acquireLock(lockPath, token, options);
  try {
    return await fn();
  } finally {
    await releaseLock(lockPath, token, options);
  }
}

module.exports = {
  RETRYABLE_RENAME_CODES,
  acquireLock,
  readJsonFile,
  readJsonFileSync,
  releaseLock,
  tempPathFor,
  withFileLock,
  writeFileAtomic,
  writeFileAtomicSync,
  writeJsonAtomic,
  writeJsonAtomicSync,
};
