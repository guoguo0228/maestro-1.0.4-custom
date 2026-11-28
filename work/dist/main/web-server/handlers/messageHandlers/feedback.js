"use strict";
/**
 * Feedback and support-package WebSocket message handlers.
 *
 * Handles: support_package_create, feedback_check_auth,
 * feedback_gh_login_command, feedback_search, feedback_submit,
 * feedback_subscribe, feedback_accounts, feedback_diagnose. These are the CLI's route to the same
 * service functions the Send Feedback modal and Create Debug Package use, so
 * the CLI files the byte-identical issue and zip.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleSupportPackageCreate = handleSupportPackageCreate;
exports.handleFeedbackCheckAuth = handleFeedbackCheckAuth;
exports.handleFeedbackGhLoginCommand = handleFeedbackGhLoginCommand;
exports.handleFeedbackSearch = handleFeedbackSearch;
exports.handleFeedbackSubmit = handleFeedbackSubmit;
exports.handleFeedbackSubscribe = handleFeedbackSubscribe;
exports.handleFeedbackAccounts = handleFeedbackAccounts;
exports.handleFeedbackDiagnose = handleFeedbackDiagnose;
const path_1 = __importDefault(require("path"));
const debug_package_1 = require("../../../debug-package");
const feedback_1 = require("../../../feedback");
const accounts_1 = require("../../../feedback/accounts");
const live_state_1 = require("../../../feedback/live-state");
const feedback_2 = require("../../../../shared/feedback");
/**
 * Handle support_package_create - write a support (debug) package zip into
 * `outputDir`. The desktop's Create Debug Package raises a save dialog; the
 * CLI names the directory instead so it works unattended.
 *
 * Auto Run live state lives only in the renderer's batch store, so a package
 * built here reports that section as unavailable rather than claiming no
 * runs were active.
 */
async function handleSupportPackageCreate(ctx, client, message) {
    const sendResult = (success, extra) => {
        ctx.send(client, {
            type: 'support_package_create_result',
            success,
            ...extra,
            requestId: message.requestId,
        });
    };
    const outputDir = typeof message.outputDir === 'string' ? message.outputDir : '';
    if (!outputDir || !path_1.default.isAbsolute(outputDir)) {
        sendResult(false, {
            error: `outputDir must be an absolute path, got: ${outputDir || '(none)'}`,
        });
        return;
    }
    const deps = ctx.callbacks.getDebugPackageDeps?.() ?? null;
    if (!deps) {
        sendResult(false, { error: 'Support packages are not configured in this build' });
        return;
    }
    // Only the section toggles cross the wire. Anything else on the message is
    // ignored rather than spread into the generator's options.
    const raw = (message.options ?? {});
    const options = {};
    for (const key of [
        'includeLogs',
        'includeErrors',
        'includeSessions',
        'includeGroupChats',
        'includeBatchState',
    ]) {
        if (typeof raw[key] === 'boolean')
            options[key] = raw[key];
    }
    try {
        const result = await (0, debug_package_1.generateDebugPackage)(outputDir, deps, options);
        if (!result.success) {
            sendResult(false, { error: result.error || 'Failed to generate support package' });
            return;
        }
        sendResult(true, {
            path: result.path,
            filesIncluded: result.filesIncluded,
            totalSizeBytes: result.totalSizeBytes,
        });
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        sendResult(false, { error: `Failed to generate support package: ${errMsg}` });
    }
}
/**
 * Run one feedback-service call and answer with `<type>_result`. The service
 * functions already return `{ success, error }` shapes for expected failures;
 * a throw here is a `gh` or filesystem fault and is reported the same way.
 */
