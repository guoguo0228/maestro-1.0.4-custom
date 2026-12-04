"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TRUNCATED_HEAD_MARKER = exports.SENSITIVE_KEY_SOURCE = exports.SENSITIVE_KEY_RE = exports.ANSI_ESCAPE_RE = exports.CONTROL_CHARS_RE = exports.REDACT_RULES = void 0;
exports.trimTailUtf8Bytes = trimTailUtf8Bytes;
exports.decodeJsonUnicodeEscapes = decodeJsonUnicodeEscapes;
exports.hasUnclosedOrClippedStructure = hasUnclosedOrClippedStructure;
exports.isSafeClippedHead = isSafeClippedHead;
exports.appendToBufferWithState = appendToBufferWithState;
exports.appendToBuffer = appendToBuffer;
const constants_1 = require("../constants");
const TRUNCATED_HEAD_MARKER = '[...earlier output truncated...]';
exports.TRUNCATED_HEAD_MARKER = TRUNCATED_HEAD_MARKER;
const ANSI_ESCAPE_RE = /\x1B(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\)|[@-Z\\-_])/g;
exports.ANSI_ESCAPE_RE = ANSI_ESCAPE_RE;
const CONTROL_CHARS_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g;
exports.CONTROL_CHARS_RE = CONTROL_CHARS_RE;
// Shared sensitive key detector used both by structured projection and text redaction.
const SENSITIVE_KEY_SOURCE = "(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|secret|password|passwd|pwd|auth(?:orization)?|bearer|cookie|credential|private[_-]?key|session[_-]?token|client[_-]?secret|token)";
exports.SENSITIVE_KEY_SOURCE = SENSITIVE_KEY_SOURCE;
const SENSITIVE_KEY_RE = new RegExp(SENSITIVE_KEY_SOURCE, "i");
exports.SENSITIVE_KEY_RE = SENSITIVE_KEY_RE;
const SENSITIVE_SPACED_RE = /\b(?:api\s+key|access\s+token|refresh\s+token|id\s+token|private\s+key|session\s+token|client\s+secret)\b/i;
// Keep 36-char hyphenated UUIDs intact (avoid matching them with 40+ hex rules).
const REDACT_RULES = [
    [/\b(Authorization\s*:\s*)(?:Bearer|Basic|Token)\s+\S+/gi, "$1[redacted]"],
    [/\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi, "[redacted]"],
    [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[redacted]"],
    [/\b(?:sk|rk)-[A-Za-z0-9_-]{16,}\b/g, "[redacted]"],
    [/\bghp_[A-Za-z0-9]{20,}\b/g, "[redacted]"],
    [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[redacted]"],
    [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "[redacted]"],
    [/\bAKIA[0-9A-Z]{16}\b/g, "[redacted]"],
    [/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[redacted]"],
    [/([?&](?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|auth|key|password|passwd|pwd|secret|token)=)[^&\s"'`<>)]+/gi, "$1[redacted]"],
    // JSON / quoted key-value credentials (e.g. `"api_key": "opaque"` or `"access_token": "opaque"`).
    [new RegExp(`(["'])([A-Za-z0-9_.-]*${SENSITIVE_KEY_SOURCE})\\1\\s*:\\s*(["'])((?:\\\\.|(?!\\3)[^\\r\\n])*)\\3`, "gi"), "$1$2$1: $3[redacted]$3"],
    // Unquoted key=value / key:value credentials (e.g. `access_token=opaque`).
    [new RegExp(`\\b([A-Za-z0-9_.-]*${SENSITIVE_KEY_SOURCE})\\s*[:=]\\s*(["']?)([^\\s"',;}\\]]+)\\2`, "gi"), "$1=[redacted]"],
    [/\b[A-Fa-f0-9]{40,}\b/g, "[redacted]"],
];
exports.REDACT_RULES = REDACT_RULES;
function decodeJsonUnicodeEscapes(str) {
    return str.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}
function hasUnclosedOrClippedStructure(text, options = {}) {
    if (!text)
        return false;
    const trackSingleQuote = options.trackSingleQuote === true;
    const stack = [];
    let activeQuote = null;
    let escaped = false;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (activeQuote) {
            if (escaped) {
                escaped = false;
            }
            else if (ch === "\\") {
                escaped = true;
            }
            else if (ch === activeQuote) {
                activeQuote = null;
            }
            continue;
        }
        if (ch === "\"" || (trackSingleQuote && ch === "'")) {
            activeQuote = ch;
        }
        else if (ch === "{" || ch === "[") {
            stack.push(ch);
        }
        else if (ch === "}" || ch === "]") {
            const top = stack.pop();
            if ((ch === "}" && top !== "{") || (ch === "]" && top !== "[")) {
                return true;
            }
        }
    }
    if (activeQuote !== null || stack.length > 0)
        return true;
    const trimmedStart = text.trimStart();
    if (/^[,}:\]]/.test(trimmedStart))
        return true;
    return false;
}
/**
 * Audit a dropped head prefix before clipping. Returns true only when the
 * dropped text has no sensitive keys/patterns, no unclosed structures/quotes,
 * and no trailing line-continuation or key-header delimiters.
 */
function isSafeClippedHead(droppedHead) {
    if (typeof droppedHead !== 'string' || !droppedHead) {
        return true;
    }
    const normalized = droppedHead
        .replace(ANSI_ESCAPE_RE, "")
        .replace(/\r\n?/g, "\n")
        .replace(CONTROL_CHARS_RE, "");
    if (!normalized) {
        return true;
    }
    if (normalized.includes(TRUNCATED_HEAD_MARKER)) {
        return false;
    }
    if (SENSITIVE_KEY_RE.test(normalized) || SENSITIVE_SPACED_RE.test(normalized)) {
        return false;
    }
    if (normalized.includes("\\u")) {
        const decoded = decodeJsonUnicodeEscapes(normalized);
        if (SENSITIVE_KEY_RE.test(decoded) || SENSITIVE_SPACED_RE.test(decoded)) {
            return false;
        }
    }
    for (const [pattern] of REDACT_RULES) {
        pattern.lastIndex = 0;
        const matched = pattern.test(normalized);
        pattern.lastIndex = 0;
        if (matched) {
            return false;
        }
    }
    if (hasUnclosedOrClippedStructure(normalized, { trackSingleQuote: true })) {
        return false;
    }
    if (/[:=,\\{\[(][ \t]*(?:\n|$)/.test(normalized)) {
        return false;
    }
    return true;
}
/**
 * Keep at most the trailing `maxBytes` UTF-8 bytes of `text` without splitting
 * multi-byte UTF-8 characters or UTF-16 surrogate pairs.
 */
function trimTailUtf8Bytes(text, maxBytes = constants_1.MAX_BUFFER_SIZE) {
    if (typeof text !== 'string' || !text || maxBytes <= 0) {
        return '';
    }
    // Every UTF-16 code unit takes at most 3 UTF-8 bytes (BMP <= 3, surrogate pair = 4 for 2).
    if (text.length * 3 <= maxBytes || Buffer.byteLength(text, 'utf8') <= maxBytes) {
        return text;
    }
    const buf = Buffer.from(text, 'utf8');
    let start = buf.length - maxBytes;
    // Advance past UTF-8 continuation bytes (10xxxxxx) to a character start boundary.
    while (start < buf.length && (buf[start] & 0xc0) === 0x80) {
        start += 1;
    }
    return buf.subarray(start).toString('utf8');
}
/**
 * Append to a buffer while enforcing max size limit in UTF-8 bytes and
 * auditing any dropped head for clean provenance.
 */
function appendToBufferWithState(buffer, data, maxSize = constants_1.MAX_BUFFER_SIZE, priorState = {}) {
    const prev = buffer || '';
    const markerPrefix = TRUNCATED_HEAD_MARKER + '\n';
    const hasExistingMarker = prev.startsWith(markerPrefix) || prev === TRUNCATED_HEAD_MARKER;
    const priorTruncated = Boolean(priorState.truncated || hasExistingMarker);
    // An unverified marker already present on entry must fail closed.
    const priorClean = priorTruncated
        ? Boolean(priorState.truncated && priorState.clean)
        : true;
    const combined = prev + (data || '');
    if (combined.length * 3 <= maxSize || Buffer.byteLength(combined, 'utf8') <= maxSize) {
        return {
            buffer: combined,
            truncated: priorTruncated,
            clean: priorClean,
        };
    }
    const markerBytes = Buffer.byteLength(markerPrefix, 'utf8');
    if (maxSize <= markerBytes + 16) {
        return {
            buffer: trimTailUtf8Bytes(combined, maxSize),
            truncated: true,
            clean: false,
        };
    }
    const trimmed = trimTailUtf8Bytes(combined, maxSize - markerBytes);
    // If buffer already started with our marker and the new append didn't introduce
    // a newline after it, skip re-accumulating an unbounded partial line before `\n`.
    const strippedIncomingMarker = trimmed.startsWith(markerPrefix);
    const body = strippedIncomingMarker ? trimmed.slice(markerPrefix.length) : trimmed;
    const firstNewline = body.indexOf('\n');
    if (firstNewline === -1) {
        const droppedContent = combined.startsWith(markerPrefix) ? combined.slice(markerPrefix.length) : combined;
        return {
            buffer: markerPrefix,
            truncated: true,
            clean: priorClean && !strippedIncomingMarker && isSafeClippedHead(droppedContent),
        };
    }
    const retained = body.slice(firstNewline + 1);
    const droppedRaw = combined.slice(0, combined.length - retained.length);
    const droppedContent = droppedRaw.startsWith(markerPrefix) ? droppedRaw.slice(markerPrefix.length) : droppedRaw;
    const nextClean = priorClean &&
        !strippedIncomingMarker &&
        !retained.includes(TRUNCATED_HEAD_MARKER) &&
        isSafeClippedHead(droppedContent);
    return {
        buffer: markerPrefix + retained,
        truncated: true,
        clean: nextClean,
    };
}
/**
 * Append to a buffer while enforcing max size limit in UTF-8 bytes.
 * When leading bytes are dropped, discard the partial head up to the next
 * newline and prepend TRUNCATED_HEAD_MARKER so downstream sanitizers never
 * inspect a context-less mid-JSON fragment as complete text.
 */
function appendToBuffer(buffer, data, maxSize = constants_1.MAX_BUFFER_SIZE) {
    return appendToBufferWithState(buffer, data, maxSize).buffer;
}
