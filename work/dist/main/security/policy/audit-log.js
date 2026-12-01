'use strict';

/**
 * Rolling JSONL audit log.
 *
 * Design follows Maestro's pianola decision log while using the atomic writer
 * for compaction:
 * - appends are single JSONL lines;
 * - each entry is capped at 64 KiB;
 * - the file is capped at 5,000 entries and 4 MiB, whichever is hit first;
 * - appends and compaction are serialized with a cross-process lock so a
 *   compactor cannot clobber a record appended by another process.
 *
 * The factory is intentionally injectable for tests (`now`, `fs` not needed).
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');

const {
  withFileLock,
  writeFileAtomic,
} = require('./atomic-write');

const {
  isValidProtectionLevel,
  normalizeCoverageScope,
  PROVIDER_SANDBOX_AGENTS,
} = require('./protection-level');

const DEFAULTS = Object.freeze({
  maxEntries: 5000,
  maxBytes: 4 * 1024 * 1024,
  maxEntryBytes: 64 * 1024,
  newestFirst: true,
});

// A record smaller than this cannot realistically be a valid audit entry. Used
// only to avoid reading a small log on every append before either cap is near.
const MIN_AUDIT_RECORD_BYTES = 32;

function assertOptions(options) {
  const maxEntries = Number.isInteger(options.maxEntries) && options.maxEntries > 0
    ? options.maxEntries
    : DEFAULTS.maxEntries;
  const maxBytes = Number.isInteger(options.maxBytes) && options.maxBytes > 0
    ? options.maxBytes
    : DEFAULTS.maxBytes;
  const maxEntryBytes = Number.isInteger(options.maxEntryBytes) && options.maxEntryBytes > 0
    ? options.maxEntryBytes
    : DEFAULTS.maxEntryBytes;
  return { maxEntries, maxBytes, maxEntryBytes };
}

function normalizeEntry(entry, now) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new TypeError('appendAuditEntry: entry must be a plain object');
  }
  const normalized = { ...entry };
  if (normalized.timestamp === undefined) normalized.timestamp = new Date(now()).toISOString();
  if (normalized.id === undefined) normalized.id = crypto.randomUUID();
  if (Object.prototype.hasOwnProperty.call(normalized, 'protectionLevel')) {
    if (!isValidProtectionLevel(normalized.protectionLevel)) {
      const error = new TypeError('appendAuditEntry: invalid protectionLevel');
      error.code = 'invalid_protection_level';
      throw error;
    }
    if (normalized.protectionLevel === 'provider_sandbox') {
      if (normalized.filesystemBoundary === true) {
        const error = new TypeError('appendAuditEntry: provider_sandbox cannot claim filesystemBoundary:true');
        error.code = 'invalid_filesystem_boundary_for_provider_sandbox';
        throw error;
      }
      if (normalized.providerAgentId !== undefined
        && !PROVIDER_SANDBOX_AGENTS.includes(normalized.providerAgentId)) {
        const error = new TypeError('appendAuditEntry: invalid provider-sandbox agent');
        error.code = 'invalid_provider_agent_id';
        throw error;
      }
      normalized.filesystemBoundary = false;
      normalized.coverageScope = normalizeCoverageScope(normalized.coverageScope);
    }
  }
  return normalized;
}

function byteLength(value) {
  return Buffer.byteLength(value, 'utf8');
}

function countRecords(content) {
  let count = 0;
  let start = 0;
  for (let index = 0; index < content.length; index += 1) {
    if (content.charCodeAt(index) === 10) {
      if (content.slice(start, index).trim().length > 0) count += 1;
      start = index + 1;
    }
  }
  if (content.slice(start).trim().length > 0) count += 1;
  return count;
}

function splitRecords(content) {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function trimToCaps(records, maxEntries, maxBytes) {
  const selected = [];
  let bytes = 0;
  for (let index = records.length - 1; index >= 0 && selected.length < maxEntries; index -= 1) {
    const line = records[index];
    const lineBytes = byteLength(line) + 1;
    if (selected.length > 0 && bytes + lineBytes > maxBytes) break;
    selected.push(line);
    bytes += lineBytes;
  }
  selected.reverse();
  return selected;
}

function makeAuditLog(filePath, options = {}) {
  if (typeof filePath !== 'string' || filePath.length === 0) {
    throw new TypeError('createAuditLog: filePath must be a non-empty string');
  }
  const resolvedPath = path.resolve(filePath);
  const caps = assertOptions(options);
  const now = typeof options.now === 'function' ? options.now : Date.now;

  let cachedSnapshot;

  async function compactLocked() {
    let stat;
    try {
      stat = await fsp.stat(resolvedPath);
    } catch (error) {
      if (error && error.code === 'ENOENT') return false;
      throw error;
    }

    // Fast path: both caps are safely below their limits.
    if (stat.size <= caps.maxBytes && stat.size < caps.maxEntries * MIN_AUDIT_RECORD_BYTES) {
      return false;
    }

    let content;
    try {
      content = await fsp.readFile(resolvedPath, 'utf8');
    } catch (error) {
      if (error && error.code === 'ENOENT') return false;
      throw error;
    }
    const records = splitRecords(content);
    if (records.length <= caps.maxEntries && byteLength(content) <= caps.maxBytes) return false;
    const trimmed = trimToCaps(records, caps.maxEntries, caps.maxBytes);
    const next = trimmed.length > 0 ? `${trimmed.join('\n')}\n` : '';
    if (next === content) return false;
    await writeFileAtomic(resolvedPath, next, { mode: 0o600, durable: true });
    cachedSnapshot = undefined;
    return true;
  }

  async function appendAuditEntry(entry) {
    let normalized;
    try {
      normalized = normalizeEntry(entry, now);
    } catch (error) {
      return {
        ok: false,
        reason: error && error.code ? error.code : 'invalid_audit_entry',
        error: String(error && error.message),
      };
    }
    let line;
    try {
      line = `${JSON.stringify(normalized)}\n`;
    } catch (error) {
      return { ok: false, reason: 'entry_not_serializable', error: String(error && error.message) };
    }
    if (byteLength(line) > caps.maxEntryBytes) {
      return {
        ok: false,
        reason: 'entry_too_large',
        bytes: byteLength(line),
        maxEntryBytes: caps.maxEntryBytes,
      };
    }

    await fsp.mkdir(path.dirname(resolvedPath), { recursive: true });
    await withFileLock(resolvedPath, async () => {
      await fsp.appendFile(resolvedPath, line, { encoding: 'utf8', mode: 0o600 });
      cachedSnapshot = undefined;
      await compactLocked();
    }, { waitMs: options.waitMs ?? 5000 });
    return { ok: true, path: resolvedPath, bytes: byteLength(line), entry: normalized };
  }

  async function parseSnapshot() {
    const content = await fsp.readFile(resolvedPath, 'utf8');
    const entries = [];
    let invalid = 0;
    for (const line of splitRecords(content)) {
      try {
        const parsed = JSON.parse(line);
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          entries.push(parsed);
        } else {
          invalid += 1;
        }
      } catch {
        invalid += 1;
      }
    }
    return { entries, newest: entries.slice().reverse(), invalid, pages: new Map() };
  }

  async function snapshot() {
    try {
      const st = await fsp.stat(resolvedPath, { bigint: true });
      const version = [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join('/');
      if (cachedSnapshot?.version === version) return await cachedSnapshot.pending;
      const slot = { version, pending: parseSnapshot() };
      cachedSnapshot = slot;
      try {
        return await slot.pending;
      } catch (error) {
        if (cachedSnapshot === slot) cachedSnapshot = undefined;
        throw error;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return null;
    }
  }

  async function readAuditPage(key, newestFirst, project) {
    const data = await snapshot();
    if (!data) return project([], 0);
    if (!data.pages.has(key)) {
      if (data.pages.size >= 16) data.pages.delete(data.pages.keys().next().value);
      data.pages.set(key, project(newestFirst ? data.newest : data.entries, data.invalid));
    }
    return structuredClone(data.pages.get(key));
  }

  async function readAuditEntries(readOptions = {}) {
    const data = await snapshot();
    if (!data) return [];
    const { entries, invalid } = data;
    const newestFirst = readOptions.newestFirst === undefined
      ? DEFAULTS.newestFirst
      : Boolean(readOptions.newestFirst);
    const ordered = newestFirst ? data.newest : entries;
    const offset = Number.isInteger(readOptions.offset) && readOptions.offset > 0
      ? readOptions.offset
      : 0;
    const limit = Number.isInteger(readOptions.limit) && readOptions.limit >= 0
      ? readOptions.limit
      : ordered.length;
    if (readOptions.withMeta === true) {
      return { entries: structuredClone(ordered.slice(offset, offset + limit)), total: entries.length, invalid };
    }
    return structuredClone(ordered.slice(offset, offset + limit));
  }

  async function clearAuditLog() {
    await fsp.mkdir(path.dirname(resolvedPath), { recursive: true });
    await withFileLock(resolvedPath, async () => {
      await writeFileAtomic(resolvedPath, '', { mode: 0o600, durable: true });
      cachedSnapshot = undefined;
    }, { waitMs: options.waitMs ?? 5000 });
    return { ok: true, path: resolvedPath };
  }

  async function compactAuditLog() {
    await fsp.mkdir(path.dirname(resolvedPath), { recursive: true });
    return withFileLock(resolvedPath, compactLocked, { waitMs: options.waitMs ?? 5000 });
  }

  return {
    filePath: resolvedPath,
    config: { ...caps, newestFirst: DEFAULTS.newestFirst },
    readAuditPage,
    appendAuditEntry,
    readAuditEntries,
    clearAuditLog,
    compactAuditLog,
  };
}

async function appendAuditEntry(filePath, entry, options = {}) {
  return makeAuditLog(filePath, options).appendAuditEntry(entry);
}

async function readAuditEntries(filePath, options = {}) {
  return makeAuditLog(filePath, options).readAuditEntries(options);
}

async function clearAuditLog(filePath, options = {}) {
  return makeAuditLog(filePath, options).clearAuditLog();
}

module.exports = {
  DEFAULTS,
  appendAuditEntry,
  clearAuditLog,
  createAuditLog: makeAuditLog,
  readAuditEntries,
};