async function answerFeedback(ctx, client, message, run) {
    const type = `${message.type}_result`;
    try {
        const result = await run();
        ctx.send(client, {
            success: true,
            ...result,
            type,
            requestId: message.requestId,
        });
    }
    catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        ctx.send(client, { type, success: false, error: errMsg, requestId: message.requestId });
    }
}
/** Handle feedback_check_auth - is `gh` installed and logged in. */
function handleFeedbackCheckAuth(ctx, client, message) {
    return answerFeedback(ctx, client, message, async () => ({
        ...(await (0, feedback_1.checkFeedbackGhAuth)({ fresh: message.fresh === true })),
    }));
}
/** Handle feedback_gh_login_command - the gh login command, with the gh binary feedback uses. */
function handleFeedbackGhLoginCommand(ctx, client, message) {
    return answerFeedback(ctx, client, message, async () => ({
        ...(await (0, feedback_1.getFeedbackGhLoginCommand)()),
    }));
}
/** Handle feedback_search - possible duplicate issues for a query. */
function handleFeedbackSearch(ctx, client, message) {
    const query = typeof message.query === 'string' ? message.query : '';
    return answerFeedback(ctx, client, message, async () => ({
        ...(await (0, feedback_1.searchFeedbackIssues)({ query })),
    }));
}
/**
 * Handle feedback_submit - file a GitHub issue exactly as the Feedback
 * modal's Submit does, including the optional support package.
 */
function handleFeedbackSubmit(ctx, client, message) {
    const payload = (message.payload ?? {});
    return answerFeedback(ctx, client, message, async () => {
        if (Array.isArray(payload.attachments) &&
            payload.attachments.length > feedback_2.MAX_FEEDBACK_ATTACHMENTS) {
            return {
                success: false,
                error: `At most ${feedback_2.MAX_FEEDBACK_ATTACHMENTS} screenshots can be attached.`,
            };
        }
        const deps = payload.includeDebugPackage
            ? (ctx.callbacks.getDebugPackageDeps?.() ?? undefined)
            : undefined;
        if (payload.includeDebugPackage && !deps) {
            return { success: false, error: 'Support packages are not configured in this build' };
        }
        return { ...(await (0, feedback_1.submitFeedbackConversation)(payload, deps)) };
    });
}
/** Handle feedback_subscribe - +1 an existing issue, optionally commenting. */
function handleFeedbackSubscribe(ctx, client, message) {
    const issueNumber = typeof message.issueNumber === 'number' ? message.issueNumber : NaN;
    const comment = typeof message.comment === 'string' ? message.comment : undefined;
    return answerFeedback(ctx, client, message, async () => ({
        ...(await (0, feedback_1.subscribeFeedbackIssue)({ issueNumber, comment })),
    }));
}
/**
 * Handle feedback_accounts - the accounts the Feedback chat can run as, in the
 * order it tries them. `use` (a profile key, or null to forget) records the
 * account the next conversation tries first, as a pick in the chat does.
 */
function handleFeedbackAccounts(ctx, client, message) {
    return answerFeedback(ctx, client, message, async () => {
        const getAgentDetector = () => ctx.callbacks.getDebugPackageDeps?.()?.getAgentDetector() ?? null;
        if (message.use === null) {
            (0, accounts_1.rememberFeedbackAccount)(null);
        }
        else if (typeof message.use === 'string') {
            const { accounts } = await (0, accounts_1.listFeedbackAccounts)(getAgentDetector);
            if (!accounts.some((account) => account.key === message.use)) {
                throw new Error(`No feedback account with key "${message.use}". Run "maestro-cli feedback accounts" to list them.`);
            }
            (0, accounts_1.rememberFeedbackAccount)(message.use);
        }
        return { ...(await (0, accounts_1.listFeedbackAccounts)(getAgentDetector)) };
    });
}
/**
 * Handle feedback_diagnose - the live app state the Feedback chat opens with
 * (notable agents, Auto Run, limit and auto-resume pauses, retries, recent
 * warnings and errors), read now. Read-only.
 */
function handleFeedbackDiagnose(ctx, client, message) {
    return answerFeedback(ctx, client, message, async () => ({
        diagnosis: await (0, live_state_1.captureFeedbackLiveDiagnosis)(),
    }));
}
