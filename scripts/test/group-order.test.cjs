'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');
const vm = require('node:vm');
const { after, test } = require('node:test');

const dist = path.resolve(__dirname, '../../work/dist');
const fixture = fs.mkdtemp(path.join(__dirname, 'unit-'));
const iso = minute => `2026-01-01T00:${String(minute).padStart(2, '0')}:00.000Z`;
const readCounts = { partial: 0, full: 0 };
const countedFs = {
    ...fs,
    async open(...args) {
        const file = await fs.open(...args);
        return {
            stat: () => file.stat(),
            close: () => file.close(),
            read: (...args) => { readCounts.partial += args[2]; return file.read(...args); },
            readFile: (...args) => { readCounts.full++; return file.readFile(...args); },
        };
    },
};

async function loadModule(name, imports) {
    const file = path.join(dist, name);
    const source = await fs.readFile(file, 'utf8');
    const module = { exports: {} };
    const localRequire = createRequire(file);
    vm.runInThisContext(`(function (require,exports,module) {${source}\n})`, { filename: file })(
        name => Object.hasOwn(imports, name) ? imports[name] : localRequire(name), module.exports, module);
    return module.exports;
}
const log = loadModule('main/group-chat/group-chat-log.js', { 'fs/promises': countedFs, uuid: { v4: randomUUID } });
after(async () => {
    const directory = await fixture;
    assert.equal(path.dirname(await fs.realpath(directory)), await fs.realpath(__dirname));
    assert.match(path.basename(directory), /^unit-[a-z0-9]+$/i);
    await fs.rm(directory, { recursive: true });
});

test('tail read handles escaped messages and skips malformed final lines', async () => {
    const { readLastMessageTimestamp, formatLogLine } = await log;
    const file = path.join(await fixture, 'ordinary.log');
    assert.equal(await readLastMessageTimestamp(file), null);
    await fs.writeFile(file, '');
    assert.equal(await readLastMessageTimestamp(file), null);
    await fs.writeFile(file, 'bad date|user|message\n2026-01-01T00:10:00.000Z|broken\\|sender\n');
    assert.equal(await readLastMessageTimestamp(file), null);
    await fs.writeFile(file, formatLogLine(iso(1), 'user', 'first') + formatLogLine(iso(2), 'agent', '汉字 | text\n\\slash') + 'bad tail\n\n');
    assert.equal(await readLastMessageTimestamp(file), Date.parse(iso(2)));
    await fs.appendFile(file, formatLogLine(iso(3), 'user', 'no trailing newline').trimEnd());
    assert.equal(await readLastMessageTimestamp(file), Date.parse(iso(3)));
});

test('normal large logs read one tail block and long lines fall back to reading the file', async () => {
    const { readLastMessageTimestamp, formatLogLine } = await log;
    const file = path.join(await fixture, 'large.log');
    const old = formatLogLine(iso(1), 'user', 'old '.repeat(200)).repeat(1200);
    await fs.writeFile(file, old + formatLogLine(iso(2), 'agent', 'tail'));
    let { partial, full } = readCounts;
    assert.equal(await readLastMessageTimestamp(file), Date.parse(iso(2)));
    assert.equal(readCounts.partial - partial, 64 * 1024);
    assert.equal(readCounts.full, full);
    await fs.appendFile(file, formatLogLine(iso(3), 'agent', '长'.repeat(30000)) + 'broken tail\n');
    assert.equal(await readLastMessageTimestamp(file), Date.parse(iso(3)));
    assert.equal(readCounts.full - full, 1);
});

test('load and list derive activity from disk and metadata writes do not persist it', async () => {
    const directory = await fixture;
    const chatLog = await log;
    const storage = await loadModule('main/group-chat/group-chat-storage.js', {
        './group-chat-log': chatLog,
        electron: { app: { getPath: () => directory } },
        'electron-store': class { get() { return undefined; } },
        '../agents/capabilities': {},
        '../utils/logger': { logger: { debug() {}, warn() {} } },
        uuid: { v4: randomUUID },
    });
    const id = randomUUID();
    const dir = storage.getGroupChatDir(id);
    await fs.mkdir(dir, { recursive: true });
    const meta = path.join(dir, 'metadata.json');
    const file = path.join(dir, 'chat.log');
    await fs.writeFile(meta, JSON.stringify({ id, name: 'Before', participants: [], logPath: file, createdAt: 1, lastMessageAt: 999 }));
    assert.equal((await storage.loadGroupChat(id)).lastMessageAt, null);
    const notifications = [];
    chatLog.onMessageAppended((...event) => notifications.push(event));
    const written = await chatLog.appendToLog(file, 'user', 'hello', undefined, undefined, undefined, id);
    assert.deepEqual(notifications, [[id, Date.parse(written)]]);
    assert.equal((await storage.listGroupChats())[0].lastMessageAt, Date.parse(written));
    const full = readCounts.partial;
    await storage.updateGroupChat(id, { name: 'Renamed' });
    assert.equal(readCounts.partial, full);
    assert.equal(Object.hasOwn(JSON.parse(await fs.readFile(meta, 'utf8')), 'lastMessageAt'), false);
    assert.equal((await storage.loadGroupChat(id)).lastMessageAt, Date.parse(written));
});

