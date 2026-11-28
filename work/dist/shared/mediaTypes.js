"use strict";
/**
 * Audio / Video Media Types
 *
 * Canonical extension lists, MIME mapping, and the `maestro-media://` stream
 * URL format shared by the main process (protocol handler + `fs:readFile`) and
 * the renderer (MediaViewer).
 *
 * Media is deliberately NOT handled the way images are. Images come back from
 * `fs:readFile` as a base64 data URL, which is fine for a screenshot and fatal
 * for a two-hour screen recording: the payload would cross IPC, land in the
 * renderer heap, and get held alive by the file tab. Instead the main process
 * returns a short stream URL and the `<audio>`/`<video>` element range-requests
 * the bytes over the custom protocol, so seeking is cheap and memory is flat.
 *
 * Extensions are limited to containers/codecs Chromium can actually decode in
 * an Electron build (which ships proprietary codecs, so H.264/AAC/MP3 all
 * work). Formats Chromium cannot demux - mkv, avi, wmv - are intentionally
 * absent so they keep falling through to the existing "Binary File / open
 * externally" path rather than landing in a player that can only fail.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MEDIA_PLAYBACK_RATES = exports.MEDIA_STREAM_HOST = exports.MEDIA_SCHEME = void 0;
exports.getMediaKind = getMediaKind;
exports.isMediaFile = isMediaFile;
exports.getMediaMimeType = getMediaMimeType;
exports.buildMediaStreamUrl = buildMediaStreamUrl;
exports.isMediaStreamUrl = isMediaStreamUrl;
exports.buildMediaStreamHttpPath = buildMediaStreamHttpPath;
exports.parseMediaStreamUrl = parseMediaStreamUrl;
exports.isRemoteMediaUrl = isRemoteMediaUrl;
exports.getRemoteMediaKind = getRemoteMediaKind;
exports.getRemoteMediaName = getRemoteMediaName;
exports.normalizePlaybackRate = normalizePlaybackRate;
/** Custom protocol scheme that streams local media files to the renderer. */
exports.MEDIA_SCHEME = 'maestro-media';
/** Host segment of a media stream URL: `maestro-media://stream/<token>/<hex>`. */
exports.MEDIA_STREAM_HOST = 'stream';
/** Extension -> MIME type for audio formats Chromium can decode. */
const AUDIO_MIME_TYPES = {
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    wav: 'audio/wav',
    flac: 'audio/flac',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    opus: 'audio/ogg',
    weba: 'audio/webm',
};
/** Extension -> MIME type for video formats Chromium can decode. */
const VIDEO_MIME_TYPES = {
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    webm: 'video/webm',
    ogv: 'video/ogg',
    mov: 'video/quicktime',
};
/**
 * Extract a lowercase file extension, or `null` when the name has none.
 *
 * Unlike a bare `split('.').pop()` this does not treat an extensionless file
 * named `mp3` as an MP3, and it ignores dots that appear in parent directories.
 */
function getExtension(filePath) {
    const lastSlash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
    const name = filePath.slice(lastSlash + 1);
    const dot = name.lastIndexOf('.');
    if (dot <= 0 || dot === name.length - 1)
        return null;
    return name.slice(dot + 1).toLowerCase();
}
/** Whether a path names an audio file, a video file, or neither. */
function getMediaKind(filePath) {
    const ext = getExtension(filePath);
    if (!ext)
        return null;
    if (AUDIO_MIME_TYPES[ext])
        return 'audio';
    if (VIDEO_MIME_TYPES[ext])
        return 'video';
    return null;
}
/** Whether a path names a playable audio or video file. */
function isMediaFile(filePath) {
    return getMediaKind(filePath) !== null;
}
/** MIME type for a playable media path, or `null` when it is not media. */
function getMediaMimeType(filePath) {
    const ext = getExtension(filePath);
    if (!ext)
        return null;
    return AUDIO_MIME_TYPES[ext] ?? VIDEO_MIME_TYPES[ext] ?? null;
}
/**
 * Hex-encode a UTF-8 string. Paths are hex-encoded rather than
 * percent-encoded so that Unicode filenames, `#`, `?`, and `%` survive URL
 * normalization intact on both sides of the protocol boundary.
 */
