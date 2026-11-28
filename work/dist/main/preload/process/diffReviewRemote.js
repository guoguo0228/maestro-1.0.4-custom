"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createDiffReviewRemoteApi = createDiffReviewRemoteApi;
const electron_1 = require("electron");
/**
 * Remote Git Diff review verbs (`maestro-cli diff-review`), answered by the
 * renderer that holds the pending review comments.
 */
function createDiffReviewRemoteApi() {
    return {
        /**
         * Subscribe to a remote diff review verb. A round trip rather than a
         * fire-and-forget send: every verb answers the caller with the comment it
         * added or removed, the pending list, or what the agent was sent.
         */
        onRemoteDiffReviewCommand: (callback) => {
            const handler = (_, request, responseChannel) => callback(request, responseChannel);
            electron_1.ipcRenderer.on('remote:diffReviewCommand', handler);
            return () => electron_1.ipcRenderer.removeListener('remote:diffReviewCommand', handler);
        },
        sendRemoteDiffReviewCommandResponse: (responseChannel, result) => {
            electron_1.ipcRenderer.send(responseChannel, result);
        },
    };
}
