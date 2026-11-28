'use strict';

/**
 * Prompt/snooze state machine for the SolidWorks setup flow.
 *
 * Persisted under `maestro-settings.json` -> `solidworksSetup`. The state is
 * global (all windows), so the functions here are pure: the caller loads the
 * object, evaluates, applies a decision and writes it back atomically.
 *
 * Semantics:
 *   - a new SolidWorks year invalidates any previous decision;
 *   - a newly detected, still-unconfigured client invalidates a dismissal;
 *   - "稍后提醒" snoozes for 7 days;
 *   - "不再提示" sticks until the year or the client set changes.
 */

const SETTINGS_KEY = 'solidworksSetup';
const SNOOZE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

function toMillis(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      decision: null,
      detectedYear: null,
      snoozeUntil: null,
      dismissedAt: null,
      promptedAt: null,
      knownClients: [],
      configuredClients: [],
      updatedAt: null,
    };
  }
  return {
    decision: ['configured', 'snoozed', 'dismissed'].includes(raw.decision) ? raw.decision : null,
    detectedYear: Number.isFinite(raw.detectedYear) ? raw.detectedYear : null,
    snoozeUntil: toMillis(raw.snoozeUntil),
    dismissedAt: toMillis(raw.dismissedAt),
    promptedAt: toMillis(raw.promptedAt),
    knownClients: Array.isArray(raw.knownClients) ? raw.knownClients.filter((id) => typeof id === 'string') : [],
    configuredClients: Array.isArray(raw.configuredClients)
      ? raw.configuredClients.filter((id) => typeof id === 'string')
      : [],
    updatedAt: toMillis(raw.updatedAt),
    lastResult: raw.lastResult && typeof raw.lastResult === 'object' ? raw.lastResult : null,
  };
}

function installedClients(clients = []) {
  return clients.filter((client) => client && client.installed);
}

function unconfiguredClients(clients = []) {
  return installedClients(clients).filter((client) => !client.configured);
}

/**
 * @returns {{shouldPrompt: boolean, reason: string, unconfigured: string[]}}
 */
function evaluatePrompt(rawState, context = {}) {
  const state = normalizeState(rawState);
  const { year, clients = [], now = Date.now() } = context;
  const unconfigured = unconfiguredClients(clients);

  if (!year) {
    return { shouldPrompt: false, reason: 'solidworks-unavailable', unconfigured: unconfigured.map((c) => c.id) };
  }
  if (unconfigured.length === 0) {
    return { shouldPrompt: false, reason: 'all-configured', unconfigured: [] };
  }
  if (state.detectedYear !== null && state.detectedYear !== year) {
    return {
      shouldPrompt: true,
      reason: 'version-changed',
      unconfigured: unconfigured.map((client) => client.id),
    };
  }

  const known = new Set(state.knownClients);
  const hasNewClient = unconfigured.some((client) => !known.has(client.id));
  if (hasNewClient) {
    return {
      shouldPrompt: true,
      reason: state.decision ? 'new-client' : 'first-run',
      unconfigured: unconfigured.map((client) => client.id),
    };
  }

  // A previously configured client whose config disappeared (manual removal,
  // reinstall, profile switch) should offer a repair instead of staying silent.
  const lostConfiguration = unconfigured.some((client) => state.configuredClients.includes(client.id));
  if (lostConfiguration) {
    return {
      shouldPrompt: true,
      reason: 'configuration-lost',
      unconfigured: unconfigured.map((client) => client.id),
    };
  }

  if (state.decision === 'snoozed') {
    if (state.snoozeUntil && now < state.snoozeUntil) {
      return { shouldPrompt: false, reason: 'snoozed', unconfigured: [] };
    }
    return {
      shouldPrompt: true,
      reason: 'snooze-expired',
      unconfigured: unconfigured.map((client) => client.id),
    };
  }
  if (state.decision === 'dismissed') {
    return { shouldPrompt: false, reason: 'dismissed', unconfigured: [] };
  }
  if (state.decision === 'configured') {
    return { shouldPrompt: false, reason: 'configured', unconfigured: [] };
  }
  return {
    shouldPrompt: true,
    reason: 'first-run',
    unconfigured: unconfigured.map((client) => client.id),
  };
}

/**
 * Apply a user decision and return the next persisted state.
 *
 * @param {'configure'|'snooze'|'dismiss'|'later'} action
 */
function applyDecision(rawState, action, context = {}) {
  const state = normalizeState(rawState);
  const { year = state.detectedYear, clients = [], now = Date.now(), configuredClients } = context;
  const installed = installedClients(clients).map((client) => client.id);
  const base = {
    ...state,
    detectedYear: year ?? null,
    knownClients: Array.from(new Set([...state.knownClients, ...installed])),
    updatedAt: now,
  };

  if (action === 'configure') {
    const merged = configuredClients ?? [
      ...state.configuredClients,
      ...installedClients(clients).filter((client) => client.configured).map((client) => client.id),
    ];
    return {
      ...base,
      decision: 'configured',
      promptedAt: now,
      snoozeUntil: null,
      dismissedAt: null,
      configuredClients: Array.from(new Set(merged)),
    };
  }
  if (action === 'snooze' || action === 'later') {
    return {
      ...base,
      decision: 'snoozed',
      promptedAt: now,
      snoozeUntil: now + SNOOZE_DAYS * DAY_MS,
      dismissedAt: null,
    };
  }
  if (action === 'dismiss') {
    return {
      ...base,
      decision: 'dismissed',
      promptedAt: now,
      dismissedAt: now,
      snoozeUntil: null,
    };
  }
  return base;
}

function describePrompt(state, context) {
  const evaluation = evaluatePrompt(state, context);
  const messages = {
    'first-run': '检测到 SolidWorks，是否为 Codex / Antigravity 配置 MCP 连接器？',
    'version-changed': '检测到新的 SolidWorks 版本，是否需要重新配置 MCP 连接器？',
    'new-client': '检测到新的可用客户端，是否为其配置 SolidWorks MCP 连接器？',
    'snooze-expired': '之前的配置提醒已到期，是否现在配置 SolidWorks MCP 连接器？',
    'configuration-lost': '已配置的 SolidWorks MCP 连接器似乎丢失，是否需要重新配置？',
  };
  return { ...evaluation, message: messages[evaluation.reason] || '是否配置 SolidWorks MCP 连接器？' };
}

module.exports = {
  SETTINGS_KEY,
  SNOOZE_DAYS,
  DAY_MS,
  normalizeState,
  evaluatePrompt,
  applyDecision,
  describePrompt,
};
