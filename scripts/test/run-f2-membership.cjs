'use strict';

/**
 * Read-only F2 membership regression runner.
 *
 * staging_f2/membership.test.cjs normally depends on the live 1.0.4 ASAR for
 * its first, patch-determinism test. This runner copies the test and its local
 * support files to a temporary directory, injects the work-tree helper missing
 * from the old fixture, and builds a synthetic ASAR containing the patch
 * anchors. It does not read the live install, baseline_dist, staging_f1, or
 * write to staging_f2.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..');
const F2 = path.join(REPO, 'staging_f2');
const WORK = path.join(REPO, 'work');
const TEST_FILES = [
  'membership.test.cjs',
  'read-asar.cjs',
  'patch.cjs',
  'test-build.cjs',
  'group-chat-membership.cjs',
  'group-chat-members.mjs',
];

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function hashTree(root) {
  const hash = crypto.createHash('sha256');
  const files = [];
  function walk(dir, prefix = '') {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const rel = prefix ? path.join(prefix, entry.name) : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) {
        files.push(rel.replace(/\\/g, '/'));
        hash.update(rel.replace(/\\/g, '/'));
        hash.update('\0');
        hash.update(sha256File(full));
        hash.update('\0');
      }
    }
  }
  walk(root);
  return { hash: hash.digest('hex'), files };
}

function extractHelper(source) {
  const match = source.match(/^function resolveAllowModeratorDirectEdits\([^\n]*\) \{[\s\S]*?^\}/m);
  if (!match) throw new Error('work storage is missing resolveAllowModeratorDirectEdits');
  return match[0];
}

function instrumentPatch(patchText) {
  const start = patchText.indexOf('function edit(file, original, edits) {');
  if (start < 0) throw new Error('patch.cjs edit() not found');
  const end = patchText.indexOf('\n}', start);
  if (end < 0) throw new Error('patch.cjs edit() end not found');
  return `${patchText.slice(0, start)}function edit(file, original, edits) {
    globalThis.__f2Edits.push({file, edits});
    return original;
}${patchText.slice(end + 2)}`;
}

function buildSyntheticAsar(fileContents) {
  const root = { files: {} };
  const chunks = [];
  let offset = 0;
  for (const [rel, content] of fileContents) {
    const parts = rel.split('/');
    let node = root;
    for (const dir of parts.slice(0, -1)) {
      node.files[dir] ??= { files: {} };
      node = node.files[dir];
    }
    const data = Buffer.from(content, 'utf8');
    node.files[parts[parts.length - 1]] = { size: data.length, offset: String(offset) };
    chunks.push(data);
    offset += data.length;
  }
  const json = JSON.stringify(root);
  const jsonLen = Buffer.byteLength(json, 'utf8');
  const aligned = jsonLen + ((4 - (jsonLen % 4)) % 4);
  const payload = 4 + aligned;
  const header = Buffer.alloc(4 + payload);
  header.writeUInt32LE(payload, 0);
  header.writeInt32LE(jsonLen, 4);
  header.write(json, 8, jsonLen, 'utf8');
  const size = Buffer.alloc(8);
  size.writeUInt32LE(4, 0);
  size.writeUInt32LE(header.length, 4);
  return Buffer.concat([size, header, ...chunks]);
}

function run() {
  const before = hashTree(F2);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'f2-membership-run-'));
  try {
    for (const name of TEST_FILES) {
      fs.copyFileSync(path.join(F2, name), path.join(tmp, name));
    }

    const storagePath = path.join(WORK, 'dist/main/group-chat/group-chat-storage.js');
    const helper = extractHelper(fs.readFileSync(storagePath, 'utf8'));
    const testPath = path.join(tmp, 'membership.test.cjs');
    let testText = fs.readFileSync(testPath, 'utf8');
    const marker = "const storageNames = ['createGroupChat'";
    if (!testText.includes(marker)) throw new Error('membership.test.cjs storageNames marker not found');
    testText = testText.replace(marker,
      "const storageNames = ['moderatorConfigWithServiceTier','resolveAllowModeratorDirectEdits','createGroupChat'");
    const globals = 'fs, path, uuid_1:uuid,';
    if (!testText.includes(globals)) throw new Error('membership.test.cjs storage globals marker not found');
    testText = testText.replace(globals, `normalizeCodexServiceTier: require(${JSON.stringify(
      path.join(WORK, 'dist/main/security/guardian/codex-service-tier.js')
    )}).normalizeCodexServiceTier, ${globals}`);
    // Keep a copy of the extracted helper beside the test as evidence of the
    // work-tree injection; the actual compiled helper is also named in the list.
    fs.writeFileSync(path.join(tmp, 'injected-helper.js'), `${helper}\n`);
    fs.writeFileSync(testPath, testText);

    const patchPath = path.join(tmp, 'patch.cjs');
    const patchOriginal = fs.readFileSync(patchPath, 'utf8');
    fs.writeFileSync(patchPath, instrumentPatch(patchOriginal));
    globalThis.__f2Edits = [];
    const { transform } = require(patchPath);
    transform(() => '');
    fs.writeFileSync(patchPath, patchOriginal);
    if (!Array.isArray(globalThis.__f2Edits) || globalThis.__f2Edits.length === 0) {
      throw new Error('No F2 patch anchors were recorded');
    }

    const syntheticFiles = new Map();
    for (const item of globalThis.__f2Edits) {
      const before = item.edits.map(([oldText]) => oldText).join('\n---\n');
      syntheticFiles.set(item.file, `/* synthetic F2 base\n${before}\n*/\n`);
    }
    const syntheticPath = path.join(tmp, 'synthetic.asar');
    fs.writeFileSync(syntheticPath, buildSyntheticAsar(syntheticFiles));

    const result = spawnSync(process.execPath, ['--test', testPath], {
      cwd: tmp,
      encoding: 'utf8',
      timeout: 120000,
      env: {
        ...process.env,
        MAESTRO_F2_TEST_WORK: WORK,
        MAESTRO_TEST_BASE_ASAR: syntheticPath,
      },
    });
    process.stdout.write(result.stdout || '');
    if (result.stderr) process.stderr.write(result.stderr);

    const after = hashTree(F2);
    const unchanged = before.hash === after.hash;
    const pass = /^ℹ pass 5$/m.test(result.stdout);
    const fail = /^ℹ fail 0$/m.test(result.stdout);
    const skipped = /^ℹ skipped 0$/m.test(result.stdout);
    const summary = {
      ok: result.status === 0 && pass && fail && skipped && unchanged,
      tests: 5,
      pass: pass ? 5 : 0,
      fail: fail ? 0 : 1,
      skipped: skipped ? 0 : 1,
      stagingF2HashBefore: before.hash,
      stagingF2HashAfter: after.hash,
      stagingF2Unchanged: unchanged,
      helperExtracted: helper.includes('resolveAllowModeratorDirectEdits'),
      syntheticAnchors: globalThis.__f2Edits.reduce((n, item) => n + item.edits.length, 0),
    };
    process.stdout.write(`\nF2_RUNNER ${JSON.stringify(summary)}\n`);
    return summary.ok ? 0 : 1;
  } finally {
    delete globalThis.__f2Edits;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try {
    process.exitCode = run();
  } catch (error) {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  }
}

module.exports = { buildSyntheticAsar, extractHelper, hashTree, instrumentPatch, run };
