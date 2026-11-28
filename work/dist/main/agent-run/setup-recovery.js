"use strict";
/**
 * Wire startup crash recovery for the agent-run ledger (F1 / ISC-1.10).
 *
 * Mirrors setup-capture-listener.ts: the pure recovery pass
 * (recoverNonTerminalRuns) gets the concrete store + ProcessManager injected
 * here, so recover-runs.ts stays free of fs/electron imports. Called once at
 * startup, after the store is readable and BEFORE any new agent spawns, so
 * every run left non-terminal by a crash reconciles against a process table
 * that only contains genuinely live sessions.
 *
 * Error-tolerant by contract: a store read/write failure is logged and
 * swallowed - recovery must never break app startup.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.setupAgentRunRecovery = setupAgentRunRecovery;
const agent_run_store_1 = require("../../cli/services/agent-run-store");
const logger_1 = require("../utils/logger");
const recover_runs_1 = require("./recover-runs");
const broadcast_1 = require("./broadcast");
const LOG_CONTEXT = '[AgentRunRecovery]';
/**
 * Run the recovery pass once. Returns the number of runs reconciled (0 on an
 * empty store or when every non-terminal run still has a live process; -1 when
 * the pass itself failed and was swallowed).
 */
function setupAgentRunRecovery(processManager) {
    try {
        return (0, recover_runs_1.recoverNonTerminalRuns)({
            listRuns: agent_run_store_1.readAgentRuns,
            upsertRun: (run) => {
                const saved = (0, agent_run_store_1.upsertAgentRun)(run);
                (0, broadcast_1.broadcastRunUpdated)(saved);
                return saved;
            },
            appendEvent: (event) => {
                (0, broadcast_1.broadcastEventAppended)((0, agent_run_store_1.appendAgentRunEvent)(event));
            },
            isSessionLive: (sessionId) => sessionId !== undefined && processManager.get(sessionId) !== undefined,
            log: (message, count) => {
                logger_1.logger.info(`${message}: ${count}`, LOG_CONTEXT);
            },
        });
    }
    catch (error) {
        logger_1.logger.warn(`Startup run recovery failed: ${String(error)}`, LOG_CONTEXT);
        return -1;
    }
}
