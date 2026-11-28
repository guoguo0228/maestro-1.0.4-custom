'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_SOURCE = 'C:\\Program Files\\Maestro 1.0.4\\resources\\app.asar';
const BASE_DIR = path.resolve(__dirname, '..');
const DEFAULT_WORK = path.join(BASE_DIR, 'work');
const DEFAULT_OUTPUT = path.join(BASE_DIR, 'release', 'app.asar');
const BLOCK_SIZE = 4 * 1024 * 1024;
const COPY_CHUNK_SIZE = 4 * 1024 * 1024;

function parseArgs(argv) {
  const args = {
    source: DEFAULT_SOURCE,
    work: DEFAULT_WORK,
    output: DEFAULT_OUTPUT,
    expectedSourcePrefix: '36dec301',
    skipSourceHash: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--source' && argv[i + 1]) args.source = argv[++i];
    else if (k === '--work' && argv[i + 1]) args.work = argv[++i];
    else if (k === '--output' && argv[i + 1]) args.output = argv[++i];
    else if (k === '--expected-source-prefix' && argv[i + 1]) args.expectedSourcePrefix = argv[++i];
    else if (k === '--skip-source-hash') args.skipSourceHash = true;
    else throw new Error(`Unknown argument: ${k}`);
  }
  return args;
}

function align4(n) {
  return n + ((4 - (n % 4)) % 4);
}

/**
 * Serialize JSON tree into Chromium Pickle format matching @electron/asar.
 */
