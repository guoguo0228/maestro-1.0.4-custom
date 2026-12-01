'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BASE_DIR = path.resolve(__dirname, '..');
const DEFAULT_RELEASE_DIR = path.join(BASE_DIR, 'release');
const BASELINE_ASAR_SHA256 = '36dec3014a1af0009a7bd869c0ca30528b0b75a8d2d72407cc4f2aa8c5e91864';
const EXCLUDED_EXTERNAL_ROOT_NAMES = new Set([
  'solidworks-mcp',
  'maestro-external-backup',
  'maestro-custom-manifest.json',
]);

function parseArgs(argv) {
  const args = {
    releaseDir: DEFAULT_RELEASE_DIR,
    output: null,
    requireAppAsar: false,
    requireSolidworksMcp: false,
    requireExternalResources: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--release-dir' && argv[i + 1]) args.releaseDir = argv[++i];
    else if (k === '--output' && argv[i + 1]) args.output = argv[++i];
    else if (k === '--require-app-asar') args.requireAppAsar = true;
    else if (k === '--require-solidworks-mcp') args.requireSolidworksMcp = true;
    else if (k === '--require-external-resources') args.requireExternalResources = true;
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

function walkFiles(rootDir, { skipTopLevel = null } = {}) {
  const files = [];
  function walk(dirPath, isRoot = false) {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      if (isRoot && skipTopLevel && skipTopLevel.has(ent.name)) continue;
      if (ent.name.endsWith('.tmp') || ent.name.endsWith('.bak')) continue;
      const fp = path.join(dirPath, ent.name);
      if (ent.isDirectory()) {
        walk(fp, false);
      } else if (ent.isFile()) {
        const rel = path.relative(rootDir, fp).replace(/\\/g, '/');
        files.push({
          path: rel,
          size: fs.statSync(fp).size,
          sha256: sha256File(fp),
        });
      }
    }
  }
  walk(rootDir, true);
  return files;
}

function generateReleaseManifest(options = {}) {
  const releaseDir = options.releaseDir || DEFAULT_RELEASE_DIR;
  const output = options.output || path.join(releaseDir, 'manifest.json');
  const resourcesRoot = path.join(releaseDir, 'resources');
  const appAsarPath = path.join(releaseDir, 'app.asar');
  const swMcpDir = path.join(resourcesRoot, 'solidworks-mcp');

  const hasAppAsar = fs.existsSync(appAsarPath);
  const hasSwMcp = fs.existsSync(swMcpDir);

  if (options.requireAppAsar && !hasAppAsar) {
    throw new Error(`Missing release app.asar: ${appAsarPath}`);
  }
  if (options.requireSolidworksMcp && !hasSwMcp) {
    throw new Error(`Missing release resources/solidworks-mcp: ${swMcpDir}`);
  }

  const swFiles = hasSwMcp ? walkFiles(swMcpDir) : [];
  const externalFiles = fs.existsSync(resourcesRoot)
    ? walkFiles(resourcesRoot, { skipTopLevel: EXCLUDED_EXTERNAL_ROOT_NAMES })
    : [];

  if (options.requireExternalResources && externalFiles.length === 0) {
    throw new Error(`Missing external resources under: ${resourcesRoot}`);
  }

  const manifest = {
    schemaVersion: 2,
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
      externalResources: {
        sourceRelativeDir: 'resources',
        targetRelativeDir: 'resources',
        present: externalFiles.length > 0,
        fileCount: externalFiles.length,
        files: externalFiles,
      },
    },
  };

  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return {
    manifestPath: output,
    manifest,
    hasAppAsar,
    hasSolidworksMcp: hasSwMcp,
    solidworksMcpFileCount: swFiles.length,
    externalResourceFileCount: externalFiles.length,
  };
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  const summary = generateReleaseManifest(args);
  console.log(JSON.stringify({
    manifestPath: summary.manifestPath,
    hasAppAsar: summary.hasAppAsar,
    hasSolidworksMcp: summary.hasSolidworksMcp,
    solidworksMcpFileCount: summary.solidworksMcpFileCount,
    externalResourceFileCount: summary.externalResourceFileCount,
  }, null, 2));
}

module.exports = {
  BASELINE_ASAR_SHA256,
  EXCLUDED_EXTERNAL_ROOT_NAMES,
  parseArgs,
  sha256File,
  walkFiles,
  generateReleaseManifest,
};
