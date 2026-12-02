'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');

const main = '../../../work/dist/main/';
const speed = require(main + 'security/guardian/codex-service-tier');

function loadMain(file, mocks) {
  const filename = require.resolve(main + file);
  const mod = new Module(filename, module);
  const realRequire = Module.createRequire(filename);
  mod.require = name => Object.hasOwn(mocks, name) ? mocks[name] : realRequire(name);
  mod._compile(fs.readFileSync(filename, 'utf8'), filename);
  return mod.exports;
}

test('desktop preload forwards capabilities, optional participant speed, and Codex spawn options', async () => {
  const exposed = {};
  const calls = [];
  const electron = {
    contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } },
    ipcRenderer: { invoke: async (...args) => { calls.push(args); }, on() {}, send() {}, removeListener() {} },
  };
  loadMain('preload', { electron });
  const { agents, groupChat, process: processApi } = exposed.maestro;
  await agents.getModelCapabilities('codex', 'custom-codex', 'ssh-id');
  const oldArgs = ['room', 'participant', 'session', 'model', 'high'];
  await groupChat.setParticipantModelSettings(...oldArgs);
  await groupChat.setParticipantModelSettings(...oldArgs, 'priority');
  await groupChat.setParticipantModelSettings(...oldArgs, null);
  const config = { toolType: 'codex', sessionCustomServiceTier: 'default' };
  await processApi.spawn(config);
  assert.deepEqual(calls, [
    ['agents:getModelCapabilities', 'codex', 'custom-codex', 'ssh-id'],
    ['groupChat:setParticipantModelSettings', ...oldArgs],
    ['groupChat:setParticipantModelSettings', ...oldArgs, 'priority'],
    ['groupChat:setParticipantModelSettings', ...oldArgs, null],
    ['process:spawn', config],
  ]);
});

test('web session and Auto Run handlers forward only canonical service tiers', () => {
  const args = [];
  const record = async (...input) => { args.push(input); return { success: true }; };
  const ctx = {
    callbacks: { createSession: record, configureAutoRun: record, launchGoalRun: record },
    send() {}, sendError: (_client, reason) => assert.fail(reason),
  };
  const handlers = 'web-server/handlers/messageHandlers/';
  const { handleCreateSession } = loadMain(handlers + 'sessions', {});
  for (const [toolType, customServiceTier] of [['codex', 'fast'], ['codex', 'unknown'], ['claude-code', 'fast']]) {
    handleCreateSession(ctx, {}, { name: 'agent', cwd: '/fixture', toolType, customServiceTier });
  }
  assert.deepEqual(args.map(call => call[4]), [{ customServiceTier: 'priority' }, undefined, undefined]);

  const { handleConfigureAutoRun, handleLaunchGoalRun } = loadMain(handlers + 'autoRun', {
    '../../../utils/logger': { logger: { info() {} } }, '../../../utils/sentry': {},
  });
  handleConfigureAutoRun(ctx, {}, { sessionId: 's', documents: [{ filename: 'task' }], serviceTier: 'standard' });
  handleLaunchGoalRun(ctx, {}, { sessionId: 's', goal: 'fixture', serviceTier: 'fast' });
  handleLaunchGoalRun(ctx, {}, { sessionId: 's', goal: 'fixture', serviceTier: 'unknown' });
  assert.equal(args[3][1].serviceTier, 'default');
  assert.equal(args[4][1].serviceTier, 'priority');
  assert.equal(Object.hasOwn(args[5][1], 'serviceTier'), false);
});

test('session list exposes the Codex tab override separately from the session default', () => {
  const { registerSessionCallbacks } = loadMain('web-server/callbacks/sessionCallbacks', {
    '../../security/guardian/codex-service-tier': speed,
    '../../../shared/cli-activity': { getSessionIdsBusyWithCli: () => new Set() },
    '../../utils/agent-busy': { isAiTabProcessActive: () => false },
    '../../storage/session-image-store': {}, '../../stores/deferred-session-content': {},
  });
  const sessions = [
    { id: 'codex', toolType: 'codex', customServiceTier: 'priority', aiTabs: [{ id: 'inherit' }, { id: 'override', customServiceTier: 'standard' }] },
    { id: 'claude', toolType: 'claude-code', aiTabs: [{ id: 'other', customServiceTier: 'fast' }] },
  ];
  let list;
  registerSessionCallbacks({
    setGetSessionsCallback() {}, setGetSessionHistoryCallback() {}, setGetSessionDetailCallback() {},
    setListDesktopSessionsCallback(fn) { list = fn; },
  }, { sessionsStore: { get: () => sessions }, getProcessManager: () => null });
  const result = list().sessions;
  assert.deepEqual(result.map(tab => tab.serviceTier), [null, 'default', undefined]);
});
