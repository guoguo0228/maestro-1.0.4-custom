'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const project = path.resolve(__dirname, '../../..');
const main = path.join(project, 'work/dist/main');
const { getAgentDefinition } = require(path.join(main, 'agents/definitions'));
const { applyAgentConfigOverrides } = require(path.join(main, 'utils/agent-args'));
const { stripConflictingSecurityCustomArgs } = require(path.join(main, 'security/guardian/agent-custom-args'));
const codex = getAgentDefinition('codex');
const option = codex.configOptions.find(item => item.key === 'serviceTier');

function args(overrides, definition = codex) {
    return applyAgentConfigOverrides(definition, [], overrides).args;
}

test('Codex speed definition emits only canonical TOML overrides', () => {
    assert.equal(option.default, '');
    assert.deepEqual(option.options, ['', 'default', 'priority', 'ultrafast']);
    for (const [input, canonical] of [
        ['standard', 'default'], ['default', 'default'], ['fast', 'priority'],
        ['priority', 'priority'], ['ultrafast', 'ultrafast'],
    ]) {
        assert.deepEqual(option.argBuilder(input), ['-c', 'service_tier="' + canonical + '"']);
    }
    for (const input of ['', null, undefined, 'flex', 7, {}]) assert.deepEqual(option.argBuilder(input), []);
    assert.deepEqual(args({}), []);
    assert.deepEqual(args({ sessionCustomServiceTier: 'fast' }, getAgentDefinition('claude-code')), []);
});

test('room, session, provider, and option defaults resolve in order; invalid and inherited values fall through', () => {
    const agentConfigValues = { serviceTier: 'priority' };
    assert.deepEqual(args({ agentConfigValues, sessionCustomServiceTier: 'default' }), option.argBuilder('default'));
    const stored = { agentConfigValues, sessionCustomServiceTier: 'standard' };
    assert.deepEqual(args({ ...stored, roomModelSettings: { customServiceTier: 'fast' } }), option.argBuilder('priority'));
    for (const tier of ['', null, undefined, 'unrecognized']) {
        assert.deepEqual(args({ ...stored, roomModelSettings: { customServiceTier: tier } }), option.argBuilder('default'));
        assert.deepEqual(args({ agentConfigValues, sessionCustomServiceTier: tier }), option.argBuilder('priority'));
    }
    assert.deepEqual(args({}, { ...codex, configOptions: [{ ...option, default: 'fast' }] }), option.argBuilder('priority'));
});

test('explicit speed strips all conflicting handwritten forms while preserving other settings', () => {
    for (const permissionMode of ['full', 'standard', 'readonly']) {
        for (const raw of ['-c service_tier=fast', '--config service_tier="priority"', '-c=service_tier=fast', "--config=service_tier='fast'", '-cservice_tier=fast']) {
            const argv = args({
                permissionMode, roomModelSettings: { customServiceTier: 'standard' },
                sessionCustomArgs: raw + ' -c model_verbosity="low"',
            });
            assert.deepEqual(argv, [...option.argBuilder('default'), '-c', 'model_verbosity="low"']);
        }
        assert.deepEqual(args({ permissionMode, sessionCustomArgs: '--config service_tier=fast' }), option.argBuilder('priority'));
        assert.deepEqual(args({ permissionMode, sessionCustomArgs: '-c service_tier=unknown' }), []);
    }
});

test('ultrafast is gated by the effective local model in the chosen fixture catalog', t => {
    const home = fs.mkdtempSync(path.join(project, '.test-speed-models-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify({
        models: [{ slug: 'with-tier', service_tiers: [{ id: 'ultrafast' }] }, { slug: 'no-tier', service_tiers: [] }],
    }));
    const overrides = { sessionCustomEnvVars: { CODEX_HOME: home }, sessionCustomModel: 'with-tier', sessionCustomServiceTier: 'ultrafast' };
    assert.deepEqual(args(overrides), ['-m', 'with-tier', ...option.argBuilder('ultrafast')]);
    assert.deepEqual(args({ ...overrides, roomModelSettings: { customModel: 'no-tier' } }), ['-m', 'no-tier']);
    for (const customArgs of ['-m no-tier', '--model=no-tier', '-c model="no-tier"']) {
        const argv = args({ ...overrides, sessionCustomArgs: customArgs });
        assert.equal(argv.some(arg => arg.includes('service_tier')), false);
    }
    assert.deepEqual(args({ ...overrides, isSshEnabled: true }), ['-m', 'with-tier']);
    assert.deepEqual(args({ ...overrides, sessionCustomServiceTier: undefined, sessionCustomArgs: '-c service_tier=ultrafast', isSshEnabled: true }), ['-m', 'with-tier']);
});

test('managed Guardian validates individual tier values including matching quotes', () => {
    for (const mode of ['standard', 'readonly']) {
        for (const value of ['default', 'standard', 'fast', 'priority', 'ultrafast']) {
            for (const literal of [value, '"' + value + '"', "'" + value + "'"]) {
                const tokens = ['-c', 'service_tier=' + literal];
                assert.deepEqual(stripConflictingSecurityCustomArgs('codex', mode, tokens), tokens);
            }
        }
        for (const invalid of ['', '""', 'unknown', '"fast', 'fast"extra"', 'fast\nextra', 'FAST']) {
            assert.deepEqual(stripConflictingSecurityCustomArgs('codex', mode, ['--config=service_tier=' + invalid]), []);
        }
    }
});