async function renderer() {
    const source = await fs.readFile(path.join(dist, 'renderer/assets/Modal-MwE3lmzN.js'), 'utf8');
    const slice = (a, b) => {
        const start = source.indexOf(a);
        const end = source.indexOf(b, start + 1);
        assert.ok(start >= 0 && end > start);
        return source.slice(start, end);
    };
    const state = { groupChatStates: new Map(), allGroupChatParticipantStates: new Map(), unreadGroupChatIds: new Set() };
    const view = { showArchivedGroupChats: true, showUnreadAgentsOnly: false };
    const context = { X: { getState: () => state }, V: { getState: () => view } };
    vm.runInNewContext(slice('function Wf(', 'var qf=') + slice('function Kg(', 'function Jg(')
        + slice('function mergeGroupChatMessageTimes(', 'var X=mn()'), context);
    return { ...context, state, view };
}
const room = (id, lastMessageAt, updatedAt = 10, more = {}) => ({ id, name: id, lastMessageAt, updatedAt, ...more });
const ids = rooms => Array.from(rooms, chat => chat.id);

test('busy moderator, participant, and combined states reorder immediately while idle rooms use actual activity', async () => {
    const { Wf, state, groupChatMessageTimeUpdate } = await renderer();
    const a = room('a', 30), b = room('b', 20), c = room('c', 10, 9999);
    state.groupChats = [a, b, c];
    const order = () => ids(Wf(state.groupChats, false));
    assert.deepEqual(order(), ['a', 'b', 'c']);
    state.groupChatStates.set('c', 'moderator-thinking');
    assert.deepEqual(order(), ['c', 'a', 'b']);
    state.allGroupChatParticipantStates.set('b', new Map([['agent', 'working']]));
    assert.deepEqual(order(), ['b', 'c', 'a']);
    state.allGroupChatParticipantStates.set('c', new Map([['agent', 'working']]));
    state.groupChatStates.set('c', 'idle');
    assert.deepEqual(order(), ['b', 'c', 'a']);
    state.allGroupChatParticipantStates.clear();
    state.activeGroupChatId = 'a';
    state.groupChatState = 'idle';
    state.participantStates = new Map([['agent', 'working']]);
    Object.assign(state, groupChatMessageTimeUpdate(state, 'c', 60));
    assert.deepEqual(order(), ['a', 'c', 'b']);
    assert.equal(groupChatMessageTimeUpdate(state, 'c', 15), state);
    state.participantStates.set('agent', 'idle');
    assert.deepEqual(order(), ['c', 'a', 'b']);
});

test('navigation and delete selection share visible archive, unread, alphabet, and stable tie order', async () => {
    const { Gf, Kf, Wf, qg, state, view } = await renderer();
    const chats = [room('archived', 200, 100, { archived: true }), room('empty', null, 20), room('a', 20, 21), room('b', 20, 21), room('z', 2)];
    state.groupChatStates.set('archived', 'moderator-thinking');
    state.groupChatStates.set('z', 'moderator-thinking');
    state.activeGroupChatId = 'a';
    state.unreadGroupChatIds.add('empty');
    assert.deepEqual(ids(Wf(chats, false)), ['z', 'a', 'b', 'empty', 'archived']);
    assert.equal(Kf('b', chats, false), 'empty');
    assert.equal(Kf('archived', chats, false), 'empty');
    view.showUnreadAgentsOnly = true;
    const visibleRows = Gf(chats, { showArchived: true, showUnreadAgentsOnly: true, activeGroupChatId: 'a', isChatBusy: id => qg(id, state), isChatUnread: id => state.unreadGroupChatIds.has(id) });
    assert.deepEqual(ids(Wf(chats, false)), ids(visibleRows));
    assert.deepEqual(ids(visibleRows), ['z', 'a', 'empty', 'archived']);
    assert.equal(Kf('a', chats, false), 'empty');
    view.showArchivedGroupChats = false;
    assert.equal(Kf('archived', chats, false), null);
    assert.deepEqual(ids(Wf([room('a', 1), room('z', 2), room('b', 100)], true)), ['z', 'a']);
    view.showUnreadAgentsOnly = false;
    assert.deepEqual(ids(Wf([room('a', 1), room('z', 2), room('b', 100)], true)), ['z', 'a', 'b']);
});

test('events that arrive before a list reply are merged and stale metadata cannot overwrite the latest time', async () => {
    const { groupChatMessageTimeUpdate, mergeGroupChatMessageTimes } = await renderer();
    const state = { groupChats: [], pendingGroupChatMessageTimes: new Map() };
    Object.assign(state, groupChatMessageTimeUpdate(state, 'a', 40));
    assert.equal(groupChatMessageTimeUpdate(state, 'a', 30), state);
    state.groupChats = mergeGroupChatMessageTimes([room('a', 10)], [], state.pendingGroupChatMessageTimes);
    assert.equal(state.pendingGroupChatMessageTimes.size, 0);
    assert.equal(state.groupChats[0].lastMessageAt, 40);
    const merged = mergeGroupChatMessageTimes([room('a', 10, 50, { name: 'Edited' })], state.groupChats, new Map());
    assert.equal(merged[0].lastMessageAt, 40);
    assert.equal(merged[0].name, 'Edited');
});
