'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BASE_DIR = path.resolve(__dirname, '..');
const DEFAULT_RELEASE_DIR = path.join(BASE_DIR, 'release');
const BASELINE_ASAR_SHA256 = '36dec3014a1af0009a7bd869c0ca30528b0b75a8d2d72407cc4f2aa8c5e91864';

function parseArgs(argv) {
  const args = {
    releaseDir: DEFAULT_RELEASE_DIR,
    output: null,
    requireAppAsar: false,
    requireSolidworksMcp: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--release-dir' && argv[i + 1]) args.releaseDir = argv[++i];
    else if (k === '--output' && argv[i + 1]) args.output = argv[++i];
    else if (k === '--require-app-asar') args.requireAppAsar = true;
    else if (k === '--require-solidworks-mcp') args.requireSolidworksMcp = true;
    else throw new Error(`Unknown argument: ${k}`);
  }
  if (!args.output) args.output = path.join(args.releaseDir, 'manifest.json');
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

function walkFiles(rootDir) {
  const files = [];
  function walk(dirPath) {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      const fp = path.join(dirPath, ent.name);
      if (ent.isDirectory()) walk(fp);
      else if (ent.isFile()) {
        const rel = path.relative(rootDir, fp).replace(/\\/g, '/');
        files.push({
          path: rel,
          size: fs.statSync(fp).size,
          sha256: sha256File(fp),
        });
      }
    }
  }
  walk(rootDir);
  return files;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const appAsarPath = path.join(args.releaseDir, 'app.asar');
  const swMcpDir = path.join(args.releaseDir, 'resources', 'solidworks-mcp');

  const hasAppAsar = fs.existsSync(appAsarPath);
  const hasSwMcp = fs.existsSync(swMcpDir);

  if (args.requireAppAsar && !hasAppAsar) {
    throw new Error(`Missing release app.asar: ${appAsarPath}`);
  }
  if (args.requireSolidworksMcp && !hasSwMcp) {
    throw new Error(`Missing release resources/solidworks-mcp: ${swMcpDir}`);
  }

  const swFiles = hasSwMcp ? walkFiles(swMcpDir) : [];
  const manifest = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    maestro: {
      version: '1.0.4',
      commitHash: '508ef120',
      baselineAppAsarSha256: BASELINE_ASAR_SHA256,
    },
    releaseAppAsar: hasAppAsar ? {
      relativePath: 'app.asar',
      size: fs.statSync(appAsarPath).size,
      sha256: sha256File(appAsarPath),
    } : null,
    resources: {
      solidworksMcp: {
        sourceRelativeDir: 'resources/solidworks-mcp',
        targetRelativeDir: 'resources/solidworks-mcp',
        present: hasSwMcp,
        fileCount: swFiles.length,
        files: swFiles,
      },
    },
  };

  fs.mkdirSync(path.dirname(args.output), { recursive: true });
  fs.writeFileSync(args.output, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({
    manifestPath: args.output,
    hasAppAsar,
    hasSolidworksMcp: hasSwMcp,
    solidworksMcpFileCount: swFiles.length,
  }, null, 2));
}

main();
