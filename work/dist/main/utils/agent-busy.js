"use strict";
/**
 * @file agent-busy.ts
 * @description Answers "is this agent doing work right now?" from the main process.
 *
 * The persisted session record is NOT a usable source for this: `useDebouncedPersistence`
 * forces every session and tab back to `state: 'idle'` before writing, so a stuck busy
 * state can't survive a restart. Liveness therefore has to come from what is actually
 * running: a managed process keyed by the desktop's compound AI id (`{agentId}-ai-{tabId}`),
 * plus the CLI activity registry for playbook runs the CLI drives on that agent.
 *
 * Two levels are exported because two questions get asked:
 * - `isAiTabProcessActive()` - is THIS tab running a turn? (per-tab state display)
 * - `isAgentBusy()`          - is ANY tab of this agent running a turn? (may I engage it?)
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.isAiTabProcessActive = isAiTabProcessActive;
exports.isAgentBusy = isAgentBusy;
const cli_activity_1 = require("../../shared/cli-activity");
/**
 * True when a live agent process is attached to a specific AI tab.
 *
 * The active tab also answers to the legacy bare `{agentId}-ai` id, which older
 * spawn paths still use, so it is checked for that tab only.
 */
function isAiTabProcessActive(processManager, agentId, tabId, isActiveTab) {
    if (!processManager)
        return false;
    return Boolean(processManager.get(`${agentId}-ai-${tabId}`) ||
        (isActiveTab && processManager.get(`${agentId}-ai`)));
}
/**
 * True when any AI tab of this agent is running a turn, or the CLI is running a
 * playbook against it.
 *
 * Used to decide whether it is safe to hand the agent more work from somewhere
 * else (Group Chat delegation, for instance) - two processes in one working
 * directory conflict over the same files.
 */
function isAgentBusy(session, processManager) {
    if ((0, cli_activity_1.isSessionBusyWithCli)(session.id))
        return true;
    if (!processManager)
        return false;
    const aiTabs = session.aiTabs ?? [];
    for (const tab of aiTabs) {
        if (!tab || typeof tab.id !== 'string')
            continue;
        if (isAiTabProcessActive(processManager, session.id, tab.id, tab.id === session.activeTabId)) {
            return true;
        }
    }
    return false;
}
