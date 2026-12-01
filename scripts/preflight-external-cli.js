'use strict';

/**
 * Preflight for the plain-Node external Maestro CLI.
 *
 * The packaged CLI (`resources/maestro-cli.js`) resolves desktop modules from
 * `resources/app.asar.unpacked/dist` when it is not running inside Electron.
 * If that tree is missing, stale, or from another build, the CLI fails later
 * with an opaque module error. This script fails early with explicit codes.
 *
 * It compares the external tree byte-for-byte with the source tree, which is a
 * stronger "same version" check than a package.json string. It is deliberately
 * build/CI-only and never mutates the runtime or release output.
 *
 * Usage:
 *   node scripts/preflight-external-cli.js
 *   node scripts/preflight-external-cli.js --resources <resources-dir> --source <work-dir>
 *   node scripts/preflight-external-cli.js --json
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_SOURCE = path.join(REPO_ROOT, 'work');
const DEFAULT_RESOURCES = path.join(REPO_ROOT, 'release', 'resources');
const UNPACKED_PREFIX = path.join('app.asar.unpacked', 'dist');
const REQUIRED_FILES = [
  'main/security/index.js',
  'main/utils/agent-args.js',
  'main/utils/logger.js',
  'main/utils/sentry.js',
  'main/utils/context-groomer.js',
  'main/permission-relay/registry.js',
  'main/parsers/deepseek-harness-output-parser.js',
  'main/parsers/error-patterns.js',
  'main/agents/deepseek-harness/run.mjs',
  'shared/syncPath.js',
  'shared/platformDetection.js',
  'shared/jsonUtils.js',
  'shared/additionalDirectories.js',
];

function parseArgs(argv) {
  const args = {
    resources: DEFAULT_RESOURCES,
    source: DEFAULT_SOURCE,
    json: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--resources') {
      if (!argv[index + 1]) throw new Error('--resources requires a directory');
      args.resources = argv[++index];
    } else if (token === '--source') {
      if (!argv[index + 1]) throw new Error('--source requires a directory');
      args.source = argv[++index];
    } else if (token === '--json') {
      args.json = true;
    } else if (token === '--help' || token === '-h') {
      args.help = true;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  args.resources = path.resolve(args.resources);
  args.source = path.resolve(args.source);
  return args;
}

function usage() {
  return [
    'Usage: node scripts/preflight-external-cli.js [options]',
    '',
    'Options:',
    '  --resources <dir>  External resources root (default: release/resources)',
    '  --source <dir>     Source work tree (default: work)',
    '  --json             Print a machine-readable JSON report',
    '  -h, --help         Show this help',
  ].join('\n');
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buffer = Buffer.alloc(1024 * 1024);
  try {
    let position = 0;
    for (;;) {
      const read = fs.readSync(fd, buffer, 0, buffer.length, position);
      if (!read) break;
      hash.update(buffer.subarray(0, read));
      position += read;
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isDirectory(dirPath) {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function walkFiles(rootDir, relPrefix = '', out = []) {
  let entries;
  try {
    entries = fs.readdirSync(path.join(rootDir, relPrefix), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const rel = relPrefix ? path.join(relPrefix, entry.name) : entry.name;
    const full = path.join(rootDir, rel);
    if (entry.isSymbolicLink()) {
      out.push({ rel, symlink: true, full });
    } else if (entry.isDirectory()) {
      walkFiles(rootDir, rel, out);
    } else if (entry.isFile()) {
      out.push({ rel, symlink: false, full });
    }
  }
  return out;
}

function addError(errors, code, relPath, message, extra = {}) {
  errors.push({ code, path: relPath, message, ...extra });
}

function checkRequiredFile(sourceRoot, resourcesRoot, relPath, errors, checked) {
  const sourcePath = path.join(sourceRoot, 'dist', relPath);
  const resourcePath = path.join(resourcesRoot, UNPACKED_PREFIX, relPath);
  const expectedRel = path.posix.join('app.asar.unpacked', 'dist', relPath);
  if (!isFile(sourcePath)) {
    addError(errors, 'MISSING_SOURCE_DEPENDENCY', relPath, `Source dependency is missing: ${sourcePath}`);
    return;
  }
  if (!isFile(resourcePath)) {
    addError(errors, 'MISSING_DEPENDENCY', expectedRel, `External CLI dependency is missing: ${resourcePath}`);
    return;
  }
  checked.push(expectedRel);
  const expected = sha256File(sourcePath);
  const actual = sha256File(resourcePath);
  if (expected !== actual) {
    addError(errors, 'VERSION_MISMATCH', expectedRel, `External dependency differs from the source build: ${resourcePath}`, {
      expectedSha256: expected,
      actualSha256: actual,
    });
  }
}

function checkExternalTree(sourceRoot, resourcesRoot, errors, checked) {
  const unpackedRoot = path.join(resourcesRoot, UNPACKED_PREFIX);
  if (!isDirectory(unpackedRoot)) {
    addError(errors, 'MISSING_UNPACKED_DIST', 'app.asar.unpacked/dist', `Missing unpacked runtime tree: ${unpackedRoot}`);
    return;
  }

  // Every external main/shared file must exist in the source build and match.
  for (const subdir of ['main', 'shared']) {
    const externalSubdir = path.join(unpackedRoot, subdir);
    if (!isDirectory(externalSubdir)) {
      addError(errors, 'MISSING_DEPENDENCY_TREE', `app.asar.unpacked/dist/${subdir}`, `Missing external ${subdir} tree`);
      continue;
    }
    for (const entry of walkFiles(unpackedRoot, subdir)) {
      const rel = entry.rel.split(path.sep).join('/');
      const expectedRel = `app.asar.unpacked/dist/${rel}`;
      if (entry.symlink) {
        addError(errors, 'UNSAFE_SYMLINK', expectedRel, `External dependency is a symlink: ${entry.full}`);
        continue;
      }
      const sourcePath = path.join(sourceRoot, 'dist', rel);
      if (!isFile(sourcePath)) {
        addError(errors, 'UNEXPECTED_EXTERNAL_FILE', expectedRel, `External file has no source counterpart: ${entry.full}`);
        continue;
      }
      checked.push(expectedRel);
      const expected = sha256File(sourcePath);
      const actual = sha256File(entry.full);
      if (expected !== actual) {
        addError(errors, 'VERSION_MISMATCH', expectedRel, `External file differs from the source build: ${entry.full}`, {
          expectedSha256: expected,
          actualSha256: actual,
        });
      }
    }
  }
}

function runPreflight(options) {
  const errors = [];
  const checked = [];
  const sourcePackagePath = path.join(options.source, 'package.json');
  let sourceVersion = null;
  if (!isFile(sourcePackagePath)) {
    addError(errors, 'MISSING_SOURCE_VERSION', 'package.json', `Missing source package.json: ${sourcePackagePath}`);
  } else {
    try {
      sourceVersion = JSON.parse(fs.readFileSync(sourcePackagePath, 'utf8')).version || null;
    } catch (error) {
      addError(errors, 'INVALID_SOURCE_VERSION', 'package.json', `Cannot parse source package.json: ${error.message}`);
    }
    if (!sourceVersion) addError(errors, 'MISSING_SOURCE_VERSION', 'package.json', 'Source package.json has no version');
  }

  const cliPath = path.join(options.resources, 'maestro-cli.js');
  const sourceCliPath = path.join(options.source, 'dist', 'cli', 'maestro-cli.js');
  if (!isFile(cliPath)) {
    addError(errors, 'MISSING_CLI', 'maestro-cli.js', `Missing external CLI entrypoint: ${cliPath}`);
  } else if (!isFile(sourceCliPath)) {
    addError(errors, 'MISSING_SOURCE_DEPENDENCY', 'dist/cli/maestro-cli.js', `Missing source CLI: ${sourceCliPath}`);
  } else {
    checked.push('maestro-cli.js');
    const expected = sha256File(sourceCliPath);
    const actual = sha256File(cliPath);
    if (expected !== actual) {
      addError(errors, 'VERSION_MISMATCH', 'maestro-cli.js', 'External CLI differs from the source build', {
        expectedSha256: expected,
        actualSha256: actual,
      });
    }
  }

  if (!isDirectory(options.resources)) {
    addError(errors, 'MISSING_RESOURCES', '.', `Resources root does not exist: ${options.resources}`);
  }
  for (const rel of REQUIRED_FILES) {
    checkRequiredFile(options.source, options.resources, rel, errors, checked);
  }

  const runPath = path.join(options.source, 'dist', 'main', 'agents', 'deepseek-harness', 'run.mjs');
  if (isFile(runPath)) {
    const runText = fs.readFileSync(runPath, 'utf8');
    if (!runText.includes('@deepseek-ai/dsh-headless')) {
      addError(errors, 'DSH_RUN_CONTRACT', 'dist/main/agents/deepseek-harness/run.mjs', 'DSH run.mjs no longer declares the dsh-headless dependency');
    }
  }

  const sourceSecurity = path.join(options.source, 'dist', 'main', 'security');
  if (!isDirectory(sourceSecurity)) {
    addError(errors, 'MISSING_SOURCE_SECURITY', 'dist/main/security', `Missing source security runtime: ${sourceSecurity}`);
  } else {
    for (const entry of walkFiles(sourceSecurity)) {
      const rel = path.join('main', 'security', entry.rel).split(path.sep).join('/');
      const resourcePath = path.join(options.resources, UNPACKED_PREFIX, rel);
      if (!isFile(resourcePath)) {
        addError(errors, 'MISSING_DEPENDENCY', `app.asar.unpacked/dist/${rel}`, `Missing security runtime dependency: ${resourcePath}`);
      }
    }
  }

  // The CLI's syncPath resolver and the desktop modules it loads depend on the
  // shared closure. Check every source shared file so a tree that is missing
  // platformDetection/jsonUtils (a real failure observed with a partial layout)
  // cannot pass on the two entrypoint files alone.
  const sourceShared = path.join(options.source, 'dist', 'shared');
  if (!isDirectory(sourceShared)) {
    addError(errors, 'MISSING_SOURCE_SHARED', 'dist/shared', `Missing source shared runtime: ${sourceShared}`);
  } else {
    for (const entry of walkFiles(sourceShared)) {
      const rel = path.join('shared', entry.rel).split(path.sep).join('/');
      const resourcePath = path.join(options.resources, UNPACKED_PREFIX, rel);
      if (!isFile(resourcePath)) {
        addError(errors, 'MISSING_DEPENDENCY', `app.asar.unpacked/dist/${rel}`, `Missing shared runtime dependency: ${resourcePath}`);
      }
    }
  }

  checkExternalTree(options.source, options.resources, errors, checked);

  const uniqueErrors = [];
  const seen = new Set();
  for (const error of errors) {
    const key = `${error.code}\0${error.path}\0${error.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueErrors.push(error);
  }
  const uniqueChecked = [...new Set(checked)].sort();
  return {
    ok: uniqueErrors.length === 0,
    sourceRoot: options.source,
    resourcesRoot: options.resources,
    version: sourceVersion,
    checked: uniqueChecked,
    checkedCount: uniqueChecked.length,
    errors: uniqueErrors,
  };
}

function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(error.message);
    console.error(usage());
    return 2;
  }
  if (args.help) {
    console.log(usage());
    return 0;
  }
  const report = runPreflight(args);
  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (report.ok) {
    console.log(`External CLI preflight OK (version ${report.version}, ${report.checkedCount} dependencies checked)`);
  } else {
    console.error(`External CLI preflight FAILED (version ${report.version || 'unknown'}, ${report.errors.length} errors)`);
    for (const error of report.errors) {
      console.error(`  [${error.code}] ${error.path}: ${error.message}`);
    }
  }
  return report.ok ? 0 : 1;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = {
  DEFAULT_RESOURCES,
  DEFAULT_SOURCE,
  REQUIRED_FILES,
  UNPACKED_PREFIX,
  main,
  parseArgs,
  runPreflight,
};
