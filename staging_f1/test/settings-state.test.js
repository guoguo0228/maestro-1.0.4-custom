'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const state = require('../lib/settings-state');

const NOW = Date.parse('2026-11-28T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

const codex = { id: 'codex', name: 'Codex', installed: true, configured: false };
const antigravity = { id: 'antigravity', name: 'Antigravity', installed: true, configured: false };

test('first run: prompts when SolidWorks is present and a client is unconfigured', () => {
  const result = state.evaluatePrompt(null, { year: 2025, clients: [codex], now: NOW });
  assert.equal(result.shouldPrompt, true);
  assert.equal(result.reason, 'first-run');
  assert.deepEqual(result.unconfigured, ['codex']);
});

test('no SolidWorks year: never prompts', () => {
  const result = state.evaluatePrompt(null, { year: null, clients: [codex], now: NOW });
  assert.equal(result.shouldPrompt, false);
  assert.equal(result.reason, 'solidworks-unavailable');
});

test('all installed clients configured: no prompt', () => {
  const result = state.evaluatePrompt(null, {
    year: 2025,
    clients: [{ ...codex, configured: true }, { ...antigravity, configured: true }],
    now: NOW,
  });
  assert.equal(result.shouldPrompt, false);
  assert.equal(result.reason, 'all-configured');
});

test('snooze: silent for 7 days, then prompts again', () => {
  const snoozed = state.applyDecision(null, 'snooze', { year: 2025, clients: [codex], now: NOW });
  assert.equal(snoozed.decision, 'snoozed');
  assert.equal(snoozed.snoozeUntil, NOW + 7 * DAY);

  const during = state.evaluatePrompt(snoozed, { year: 2025, clients: [codex], now: NOW + DAY });
  assert.equal(during.shouldPrompt, false);
  assert.equal(during.reason, 'snoozed');

  const after = state.evaluatePrompt(snoozed, { year: 2025, clients: [codex], now: NOW + 8 * DAY });
  assert.equal(after.shouldPrompt, true);
  assert.equal(after.reason, 'snooze-expired');
});

test('dismiss: stays silent until a new client appears', () => {
  const dismissed = state.applyDecision(null, 'dismiss', { year: 2025, clients: [codex], now: NOW });
  const later = state.evaluatePrompt(dismissed, { year: 2025, clients: [codex], now: NOW + 365 * DAY });
  assert.equal(later.shouldPrompt, false);
  assert.equal(later.reason, 'dismissed');

  const withNewClient = state.evaluatePrompt(dismissed, {
    year: 2025,
    clients: [codex, antigravity],
    now: NOW + DAY,
  });
  assert.equal(withNewClient.shouldPrompt, true);
  assert.equal(withNewClient.reason, 'new-client');
});

test('SolidWorks year change invalidates a dismissal', () => {
  const dismissed = state.applyDecision(null, 'dismiss', { year: 2025, clients: [codex], now: NOW });
  const result = state.evaluatePrompt(dismissed, { year: 2026, clients: [codex], now: NOW + DAY });
  assert.equal(result.shouldPrompt, true);
  assert.equal(result.reason, 'version-changed');
});

test('configure: records clients and suppresses the prompt', () => {
  const configured = state.applyDecision(null, 'configure', {
    year: 2025,
    clients: [{ ...codex, configured: true }],
    now: NOW,
    configuredClients: ['codex'],
  });
  assert.equal(configured.decision, 'configured');
  assert.deepEqual(configured.configuredClients, ['codex']);
  const result = state.evaluatePrompt(configured, {
    year: 2025,
    clients: [{ ...codex, configured: true }],
    now: NOW + DAY,
  });
  assert.equal(result.shouldPrompt, false);
  assert.equal(result.reason, 'all-configured');
});

test('a previously configured client whose config disappeared triggers repair', () => {
  const configured = state.applyDecision(null, 'configure', {
    year: 2025,
    clients: [{ ...codex, configured: true }],
    now: NOW,
    configuredClients: ['codex'],
  });
  const result = state.evaluatePrompt(configured, {
    year: 2025,
    clients: [{ ...codex, configured: false }],
    now: NOW + DAY,
  });
  assert.equal(result.shouldPrompt, true);
  assert.equal(result.reason, 'configuration-lost');
});

test('malformed persisted state is normalized, not trusted', () => {
  const normalized = state.normalizeState({ decision: 'nope', knownClients: 'x', snoozeUntil: 'bad' });
  assert.equal(normalized.decision, null);
  assert.deepEqual(normalized.knownClients, []);
  assert.equal(normalized.snoozeUntil, null);
});