function buildAsarHeaderBuffers(treeObj) {
  const jsonStr = JSON.stringify(treeObj);
  const jsonByteLen = Buffer.byteLength(jsonStr, 'utf8');
  const alignedJsonLen = align4(jsonByteLen);
  const headerPayloadSize = 4 + alignedJsonLen;
  const headerBuf = Buffer.alloc(4 + headerPayloadSize);
  headerBuf.writeUInt32LE(headerPayloadSize, 0);
  headerBuf.writeInt32LE(jsonByteLen, 4);
  headerBuf.write(jsonStr, 8, jsonByteLen, 'utf8');

  const sizeBuf = Buffer.alloc(8);
  sizeBuf.writeUInt32LE(4, 0);
  sizeBuf.writeUInt32LE(headerBuf.length, 4);
  return { sizeBuf, headerBuf };
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(COPY_CHUNK_SIZE);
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

function computeFileIntegrity(filePath, size) {
  const fileHash = crypto.createHash('sha256');
  const blocks = [];
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(Math.min(Math.max(size, 1), BLOCK_SIZE));
  try {
    if (size === 0) {
      const emptyHash = crypto.createHash('sha256').update(Buffer.alloc(0)).digest('hex');
      return {
        algorithm: 'SHA256',
        hash: emptyHash,
        blockSize: BLOCK_SIZE,
        blocks: [emptyHash],
      };
    }
    let pos = 0;
    while (pos < size) {
      const toRead = Math.min(BLOCK_SIZE, size - pos);
      let readTotal = 0;
      while (readTotal < toRead) {
        const n = fs.readSync(fd, buf, readTotal, toRead - readTotal, pos + readTotal);
        if (!n) throw new Error(`Unexpected EOF while hashing ${filePath}`);
        readTotal += n;
      }
      const slice = buf.subarray(0, toRead);
      fileHash.update(slice);
      blocks.push(crypto.createHash('sha256').update(slice).digest('hex'));
      pos += toRead;
    }
  } finally {
    fs.closeSync(fd);
  }
  return {
    algorithm: 'SHA256',
    hash: fileHash.digest('hex'),
    blockSize: BLOCK_SIZE,
    blocks,
  };
}

function readSourceArchiveMeta(archivePath) {
  const fd = fs.openSync(archivePath, 'r');
  try {
    const head = Buffer.alloc(16);
    if (fs.readSync(fd, head, 0, 16, 0) !== 16) {
      throw new Error('Failed to read source ASAR header prefix');
    }
    if (head.readUInt32LE(0) !== 4) {
      throw new Error(`Unexpected ASAR size pickle header: ${head.readUInt32LE(0)}`);
    }
    const headerSize = head.readUInt32LE(4);
    const jsonLen = head.readUInt32LE(12);
    const jsonBuf = Buffer.alloc(jsonLen);
    if (fs.readSync(fd, jsonBuf, 0, jsonLen, 16) !== jsonLen) {
      throw new Error('Failed to read source ASAR header JSON');
    }
    const tree = JSON.parse(jsonBuf.toString('utf8'));
    const dataStart = 8 + headerSize;
    return { tree, dataStart, headerSize };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Verify node_modules occupies a clean contiguous prefix [0, nmEnd) and dist/package.json do not overlap it.
 */
function inspectSourceNodeModulesRegion(sourceTree) {
  if (!sourceTree.files || !sourceTree.files.node_modules) {
    throw new Error('Source ASAR does not contain root node_modules directory');
  }
  let nmMin = Infinity;
  let nmMaxEnd = 0;
  let nmPackedCount = 0;
  let nmUnpackedCount = 0;

  function walkNodeModules(node) {
    for (const child of Object.values(node.files || {})) {
      if (child.files) {
        walkNodeModules(child);
      } else if (child.link !== undefined) {
        continue;
      } else if (child.unpacked) {
        nmUnpackedCount++;
      } else {
        const off = Number(child.offset);
        const end = off + child.size;
        if (off < nmMin) nmMin = off;
        if (end > nmMaxEnd) nmMaxEnd = end;
        nmPackedCount++;
      }
    }
  }
  walkNodeModules(sourceTree.files.node_modules);

  function checkNoNonNmInsidePrefix(node, prefix) {
    for (const [name, child] of Object.entries(node.files || {})) {
      const p = prefix ? `${prefix}/${name}` : name;
      if (p === 'node_modules') continue;
      if (child.files) {
        checkNoNonNmInsidePrefix(child, p);
      } else if (!child.unpacked && child.link === undefined) {
        const off = Number(child.offset);
        if (off < nmMaxEnd) {
          throw new Error(`Non-node_modules entry ${p} overlaps node_modules region (offset=${off} < ${nmMaxEnd})`);
        }
      }
    }
  }
  checkNoNonNmInsidePrefix(sourceTree, '');

  if (nmPackedCount > 0 && nmMin !== 0) {
    throw new Error(`Expected node_modules data region to start at offset 0, got ${nmMin}`);
  }
  return { nmEndOffset: nmMaxEnd, nmPackedCount, nmUnpackedCount };
}

function collectSourceFileHashes(node, prefix, map) {
  for (const [name, child] of Object.entries(node.files || {})) {
    const p = prefix ? `${prefix}/${name}` : name;
    if (child.files) {
      collectSourceFileHashes(child, p, map);
    } else if (child.link === undefined && !child.unpacked) {
      map.set(p, { size: child.size, hash: child.integrity ? child.integrity.hash : null });
    }
  }
}

/**
 * Recursively build ASAR directory tree from workDir/dist, deduplicating identical file contents if present.
 */
function buildWorkDistSubtree(distRoot, state) {
  const rootNode = { files: {} };
  function walk(dirPath, relPrefix, targetNode) {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      const fullPath = path.join(dirPath, ent.name);
      const relPath = `${relPrefix}/${ent.name}`;
      if (ent.isSymbolicLink()) {
        throw new Error(`Symbolic links are not supported in work/dist: ${relPath}`);
      }
      if (ent.isDirectory()) {
        const dirNode = { files: {} };
        targetNode.files[ent.name] = dirNode;
        walk(fullPath, relPath, dirNode);
      } else if (ent.isFile()) {
        const stat = fs.statSync(fullPath);
        const integrity = computeFileIntegrity(fullPath, stat.size);
        const sharedOffset = state.contentOffsets.get(integrity.hash);
        let offsetStr;
        if (sharedOffset !== undefined) {
          offsetStr = sharedOffset;
        } else {
          offsetStr = state.currentOffset.toString();
          state.contentOffsets.set(integrity.hash, offsetStr);
          state.currentOffset += BigInt(stat.size);
          state.writeQueue.push({ relPath, absPath: fullPath, size: stat.size });
        }
        targetNode.files[ent.name] = {
          size: stat.size,
          offset: offsetStr,
          integrity,
        };
        state.workHashes.set(relPath, { size: stat.size, hash: integrity.hash });
      }
    }
  }
  walk(distRoot, 'dist', rootNode);
  return rootNode;
}

function buildWorkPackageJsonEntry(pkgPath, state) {
  if (!fs.existsSync(pkgPath)) {
    throw new Error(`Missing package.json in work dir: ${pkgPath}`);
  }
  const stat = fs.statSync(pkgPath);
  const integrity = computeFileIntegrity(pkgPath, stat.size);
  const sharedOffset = state.contentOffsets.get(integrity.hash);
  let offsetStr;
  if (sharedOffset !== undefined) {
    offsetStr = sharedOffset;
  } else {
    offsetStr = state.currentOffset.toString();
    state.contentOffsets.set(integrity.hash, offsetStr);
    state.currentOffset += BigInt(stat.size);
    state.writeQueue.push({ relPath: 'package.json', absPath: pkgPath, size: stat.size });
  }
  state.workHashes.set('package.json', { size: stat.size, hash: integrity.hash });
  return {
    size: stat.size,
    offset: offsetStr,
    integrity,
  };
}

function copyRange(srcFd, srcOffset, length, dstFd) {
  const buf = Buffer.alloc(COPY_CHUNK_SIZE);
  let remaining = length;
  let pos = srcOffset;
  while (remaining > 0) {
    const chunk = Math.min(remaining, COPY_CHUNK_SIZE);
    let readTotal = 0;
    while (readTotal < chunk) {
      const n = fs.readSync(srcFd, buf, readTotal, chunk - readTotal, pos + readTotal);
      if (!n) throw new Error(`Unexpected EOF copying source range at ${pos}`);
      readTotal += n;
    }
    let written = 0;
    while (written < chunk) {
      written += fs.writeSync(dstFd, buf, written, chunk - written);
    }
    pos += chunk;
    remaining -= chunk;
  }
}

function copyWholeFileToFd(filePath, expectedSize, dstFd) {
  if (expectedSize === 0) return;
  const fd = fs.openSync(filePath, 'r');
  try {
    copyRange(fd, 0, expectedSize, dstFd);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Replace destination archive atomically via rename, falling back on Windows EPERM/EBUSY
 * when an external viewer holds a shared read handle without FILE_SHARE_DELETE.
 */
function replaceOutputArchive(tmpOut, outPath) {
  try {
    fs.renameSync(tmpOut, outPath);
    return;
  } catch (err) {
    if (!err || (err.code !== 'EPERM' && err.code !== 'EBUSY') || !fs.existsSync(outPath)) {
      throw err;
    }
    const expectedSize = fs.statSync(tmpOut).size;
    const dstFd = fs.openSync(outPath, 'r+');
    try {
      copyWholeFileToFd(tmpOut, expectedSize, dstFd);
      fs.ftruncateSync(dstFd, expectedSize);
      fs.fsyncSync(dstFd);
    } finally {
      fs.closeSync(dstFd);
    }
    fs.unlinkSync(tmpOut);
  }
}

function main() {
  const startedAt = Date.now();
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.source)) {
    throw new Error(`Source ASAR not found: ${args.source}`);
  }
  if (!fs.existsSync(path.join(args.work, 'dist')) || !fs.existsSync(path.join(args.work, 'package.json'))) {
    throw new Error(`Work directory must contain dist/ and package.json: ${args.work}`);
  }

  const sourceSha256 = sha256File(args.source);
  if (!args.skipSourceHash && args.expectedSourcePrefix) {
    if (!sourceSha256.toLowerCase().startsWith(args.expectedSourcePrefix.toLowerCase())) {
      throw new Error(`Source archive SHA-256 ${sourceSha256} does not match prefix ${args.expectedSourcePrefix}`);
    }
  }

  const { tree: sourceTree, dataStart: sourceDataStart } = readSourceArchiveMeta(args.source);
  const topKeys = Object.keys(sourceTree.files || {});
  const unexpectedTop = topKeys.filter(k => k !== 'node_modules' && k !== 'dist' && k !== 'package.json');
  if (unexpectedTop.length > 0) {
    throw new Error(`Unexpected top-level archive entries: ${unexpectedTop.join(', ')}`);
  }

  const nmInfo = inspectSourceNodeModulesRegion(sourceTree);

  const origDistHashes = new Map();
  if (sourceTree.files.dist) collectSourceFileHashes(sourceTree.files.dist, 'dist', origDistHashes);
  if (sourceTree.files['package.json']) {
    const pkgNode = sourceTree.files['package.json'];
    origDistHashes.set('package.json', {
      size: pkgNode.size,
      hash: pkgNode.integrity ? pkgNode.integrity.hash : null,
    });
  }

  const state = {
    currentOffset: BigInt(nmInfo.nmEndOffset),
    contentOffsets: new Map(),
    writeQueue: [],
    workHashes: new Map(),
  };

  const workDistTree = buildWorkDistSubtree(path.join(args.work, 'dist'), state);
  const workPkgEntry = buildWorkPackageJsonEntry(path.join(args.work, 'package.json'), state);

  const outTree = {
    files: {
      node_modules: sourceTree.files.node_modules,
      dist: workDistTree,
      'package.json': workPkgEntry,
    },
  };

  const { sizeBuf, headerBuf } = buildAsarHeaderBuffers(outTree);
  const outDir = path.dirname(args.output);
  fs.mkdirSync(outDir, { recursive: true });
  const tmpOut = path.join(outDir, `.${path.basename(args.output)}.${process.pid}.tmp`);

  const srcFd = fs.openSync(args.source, 'r');
  const dstFd = fs.openSync(tmpOut, 'w');
  try {
    fs.writeSync(dstFd, sizeBuf, 0, sizeBuf.length);
    fs.writeSync(dstFd, headerBuf, 0, headerBuf.length);
    copyRange(srcFd, sourceDataStart, nmInfo.nmEndOffset, dstFd);
    for (const item of state.writeQueue) {
      copyWholeFileToFd(item.absPath, item.size, dstFd);
    }
    fs.fsyncSync(dstFd);
  } catch (err) {
    fs.closeSync(dstFd);
    fs.closeSync(srcFd);
    try { fs.unlinkSync(tmpOut); } catch {}
    throw err;
  }
  fs.closeSync(dstFd);
  fs.closeSync(srcFd);

  const actualSize = fs.statSync(tmpOut).size;
  const expectedSize = 8 + headerBuf.length + Number(state.currentOffset);
  if (actualSize !== expectedSize) {
    try { fs.unlinkSync(tmpOut); } catch {}
    throw new Error(`Output ASAR size mismatch: actual ${actualSize} != expected ${expectedSize}`);
  }

  replaceOutputArchive(tmpOut, args.output);
  const outputSha256 = sha256File(args.output);

  const added = [];
  const modified = [];
  const removed = [];
  for (const [p, meta] of state.workHashes) {
    const prev = origDistHashes.get(p);
    if (!prev) added.push(p);
    else if (prev.size !== meta.size || prev.hash !== meta.hash) modified.push(p);
  }
  for (const p of origDistHashes.keys()) {
    if (!state.workHashes.has(p)) removed.push(p);
  }

  console.log(JSON.stringify({
    source: args.source,
    sourceSha256,
    workDir: args.work,
    output: args.output,
    outputSize: actualSize,
    outputSha256,
    headerSize: headerBuf.length,
    dataStart: 8 + headerBuf.length,
    nodeModulesPreserved: {
      packedFiles: nmInfo.nmPackedCount,
      unpackedFiles: nmInfo.nmUnpackedCount,
      bytes: nmInfo.nmEndOffset,
    },
    workFilesWritten: state.workHashes.size,
    changesVsSource: {
      addedCount: added.length,
      modifiedCount: modified.length,
      removedCount: removed.length,
      added: added.slice(0, 50),
      modified: modified.slice(0, 50),
      removed: removed.slice(0, 50),
    },
    elapsedMs: Date.now() - startedAt,
  }, null, 2));
}

main();
