"use strict";
/**
 * Host -> plugin event bus contract (pure, bundle-safe).
 *
 * A plugin holding `events:subscribe` receives a FIXED catalog of host events.
 * Payloads are deliberately METADATA ONLY - never raw transcript content or
 * agent output - because redaction is not a security boundary for free-form text
 * (a plugin with any egress would otherwise exfiltrate secrets). The main-process
 * event bus re-authorizes every delivery against live grants (instant revoke).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PLUGIN_EVENT_TOPICS = void 0;
exports.isPluginEventTopic = isPluginEventTopic;
/** The fixed catalog of topics a plugin may subscribe to. */
exports.PLUGIN_EVENT_TOPICS = [
    'session.created',
    'session.updated',
    'session.removed',
    'agent.awaiting', // an agent is blocked waiting on input (no prompt text)
    'agent.statusChanged',
    'cue.fired', // a Maestro Cue trigger fired (type only)
    'agent.exited', // an agent process exited (sessionId + exit code, no output)
    'agent.error', // an agent surfaced an error (type + recoverable, no message body)
    'usage.updated', // token/cost usage update for a session (counts only)
    'run.completed', // a batch query/auto-run completed (timing + source, no output)
    'cue.runStarted', // a Cue automation run started (ids only)
    'cue.runFinished', // a Cue automation run reached a terminal state (status only)
    'history.entryAdded', // a history entry was added (ids/classification only)
    'agent.completed', // an agent reached a terminal state (metadata only, no output)
    'tool.executed', // a tool call started or finished (name + timing only, no arguments or results)
    'session.activated', // the focused agent changed (ids only, no titles or content)
];
function isPluginEventTopic(value) {
    return typeof value === 'string' && exports.PLUGIN_EVENT_TOPICS.includes(value);
}