function toHex(value) {
    const bytes = new TextEncoder().encode(value);
    let out = '';
    for (const byte of bytes)
        out += byte.toString(16).padStart(2, '0');
    return out;
}
/** Inverse of {@link toHex}. Returns `null` for anything that is not clean hex. */
function fromHex(hex) {
    if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/.test(hex))
        return null;
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return new TextDecoder().decode(bytes);
}
/**
 * Build the stream URL for a local media file.
 *
 * The token is minted once per app boot and checked by the protocol handler,
 * so a stale URL persisted in a file tab (or a URL guessed by embedded content
 * such as the HTML preview iframe) cannot pull arbitrary media off disk.
 */
function buildMediaStreamUrl(token, absolutePath) {
    return `${exports.MEDIA_SCHEME}://${exports.MEDIA_STREAM_HOST}/${token}/${toHex(absolutePath)}`;
}
/** Cheap check for "is this `fs:readFile` result a media stream URL". */
function isMediaStreamUrl(value) {
    return typeof value === 'string' && value.startsWith(`${exports.MEDIA_SCHEME}://${exports.MEDIA_STREAM_HOST}/`);
}
/**
 * The HTTP address the web-desktop bundle loads a stream URL from.
 *
 * A browser has no handler for the custom scheme, so the embedded web server
 * exposes the same handler at `/<securityToken>/media/stream/<token>/<hex>`
 * (see `src/main/web-server/routes/mediaRoutes.ts`). The per-boot media token
 * still rides in the path, so the route grants exactly what the scheme does.
 *
 * @returns The route path, or `null` when `streamUrl` is not a stream URL.
 */
function buildMediaStreamHttpPath(securityToken, streamUrl) {
    if (!securityToken || !isMediaStreamUrl(streamUrl))
        return null;
    const segments = streamUrl.slice(`${exports.MEDIA_SCHEME}://${exports.MEDIA_STREAM_HOST}/`.length).split('/');
    if (segments.length !== 2 || !segments[0] || !segments[1])
        return null;
    return `/${securityToken}/media/stream/${segments[0]}/${segments[1]}`;
}
/**
 * Validate a stream URL and recover the file path it points at.
 *
 * @returns The absolute path, or `null` when the URL is malformed, targets the
 *   wrong host, or carries a token that does not match this boot.
 */
function parseMediaStreamUrl(url, expectedToken) {
    if (!expectedToken)
        return null;
    let parsed;
    try {
        parsed = new URL(url);
    }
    catch {
        return null;
    }
    if (parsed.protocol !== `${exports.MEDIA_SCHEME}:` || parsed.host !== exports.MEDIA_STREAM_HOST)
        return null;
    const segments = parsed.pathname.replace(/^\//, '').split('/');
    if (segments.length !== 2)
        return null;
    const [token, hex] = segments;
    if (token !== expectedToken)
        return null;
    const filePath = fromHex(hex);
    if (!filePath || !isMediaFile(filePath))
        return null;
    return filePath;
}
/**
 * Whether a media item's `path` is a remote http(s) URL rather than a local file.
 *
 * Remote media skips the `maestro-media://` protocol entirely: the element
 * loads the URL itself, and Chromium range-requests a progressive MP4
 * (H.264/AAC) over HTTP the same way it seeks a local file. Adaptive formats
 * (HLS, DASH) and live transports (RTSP, RTMP) are NOT covered - they need a
 * Media Source Extensions demuxer this player does not ship.
 */
function isRemoteMediaUrl(value) {
    return typeof value === 'string' && /^https?:\/\//i.test(value);
}
/**
 * Audio or video for a remote URL, read off the extension of its path (never
 * the query string, so a signed `clip.mp4?sig=...` still counts as video).
 *
 * Falls back to `video` when the path names no known extension: a `<video>`
 * element plays an audio-only stream too, while an `<audio>` element given a
 * video discards the picture.
 */
function getRemoteMediaKind(url) {
    try {
        return getMediaKind(new URL(url).pathname) ?? 'video';
    }
    catch {
        return 'video';
    }
}
/** Title for a remote media item: the last path segment, else the host. */
function getRemoteMediaName(url) {
    try {
        const parsed = new URL(url);
        const segment = parsed.pathname.split('/').filter(Boolean).pop();
        if (segment) {
            try {
                return decodeURIComponent(segment);
            }
            catch {
                return segment;
            }
        }
        return parsed.host || url;
    }
    catch {
        return url;
    }
}
/** Playback speeds offered by the media transport, slowest first. */
exports.MEDIA_PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
/** Clamp an arbitrary persisted value to a usable playback rate. */
function normalizePlaybackRate(value) {
    const rate = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(rate) || rate <= 0)
        return 1;
    return Math.min(4, Math.max(0.25, rate));
}
