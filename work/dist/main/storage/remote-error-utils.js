"use strict";
/**
 * Shared helpers for classifying remote-fs (SSH) failures.
 *
 * Used by session storages that read agent transcripts over SSH so expected
 * not-found / permission misses stay quiet while unexpected failures can be
 * reported to Sentry.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.isExpectedRemoteError = isExpectedRemoteError;
/** True when a remote-fs error is a benign not-found/permission miss vs unexpected SSH failure. */
function isExpectedRemoteError(error) {
    if (!error)
        return false;
    const lower = error.toLowerCase();
    return (lower.includes('not found') ||
        lower.includes('not accessible') ||
        lower.includes('no such file') ||
        lower.includes('permission denied') ||
        lower.includes('does not exist'));
}
