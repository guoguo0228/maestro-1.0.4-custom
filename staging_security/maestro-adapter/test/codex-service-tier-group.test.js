'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createRequire, isBuiltin } = require('node:module');

const root = path.resolve(__dirname, '../../..');
const main = path.join(root, 'work/dist/main');
const tiers = require(path.join(main, 'security/guardian/codex-service-tier'));
const atomicStore = require(path.join(main, 'utils/atomic-json-store'));

// Supply only the stores, IPC and launch endpoints used by the scenario.
// Never initialize Electron, settings stores, a CLI activity registry, or a provider.
function loadWithStubs(file, stubs, expose = '') {
    const filename = path.join(main, file);
    const localRequire = createRequire(filename);
    const imports = key => Object.hasOwn(stubs, key) ? stubs[key] : isBuiltin(key) ? localRequire(key) : {};
    const source = fs.readFileSync(filename, 'utf8');
    return Function('require', 'exports', source + '\nreturn ' + (expose || 'exports') + ';')(imports, {});
}

function storageFixture(t) {
    const directory = fs.mkdtempSync(path.join(root, '.group-tier-test-'));
    t.after(() => {
        assert.equal(path.dirname(fs.realpathSync(directory)), fs.realpathSync(root));
        fs.rmSync(directory, { recursive: true, force: true });
    });
    return loadWithStubs('group-chat/group-chat-storage.js', {
        electron: { app: { getPath: () => directory } },
        'electron-store': class { get() {} },
        uuid: { v4: randomUUID },
        '../agents/capabilities': { hasCapability: () => true },
        '../security/guardian/codex-service-tier': tiers,
        '../utils/atomic-json-store': atomicStore,
        './group-chat-membership': require(path.join(main, 'group-chat/group-chat-membership')),
    });
}

test('moderator configuration round trips, survives updates from older clients, and clears on request or provider switch', async t => {
    const storage = storageFixture(t);
    const { id } = await storage.createGroupChat('test', 'codex', { customServiceTier: 'fast' });
    const config = async () => (await storage.loadGroupChat(id)).moderatorConfig;
    assert.equal((await config()).customServiceTier, 'priority');
    await Promise.all([
        storage.updateGroupChat(id, { moderatorConfig: { customServiceTier: 'standard' } }),
        storage.updateGroupChat(id, { moderatorConfig: { customModel: 'some-model' } }),
    ]);
    assert.deepEqual(await config(), { customModel: 'some-model', customServiceTier: 'default' });
    await storage.updateGroupChat(id, { moderatorConfig: { customServiceTier: 'bogus' } });
    assert.equal((await config()).customServiceTier, 'default');
    await storage.updateGroupChat(id, { moderatorConfig: { customServiceTier: null } });
    assert.equal(Object.hasOwn(await config(), 'customServiceTier'), false);
    await storage.updateGroupChat(id, { moderatorConfig: { customServiceTier: 'priority' } });
    await storage.updateGroupChat(id, { moderatorAgentId: 'claude-code' });
    assert.equal(Object.hasOwn(await config(), 'customServiceTier'), false);
});

test('participant IPC accepts five or six arguments and persists only canonical overrides for Codex', async t => {
    const storage = storageFixture(t);
    const handlers = new Map();
    const emissions = [];
    const api = loadWithStubs('ipc/handlers/groupChat.js', {
        electron: { ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) } },
        '../../utils/ipcHandler': { withIpcErrorLogging: (_options, fn) => fn },
        '../../../shared/keyedWriteQueue': atomicStore,
        '../../utils/safe-send': { createSafeSend: () => (...args) => emissions.push(args) },
        '../../utils/logger': { logger: { info() {} } },
        '../../group-chat/group-chat-storage': storage,
        '../../group-chat/group-chat-queue': { installGroupChatQueue() {} },
        '../../security/guardian/codex-service-tier': tiers,
    });
    api.registerGroupChatHandlers({});
    const { id } = await storage.createGroupChat('room', 'codex');
    await storage.addParticipantToChat(id, { name: 'member', agentId: 'codex', sessionId: 's' });
    const invoke = handlers.get('groupChat:setParticipantModelSettings');
    const edit = (...speed) => invoke(id, 'member', 's', 'm', 'high', ...speed);
    const member = async () => (await storage.loadGroupChat(id)).participants[0];
    await edit('fast');
    assert.equal((await member()).customServiceTier, 'priority');
    await edit();
    await edit('bogus');
    assert.equal((await member()).customServiceTier, 'priority');
    assert.equal((await member()).customEffort, 'high');
    await edit('standard');
    assert.equal((await member()).customServiceTier, 'default');
    await assert.rejects(invoke(id, 'member', 'stale', 'm', 'high', 'fast'), /not found/);
    for (const clear of [null, '']) {
        await edit('ultrafast');
        await edit(clear);
        assert.equal(Object.hasOwn(await member(), 'customServiceTier'), false);
    }
    assert.equal(emissions.at(-1)[0], 'groupChat:participantsChanged');
    assert.equal(Object.hasOwn(emissions.at(-1)[2][0], 'customServiceTier'), false);
    await storage.addParticipantToChat(id, { name: 'other', agentId: 'claude-code', sessionId: 'other' });
    await invoke(id, 'other', 'other', '', '', 'priority');
    assert.equal(Object.hasOwn((await storage.loadGroupChat(id)).participants[1], 'customServiceTier'), false);
});

test('room launches pass the selected moderator or member tier, mapped source session and SSH scope to argv construction', async () => {
    const mapper = loadWithStubs('ipc/bootstrap/session-mention-mapper.js', {
        '../../utils/agent-busy': { isAgentBusy: () => false },
    });
    const [source] = mapper.mapSessionsForMentions([{
        id: 'a', name: 'A', toolType: 'codex', cwd: root,
        customServiceTier: 'fast', sessionSshRemoteConfig: { enabled: true, remoteId: 'remote' },
    }], () => ({ name: 'remote' }));
    assert.equal(source.customServiceTier, 'fast');
    const spawn = loadWithStubs('group-chat/group-chat-router.js', {
        electron: { app: { getPath: () => root } },
        './group-chat-queue': { resolveGroupChatMode: () => 'readonly' },
        '../security/local-managed-launch': { projectLocalLaunchScope: () => ({ cwd: root, promptDirs: [] }) },
        '../utils/agent-args': { prepareDelegatedLaunch: async ({ overrides, cwd }) => {
            assert.equal(overrides.isSshEnabled, expectedSsh);
            const tier = tiers.resolveCodexServiceTier(overrides, '').value;
            return { args: tiers.serviceTierArgs(tier), cwd, promptDirs: [] };
        } },
        './spawnGroupChatAgent': { spawnGroupChatAgent: async ({ args }) => args },
    }, 'spawnRoomAgent');
    let expectedSsh;
    for (expectedSsh of [true, false]) {
        const config = { cwd: root, buildPrompt: () => 'offline', agent: { id: 'codex' },
            sshRemoteConfig: { enabled: expectedSsh }, agentConfigValues: { serviceTier: 'default' },
            processManager: {}, maxWaitSeconds: 10 };
        assert.deepEqual(await spawn('group', {}, source, config), ['-c', 'service_tier="priority"']);
        assert.deepEqual(await spawn('group', { customServiceTier: 'default' }, source, config), ['-c', 'service_tier="default"']);
        const moderatorConfig = { cwd: root, customServiceTier: 'standard' };
        assert.deepEqual(await spawn('group', moderatorConfig, moderatorConfig, config), ['-c', 'service_tier="default"']);
    }
});
