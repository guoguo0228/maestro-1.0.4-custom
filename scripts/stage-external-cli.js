'use strict';

/**
 * Stage the plain-Node external CLI and its unpacked runtime closure.
 *
 * This is deliberately a build/CI tool. It writes only beneath --out (normally
 * a temporary directory), never to release/.
 *
 * Layout:
 *   <out>/resources/maestro-cli.js
 *   <out>/resources/app.asar.unpacked/dist/{main,shared}/...
 */

const fs = require('node:fs');
const path = require('node:path');

const REPO = path.resolve(__dirname, '..');
const WORK = path.join(REPO, 'work');
const REQUIRED_MAIN = [
  'utils/agent-args.js',
  'utils/logger.js',
  'utils/sentry.js',
  'utils/context-groomer.js',
  'permission-relay/registry.js',
  'parsers/deepseek-harness-output-parser.js',
  'parsers/error-patterns.js',
  'agents/deepseek-harness/run.mjs',
];
const FORBIDDEN_EXT = new Set(['.c', '.cs']);
const TEST_DIRS = new Set(['test', 'tests', '__tests__']);

function parseArgs(argv) {
  const args = { source: WORK, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--source' && argv[i + 1]) args.source = argv[++i];
    else if (token === '--out' && argv[i + 1]) args.out = argv[++i];
    else if (token === '--help' || token === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${token}`);
  }
  args.source = path.resolve(args.source);
  if (args.out) args.out = path.resolve(args.out);
  return args;
}

function isTestPath(rel) {
  const segments = rel.split(/[\\/]/);
  if (segments.some(part => TEST_DIRS.has(part))) return true;
  const base = segments[segments.length - 1];
  return /\.(test|spec)\.[^.]+$/i.test(base);
}

function acceptFile(rel) {
  if (isTestPath(rel)) return false;
  if (FORBIDDEN_EXT.has(path.extname(rel).toLowerCase())) return false;
  return true;
}

function copyTree(sourceRoot, targetRoot, relPrefix, report) {
  const sourceDir = path.join(sourceRoot, relPrefix);
  if (!fs.existsSync(sourceDir)) throw new Error(`Missing source directory: ${sourceDir}`);
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    const dir = path.join(sourceDir, rel);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const relFile = rel ? path.join(rel, entry.name) : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        report.skippedSymlinks.push(full);
        continue;
      }
      if (entry.isDirectory()) {
        stack.push(relFile);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!acceptFile(relFile)) {
        report.skippedTests.push(full);
        continue;
      }
      const target = path.join(targetRoot, relPrefix, relFile);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(full, target);
      report.copied.push(path.relative(targetRoot, target).replace(/\\/g, '/'));
    }
  }
}

function copyFile(sourceRoot, targetRoot, rel, report) {
  const source = path.join(sourceRoot, rel);
  if (!fs.existsSync(source)) throw new Error(`Missing source file: ${source}`);
  const target = path.join(targetRoot, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
  report.copied.push(path.relative(targetRoot, target).replace(/\\/g, '/'));
}

function stage(options) {
  const sourceRoot = path.resolve(options.source);
  const out = path.resolve(options.out);
  const resources = path.join(out, 'resources');
  const unpacked = path.join(resources, 'app.asar.unpacked', 'dist');
  const report = { copied: [], skippedSymlinks: [], skippedTests: [] };

  if (fs.existsSync(out) && fs.readdirSync(out).length > 0) {
    // The tool is intentionally conservative: a non-empty output must be
    // disposable and caller-owned. Test runners use fresh temp directories.
    const marker = path.join(out, '.maestro-external-cli-staging');
    if (!fs.existsSync(marker)) {
      throw new Error(`Refusing to write into non-empty output without staging marker: ${out}`);
    }
  }
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, '.maestro-external-cli-staging'), 'generated\n');
  fs.rmSync(resources, { recursive: true, force: true });

  copyFile(path.join(sourceRoot, 'dist'), resources, 'cli/maestro-cli.js', report);
  // The CLI is emitted at resources/maestro-cli.js, not resources/cli/.
  fs.renameSync(path.join(resources, 'cli/maestro-cli.js'), path.join(resources, 'maestro-cli.js'));
  const cliDir = path.join(resources, 'cli');
  if (fs.existsSync(cliDir) && fs.readdirSync(cliDir).length === 0) fs.rmdirSync(cliDir);

  copyTree(path.join(sourceRoot, 'dist'), unpacked, 'main/security', report);
  copyTree(path.join(sourceRoot, 'dist'), unpacked, 'shared', report);
  for (const rel of REQUIRED_MAIN) {
    copyFile(path.join(sourceRoot, 'dist'), unpacked, `main/${rel}`, report);
  }

  return {
    ok: true,
    out,
    resources,
    cli: path.join(resources, 'maestro-cli.js'),
    unpacked,
    copiedCount: report.copied.length,
    skippedSymlinks: report.skippedSymlinks,
    skippedTests: report.skippedTests,
  };
}

function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (args.help) {
    console.log('Usage: node scripts/stage-external-cli.js --source <work> --out <dir>');
    return 0;
  }
  if (!args.out) {
    console.error('--out is required');
    return 2;
  }
  try {
    const result = stage(args);
    console.log(JSON.stringify(result, null, 2));
    return 0;
  } catch (error) {
    console.error(error.stack || error.message);
    return 1;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { REQUIRED_MAIN, acceptFile, isTestPath, parseArgs, stage };
