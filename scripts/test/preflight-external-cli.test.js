'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..');
const WORK = path.join(REPO, 'work');
const SCRIPT = path.join(REPO, 'scripts', 'preflight-external-cli.js');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-cli-preflight-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function copyFile(rel, root) {
  const source = path.join(WORK, 'dist', rel);
  const target = path.join(root, 'app.asar.unpacked', 'dist', rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

function seedResources(t) {
  const root = tempDir(t);
  fs.mkdirSync(root, { recursive: true });
  fs.copyFileSync(path.join(WORK, 'dist', 'cli', 'maestro-cli.js'), path.join(root, 'maestro-cli.js'));
  fs.cpSync(path.join(WORK, 'dist', 'main', 'security'), path.join(root, 'app.asar.unpacked', 'dist', 'main', 'security'), { recursive: true });
  fs.cpSync(path.join(WORK, 'dist', 'shared'), path.join(root, 'app.asar.unpacked', 'dist', 'shared'), { recursive: true });
  for (const rel of [
    'main/utils/agent-args.js',
    'main/utils/logger.js',
    'main/utils/sentry.js',
    'main/utils/context-groomer.js',
    'main/permission-relay/registry.js',
    'main/parsers/deepseek-harness-output-parser.js',
    'main/parsers/error-patterns.js',
    'main/agents/deepseek-harness/run.mjs',
  ]) {
    copyFile(rel, root);
  }
  return root;
}

function run(root, extra = []) {
  const result = spawnSync(process.execPath, [SCRIPT, '--resources', root, '--source', WORK, '--json', ...extra], {
    encoding: 'utf8',
  });
  let report = null;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    // Leave report null; assertions surface the raw process result.
  }
  return { result, report };
}

test('preflight accepts a complete same-build external CLI tree', (t) => {
  const root = seedResources(t);
  const { result, report } = run(root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(report.ok, true);
  assert.equal(report.version, '1.0.4');
  assert.ok(report.checked.includes('maestro-cli.js'));
  assert.ok(report.checked.includes('app.asar.unpacked/dist/main/security/index.js'));
  assert.ok(report.checked.includes('app.asar.unpacked/dist/main/agents/deepseek-harness/run.mjs'));
  assert.ok(report.checked.includes('app.asar.unpacked/dist/shared/syncPath.js'));
});

test('preflight reports a missing DSH run.mjs dependency', (t) => {
  const root = seedResources(t);
  fs.rmSync(path.join(root, 'app.asar.unpacked', 'dist', 'main', 'agents', 'deepseek-harness', 'run.mjs'));
  const { result, report } = run(root);
  assert.equal(result.status, 1);
  assert.equal(report.ok, false);
  assert.ok(report.errors.some((error) => error.code === 'MISSING_DEPENDENCY'
    && error.path.endsWith('agents/deepseek-harness/run.mjs')));
});

test('preflight reports a stale main/shared dependency', (t) => {
  const root = seedResources(t);
  const target = path.join(root, 'app.asar.unpacked', 'dist', 'main', 'utils', 'agent-args.js');
  fs.writeFileSync(target, `${fs.readFileSync(target, 'utf8')}\n// stale build\n`);
  const { result, report } = run(root);
  assert.equal(result.status, 1);
  assert.equal(report.ok, false);
  assert.ok(report.errors.some((error) => error.code === 'VERSION_MISMATCH'
    && error.path === 'app.asar.unpacked/dist/main/utils/agent-args.js'));
});

test('preflight reports a missing shared runtime closure file', (t) => {
  const root = seedResources(t);
  fs.rmSync(path.join(root, 'app.asar.unpacked', 'dist', 'shared', 'platformDetection.js'));
  const { result, report } = run(root);
  assert.equal(result.status, 1);
  assert.ok(report.errors.some((error) => error.code === 'MISSING_DEPENDENCY'
    && error.path === 'app.asar.unpacked/dist/shared/platformDetection.js'));
});

test('preflight reports a missing external CLI entrypoint', (t) => {
  const root = seedResources(t);
  fs.rmSync(path.join(root, 'maestro-cli.js'));
  const { result, report } = run(root);
  assert.equal(result.status, 1);
  assert.ok(report.errors.some((error) => error.code === 'MISSING_CLI' && error.path === 'maestro-cli.js'));
});

test('preflight reports an empty/missing unpacked tree explicitly', (t) => {
  const root = tempDir(t);
  const { result, report } = run(root);
  assert.equal(result.status, 1);
  assert.ok(report.errors.some((error) => error.code === 'MISSING_UNPACKED_DIST'));
});
