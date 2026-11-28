"use strict";
/**
 * Wire the AgentRunCaptureService to the ProcessManager lifecycle (F1).
 *
 * Symmetric with setupExitListener: `spawn` creates the run, `exit` settles it.
 * Both handlers are guarded inside the service, so a capture failure never
 * disturbs spawning or the Cue/exit path. Terminal and group-chat sessions are
 * filtered inside the service (ISC-1.7).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.setupAgentRunCapture = setupAgentRunCapture;
const agent_run_store_1 = require("../../cli/services/agent-run-store");
const logger_1 = require("../utils/logger");
const capture_service_1 = require("./capture-service");
const broadcast_1 = require("./broadcast");
const agent_run_1 = require("../../shared/agent-run");
const producers_1 = require("./producers");
const LOG_CONTEXT = '[AgentRunCapture]';
function setupAgentRunCapture(processManager, options = {}) {
    const service = new capture_service_1.AgentRunCaptureService({
        getAgentRun: agent_run_store_1.getAgentRun,
        upsertAgentRun: (run) => {
            const saved = (0, agent_run_store_1.upsertAgentRun)(run);
            (0, broadcast_1.broadcastRunUpdated)(saved);
            return saved;
        },
        appendAgentRunEvent: (event) => {
            const saved = (0, agent_run_store_1.appendAgentRunEvent)(event);
            (0, broadcast_1.broadcastEventAppended)(saved);
            return saved;
        },
        findActiveRunBySession: agent_run_store_1.findActiveRunBySession,
        enrich: options.enrich ?? (0, producers_1.buildEnrichHook)({}),
        preparePrompt: options.preparePrompt ?? agent_run_1.redactPrompt,
        log: (level, message, error) => {
            logger_1.logger[level](`${message}`, LOG_CONTEXT, error ? { error: String(error) } : undefined);
        },
    });
    processManager.on('spawn', (config) => {
        service.captureSpawn({
            sessionId: config.sessionId,
            toolType: config.toolType,
            cwd: config.cwd,
            tabId: config.tabId,
            prompt: config.prompt,
            worktreePath: config.projectPath,
        });
    });
    processManager.on('exit', (sessionId, code) => {
        void service.captureExit({ sessionId, exitCode: code });
    });
    logger_1.logger.info('AgentRun capture wired to ProcessManager', LOG_CONTEXT);
    return service;
}
