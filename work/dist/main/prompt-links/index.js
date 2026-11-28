"use strict";
/**
 * Prompt Links service: the one implementation every surface calls.
 *
 *   - The Prompt Links window and the Encore tile reach it through the
 *     `promptLinks:*` IPC channels (desktop only; refused over the bridge).
 *   - `maestro-cli prompt-link` reaches it through the CLI-only
 *     `prompt_link_command` WebSocket message.
 *   - A clicked `maestro://run/<token>` reaches `firePromptLink` from the
 *     deep-link handler.
 *
 * Creating and firing both require the Encore Feature. Listing and revoking do
 * not: removing a link must stay possible after the feature is switched off.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROMPT_LINK_READY_TIMEOUT_MS = void 0;
exports.isPromptLinksEnabled = isPromptLinksEnabled;
exports.markPromptLinksRendererReady = markPromptLinksRendererReady;
exports.resetPromptLinksRendererReadyForTests = resetPromptLinksRendererReadyForTests;
exports.createPromptLink = createPromptLink;
exports.listPromptLinks = listPromptLinks;
exports.revokePromptLink = revokePromptLink;
exports.firePromptLink = firePromptLink;
const logger_1 = require("../utils/logger");
const safe_send_1 = require("../utils/safe-send");
const new_ai_tab_request_1 = require("../utils/new-ai-tab-request");
const getters_1 = require("../stores/getters");
const encoreFeatureDefaults_1 = require("../../shared/encoreFeatureDefaults");
const promptLinks_1 = require("../../shared/promptLinks");
const prompt_link_store_1 = require("./prompt-link-store");
const LOG_CONTEXT = 'PromptLinks';
/**
 * How long a link clicked while Maestro was closed waits for the renderer to
 * restore its agents before giving up. A cold start on a slow machine can take
 * a while; past this, the link is released untouched and the user is told.
 */
exports.PROMPT_LINK_READY_TIMEOUT_MS = 90000;
function isPromptLinksEnabled() {
    try {
        return (0, encoreFeatureDefaults_1.resolveEncoreFeatures)((0, getters_1.getSettingsStore)().get('encoreFeatures')).promptLinks === true;
    }
    catch {
        // Stores not initialized (tests, very early boot): treat as off.
        return false;
    }
}
function findAgent(agentId) {
    try {
        const sessions = (0, getters_1.getSessionsStore)().get('sessions', []);
        const match = sessions.find((s) => s.id === agentId);
        return match ? { id: match.id, name: match.name } : null;
    }
    catch {
        return null;
    }
}
// ============================================================================
// Renderer readiness
// ============================================================================
// A link clicked while Maestro was closed arrives before the window exists, and
// the renderer cannot open a tab on an agent it has not restored yet. The
// renderer signals once its agents are loaded; firing waits for that.
let rendererReady = false;
let resolveRendererReady = null;
let rendererReadyPromise = new Promise((resolve) => {
    resolveRendererReady = resolve;
});
function markPromptLinksRendererReady() {
    if (rendererReady)
        return;
    rendererReady = true;
    resolveRendererReady?.();
}
function waitForRendererReady(timeoutMs) {
    if (rendererReady)
        return Promise.resolve(true);
    return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), timeoutMs);
        void rendererReadyPromise.then(() => {
            clearTimeout(timer);
            resolve(true);
        });
    });
}
/** Test seam. */
function resetPromptLinksRendererReadyForTests() {
    rendererReady = false;
    rendererReadyPromise = new Promise((resolve) => {
        resolveRendererReady = resolve;
    });
}
// ============================================================================
// Create / list / revoke
// ============================================================================
async function createPromptLink(input) {
    if (!isPromptLinksEnabled())
        throw new Error((0, promptLinks_1.describePromptLinkRefusal)('disabled'));
    if (!findAgent(input.agentId))
        throw new Error(`Agent not found: ${input.agentId}`);
    const created = await (0, prompt_link_store_1.getPromptLinkStore)().create(input);
    logger_1.logger.info('Created prompt link', LOG_CONTEXT, {
        id: created.link.id,
        agentId: created.link.agentId,
        maxUses: created.link.maxUses,
        expiresAt: created.link.expiresAt,
    });
    return created;
}
function listPromptLinks() {
    return (0, prompt_link_store_1.getPromptLinkStore)().list();
}
async function revokePromptLink(idOrPrefix) {
    const link = await (0, prompt_link_store_1.getPromptLinkStore)().revoke(idOrPrefix);
    logger_1.logger.info('Revoked prompt link', LOG_CONTEXT, { id: link.id });
    return link;
}
function toast(getMainWindow, params) {
    try {
        (0, safe_send_1.createSafeSend)(getMainWindow)('remote:notifyToast', {
            title: params.title,
            message: params.message,
            color: params.color,
            // A refusal is a security event the user should see, not a passing ping.
            dismissible: params.color === 'red',
            ...(params.sessionId ? { sessionId: params.sessionId } : {}),
            ...(params.clickAction ? { clickAction: params.clickAction } : {}),
        });
    }
    catch (err) {
        logger_1.logger.warn('Failed to send prompt link toast', LOG_CONTEXT, err);
    }
}
function refuse(getMainWindow, reason, error) {
    logger_1.logger.warn(`Prompt link refused: ${reason}`, LOG_CONTEXT);
    toast(getMainWindow, {
        title: 'Prompt link did not run',
        message: error,
        color: reason === 'disabled' || reason === 'not-ready' ? 'yellow' : 'red',
    });
    return { ok: false, reason, error };
}
function bringToFront(win) {
    if (!win)
        return;
    if (win.isMinimized())
        win.restore();
    win.show();
    win.focus();
}
/**
 * Run the prompt a link names, once. Every outcome raises a toast: in
 * background mode it is the only sign the link did anything.
 */
