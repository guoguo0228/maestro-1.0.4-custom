'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

async function pathExists(target) {
  try {
    await fsp.access(target);
    return true;
  } catch {
    return false;
  }
}

async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true });
}

async function readTextIfExists(file) {
  try {
    return await fsp.readFile(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw error;
  }
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

async function readJsonIfExists(file) {
  const raw = await readTextIfExists(file);
  if (raw === null) return null;
  const text = stripBom(raw).trim();
  if (!text) return {};
  return JSON.parse(text);
}

/**
 * Write a file atomically: write a sibling temp file, fsync it, then rename
 * over the target. On Windows rename replaces the destination; if the rename
 * is transiently blocked (AV scanners), fall back to unlink+rename once.
 */
async function atomicWriteFile(file, data, options = {}) {
  const encoding = options.encoding || 'utf8';
  await ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  try {
    const handle = await fsp.open(tmp, 'w');
    try {
      await handle.writeFile(data, encoding);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await fsp.rename(tmp, file);
    } catch (error) {
      if (error && (error.code === 'EPERM' || error.code === 'EACCES' || error.code === 'EEXIST')) {
        await fsp.rm(file, { force: true });
        await fsp.rename(tmp, file);
      } else {
        throw error;
      }
    }
  } catch (error) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
}

async function atomicWriteJson(file, value) {
  await atomicWriteFile(file, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8' });
}

/** Copy `file` to `<file><suffix>` when it exists; returns the backup path. */
async function backupFile(file, suffix = '.bak') {
  if (!(await pathExists(file))) return null;
  const target = `${file}${suffix}`;
  await ensureDir(path.dirname(file));
  await fsp.copyFile(file, target);
  return target;
}

async function restoreFile(file, backupPath) {
  if (backupPath && (await pathExists(backupPath))) {
    await atomicWriteFile(file, await fsp.readFile(backupPath));
    return true;
  }
  await fsp.rm(file, { force: true });
  return false;
}

function fileHashSync(file, algorithm = 'sha256') {
  const hash = crypto.createHash(algorithm);
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

module.exports = {
  pathExists,
  ensureDir,
  readTextIfExists,
  readJsonIfExists,
  stripBom,
  atomicWriteFile,
  atomicWriteJson,
  backupFile,
  restoreFile,
  fileHashSync,
};
