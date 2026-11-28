"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.handlerOpts = exports.LOG_CONTEXT = void 0;
exports.readOnlyGitReply = readOnlyGitReply;
const remote_git_1 = require("../../../utils/remote-git");
exports.LOG_CONTEXT = '[Git]';
/** Helper to create handler options with Git context */
const handlerOpts = (operation, logSuccess = false) => ({
    context: exports.LOG_CONTEXT,
    operation,
    logSuccess,
});
exports.handlerOpts = handlerOpts;
/**
 * Reply shape for the polled read-only channels (status, numstat, branch).
 * `timedOut` is present only when git did not answer, so the renderer can keep
 * its last good value instead of reading the empty stdout as "no changes" or
 * "no branch".
 */
function readOnlyGitReply(result, options = {}) {
    const reply = {
        stdout: options.trim ? result.stdout.trim() : result.stdout,
        stderr: result.stderr,
    };
    return (0, remote_git_1.isGitTimeout)(result) ? { ...reply, timedOut: true } : reply;
}
