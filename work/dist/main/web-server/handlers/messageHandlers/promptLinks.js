"use strict";
/**
 * Prompt Links WebSocket message handler: `maestro-cli prompt-link`.
 *
 * Handles `prompt_link_command` (create / list / revoke). Every action calls
 * the same service the desktop's `promptLinks:*` IPC channels call, so the CLI
 * and the Prompt Links window cannot drift.
 *
 * CLI sockets only. The same server answers LAN and tunnel browsers, and none
 * of them may mint a link that outlives their connection, or read the stored
 * prompts. The IPC side is closed to them by `BRIDGE_DENIED_CHANNELS`.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.handlePromptLinkCommand = handlePromptLinkCommand;
const logger_1 = require("../../../utils/logger");
const prompt_links_1 = require("../../../prompt-links");
const promptLinks_1 = require("../../../../shared/promptLinks");
const shared_1 = require("./shared");
async function handlePromptLinkCommand(ctx, client, message) {
    const sendResult = (payload) => {
        ctx.send(client, {
            type: 'prompt_link_command_result',
            ...payload,
            requestId: message.requestId,
        });
    };
    if (!client.cli) {
        logger_1.logger.warn(`Refused prompt_link_command from non-CLI client ${client.id}`, shared_1.LOG_CONTEXT);
        sendResult({
            success: false,
            error: 'Prompt links cannot be managed over the web interface',
        });
        return;
    }
    const parsed = (0, promptLinks_1.parsePromptLinkCommandRequest)(message);
    if (!parsed.ok) {
        sendResult({ success: false, error: parsed.error });
        return;
    }
    const request = parsed.request;
    logger_1.logger.info(`[Web] Received prompt_link_command: action=${request.action}`, shared_1.LOG_CONTEXT);
    try {
        switch (request.action) {
            case 'list':
                sendResult({ success: true, links: (0, prompt_links_1.listPromptLinks)() });
                return;
            case 'revoke':
                sendResult({ success: true, link: await (0, prompt_links_1.revokePromptLink)(request.id) });
                return;
            case 'create': {
                const created = await (0, prompt_links_1.createPromptLink)(request.input);
                sendResult({ success: true, link: created.link, url: created.url });
                return;
            }
        }
    }
    catch (error) {
        sendResult({ success: false, error: error instanceof Error ? error.message : String(error) });
    }
}