async function firePromptLink(token, getMainWindow, options = {}) {
    if (!isPromptLinksEnabled()) {
        return refuse(getMainWindow, 'disabled', (0, promptLinks_1.describePromptLinkRefusal)('disabled'));
    }
    const reservation = (0, prompt_link_store_1.getPromptLinkStore)().reserve(token);
    if (!reservation.ok) {
        return refuse(getMainWindow, reservation.reason, (0, promptLinks_1.describePromptLinkRefusal)(reservation.reason));
    }
    const { link } = reservation;
    const agent = findAgent(link.agentId);
    if (!agent) {
        reservation.release();
        return refuse(getMainWindow, 'agent-missing', (0, promptLinks_1.describePromptLinkRefusal)('agent-missing'));
    }
    const ready = await waitForRendererReady(options.readyTimeoutMs ?? exports.PROMPT_LINK_READY_TIMEOUT_MS);
    if (!ready) {
        reservation.release();
        return refuse(getMainWindow, 'not-ready', (0, promptLinks_1.describePromptLinkRefusal)('not-ready'));
    }
    const foreground = link.open === 'foreground';
    if (foreground)
        bringToFront(getMainWindow());
    const result = await (0, new_ai_tab_request_1.requestNewAITabWithPrompt)(getMainWindow, link.agentId, link.prompt, !foreground);
    const name = link.label ? `"${link.label}"` : 'A prompt link';
    if (result.success) {
        reservation.commit();
        logger_1.logger.info('Prompt link ran', LOG_CONTEXT, { id: link.id, tabId: result.tabId });
        toast(getMainWindow, {
            title: 'Prompt link ran',
            message: `${name} opened a new tab in ${agent.name}.`,
            color: 'green',
            sessionId: agent.id,
            clickAction: {
                kind: 'jump-session',
                sessionId: agent.id,
                ...(result.tabId ? { tabId: result.tabId } : {}),
            },
        });
        return { ok: true, link, ...(result.tabId ? { tabId: result.tabId } : {}) };
    }
    if (result.error === new_ai_tab_request_1.NEW_AI_TAB_TIMEOUT_ERROR) {
        // The renderer may have run it and only the answer was lost. Count the use:
        // running a one-shot prompt twice is the worse mistake.
        reservation.commit();
        toast(getMainWindow, {
            title: 'Prompt link may have run',
            message: `${name} was sent to ${agent.name}, but Maestro did not confirm it. Check the agent before using the link again.`,
            color: 'yellow',
            sessionId: agent.id,
            clickAction: { kind: 'jump-session', sessionId: agent.id },
        });
        return { ok: true, link, uncertain: true };
    }
    // A definite refusal (no window, agent gone in the renderer, tab not
    // created): nothing ran, so the use is kept.
    reservation.release();
    return refuse(getMainWindow, 'delivery-failed', result.error === new_ai_tab_request_1.NEW_AI_TAB_NO_WINDOW_ERROR
        ? `${new_ai_tab_request_1.NEW_AI_TAB_NO_WINDOW_ERROR}. The link was not used.`
        : `${result.error ?? 'Maestro could not open the tab'}. The link was not used.`);
}
