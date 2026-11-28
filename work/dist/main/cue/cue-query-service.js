"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCueQueryService = createCueQueryService;
const cue_types_1 = require("./cue-types");
const cue_session_state_1 = require("./cue-session-state");
function createCueQueryService(deps) {
    return {
        getStatus() {
            const result = [];
            const allSessions = deps.getAllSessions();
            const reportedSessionIds = new Set();
            for (const [sessionId, state] of deps.getSessionStates()) {
                const session = allSessions.find((candidate) => candidate.id === sessionId);
                if (!session)
                    continue;
                reportedSessionIds.add(sessionId);
                result.push((0, cue_session_state_1.toSessionStatus)({
                    sessionId,
                    sessionName: session.name,
                    toolType: session.toolType,
                    projectRoot: session.projectRoot,
                    enabled: true,
                    subscriptionCount: (0, cue_session_state_1.countActiveSubscriptions)(state.config.subscriptions, sessionId, session.name),
                    activeRuns: deps.getActiveRunCount(sessionId),
                    state,
                }));
            }
            for (const session of allSessions) {
                if (reportedSessionIds.has(session.id))
                    continue;
                const config = deps.loadConfigForProjectRoot(session.projectRoot);
                if (!config)
                    continue;
                result.push((0, cue_session_state_1.toSessionStatus)({
                    sessionId: session.id,
                    sessionName: session.name,
                    toolType: session.toolType,
                    projectRoot: session.projectRoot,
                    enabled: false,
                    subscriptionCount: (0, cue_session_state_1.countActiveSubscriptions)(config.subscriptions, session.id, session.name),
                    activeRuns: 0,
                }));
            }
            return result;
        },
        getGraphData() {
            const result = [];
            const allSessions = deps.getAllSessions();
            const reportedSessionIds = new Set();
            for (const [sessionId, state] of deps.getSessionStates()) {
                const session = allSessions.find((candidate) => candidate.id === sessionId);
                if (!session)
                    continue;
                reportedSessionIds.add(sessionId);
                result.push({
                    sessionId,
                    sessionName: session.name,
                    toolType: session.toolType,
                    // Report every subscription the session participates in: unbound
                    // (legacy / shared), owned (agent_id match), or fan-out target
                    // (session name / id appears in the owner's fan_out list). Fan-out
                    // targets must appear here so the dashboard can surface each
                    // participating agent with Status=Active and a Run Now button -
                    // otherwise a 1-trigger → N-agents pipeline shows only the owner.
                    subscriptions: state.config.subscriptions.filter((sub) => (0, cue_session_state_1.isSubscriptionParticipant)(sub, sessionId, session.name)),
                });
            }
            for (const session of allSessions) {
                if (reportedSessionIds.has(session.id))
                    continue;
                const config = deps.loadConfigForProjectRoot(session.projectRoot);
                if (!config)
                    continue;
                result.push({
                    sessionId: session.id,
                    sessionName: session.name,
                    toolType: session.toolType,
                    subscriptions: config.subscriptions.filter((sub) => (0, cue_session_state_1.isSubscriptionParticipant)(sub, session.id, session.name)),
                });
            }
            return result;
        },
        getSettings() {
            for (const [, state] of deps.getSessionStates()) {
                // `owner_agent_id` is per-root: it names an agent that must live at
                // THAT cue.yaml's projectRoot. Never surface it as a "global"
                // setting - otherwise the Settings modal reads the first session's
                // owner and `saveSettings()` writes it into EVERY cue.yaml, flagging
                // unrelated single-agent projects with a bogus "owner_agent_id does
                // not match any agent" ownership warning.
                const { owner_agent_id: _perRootOwner, ...global } = state.config.settings;
                return { ...global };
            }
            return { ...cue_types_1.DEFAULT_CUE_SETTINGS };
        },
    };
}
