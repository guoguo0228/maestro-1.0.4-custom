"use strict";
/**
 * Shared type definitions for the web server module.
 * All web server components should import types from this file to avoid duplication.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.normalizeRenameTabResult = normalizeRenameTabResult;
function normalizeRenameTabResult(result) {
    if (typeof result === 'boolean')
        return { success: result };
    if (result && typeof result === 'object' && 'success' in result) {
        const candidate = result;
        return {
            success: candidate.success === true,
            ...(typeof candidate.error === 'string' ? { error: candidate.error } : {}),
            ...(candidate.unconfirmed === true ? { unconfirmed: true } : {}),
        };
    }
    return { success: false, error: 'Invalid rename tab response' };
}
