'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { stage } = require('../stage-external-cli');
const { runPreflight } = require('../preflight-external-cli');

const REPO = path.resolve(__dirname, '..', '..');
const WORK = path.join(REPO, 'work');

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-stage-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('stage-external-cli stages a clean, loadable external CLI tree', (t) => {
  const out = temp(t);
  const staged = stage({ source: WORK, out });
  assert.equal(staged.ok, true);
  assert.ok(fs.existsSync(staged.cli));
  assert.ok(fs.existsSync(path.join(staged.unpacked, 'main', 'security', 'index.js')));
  assert.ok(fs.existsSync(path.join(staged.unpacked, 'shared', 'syncPath.js')));
  assert.ok(fs.existsSync(path.join(staged.unpacked, 'main', 'agents', 'deepseek-harness', 'run.mjs')));

  const preflight = runPreflight({ source: WORK, resources: staged.resources, json: true, help: false });
  assert.equal(preflight.ok, true, JSON.stringify(preflight.errors));

  const all = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else all.push(full);
    }
  })(staged.resources);
  assert.ok(!all.some(file => /\.(c|cs)$/i.test(file)), 'stage must not copy C/C# fixtures');
  assert.ok(!all.some(file => /[\\/](test|tests|__tests__)[\\/]/i.test(file)), 'stage must not copy test fixtures');
});
