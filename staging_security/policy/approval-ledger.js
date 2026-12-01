'use strict';

/**
 * One-time local approval ledger.
 *
 * A request binds a tool name, a canonical digest of the complete arguments,
 * and an optional subject. Approval issues exactly one grant with a short TTL;
 * consumption atomically proves and spends that grant. The raw arguments are
 * not stored, and an `approved: true` argument has no meaning here.
 *
 * Design ported from solidworks-automation's mcp-server/approval.py:
 * - HMAC-SHA256 over the record body;
 * - strict 8-hex request ids (no path traversal);
 * - cross-process lock around the read/validate/write cycle;
 * - separate request and grant records, with one-use consumption;
 * - range/always grants are deliberately not implemented.
 *
 * This deters accidental or model-forged approvals; it does NOT isolate a
 * malicious process running as the same OS user. Protect the data directory.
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
  canonicalDigest,
  stableStringify,
  summarize,
} = require('./tool-classifier');

const REQUEST_ID_RE = /^[0-9a-f]{8}$/;
const DEFAULT_TTL_MS = 15 * 60 * 1000;
const DEFAULT_MAX_REQUESTS = 1000;
const DEFAULT_MAX_GRANTS = 1000;

class ApprovalLedgerError extends Error {
  constructor(message, code = 'APPROVAL_LEDGER_ERROR') {
    super(message);
    this.name = 'ApprovalLedgerError';
    this.code = code;
  }
}

function normalizeSubject(subject) {
  return subject === undefined || subject === null ? null : String(subject);
}

function assertRequestId(requestId) {
  if (typeof requestId !== 'string' || !REQUEST_ID_RE.test(requestId)) {
    throw new ApprovalLedgerError(`invalid approval request id: ${requestId}`, 'INVALID_REQUEST_ID');
  }
  return requestId;
}

function createApprovalLedger(options = {}) {
  if (typeof options.dataDir !== 'string' || options.dataDir.trim() === '') {
    throw new TypeError('createApprovalLedger: dataDir must be a non-empty string');
  }
  const dataDir = path.resolve(options.dataDir);
  const root = path.join(dataDir, 'approvals');
  const requestsDir = path.join(root, 'requests');
  const grantsDir = path.join(root, 'grants');
  const secretPath = path.join(root, 'secret.key');
  const lockBase = path.join(root, 'ledger');
  const ttlMs = Number.isInteger(options.ttlMs) && options.ttlMs > 0
    ? options.ttlMs
    : DEFAULT_TTL_MS;
  const maxRequests = Number.isInteger(options.maxRequests) && options.maxRequests > 0
    ? options.maxRequests
    : DEFAULT_MAX_REQUESTS;
  const maxGrants = Number.isInteger(options.maxGrants) && options.maxGrants > 0
    ? options.maxGrants
    : DEFAULT_MAX_GRANTS;
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const auditLog = options.auditLog;

  let initialized;
  let secret;

  function ensureSecret() {
    try {
      const existing = fs.readFileSync(secretPath);
      if (existing.length >= 16) return existing;
      throw new ApprovalLedgerError('approval signing key is too short', 'CORRUPT_SECRET');
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error;
    }
    const secret = crypto.randomBytes(32);
    try {
      fs.writeFileSync(secretPath, secret, { flag: 'wx', mode: 0o600 });
      return secret;
    } catch (error) {
      if (error && error.code === 'EEXIST') return fs.readFileSync(secretPath);
      throw error;
    }
  }

  // First users share one initialization. A failed attempt can be retried.
  function initialize() {
    if (!initialized) {
      initialized = (async () => {
        await Promise.all([requestsDir, grantsDir].map(dir =>
          fsp.mkdir(dir, { recursive: true, mode: 0o700 })));
        await withFileLock(lockBase, async () => { secret = ensureSecret(); },
          { waitMs: options.waitMs ?? 5000 });
      })().catch(error => { initialized = undefined; throw error; });
    }
    return initialized;
  }

  function signBody(body) {
    const { hmac: _ignored, ...unsigned } = body;
    return crypto.createHmac('sha256', secret).update(stableStringify(unsigned), 'utf8').digest('hex');
  }

  function signed(body) {
    return { ...body, hmac: signBody(body) };
  }

  function verifyRecord(record) {
    if (!record || typeof record !== 'object' || typeof record.hmac !== 'string') return false;
    const expected = signBody(record);
    const actualBuffer = Buffer.from(record.hmac, 'utf8');
    const expectedBuffer = Buffer.from(expected, 'utf8');
    if (actualBuffer.length !== expectedBuffer.length) return false;
    return crypto.timingSafeEqual(actualBuffer, expectedBuffer);
  }

  async function readRecord(filePath) {
    let raw;
    try {
      raw = await fsp.readFile(filePath, 'utf8');
    } catch (error) {
      if (error && error.code === 'ENOENT') return null;
      throw error;
    }
    let record;
    try {
      record = JSON.parse(raw);
    } catch {
      throw new ApprovalLedgerError(`approval record is not valid JSON: ${filePath}`, 'CORRUPT_RECORD');
    }
    if (!verifyRecord(record)) {
      throw new ApprovalLedgerError(`approval record integrity check failed: ${filePath}`, 'INTEGRITY_FAILED');
    }
    return record;
  }

  async function writeRecord(filePath, record) {
    await writeFileAtomic(filePath, `${JSON.stringify(record, null, 2)}\n`, {
      mode: 0o600,
      durable: true,
    });
  }

  async function listJsonFiles(directory) {
    try {
      const names = await fsp.readdir(directory);
      return names.filter((name) => name.endsWith('.json')).sort();
    } catch (error) {
      if (error && error.code === 'ENOENT') return [];
      throw error;
    }
  }

  function requestPath(id) {
    return path.join(requestsDir, `${assertRequestId(id)}.json`);
  }

  function grantPath(id) {
    return path.join(grantsDir, `${assertRequestId(id)}.json`);
  }

  async function audit(event, details) {
    if (!auditLog || typeof auditLog.appendAuditEntry !== 'function') return;
    try {
      await auditLog.appendAuditEntry({ event, ...details });
    } catch {
      // An audit sink failure must not turn a denied action into an approved
      // one. The caller can surface the sink error separately; the security
      // decision itself remains authoritative.
    }
  }

  async function request(params = {}) {
    if (typeof params.toolName !== 'string' || params.toolName.trim() === '') {
      throw new TypeError('approval request requires toolName');
    }
    const toolName = params.toolName;
    const args = params.args;
    const subject = normalizeSubject(params.subject);
    const digest = canonicalDigest(toolName, args);
    const requestedAt = now();
    const expiresAt = requestedAt + ttlMs;

    await initialize();
    return withFileLock(lockBase, async () => {
      const names = await listJsonFiles(requestsDir);
      for (const name of names) {
        let existing;
        try {
          existing = await readRecord(path.join(requestsDir, name));
        } catch {
          continue;
        }
        if (
          existing
          && existing.status === 'pending'
          && existing.tool === toolName
          && existing.digest === digest
          && normalizeSubject(existing.subject) === subject
          && existing.expiresAt > now()
        ) {
          return existing;
        }
      }
      if (names.length >= maxRequests) {
        throw new ApprovalLedgerError('approval request capacity reached', 'REQUEST_CAPACITY');
      }

      let id;
      for (let attempt = 0; attempt < 32; attempt += 1) {
        const candidate = crypto.randomBytes(4).toString('hex');
        try {
          await fsp.access(requestPath(candidate));
          continue;
        } catch (error) {
          if (!error || error.code !== 'ENOENT') throw error;
        }
        try {
          await fsp.access(grantPath(candidate));
          continue;
        } catch (error) {
          if (!error || error.code !== 'ENOENT') throw error;
        }
        id = candidate;
        break;
      }
      if (!id) throw new ApprovalLedgerError('could not allocate a unique approval id', 'ID_COLLISION');

      const record = signed({
        id,
        kind: 'call',
        tool: toolName,
        subject,
        tier: typeof params.tier === 'string' ? params.tier : 'UNKNOWN',
        digest,
        summary: typeof params.summary === 'string' ? params.summary : summarize(args),
        paths: Array.isArray(params.paths) ? params.paths : [],
        reason: typeof params.reason === 'string' ? params.reason : '',
        status: 'pending',
        createdAt: requestedAt,
        expiresAt,
      });
      await writeRecord(requestPath(id), record);
      await audit('approval.requested', {
        requestId: id,
        tool: toolName,
        subject,
        digest,
        tier: record.tier,
      });
      return record;
    }, { waitMs: options.waitMs ?? 5000 });
  }

  async function approve(requestId, approveOptions = {}) {
    const id = assertRequestId(requestId);
    await initialize();
    return withFileLock(lockBase, async () => {
      const record = await readRecord(requestPath(id));
      if (!record) throw new ApprovalLedgerError(`approval request not found: ${id}`, 'NOT_FOUND');
      if (record.status !== 'pending') {
        throw new ApprovalLedgerError(`approval request is ${record.status}`, 'NOT_PENDING');
      }
      if (record.expiresAt <= now()) {
        throw new ApprovalLedgerError('approval request expired', 'EXPIRED');
      }
      const grants = await listJsonFiles(grantsDir);
      if (grants.length >= maxGrants) {
        throw new ApprovalLedgerError('approval grant capacity reached', 'GRANT_CAPACITY');
      }
      const approvedAt = now();
      const grant = signed({
        id,
        kind: 'call',
        tool: record.tool,
        subject: normalizeSubject(record.subject),
        tier: record.tier,
        digest: record.digest,
        summary: record.summary,
        paths: record.paths,
        requestId: id,
        status: 'active',
        maxUses: 1,
        used: 0,
        createdAt: approvedAt,
        expiresAt: approvedAt + (Number.isInteger(approveOptions.ttlMs) && approveOptions.ttlMs > 0
          ? approveOptions.ttlMs
          : ttlMs),
      });
      await writeRecord(grantPath(id), grant);
      const updatedRequest = signed({
        ...record,
        status: 'approved',
        decidedAt: approvedAt,
      });
      await writeRecord(requestPath(id), updatedRequest);
      await audit('approval.approved', {
        requestId: id,
        tool: record.tool,
        subject: grant.subject,
        digest: record.digest,
        expiresAt: grant.expiresAt,
      });
      return grant;
    }, { waitMs: options.waitMs ?? 5000 });
  }

  async function deny(requestId) {
    const id = assertRequestId(requestId);
    await initialize();
    return withFileLock(lockBase, async () => {
      const record = await readRecord(requestPath(id));
      if (!record) throw new ApprovalLedgerError(`approval request not found: ${id}`, 'NOT_FOUND');
      if (record.status !== 'pending') {
        throw new ApprovalLedgerError(`approval request is ${record.status}`, 'NOT_PENDING');
      }
      const updated = signed({
        ...record,
        status: 'denied',
        decidedAt: now(),
      });
      await writeRecord(requestPath(id), updated);
      await audit('approval.denied', {
        requestId: id,
        tool: record.tool,
        subject: record.subject,
        digest: record.digest,
      });
      return updated;
    }, { waitMs: options.waitMs ?? 5000 });
  }

  async function consume(params = {}) {
    if (typeof params.toolName !== 'string' || params.toolName.trim() === '') return null;
    const digest = canonicalDigest(params.toolName, params.args);
    const subject = normalizeSubject(params.subject);
    await initialize();
    return withFileLock(lockBase, async () => {
      const names = await listJsonFiles(grantsDir);
      const current = now();
      for (const name of names) {
        let grant;
        try {
          grant = await readRecord(path.join(grantsDir, name));
        } catch {
          continue; // Tampered/corrupt grants fail closed.
        }
        if (!grant || grant.kind !== 'call' || grant.status !== 'active') continue;
        if (grant.tool !== params.toolName || grant.digest !== digest) continue;
        if (normalizeSubject(grant.subject) !== subject) continue;
        if (grant.expiresAt <= current) continue;
        if (grant.used >= grant.maxUses) continue;

        const used = grant.used + 1;
        const spent = signed({
          ...grant,
          used,
          status: used >= grant.maxUses ? 'consumed' : 'active',
          ...(used >= grant.maxUses ? { consumedAt: current } : {}),
        });
        await writeRecord(path.join(grantsDir, name), spent);
        await audit('approval.consumed', {
          requestId: grant.id,
          tool: grant.tool,
          subject: grant.subject,
          digest: grant.digest,
        });
        return spent;
      }
      return null;
    }, { waitMs: options.waitMs ?? 5000 });
  }

  async function getRequest(requestId) {
    const file = requestPath(assertRequestId(requestId));
    await initialize();
    return readRecord(file);
  }

  async function listPending() {
    await initialize();
    const names = await listJsonFiles(requestsDir);
    const pending = [];
    const current = now();
    for (const name of names) {
      try {
        const record = await readRecord(path.join(requestsDir, name));
        if (record && record.status === 'pending' && record.expiresAt > current) pending.push(record);
      } catch {
        // Skip corrupt records; the audit/UI can surface integrity separately.
      }
    }
    return pending.sort((a, b) => b.createdAt - a.createdAt);
  }

  async function listDecisions(limit = 20) {
    await initialize();
    const names = await listJsonFiles(requestsDir);
    const decisions = [];
    for (const name of names) {
      try {
        const record = await readRecord(path.join(requestsDir, name));
        if (record && (record.status === 'approved' || record.status === 'denied')) decisions.push(record);
      } catch {
        // Skip corrupt records.
      }
    }
    decisions.sort((a, b) => (b.decidedAt || 0) - (a.decidedAt || 0));
    return decisions.slice(0, Number.isInteger(limit) && limit >= 0 ? limit : decisions.length);
  }

  return {
    dataDir,
    root,
    requestsDir,
    grantsDir,
    ttlMs,
    maxRequests,
    maxGrants,
    request,
    approve,
    deny,
    consume,
    getRequest,
    listPending,
    listDecisions,
  };
}

module.exports = {
  ApprovalLedgerError,
  DEFAULT_MAX_GRANTS,
  DEFAULT_MAX_REQUESTS,
  DEFAULT_TTL_MS,
  REQUEST_ID_RE,
  createApprovalLedger,
};
