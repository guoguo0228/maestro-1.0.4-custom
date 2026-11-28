"use strict";
/**
 * Session Image Store
 *
 * Content-addressed storage for images pasted into AI conversations.
 *
 * Historically, pasted screenshots were persisted inline as full
 * `data:image/png;base64,...` data URLs inside `maestro-sessions.json`
 * (under `session.aiTabs[].logs[].images`). A single Retina screenshot is
 * several megabytes; a field trace found 264MB of base64 image data in one
 * user's sessions file (98% of a 272MB file). electron-store serializes and
 * writeFileSync's that ENTIRE blob synchronously on the main thread on every
 * persistence flush, and ships it over IPC on load - which froze keyboard
 * input and scrolling for 1-1.5s at a time.
 *
 * This store relocates the bytes out of the JSON blob and into
 * content-addressed files on disk (`<syncPath>/session-images/<sha256>.<ext>`),
 * leaving a lightweight `maestro-image://store/<sha256>.<ext>` reference in the
 * log entry. The reference is directly loadable by `<img src>` via the
 * `maestro-image` protocol registered in `src/main/index.ts`, so render-only
 * consumers need no changes. Content addressing dedupes identical pastes
 * automatically (the same image referenced from two tabs stores once).
 *
 * No data is lost: the image bytes live on disk and resolve back to a data URL
 * on demand (web clients, export, clipboard, send-to-agent) via the resolve
 * helpers below.
 */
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
exports.IMAGE_REF_PREFIX = void 0;
exports.extFromMediaType = extFromMediaType;
exports.configureImageStore = configureImageStore;
exports.getImageDir = getImageDir;
exports.isImageRef = isImageRef;
exports.isInlineImageDataUrl = isInlineImageDataUrl;
exports.resolveToFilePath = resolveToFilePath;
exports.parseThumbnailRequest = parseThumbnailRequest;
exports.storeInlineImage = storeInlineImage;
exports.resolveToDataUrl = resolveToDataUrl;
exports.resolveToBytesSync = resolveToBytesSync;
exports.resolveToDataUrlSync = resolveToDataUrlSync;
exports.relocateSessionImages = relocateSessionImages;
exports.__resetImageStoreCacheForTests = __resetImageStoreCacheForTests;
const fs = __importStar(require("fs"));
const fsPromises = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const crypto = __importStar(require("crypto"));
const logger_1 = require("../utils/logger");
const gitUtils_1 = require("../../shared/gitUtils");
const sessionImageRefs_1 = require("../../shared/sessionImageRefs");
const dataUrl_1 = require("../../shared/dataUrl");
const IMAGE_DIR_NAME = 'session-images';
// The reference grammar is shared with the renderer (which rewrites refs to
// the web server's image route) and the web server route itself, so all three
// agree on what a reference looks like. See src/shared/sessionImageRefs.ts.
exports.IMAGE_REF_PREFIX = sessionImageRefs_1.SESSION_IMAGE_REF_PREFIX;
/**
 * mediaType (e.g. 'image/png') -> file extension. Mirrors the split('/')[1]
 * convention already used by process-manager/utils/imageUtils.ts. Exported so
 * the CLI's `image save` names a file after the bytes it actually wrote rather
 * than re-deriving the mapping.
 */
function extFromMediaType(mediaType) {
    const sub = mediaType.split('/')[1]?.toLowerCase() ?? 'png';
    if (sub === 'svg+xml')
        return 'svg';
    if (sub === 'jpeg')
        return 'jpeg';
    return sub;
}
// The media type is derived by the shared `getImageMimeType`, never by
// `image/${ext}`: `image/jpg` is not a real media type and Electron's
// nativeImage refuses to decode it, which is what made "Copy Image" paste a
// data URL as text instead of the picture.
let baseDir = null;
let cachedDir = null;
/**
 * Point the image store at a base directory (the sessions sync path). Called
 * once during main startup, right after the stores are initialized. Kept
 * separate from the store getters so this module has no electron dependency and
 * stays unit-testable against a plain temp dir.
 */
function configureImageStore(dir) {
    baseDir = dir;
    cachedDir = null;
}
/** Absolute path to the image directory, creating it on first use. */
function getImageDir() {
    if (cachedDir)
        return cachedDir;
    if (!baseDir) {
        throw new Error('Session image store not configured - call configureImageStore() first');
    }
    const dir = path.join(baseDir, IMAGE_DIR_NAME);
    fs.mkdirSync(dir, { recursive: true });
    cachedDir = dir;
    return dir;
}
/** True if `value` is a `maestro-image://` reference produced by this store. */
function isImageRef(value) {
    return (0, sessionImageRefs_1.isSessionImageRef)(value);
}
/** True if `value` is an inline base64 image data URL. */
function isInlineImageDataUrl(value) {
    return typeof value === 'string' && value.startsWith('data:image/');
}
/** Parse an inline image data URL into its media type and base64 payload, or null. */
function parseDataUrl(dataUrl) {
    const parsed = (0, dataUrl_1.parseBase64DataUrl)(dataUrl);
    return parsed && parsed.mediaType.startsWith('image/') ? parsed : null;
}
/**
 * Resolve a ref to its on-disk file path, or null if it isn't a valid ref.
 * Any `?...` query (the thumbnail request the protocol handler understands) is
 * ignored here - it selects a rendition, not a different source file.
 */
