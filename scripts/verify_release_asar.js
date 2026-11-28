'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const DEFAULT_BASELINE = 'C:\\Program Files\\Maestro 1.0.4\\resources\\app.asar';
const BLOCK_SIZE = 4 * 1024 * 1024;

function parseArgs(argv) {
  const args = {
    target: null,
    baseline: DEFAULT_BASELINE,
    work: null,
    asarDir: null,
    allowDistChanges: false,
    expectedUnpackedCount: 204,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--target' && argv[i + 1]) args.target = argv[++i];
    else if (k === '--baseline' && argv[i + 1]) args.baseline = argv[++i];
    else if (k === '--work' && argv[i + 1]) args.work = argv[++i];
    else if (k === '--asar-dir' && argv[i + 1]) args.asarDir = argv[++i];
    else if (k === '--allow-dist-changes') args.allowDistChanges = true;
    else if (k === '--expected-unpacked' && argv[i + 1]) args.expectedUnpackedCount = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${k}`);
  }
  if (!args.target) throw new Error('Missing required --target <asarPath>');
  return args;
}

function asarFilesInDir(dir) {
  if (!dir) return null;
  for (const libDir of [path.join(dir, 'lib'), dir]) {
    const diskJs = path.join(libDir, 'disk.js');
    const asarJs = path.join(libDir, 'asar.js');
    if (fs.existsSync(diskJs) && fs.existsSync(asarJs)) {
      const pkgJson = path.join(path.dirname(libDir), 'package.json');
      let version = null;
      if (fs.existsSync(pkgJson)) {
        try {
          version = JSON.parse(fs.readFileSync(pkgJson, 'utf8')).version || null;
        } catch {}
      }
      return { diskJs, asarJs, version };
    }
  }
  return null;
}

function resolveAsarModule(explicitDir) {
  if (explicitDir) {
    const hit = asarFilesInDir(path.resolve(explicitDir));
    if (!hit) throw new Error(`--asar-dir does not contain lib/disk.js and lib/asar.js: ${explicitDir}`);
    return hit;
  }

  if (process.env.ASAR_PKG_DIR) {
    const hit = asarFilesInDir(path.resolve(process.env.ASAR_PKG_DIR));
    if (hit) return hit;
  }

  try {
    const pkgDir = path.dirname(require.resolve('@electron/asar/package.json'));
    const hit = asarFilesInDir(pkgDir);
    if (hit) return hit;
  } catch {}

  const npxRoots = [
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'npm-cache', '_npx') : null,
    path.join(os.homedir(), '.npm', '_npx'),
  ].filter(Boolean);

  for (const npxRoot of npxRoots) {
    if (!fs.existsSync(npxRoot)) continue;
    for (const ent of fs.readdirSync(npxRoot, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const candDir = path.join(npxRoot, ent.name, 'node_modules', '@electron', 'asar');
      const hit = asarFilesInDir(candDir);
      if (hit) return hit;
    }
  }

  throw new Error(
    'Unable to locate @electron/asar. Install @electron/asar, warm npx cache (`npx -y @electron/asar --version`), or pass --asar-dir <path>.',
  );
}

function walkTreeEntries(tree) {
  const entries = new Map();
  function walk(node, prefix) {
    for (const [name, child] of Object.entries(node.files || {})) {
      const p = prefix ? `${prefix}/${name}` : name;
      if (child.files) {
        walk(child, p);
      } else {
        entries.set(p, child);
      }
    }
  }
  walk(tree, '');
  return entries;
}

function verifyPackedBlocks(fd, dataStart, entryPath, entry, sharedBuf) {
  const offset = Number(entry.offset);
  const size = entry.size;
  if (!entry.integrity || entry.integrity.algorithm !== 'SHA256') {
    throw new Error(`Missing SHA256 integrity metadata on ${entryPath}`);
  }
  const blockSize = entry.integrity.blockSize || BLOCK_SIZE;
  const fullHash = crypto.createHash('sha256');
  const blocks = [];

  if (size === 0) {
    const emptyHex = crypto.createHash('sha256').update(Buffer.alloc(0)).digest('hex');
    fullHash.update(Buffer.alloc(0));
    blocks.push(emptyHex);
  } else {
    let pos = 0;
    while (pos < size) {
      const toRead = Math.min(blockSize, size - pos);
      const buf = toRead <= sharedBuf.length ? sharedBuf : Buffer.alloc(toRead);
      let readTotal = 0;
      while (readTotal < toRead) {
        const n = fs.readSync(fd, buf, readTotal, toRead - readTotal, dataStart + offset + pos + readTotal);
        if (!n) throw new Error(`Short read while hashing ${entryPath} at +${pos}`);
        readTotal += n;
      }
      const slice = buf.subarray(0, toRead);
      fullHash.update(slice);
      blocks.push(crypto.createHash('sha256').update(slice).digest('hex'));
      pos += toRead;
    }
  }

  const actualHash = fullHash.digest('hex');
  if (actualHash !== entry.integrity.hash) {
    throw new Error(`File hash mismatch for ${entryPath}: ${actualHash} != ${entry.integrity.hash}`);
  }
  const expectedBlocks = entry.integrity.blocks || [];
  if (blocks.length !== expectedBlocks.length || blocks.some((b, idx) => b !== expectedBlocks[idx])) {
    throw new Error(`Block hash mismatch for ${entryPath}`);
  }
}

function sha256DiskFile(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(BLOCK_SIZE);
  try {
    let pos = 0;
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (!n) break;
      hash.update(buf.subarray(0, n));
      pos += n;
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function collectWorkFiles(workDir) {
  const out = new Map();
  function walk(dirPath, prefix) {
    for (const ent of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const fp = path.join(dirPath, ent.name);
      const rel = `${prefix}/${ent.name}`;
      if (ent.isDirectory()) walk(fp, rel);
      else if (ent.isFile()) {
        out.set(rel, { size: fs.statSync(fp).size, hash: sha256DiskFile(fp) });
      }
    }
  }
  walk(path.join(workDir, 'dist'), 'dist');
  const pkgPath = path.join(workDir, 'package.json');
  out.set('package.json', { size: fs.statSync(pkgPath).size, hash: sha256DiskFile(pkgPath) });
  return out;
}

async function main() {
  const startedAt = Date.now();
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.target)) throw new Error(`Target ASAR not found: ${args.target}`);
  if (!fs.existsSync(args.baseline)) throw new Error(`Baseline ASAR not found: ${args.baseline}`);
  const asarPkg = resolveAsarModule(args.asarDir);

  const diskMod = await import(pathToFileURL(asarPkg.diskJs).href);
  const asarMod = await import(pathToFileURL(asarPkg.asarJs).href);

  // Official @electron/asar@4.3.4 header + schema validation on both target and baseline
  const targetRaw = diskMod.readArchiveHeaderSync(args.target);
  diskMod.validateHeader(targetRaw.header);
  const targetPkgInfo = asarMod.statFile(args.target, 'package.json');
  if (!targetPkgInfo || targetPkgInfo.size <= 0) {
    throw new Error('Target archive package.json stat check failed');
  }
  const baseRaw = diskMod.readArchiveHeaderSync(args.baseline);
  diskMod.validateHeader(baseRaw.header);

  const targetDataStart = 8 + targetRaw.headerSize;
  const targetStatSize = fs.statSync(args.target).size;
  const targetEntries = walkTreeEntries(targetRaw.header);
  const baseEntries = walkTreeEntries(baseRaw.header);

  // Geometry and full block-level SHA-256 verification
  const fd = fs.openSync(args.target, 'r');
  const sharedBuf = Buffer.alloc(BLOCK_SIZE);
  let packedCount = 0;
  let unpackedCount = 0;
  let distUnpackedCount = 0;
  let maxEndOffset = 0;
  const spans = [];

  try {
    for (const [p, entry] of targetEntries) {
      if (entry.link !== undefined) continue;
      if (entry.unpacked) {
        unpackedCount++;
        if (p.startsWith('dist/') || p === 'package.json') distUnpackedCount++;
        continue;
      }
      packedCount++;
      const off = Number(entry.offset);
      const end = off + entry.size;
      if (end > maxEndOffset) maxEndOffset = end;
      spans.push({ path: p, off, end });
      verifyPackedBlocks(fd, targetDataStart, p, entry, sharedBuf);
    }
  } finally {
    fs.closeSync(fd);
  }

  if (targetDataStart + maxEndOffset !== targetStatSize) {
    throw new Error(`Archive geometry mismatch: dataStart(${targetDataStart}) + maxEnd(${maxEndOffset}) != fileSize(${targetStatSize})`);
  }
  if (unpackedCount !== args.expectedUnpackedCount) {
    throw new Error(`Unpacked entry count mismatch: ${unpackedCount} != ${args.expectedUnpackedCount}`);
  }
  if (distUnpackedCount !== 0) {
    throw new Error(`Expected 0 unpacked entries in dist/package.json, found ${distUnpackedCount}`);
  }

  // Verify packed non-empty byte spans have no invalid overlaps (0-byte entries legitimately share offsets with the next entry)
  const uniqueSpans = new Map();
  for (const s of spans) {
    if (s.end === s.off) {
      if (s.off < 0 || s.off > maxEndOffset) {
        throw new Error(`Zero-byte entry offset out of bounds: ${s.path} (${s.off} > ${maxEndOffset})`);
      }
      continue;
    }
    const prev = uniqueSpans.get(s.off);
    if (!prev) uniqueSpans.set(s.off, s);
    else if (prev.end !== s.end) {
      throw new Error(`Deduplicated offset length mismatch: ${prev.path} vs ${s.path}`);
    }
  }
  const sortedSpans = [...uniqueSpans.values()].sort((a, b) => a.off - b.off);
  for (let i = 1; i < sortedSpans.length; i++) {
    if (sortedSpans[i].off < sortedSpans[i - 1].end) {
      throw new Error(`Overlapping data spans: ${sortedSpans[i - 1].path} [${sortedSpans[i - 1].off},${sortedSpans[i - 1].end}) and ${sortedSpans[i].path} [${sortedSpans[i].off},${sortedSpans[i].end})`);
    }
  }

  // Compare against baseline
  const nmDiffs = [];
  const distDiffs = { added: [], modified: [], removed: [] };
  const allPaths = new Set([...baseEntries.keys(), ...targetEntries.keys()]);
  for (const p of allPaths) {
    const b = baseEntries.get(p);
    const t = targetEntries.get(p);
    const isNm = p.startsWith('node_modules/');
    if (!b || !t) {
      const reason = !b ? 'added' : 'removed';
      if (isNm) nmDiffs.push({ path: p, reason });
      else distDiffs[reason].push(p);
      continue;
    }
    const sameMeta =
      b.size === t.size &&
      Boolean(b.unpacked) === Boolean(t.unpacked) &&
      b.link === t.link &&
      Boolean(b.executable) === Boolean(t.executable) &&
      (b.integrity?.hash ?? null) === (t.integrity?.hash ?? null) &&
      JSON.stringify(b.integrity?.blocks ?? []) === JSON.stringify(t.integrity?.blocks ?? []);
    if (!sameMeta) {
      if (isNm) nmDiffs.push({ path: p, reason: 'modified' });
      else distDiffs.modified.push(p);
    }
  }

  if (nmDiffs.length > 0) {
    throw new Error(`Unexpected node_modules differences (${nmDiffs.length}): ${JSON.stringify(nmDiffs.slice(0, 10))}`);
  }
  const totalDistDiffs = distDiffs.added.length + distDiffs.modified.length + distDiffs.removed.length;
  if (!args.allowDistChanges && totalDistDiffs > 0) {
    throw new Error(`Zero-diff verification failed; dist/package.json diffs found: ${JSON.stringify(distDiffs)}`);
  }

  // Optional check against work directory
  let workMatchVerified = false;
  if (args.work) {
    const workFiles = collectWorkFiles(args.work);
    const targetDistFiles = new Map();
    for (const [p, e] of targetEntries) {
      if (!p.startsWith('node_modules/')) {
        targetDistFiles.set(p, { size: e.size, hash: e.integrity.hash });
      }
    }
    if (workFiles.size !== targetDistFiles.size) {
      throw new Error(`Work file count (${workFiles.size}) != target dist+package.json count (${targetDistFiles.size})`);
    }
    for (const [p, w] of workFiles) {
      const t = targetDistFiles.get(p);
      if (!t || t.size !== w.size || t.hash !== w.hash) {
        throw new Error(`Target entry differs from work file: ${p}`);
      }
    }
    workMatchVerified = true;
  }

  console.log(JSON.stringify({
    verified: true,
    electronAsarVersion: asarPkg.version || 'unknown',
    target: args.target,
    baseline: args.baseline,
    targetSize: targetStatSize,
    targetSha256: sha256DiskFile(args.target),
    totalEntries: targetEntries.size,
    packedEntriesVerified: packedCount,
    unpackedEntriesVerified: unpackedCount,
    nodeModulesDiffCount: nmDiffs.length,
    distChangesAllowed: args.allowDistChanges,
    distDiffs: {
      addedCount: distDiffs.added.length,
      modifiedCount: distDiffs.modified.length,
      removedCount: distDiffs.removed.length,
      added: distDiffs.added.slice(0, 50),
      modified: distDiffs.modified.slice(0, 50),
      removed: distDiffs.removed.slice(0, 50),
    },
    workMatchVerified,
    elapsedMs: Date.now() - startedAt,
  }, null, 2));
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
