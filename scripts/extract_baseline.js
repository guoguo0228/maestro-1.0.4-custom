'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_SOURCE = 'C:\\Program Files\\Maestro 1.0.4\\resources\\app.asar';
const DEFAULT_EXPECTED_PREFIX = '36dec301';
const BASE_DIR = path.resolve(__dirname, '..');
const DEFAULT_WORK = path.join(BASE_DIR, 'work');
const DEFAULT_BASELINE = path.join(BASE_DIR, 'baseline_dist');

function parseArgs(argv) {
  const args = {
    source: DEFAULT_SOURCE,
    work: DEFAULT_WORK,
    baseline: DEFAULT_BASELINE,
    expectedPrefix: DEFAULT_EXPECTED_PREFIX,
    skipHash: false,
    force: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--source' && argv[i + 1]) args.source = argv[++i];
    else if (k === '--work' && argv[i + 1]) args.work = argv[++i];
    else if (k === '--baseline' && argv[i + 1]) args.baseline = argv[++i];
    else if (k === '--expected-prefix' && argv[i + 1]) args.expectedPrefix = argv[++i];
    else if (k === '--skip-hash') args.skipHash = true;
    else if (k === '--force') args.force = true;
    else throw new Error(`Unknown argument: ${k}`);
  }
  return args;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(4 * 1024 * 1024);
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

function readAsarHeader(archivePath) {
  const fd = fs.openSync(archivePath, 'r');
  try {
    const head = Buffer.alloc(16);
    if (fs.readSync(fd, head, 0, 16, 0) !== 16) {
      throw new Error('Failed to read ASAR 16-byte header');
    }
    const headerSize = head.readUInt32LE(4);
    const jsonLen = head.readUInt32LE(12);
    const jsonBuf = Buffer.alloc(jsonLen);
    if (fs.readSync(fd, jsonBuf, 0, jsonLen, 16) !== jsonLen) {
      throw new Error('Failed to read ASAR header JSON');
    }
    const tree = JSON.parse(jsonBuf.toString('utf8'));
    const dataStart = 8 + headerSize;
    return { tree, dataStart, headerSize };
  } finally {
    fs.closeSync(fd);
  }
}

function collectExtractTargets(tree) {
  const entries = [];
  function walk(node, rel) {
    for (const [name, child] of Object.entries(node.files || {})) {
      const childRel = rel ? `${rel}/${name}` : name;
      if (child.files) {
        entries.push({ type: 'dir', rel: childRel });
        walk(child, childRel);
      } else if (child.link !== undefined) {
        throw new Error(`Unexpected symlink in baseline extract target: ${childRel}`);
      } else {
        if (child.unpacked) {
          throw new Error(`Unexpected unpacked entry in dist/package.json: ${childRel}`);
        }
        entries.push({
          type: 'file',
          rel: childRel,
          size: child.size,
          offset: Number(child.offset),
          hash: child.integrity && child.integrity.hash ? child.integrity.hash : null,
        });
      }
    }
  }
  if (!tree.files || !tree.files.dist || !tree.files['package.json']) {
    throw new Error('Archive root is missing dist or package.json');
  }
  entries.push({ type: 'dir', rel: 'dist' });
  walk(tree.files.dist, 'dist');
  const pkg = tree.files['package.json'];
  entries.push({
    type: 'file',
    rel: 'package.json',
    size: pkg.size,
    offset: Number(pkg.offset),
    hash: pkg.integrity && pkg.integrity.hash ? pkg.integrity.hash : null,
  });
  return entries;
}

function ensureCleanOrEmptyDir(dirPath, force) {
  if (fs.existsSync(dirPath)) {
    const existing = fs.readdirSync(dirPath);
    if (existing.length > 0 && !force) {
      throw new Error(`Target directory is not empty (pass --force to overwrite): ${dirPath}`);
    }
    if (force) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  }
  fs.mkdirSync(dirPath, { recursive: true });
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.source)) {
    throw new Error(`Source archive not found: ${args.source}`);
  }
  const sourceSha256 = sha256File(args.source);
  if (!args.skipHash && args.expectedPrefix) {
    if (!sourceSha256.toLowerCase().startsWith(args.expectedPrefix.toLowerCase())) {
      throw new Error(`Source archive SHA-256 ${sourceSha256} does not start with ${args.expectedPrefix}`);
    }
  }

  const { tree, dataStart } = readAsarHeader(args.source);
  const targets = collectExtractTargets(tree);

  ensureCleanOrEmptyDir(args.work, args.force);
  ensureCleanOrEmptyDir(args.baseline, args.force);

  const fd = fs.openSync(args.source, 'r');
  let fileCount = 0;
  let totalBytes = 0;

  try {
    for (const item of targets) {
      const workOut = path.join(args.work, ...item.rel.split('/'));
      const baseOut = path.join(args.baseline, ...item.rel.split('/'));
      if (item.type === 'dir') {
        fs.mkdirSync(workOut, { recursive: true });
        fs.mkdirSync(baseOut, { recursive: true });
        continue;
      }
      const buf = Buffer.alloc(item.size);
      if (item.size > 0) {
        const bytesRead = fs.readSync(fd, buf, 0, item.size, dataStart + item.offset);
        if (bytesRead !== item.size) {
          throw new Error(`Short read for ${item.rel}: ${bytesRead} != ${item.size}`);
        }
      }
      if (item.hash) {
        const actual = crypto.createHash('sha256').update(buf).digest('hex');
        if (actual !== item.hash) {
          throw new Error(`Integrity mismatch while extracting ${item.rel}: ${actual} != ${item.hash}`);
        }
      }
      fs.mkdirSync(path.dirname(workOut), { recursive: true });
      fs.mkdirSync(path.dirname(baseOut), { recursive: true });
      fs.writeFileSync(workOut, buf);
      fs.writeFileSync(baseOut, buf);
      fileCount++;
      totalBytes += item.size;
    }
  } finally {
    fs.closeSync(fd);
  }

  console.log(JSON.stringify({
    source: args.source,
    sourceSha256,
    workDir: args.work,
    baselineDir: args.baseline,
    extractedFiles: fileCount,
    extractedBytes: totalBytes,
    nodeModulesExtracted: false,
  }, null, 2));
}

main();
