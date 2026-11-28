"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseDataUrl = parseDataUrl;
exports.saveImageToTempFile = saveImageToTempFile;
exports.buildImagePromptPrefix = buildImagePromptPrefix;
exports.cleanupTempFiles = cleanupTempFiles;
const fs = __importStar(require("fs"));
const fsPromises = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
const logger_1 = require("../../utils/logger");
const sentry_1 = require("../../utils/sentry");
const session_image_store_1 = require("../../storage/session-image-store");
const dataUrl_1 = require("../../../shared/dataUrl");
/**
 * Resolve an image value to base64 + media type.
 *
 * Accepts BOTH inline `data:image/...;base64,...` data URLs (freshly pasted,
 * not yet persisted) AND `maestro-image://store/<sha>.<ext>` references (images
 * relocated to the content-addressed store on persistence - see
 * src/main/storage/session-image-store.ts). Because every send-to-agent path
 * (normal send, replay of an old message, SSH, stream-json) funnels through
 * this function, making it ref-aware transparently lets agents receive images
 * regardless of whether they're still inline or already on disk.
 */
function parseDataUrl(value) {
    // Inline data URL (freshly pasted): return the original base64 substring
    // verbatim - no decode/re-encode - so this path stays byte-identical to the
    // historical behavior (re-encoding would canonicalize padding/whitespace).
    // Header-only parse: a `(.+)$` capture overflowed V8's regexp backtrack
    // stack on multi-megabyte screenshots (see src/shared/dataUrl.ts).
    const inline = (0, dataUrl_1.parseBase64DataUrl)(value);
    if (inline && inline.mediaType.startsWith('image/'))
        return inline;
    // maestro-image ref (persisted image relocated to the content-addressed
    // store): read the bytes off disk and encode them for the agent hand-off.
    const resolved = (0, session_image_store_1.resolveToBytesSync)(value);
    if (!resolved)
        return null;
    return { mediaType: resolved.mediaType, base64: resolved.buffer.toString('base64') };
}
/**
 * Save a base64 data URL image to a temp file.
 * Returns the full path to the temp file, or null on failure.
 */
function saveImageToTempFile(dataUrl, index) {
    const parsed = parseDataUrl(dataUrl);
    if (!parsed) {
        logger_1.logger.warn('[ProcessManager] Failed to parse data URL for temp file', 'ProcessManager');
        return null;
    }
    const ext = parsed.mediaType.split('/')[1] || 'png';
    const filename = `maestro-image-${Date.now()}-${index}.${ext}`;
    const tempPath = path.join(os.tmpdir(), filename);
    try {
        const buffer = Buffer.from(parsed.base64, 'base64');
        fs.writeFileSync(tempPath, buffer);
        logger_1.logger.debug('[ProcessManager] Saved image to temp file', 'ProcessManager', {
            tempPath,
            size: buffer.length,
        });
        return tempPath;
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.error('[ProcessManager] Failed to save image to temp file', 'ProcessManager', {
            error: String(error),
        });
        return null;
    }
}
/**
 * Build a text prefix for embedding image file paths in the prompt.
 * Used when an agent's resume mode doesn't support -i flag (e.g., codex exec resume).
 * The prefix is prepended to the user's prompt so the agent knows where to find images on disk.
 */
function buildImagePromptPrefix(tempPaths) {
    if (tempPaths.length === 0)
        return '';
    return `[Attached images: ${tempPaths.join(', ')}]\n\n`;
}
/**
 * Clean up temp image files asynchronously.
 * Fire-and-forget to avoid blocking the main thread.
 */
function cleanupTempFiles(files) {
    for (const file of files) {
        fsPromises
            .unlink(file)
            .then(() => {
            logger_1.logger.debug('[ProcessManager] Cleaned up temp file', 'ProcessManager', { file });
        })
            .catch((error) => {
            if (error.code !== 'ENOENT') {
                logger_1.logger.warn('[ProcessManager] Failed to clean up temp file', 'ProcessManager', {
                    file,
                    error: String(error),
                });
            }
        });
    }
}