function resolveToFilePath(ref) {
    // The query selects a RENDITION, not a different source file, so it comes off
    // before the ref is validated - a thumbnail URL must resolve to the same file
    // its bare ref does. Validation is then `sessionImageRefBasename`, the shared
    // grammar the web route and the renderer also use: only a lowercase-hex
    // sha256 with a known image extension ever resolves, which is what guards the
    // protocol handler against path traversal. Stripping first cannot widen that:
    // a traversal attempt with a query appended still fails the basename test.
    const basename = (0, sessionImageRefs_1.sessionImageRefBasename)(stripRefQuery(ref));
    if (!basename)
        return null;
    return path.join(getImageDir(), basename);
}
/** Drop a `?query` / `#fragment` suffix from a ref URL. */
function stripRefQuery(ref) {
    const cut = ref.search(/[?#]/);
    return cut === -1 ? ref : ref.slice(0, cut);
}
/**
 * Read the thumbnail box (if any) a ref URL is asking for. Returns null for a
 * bare ref, which must always serve the original bytes - the lightbox, clipboard
 * copy, and every export path depend on that.
 */
function parseThumbnailRequest(ref) {
    const q = ref.indexOf('?');
    if (q === -1)
        return null;
    const params = new URLSearchParams(ref.slice(q + 1));
    const w = Number(params.get(sessionImageRefs_1.THUMB_WIDTH_PARAM));
    const h = Number(params.get(sessionImageRefs_1.THUMB_HEIGHT_PARAM));
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1)
        return null;
    return {
        maxWidth: Math.min(Math.round(w), sessionImageRefs_1.MAX_THUMB_DIMENSION),
        maxHeight: Math.min(Math.round(h), sessionImageRefs_1.MAX_THUMB_DIMENSION),
    };
}
/**
 * Store an inline image data URL as a content-addressed file and return its
 * `maestro-image://` reference. If `value` is already a reference (or not an
 * inline data URL at all), it is returned unchanged - so this is safe to call
 * repeatedly over a mixed array.
 */
async function storeInlineImage(value) {
    if (!isInlineImageDataUrl(value))
        return value;
    const parsed = parseDataUrl(value);
    if (!parsed)
        return value;
    const buffer = Buffer.from(parsed.base64, 'base64');
    const sha = crypto.createHash('sha256').update(buffer).digest('hex');
    const ext = extFromMediaType(parsed.mediaType);
    const basename = `${sha}.${ext}`;
    const filePath = path.join(getImageDir(), basename);
    // Content-addressed: identical bytes always hash to the same filename, so
    // skip the write if we already have it (dedupes repeated pastes).
    try {
        await fsPromises.access(filePath);
    }
    catch {
        await fsPromises.writeFile(filePath, buffer);
    }
    return `${exports.IMAGE_REF_PREFIX}${basename}`;
}
/**
 * Resolve a reference (or passthrough data URL) to a data URL. Returns the
 * value unchanged if it is already a data URL; null if a ref's file is missing.
 * Used by surfaces that cannot use the `maestro-image` protocol: web/mobile
 * clients, HTML export, clipboard copy.
 */
async function resolveToDataUrl(value) {
    if (isInlineImageDataUrl(value))
        return value;
    const filePath = resolveToFilePath(value);
    if (!filePath)
        return isInlineImageDataUrl(value) ? value : null;
    try {
        const buffer = await fsPromises.readFile(filePath);
        const ext = path.extname(filePath).slice(1);
        return `data:${(0, gitUtils_1.getImageMimeType)(ext)};base64,${buffer.toString('base64')}`;
    }
    catch (err) {
        if (err.code !== 'ENOENT')
            throw err;
        logger_1.logger.warn(`Missing session image for ref: ${value}`, 'SessionImageStore');
        return null;
    }
}
/**
 * Synchronously resolve a reference to its raw bytes and media type. The
 * send-to-agent path (process-manager/utils/imageUtils.ts) runs synchronously,
 * so it needs a sync resolver to turn a persisted ref back into bytes for
 * temp-file / stream-json hand-off. Returns null for a missing file; passes
 * inline data URLs through by decoding them.
 */
function resolveToBytesSync(value) {
    if (isInlineImageDataUrl(value)) {
        const parsed = parseDataUrl(value);
        if (!parsed)
            return null;
        return { buffer: Buffer.from(parsed.base64, 'base64'), mediaType: parsed.mediaType };
    }
    const filePath = resolveToFilePath(value);
    if (!filePath)
        return null;
    try {
        const buffer = fs.readFileSync(filePath);
        const ext = path.extname(filePath).slice(1);
        return { buffer, mediaType: (0, gitUtils_1.getImageMimeType)(ext) };
    }
    catch (err) {
        if (err.code !== 'ENOENT')
            throw err;
        logger_1.logger.warn(`Missing session image for ref: ${value}`, 'SessionImageStore');
        return null;
    }
}
/**
 * Synchronously resolve a reference (or passthrough data URL) to a data URL.
 * Returns the value unchanged if already a data URL; null if a ref's file is
 * missing. Used by the web-server session-detail callback, which is synchronous
 * and serves images to browser clients that cannot use the maestro-image
 * protocol.
 */
function resolveToDataUrlSync(value) {
    if (isInlineImageDataUrl(value))
        return value;
    const resolved = resolveToBytesSync(value);
    if (!resolved)
        return null;
    return `data:${resolved.mediaType};base64,${resolved.buffer.toString('base64')}`;
}
/**
 * Replace every inline image data URL found under a session's image-bearing
 * fields with a `maestro-image://` reference, storing the bytes on disk. Only
 * clones the parts of the tree that actually change (reference-stable
 * otherwise), so it is cheap to run on every persistence flush - a scan over
 * already-relocated sessions does no writes and allocates nothing new.
 *
 * Walks `aiTabs[].logs[].images`, `aiTabs[].stagedImages`, and
 * `executionQueue[].images` - the three fields that carry pasted images.
 *
 * @returns the (possibly new) sessions array plus the number of images relocated.
 */
async function relocateSessionImages(sessions) {
    let relocated = 0;
    // Replace inline data URLs in a string[] with refs. Returns the same array
    // reference when nothing changed so callers can detect no-ops.
    const relocateArray = async (images) => {
        if (!Array.isArray(images) || images.length === 0)
            return images;
        let changed = false;
        const next = new Array(images.length);
        for (let i = 0; i < images.length; i++) {
            const img = images[i];
            if (typeof img === 'string' && isInlineImageDataUrl(img)) {
                const ref = await storeInlineImage(img);
                next[i] = ref;
                if (ref !== img) {
                    changed = true;
                    relocated++;
                }
            }
            else {
                next[i] = img;
            }
        }
        return changed ? next : images;
    };
    const nextSessions = await Promise.all(sessions.map(async (rawSession) => {
        const session = rawSession;
        let sessionChanged = false;
        const patch = {};
        // aiTabs[].logs[].images + aiTabs[].stagedImages
        const aiTabs = session.aiTabs;
        if (Array.isArray(aiTabs)) {
            let tabsChanged = false;
            const nextTabs = await Promise.all(aiTabs.map(async (tab) => {
                let tabChanged = false;
                const tabPatch = {};
                const logs = tab.logs;
                if (Array.isArray(logs)) {
                    let logsChanged = false;
                    const nextLogs = await Promise.all(logs.map(async (log) => {
                        const nextImages = await relocateArray(log.images);
                        if (nextImages !== log.images) {
                            logsChanged = true;
                            return { ...log, images: nextImages };
                        }
                        return log;
                    }));
                    if (logsChanged) {
                        tabPatch.logs = nextLogs;
                        tabChanged = true;
                    }
                }
                const nextStaged = await relocateArray(tab.stagedImages);
                if (nextStaged !== tab.stagedImages) {
                    tabPatch.stagedImages = nextStaged;
                    tabChanged = true;
                }
                if (tabChanged) {
                    tabsChanged = true;
                    return { ...tab, ...tabPatch };
                }
                return tab;
            }));
            if (tabsChanged) {
                patch.aiTabs = nextTabs;
                sessionChanged = true;
            }
        }
        // executionQueue[].images
        const queue = session.executionQueue;
        if (Array.isArray(queue)) {
            let queueChanged = false;
            const nextQueue = await Promise.all(queue.map(async (item) => {
                const nextImages = await relocateArray(item.images);
                if (nextImages !== item.images) {
                    queueChanged = true;
                    return { ...item, images: nextImages };
                }
                return item;
            }));
            if (queueChanged) {
                patch.executionQueue = nextQueue;
                sessionChanged = true;
            }
        }
        return sessionChanged ? { ...session, ...patch } : rawSession;
    }));
    return { sessions: nextSessions, relocated };
}
/** Reset cached state. Test-only. */
function __resetImageStoreCacheForTests() {
    baseDir = null;
    cachedDir = null;
}
