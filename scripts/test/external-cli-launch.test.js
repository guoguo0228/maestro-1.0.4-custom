'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { stage } = require('../stage-external-cli');

const REPO = path.resolve(__dirname, '..', '..');
const WORK = path.join(REPO, 'work');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-cli-launch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function copy(rel, root) {
  const source = path.join(WORK, 'dist', rel);
  const target = path.join(root, 'app.asar.unpacked', 'dist', rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

function buildReleaseLayout(root) {
  const resources = path.join(root, 'resources');
  fs.mkdirSync(resources, { recursive: true });
  fs.copyFileSync(path.join(WORK, 'dist', 'cli', 'maestro-cli.js'), path.join(resources, 'maestro-cli.js'));
  fs.cpSync(path.join(WORK, 'dist', 'main', 'security'), path.join(resources, 'app.asar.unpacked', 'dist', 'main', 'security'), { recursive: true });
  fs.cpSync(path.join(WORK, 'dist', 'shared'), path.join(resources, 'app.asar.unpacked', 'dist', 'shared'), { recursive: true });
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
    copy(rel, resources);
  }
  return resources;
}

function writeSession(dataDir, cwd, customPath, settings = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'maestro-sessions.json'), JSON.stringify({
    activeSessionId: 'synthetic-session',
    sessions: [{
      id: 'synthetic-session',
      name: 'Synthetic',
      toolType: 'claude-code',
      cwd,
      permissionMode: 'standard',
      customPath,
      additionalDirectories: [],
      ...settings,
    }],
  }, null, 2));
}

function runSend(resources, root, dataDir, preload, isolatedEnv) {
  const env = isolatedEnv ?? { ...process.env, MAESTRO_USER_DATA: dataDir };
  delete env.MAESTRO_SECURITY_GUARDIAN;
  const args = preload ? ['--require', preload] : [];
  args.push(path.join(resources, 'maestro-cli.js'), 'send', 'synthetic-session', 'hello', '--no-system-prompt');
  const result = spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8', timeout: 30000 });
  assert.ifError(result.error);
  return result;
}

test('send rejects Maestro user data as a local cwd before provider discovery', (t) => {
  const root = tempDir(t);
  const resources = buildReleaseLayout(root);
  const dataDir = path.join(root, 'userdata');
  const nested = path.join(dataDir, 'history');
  fs.mkdirSync(nested, { recursive: true });
  for (const cwd of [dataDir, nested]) {
    writeSession(dataDir, cwd, undefined);
    const result = runSend(resources, root, dataDir);
    assert.equal(result.status, 1, result.stderr);
    assert.ok(result.stdout.trim(), result.stderr || 'expected a structured boundary error');
    const response = JSON.parse(result.stdout);
    assert.equal(response.success, false);
    assert.equal(response.code, 'SECURITY_BOUNDARY');
    assert.match(response.error, /hard redline/i);
  }
});

// Only the OS process launch is substituted. The CLI still resolves the custom
// binary, builds the provider arguments, parses its output and returns the result.
function offlineProvider(root, agent = 'claude-code') {
  const provider = path.join(root, 'offline-provider.cjs');
  const bridge = path.join(root, 'provider-bridge.cjs');
  const log = path.join(root, 'dispatch.jsonl');
  fs.writeFileSync(provider, [
    "const fs = require('node:fs');",
    'const record = { cwd: process.cwd(), args: process.argv.slice(2) };',
    'fs.appendFileSync(' + JSON.stringify(log) + ', JSON.stringify(record) + "\\n");',
    agent === 'codex'
      ? 'console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "offline fixture completed" } })); console.log(JSON.stringify({ type: "turn.completed", usage: {} }));'
      : agent === 'antigravity'
        ? 'console.log(JSON.stringify({ event: "result", result: {response: "offline fixture completed"} }));'
        : 'console.log(JSON.stringify({ type: "result", result: "offline fixture completed" }));',
  ].join('\n'), { mode: 0o755 });
  fs.writeFileSync(bridge, [
    "const cp = require('node:child_process');",
    'const spawn = cp.spawn;',
    'cp.spawn = (file, args, options) => {',
    '  if (file !== ' + JSON.stringify(provider) + ') throw new Error("Unexpected subprocess: " + file);',
    '  return spawn(process.execPath, [file, ...args], options);',
    '};',
  ].join('\n'));
  return { provider, bridge, log };
}

for (const [layout, createLayout] of [
  ['direct', buildReleaseLayout],
  ['staged', (root) => stage({ source: WORK, out: path.join(root, 'staged') }).resources],
]) {
  test(layout + ' external CLI dispatches one standard turn in the selected workspace', (t) => {
    const root = tempDir(t);
    const resources = createLayout(root);
    const dataDir = path.join(root, 'userdata');
    const cwd = path.join(root, 'userdata-project');
    fs.mkdirSync(cwd);
    const fixture = offlineProvider(root);
    writeSession(dataDir, cwd, fixture.provider);
    const result = runSend(resources, root, dataDir, fixture.bridge);
    assert.equal(result.status, 0, result.stdout + '\n' + result.stderr);
    const response = JSON.parse(result.stdout);
    assert.equal(response.success, true);
    assert.equal(response.response, 'offline fixture completed');
    const calls = fs.readFileSync(fixture.log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(calls.length, 1);
    const [call] = calls;
    assert.equal(fs.realpathSync(call.cwd), fs.realpathSync(cwd));
    assert.deepEqual(call.args.slice(0, 4), ['--print', '--verbose', '--output-format', 'stream-json']);
    assert.deepEqual(call.args.slice(-2), ['--', 'hello']);
    const index = call.args.indexOf('--session-id');
    assert.notEqual(index, -1);
    assert.match(call.args[index + 1], /^[0-9a-f-]{36}$/i);
    assert.ok(!call.args.includes('--dangerously-skip-permissions'));
  });
}

test('staged Codex send uses its bundled catalog and applies the session speed only once', (t) => {
  const root = tempDir(t);
  const resources = stage({ source: WORK, out: path.join(root, 'staged') }).resources;
  const dataDir = path.join(root, 'userdata');
  const cwd = path.join(root, 'project');
  const home = path.join(root, 'codex');
  fs.mkdirSync(cwd);
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify({
    models: [{ slug: 'fixture', service_tiers: [{ id: 'ultrafast' }] }],
  }));
  const fixture = offlineProvider(root, 'codex');
  writeSession(dataDir, cwd, fixture.provider, {
    toolType: 'codex', customModel: 'fixture', customServiceTier: 'ultrafast',
    customArgs: '-c service_tier="fast" --config=service_tier=default',
    customEnvVars: { CODEX_HOME: home },
  });
  const env = { PATH: path.dirname(process.execPath), MAESTRO_USER_DATA: dataDir, CODEX_HOME: home };
  for (const key of ['SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramFiles', 'TMP', 'TEMP']) {
    env[key] = path.join(root, key);
    fs.mkdirSync(env[key]);
  }
  const result = runSend(resources, root, dataDir, fixture.bridge, env);
  assert.equal(result.status, 0, result.stdout + '\n' + result.stderr);
  const calls = fs.readFileSync(fixture.log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(calls.length, 1);
  const argv = calls[0].args;
  const index = argv.indexOf('service_tier="ultrafast"');
  assert.ok(index > 0);
  assert.equal(argv[index - 1], '-c');
  assert.deepEqual(argv.filter(arg => arg.includes('service_tier')), ['service_tier="ultrafast"']);
  assert.deepEqual(argv.slice(-2), ['--', '-']);
});
