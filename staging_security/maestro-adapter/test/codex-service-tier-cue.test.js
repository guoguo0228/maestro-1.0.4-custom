'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const { resolveTurnSettings } = require('../../../work/dist/shared/autorunTurnSettings');
const {
    applyCueTurnSettingsPatch,
    cueTurnSettingsOf,
    formatCueTurnSettings,
    hasCueTurnSettingsPatch,
    parseCueTurnSettingsInput,
    resolveCueTurnSettings,
    sameCueTurnSettings,
} = require('../../../work/dist/shared/cue/turn-settings');
// The extracted main tree has no runtime node_modules. JSON is a YAML subset;
// exercise the real normalizer and validator with an in-memory JSON document.
function loadConfigModule(id, stubs) {
    const file = require.resolve('../../../work/dist/main/cue/config/' + id);
    const mod = new Module(file, module);
    const localRequire = Module.createRequire(file);
    mod.require = key => Object.hasOwn(stubs, key) ? stubs[key] : localRequire(key);
    mod._compile(fs.readFileSync(file, 'utf8'), file);
    return mod.exports;
}
const { parseCueConfigDocument, materializeCueConfig } = loadConfigModule('cue-config-normalizer', { 'js-yaml': { load: JSON.parse } });
const { validateSubscription } = loadConfigModule('cue-config-validator', { picomatch: () => assert.fail('unexpected glob in fixture') });

test('Cue reads speed from an inline subscription and preserves it through materialization', () => {
    const source = { name: 'offline', event: 'time.heartbeat', interval_minutes: 10, prompt: 'fixture', serviceTier: 'fast' };
    assert.deepEqual(validateSubscription(source, 'subscription'), []);
    const document = parseCueConfigDocument(JSON.stringify({ subscriptions: [source] }), __dirname);
    const { config } = materializeCueConfig(document);
    const subscription = config.subscriptions[0];
    assert.equal(subscription.serviceTier, 'priority');
    const queued = JSON.parse(JSON.stringify(cueTurnSettingsOf(subscription)));
    assert.deepEqual(queued, { serviceTier: 'priority' });
    assert.equal(resolveCueTurnSettings('codex', queued, 'model', 'low', 'default').serviceTier, 'priority');
    assert.equal(formatCueTurnSettings(subscription), 'serviceTier priority');
    assert.equal(sameCueTurnSettings(source, subscription), true);
    assert.equal(sameCueTurnSettings(source, { serviceTier: 'default' }), false);
});

test('Auto Run and Cue distinguish explicit standard, inheritance, invalid input, and other providers', () => {
    for (const resolve of [resolveTurnSettings, resolveCueTurnSettings]) {
        assert.equal(resolve('codex', { serviceTier: 'standard' }, 'model', 'high', 'fast').serviceTier, 'default');
        assert.equal(resolve('codex', { serviceTier: 'unknown' }, 'model', 'high', 'fast').serviceTier, 'priority');
        assert.equal(resolve('codex', null, 'model', 'high', 'ultrafast').serviceTier, 'ultrafast');
        assert.equal(Object.hasOwn(resolve('codex', null, 'model', 'high'), 'serviceTier'), false);
        assert.equal(Object.hasOwn(resolve('claude-code', { serviceTier: 'fast' }, 'model', 'high', 'fast'), 'serviceTier'), false);
    }
});

test('Cue patch distinguishes omitted, explicit, invalid, and cleared speed', () => {
    const target = { model: 'model', serviceTier: 'priority' };
    assert.equal(hasCueTurnSettingsPatch({}), false);
    assert.equal(hasCueTurnSettingsPatch({ serviceTier: null }), true);
    assert.equal(applyCueTurnSettingsPatch(target, { effort: 'high' }), null);
    assert.equal(applyCueTurnSettingsPatch(target, { serviceTier: 'unknown' }), null);
    assert.equal(target.serviceTier, 'priority');
    for (const clear of [null, '']) {
        assert.equal(applyCueTurnSettingsPatch(target, { serviceTier: 'standard' }), null);
        assert.equal(target.serviceTier, 'default');
        assert.equal(applyCueTurnSettingsPatch(target, { serviceTier: clear }), null);
        assert.deepEqual(target, { model: 'model', effort: 'high' });
    }
    assert.deepEqual(parseCueTurnSettingsInput({ serviceTier: 'fast' }), { ok: true, settings: { serviceTier: 'priority' } });
    assert.deepEqual(parseCueTurnSettingsInput({ serviceTier: 'other' }), { ok: true, settings: {} });
});

test('Cue restricts service tier to subscriptions that invoke an agent', () => {
    for (const action of ['command', 'notify']) {
        const sub = { action, name: 'fixture', event: 'time.heartbeat', interval_minutes: 10 };
        assert.match(applyCueTurnSettingsPatch(sub, { serviceTier: 'fast' }), /agent runs/);
        assert.equal(Object.hasOwn(sub, 'serviceTier'), false);
        assert.ok(validateSubscription({ ...sub, serviceTier: 'fast' }, 'fixture').some(error => /serviceTier.*agent runs/.test(error)));
    }
});
