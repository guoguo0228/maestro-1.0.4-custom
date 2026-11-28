'use strict';

/**
 * Phase 2A static integration checks.
 *
 * Verifies that the work/ tree differs from the read-only baseline ONLY by the
 * intended SolidWorks edits, that the group-chat anchors are untouched, and
 * that all integrated main-process files parse.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const WORK = path.join(ROOT, 'work');
const BASE = path.join(ROOT, 'baseline_dist');
const PHASE2B = path.join(ROOT, 'staging_f2', 'overlay');

function read(rel) {
  return fs.readFileSync(path.join(WORK, rel), 'utf8');
}

function readBase(rel) {
  return fs.readFileSync(path.join(BASE, rel), 'utf8');
}

function readPhase2b(rel) {
  return fs.readFileSync(path.join(PHASE2B, rel));
}

test('renderer bundle keeps the F1 insertions on top of the Phase 2B merge', () => {
  const rel = 'dist/renderer/assets/index-Bvvul4zH.js';
  assert.ok(fs.readFileSync(path.join(WORK, rel)).equals(readPhase2b(rel)), 'Phase 2B output must be preserved');
  const text = read(rel);
  assert.equal((text.match(/initSolidWorksSetup\(\)/g) || []).length, 1);
  assert.equal((text.match(/from"\.\/solidworks-setup-ui\.mjs"/g) || []).length, 1);
  assert.equal((text.match(/ref:attachSolidWorksPanel/g) || []).length, 1);
  assert.equal((text.match(/function nN\(/g) || []).length, 1);
  assert.equal((text.match(/function Iee\(/g) || []).length, 1);
});

test('Phase 2B group-chat files are intact and still expose their entry points', () => {
  for (const rel of [
    'dist/main/ipc/handlers/groupChat.js',
    'dist/renderer/assets/Modal-MwE3lmzN.js',
  ]) {
    assert.ok(fs.readFileSync(path.join(WORK, rel)).equals(readPhase2b(rel)), rel);
  }
  const groupChat = read('dist/main/ipc/handlers/groupChat.js');
  assert.ok(groupChat.includes('groupChat:addParticipantsByAgentIds'));
  assert.ok(groupChat.includes('initialParticipantIds'));
});

test('preload keeps the F1 engineering API and the F2 group-chat API', () => {
  const rel = 'dist/main/preload.js';
  assert.ok(fs.readFileSync(path.join(WORK, rel)).equals(readPhase2b(rel)));
  const text = read(rel);
  assert.equal((text.match(/function createGroupChatApi/g) || []).length, 1);
  assert.ok(text.includes('addParticipantsByAgentIds'));
  assert.ok(text.includes('groupChat:addParticipantsByAgentIds'));
});

test('useModalLayer exposes the bridge contract consumed by the SolidWorks UI', () => {
  const text = read('dist/renderer/assets/useModalLayer-MYwpmS_x.js');
  for (const token of [
    '__maestroLayerStack',
    'maestro:layer-stack-ready',
    'registerLayer',
    'unregisterLayer',
    'updateLayerHandler',
    'getTopLayer',
  ]) {
    assert.ok(text.includes(token), token);
  }
});

test('SolidWorks UI uses theme variables, relative typography and stays synced to staging', () => {
  const text = read('dist/renderer/assets/solidworks-setup-ui.mjs');
  assert.equal(
    text,
    fs.readFileSync(path.join(ROOT, 'staging_f1', 'renderer', 'solidworks-setup-ui.mjs'), 'utf8'),
  );
  assert.ok(!text.includes('system-ui'));
  assert.ok(!text.includes('font:14px'));
  assert.ok(!/\b1[34]px\b/.test(text));
  assert.ok(!text.includes('node.style.color'));
  assert.ok(!text.includes('filter:brightness'));
  assert.ok(!text.includes('#fca5a5'));
  assert.ok(!text.includes('#86efac'));
  assert.ok(!text.includes('#fcd34d'));
  assert.ok(!text.includes('#9ecbff'));
  for (const token of [
    'font-family:inherit',
    'font-size:.875rem',
    '--mss-text',
    '--mss-accent-border',
    '--mss-accent-hover-border',
    '--mss-warn-border',
    '--mss-warn-hover-border',
    '--mss-warn-hover-fg',
    'var(--text-main',
    'var(--surface-elevated',
    'var(--bg-main',
  ]) {
    assert.ok(text.includes(token), token);
  }
});

test('system.js registers the five setup handlers and the did-finish-load race fix', () => {
  const text = read('dist/main/ipc/handlers/system.js');
  for (const channel of [
    'engineering:setupStatus',
    'engineering:setupConfigure',
    'engineering:setupRemove',
    'engineering:setupPrompt',
    'engineering:setupInstallPython',
  ]) {
    assert.ok(text.includes(channel), channel);
  }
  assert.ok(text.includes("send('engineering:setupProgress'"), 'progress forwarding');
  assert.ok(text.includes("once('did-finish-load'"), 'did-finish-load binding');
  assert.ok(text.includes('claimPrompt()'), 'single-flight claim');
  assert.ok(text.includes("require(\"../../engineering/solidworks-setup\")"));
});

test('preload exposes the setup API without removing keil/status/launch', () => {
  const text = read('dist/main/preload.js');
  for (const method of [
    'setupStatus:',
    'setupConfigure:',
    'setupRemove:',
    'setupPrompt:',
    'setupInstallPython:',
    'onSetupProgress:',
    'onSetupPromptRequest:',
  ]) {
    assert.ok(text.includes(method), method);
  }
  assert.ok(text.includes('keil: {'));
  assert.ok(text.includes('status: () => import_electron65.ipcRenderer.invoke("engineering:status")'));
  assert.ok(text.includes('launch: () => import_electron65.ipcRenderer.invoke("engineering:launch")'));
});

test('renderer UI module exports the two integration entry points', () => {
  const helper = path.join(WORK, 'dist/renderer/assets/solidworks-setup-ui.mjs');
  assert.ok(fs.existsSync(helper), 'helper module must exist next to the bundle');
  const text = fs.readFileSync(helper, 'utf8');
  assert.ok(/export\s*\{[^}]*initSolidWorksSetup/.test(text) || text.includes('export function initSolidWorksSetup'));
  assert.ok(text.includes('attachSolidWorksPanel'));
  assert.ok(text.includes("mss-overlay"));
  assert.ok(read('dist/renderer/assets/index-Bvvul4zH.js').includes('from"./solidworks-setup-ui.mjs"'));
});

test('renderer index.html is unchanged', () => {
  assert.ok(
    fs.readFileSync(path.join(WORK, 'dist/renderer/index.html'))
      .equals(fs.readFileSync(path.join(BASE, 'dist/renderer/index.html'))),
  );
});

test('all integrated CommonJS / ESM files parse', () => {
  const files = [
    ...fs.readdirSync(path.join(WORK, 'dist/main/engineering'))
      .filter((name) => name.endsWith('.js'))
      .map((name) => path.join(WORK, 'dist/main/engineering', name)),
    path.join(WORK, 'dist/main/ipc/handlers/system.js'),
    path.join(WORK, 'dist/main/preload.js'),
  ];
  for (const file of files) execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });

  // ESM files need the .mjs extension (work/package.json is CJS).
  const tmp = path.join(require('node:os').tmpdir(), `maestro-index-${process.pid}.mjs`);
  fs.copyFileSync(path.join(WORK, 'dist/renderer/assets/index-Bvvul4zH.js'), tmp);
  try {
    execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' });
  } finally {
    fs.rmSync(tmp, { force: true });
  }
});
