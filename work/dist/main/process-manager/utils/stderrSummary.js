"use strict";
/**
 * Bounded, redacted diagnostic summary extractor and AgentError payload sanitizer.
 *
 * Used across process-manager handlers and output parsers to keep raw provider
 * envelopes, credentials (both prefixed and structured key/value forms), and
 * oversized stderr buffers from crossing logger or IPC boundaries.
 */
const os = require("os");
const bufferUtils_1 = require("./bufferUtils");
const constants_1 = require("../constants");

Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_MAX_CHARS = exports.DEFAULT_MAX_BYTES = exports.MAX_INPUT_TAIL_BYTES = exports.MAX_INPUT_TAIL_CHARS = exports.SAFE_TRUNCATED_OMISSION = void 0;
exports.isHeadClippedDiagnostic = isHeadClippedDiagnostic;
exports.sanitizeDiagnosticText = sanitizeDiagnosticText;
exports.projectSafeParsedJson = projectSafeParsedJson;
exports.pruneSensitiveStructure = pruneSensitiveStructure;
exports.sanitizeAgentErrorPayload = sanitizeAgentErrorPayload;
exports.buildStderrSummary = buildStderrSummary;

const MAX_INPUT_TAIL_BYTES = constants_1.MAX_BUFFER_SIZE || 100 * 1024;
const DEFAULT_MAX_CHARS = 360;
const DEFAULT_MAX_BYTES = 512;
const DEFAULT_MAX_LINES = 4;
const MAX_PROJECTED_DEPTH = 4;
const MAX_PROJECTED_ARRAY_LEN = 20;
const MAX_PROJECTED_STRING_BYTES = 512;
const MAX_EMBEDDED_JSON_DEPTH = 12;
const MAX_EMBEDDED_JSON_BYTES = 32 * 1024;
const MAX_EMBEDDED_JSON_BLOCKS = 32;
const MAX_EMBEDDED_JSON_RECURSION = 3;

exports.MAX_INPUT_TAIL_CHARS = MAX_INPUT_TAIL_BYTES;
exports.MAX_INPUT_TAIL_BYTES = MAX_INPUT_TAIL_BYTES;
exports.DEFAULT_MAX_CHARS = DEFAULT_MAX_CHARS;
exports.DEFAULT_MAX_BYTES = DEFAULT_MAX_BYTES;

const ANSI_ESCAPE_RE = bufferUtils_1.ANSI_ESCAPE_RE;
const CONTROL_CHARS_RE = bufferUtils_1.CONTROL_CHARS_RE;
const SENSITIVE_KEY_SOURCE = bufferUtils_1.SENSITIVE_KEY_SOURCE;
const SENSITIVE_KEY_RE = bufferUtils_1.SENSITIVE_KEY_RE;
const REDACT_RULES = bufferUtils_1.REDACT_RULES;

const ERROR_LINE_RE = /(?:^jetski:|^dsh:|\berror\b|\bfailed\b|\bdenied\b|\btimeout\b|\btimed?\s*out\b|recorded in|\b401\b|\b403\b|\b429\b|\b5\d\d\b)/i;

const SAFE_SCALAR_KEYS = new Set([
    "status",
    "type",
    "event",
    "code",
    "errorCode",
    "error_code",
    "param",
    "rateLimitType",
    "rate_limit_type",
    "limitType",
    "overageStatus",
    "overage_status",
    "overageInUse",
    "overage_in_use",
    "overageDisabledReason",
    "overage_disabled_reason",
    "retryAfter",
    "retry_after",
    "retryAfterSeconds",
    "retry_after_seconds",
    "safe_retry_seconds",
    "resetAt",
    "resetsAt",
    "resets_at",
    "reset_at",
    "reset",
    "resetInSeconds",
    "resetsInSeconds",
    "resets_in_seconds",
]);

const SAFE_QUOTA_CONTAINERS = new Set(["quotaLimits", "quota_limits", "rateLimit", "rate_limit"]);
const RAW_WHITELIST_KEYS = ["exitCode", "signal", "stopReason", "errorCode", "errorLine", "stderr", "stdout", "command"];
const AGENT_ERROR_WHITELIST_KEYS = ["type", "message", "recoverable", "agentId", "sessionId", "sshRemoteId", "timestamp", "signal", "parsedJson", "raw"];

function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function redactHomeDirectory(text, customHomeDir) {
    let out = text;
    const rawHome = typeof customHomeDir === "string" && customHomeDir ? customHomeDir : (os.homedir() || "");
    if (rawHome && rawHome.length > 1) {
        const trimmedHome = rawHome.replace(/[\\/]+$/, "");
        const altHome = trimmedHome.replace(/\\/g, "/");
        const candidates = trimmedHome === altHome ? [trimmedHome] : [trimmedHome, altHome];
        for (const candidate of candidates) {
            const re = new RegExp(escapeRegExp(candidate) + "(?=$|[\\\\/\\s\"'`.,:;)\\]])", "gi");
            out = out.replace(re, "~");
        }
    }
    return out;
}

function neutralizeRoutingDirectives(text) {
    // Zero-width space breaks @mention and !autorun / standalone /command parsing
    // while keeping diagnostic text readable to users.
    return text
        .replace(/@/g, "@\u200B")
        .replace(/!(?=[A-Za-z])/g, "!\u200B")
        .replace(/(^|\s)\/(?=[A-Za-z][A-Za-z0-9_-]*(?:\s|$))/g, "$1/\u200B");
}

function truncateUtf8AndChars(text, maxChars, maxBytes) {
    if (!text)
        return "";
    const chars = Array.from(text);
    const fits = (candidate) => candidate.length <= maxChars && Buffer.byteLength(candidate, "utf8") <= maxBytes;
    if (fits(text))
        return text;

    const ellipsis = "…";
    let end = Math.min(chars.length, Math.max(0, maxChars - 1));
    let sliced = chars.slice(0, end).join("") + ellipsis;
    while (end > 0 && !fits(sliced)) {
        end -= 1;
        sliced = chars.slice(0, end).join("") + ellipsis;
    }
    if (!fits(sliced)) {
        return maxChars >= 1 && maxBytes >= 3 ? ellipsis : "";
    }
    return sliced;
}

const decodeJsonUnicodeEscapes = bufferUtils_1.decodeJsonUnicodeEscapes;

function isSensitiveKey(key) {
    if (typeof key !== "string" || !key)
        return false;
    const decoded = key.includes("\\u") ? decodeJsonUnicodeEscapes(key) : key;
    if (SENSITIVE_KEY_RE.test(decoded))
        return true;
    const normalized = decoded.replace(/[^A-Za-z0-9_]+/g, "_");
    return SENSITIVE_KEY_RE.test(normalized);
}

function sanitizeJsonTextValue(value, jsonDepth, options) {
    if (value === null || typeof value === "boolean")
        return value;
    if (typeof value === "number")
        return Number.isFinite(value) ? value : null;
    if (typeof value === "string") {
        if (jsonDepth >= MAX_EMBEDDED_JSON_RECURSION)
            return "[redacted]";
        return sanitizeDiagnosticTextInternal(value, { ...options, neutralizeDirectives: false }, jsonDepth + 1);
    }
    return undefined;
}

function sanitizeParsedDiagnosticJson(node, depth, jsonDepth, options) {
    if (node === null || node === undefined)
        return node;
    if (typeof node !== "object")
        return sanitizeJsonTextValue(node, jsonDepth, options);
    if (depth >= MAX_EMBEDDED_JSON_DEPTH)
        return "[redacted]";
    if (Array.isArray(node)) {
        const result = [];
        for (let i = 0; i < node.length && i < 100; i += 1) {
            const cleaned = sanitizeParsedDiagnosticJson(node[i], depth + 1, jsonDepth, options);
            if (cleaned !== undefined) {
                result.push(cleaned);
            }
        }
        return result;
    }
    if (!isPlainRecord(node))
        return undefined;
    const out = {};
    for (const [k, v] of Object.entries(node)) {
        if (isSensitiveKey(k)) {
            // Drop the entire sensitive field (scalar, array, object, or nested subtree).
            continue;
        }
        const cleaned = sanitizeParsedDiagnosticJson(v, depth + 1, jsonDepth, options);
        if (cleaned !== undefined) {
            out[k] = cleaned;
        }
    }
    return out;
}

function findBalancedJsonEnd(text, startIdx) {
    const stack = [text[startIdx]];
    let inString = false;
    let escaped = false;
    const limit = Math.min(text.length, startIdx + MAX_EMBEDDED_JSON_BYTES);
    for (let i = startIdx + 1; i < limit; i += 1) {
        const ch = text[i];
        if (inString) {
            if (escaped) {
                escaped = false;
            }
            else if (ch === "\\") {
                escaped = true;
            }
            else if (ch === "\"") {
                inString = false;
            }
            continue;
        }
        if (ch === "\"") {
            inString = true;
        }
        else if (ch === "{" || ch === "[") {
            if (stack.length >= MAX_EMBEDDED_JSON_DEPTH + 4)
                return -1;
            stack.push(ch);
        }
        else if (ch === "}" || ch === "]") {
            const top = stack[stack.length - 1];
            if ((ch === "}" && top === "{") || (ch === "]" && top === "[")) {
                stack.pop();
                if (stack.length === 0)
                    return i;
            }
            else {
                return -1;
            }
        }
    }
    return -1;
}

function scanJsonCompositeEnd(text, valueStart) {
    const open = text[valueStart];
    const close = open === "{" ? "}" : "]";
    let depth = 0;
    let inQuote = null;
    let escaped = false;
    for (let i = valueStart; i < text.length; i += 1) {
        const ch = text[i];
        if (inQuote) {
            if (escaped) {
                escaped = false;
            }
            else if (ch === "\\") {
                escaped = true;
            }
            else if (ch === inQuote) {
                inQuote = null;
            }
            continue;
        }
        if (ch === "\"" || ch === "'") {
            inQuote = ch;
        }
        else if (ch === open) {
            depth += 1;
        }
        else if (ch === close) {
            depth -= 1;
            if (depth === 0)
                return i + 1;
        }
    }
    // Unclosed / truncated composite value: consume cleanly to end so raw tail never leaks.
    return text.length;
}

function scrubMalformedJsonSensitiveFields(text) {
    // Match either quoted JSON keys (`"key": <any value>`) or unquoted keys before
    // composite values (`key: {...}` / `key: [...]`) so plain-text `Authorization: Bearer ...`
    // is never split before REDACT_RULES runs.
    const keyRe = /(["'])([A-Za-z0-9_.\-\\u]+)\1\s*:|\b([A-Za-z0-9_.\-\\u]+)\s*:\s*(?=\{|\[)/g;
    let out = "";
    let cursor = 0;
    let match;
    let sensitiveHits = 0;
    while ((match = keyRe.exec(text)) !== null) {
        if (match.index < cursor)
            continue;
        const quote = match[1] || "";
        const keyName = match[2] || match[3];
        if (!isSensitiveKey(keyName))
            continue;
        if (++sensitiveHits > 200)
            break;
        let valStart = keyRe.lastIndex;
        while (valStart < text.length && /\s/.test(text[valStart])) {
            valStart += 1;
        }
        if (valStart >= text.length) {
            out += text.slice(cursor, match.index) + `${quote}${keyName}${quote}:"[redacted]"`;
            cursor = text.length;
            break;
        }
        const ch = text[valStart];
        let valEnd = valStart;
        if (ch === "{" || ch === "[") {
            valEnd = scanJsonCompositeEnd(text, valStart);
        }
        else if (ch === "\"" || ch === "'") {
            let escaped = false;
            valEnd = valStart + 1;
            while (valEnd < text.length) {
                const c = text[valEnd];
                if (escaped) {
                    escaped = false;
                }
                else if (c === "\\") {
                    escaped = true;
                }
                else if (c === ch) {
                    valEnd += 1;
                    break;
                }
                valEnd += 1;
            }
        }
        else {
            while (valEnd < text.length && !/[\s,}\]]/.test(text[valEnd])) {
                valEnd += 1;
            }
        }
        out += text.slice(cursor, match.index) + `${quote}${keyName}${quote}:"[redacted]"`;
        cursor = valEnd;
        keyRe.lastIndex = valEnd;
    }
    return cursor === 0 ? text : out + text.slice(cursor);
}

function scrubEmbeddedJsonInText(text, options, jsonDepth) {
    if (jsonDepth >= MAX_EMBEDDED_JSON_RECURSION || (!text.includes("{") && !text.includes("[")))
        return text;
    let out = "";
    let cursor = 0;
    let blocks = 0;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (ch !== "{" && ch !== "[")
            continue;
        if (blocks >= MAX_EMBEDDED_JSON_BLOCKS)
            break;
        blocks += 1;
        const endIdx = findBalancedJsonEnd(text, i);
        if (endIdx > i) {
            const candidate = text.slice(i, endIdx + 1);
            try {
                const parsed = JSON.parse(candidate);
                const sanitized = sanitizeParsedDiagnosticJson(parsed, 0, jsonDepth, options);
                out += text.slice(cursor, i) + JSON.stringify(sanitized);
                cursor = endIdx + 1;
                i = endIdx;
                continue;
            }
            catch {
                // Not valid JSON; let malformed JSON scanner inspect sensitive fields below.
            }
        }
        else {
            // Unclosed or oversized JSON fragment: scrub everything suspected from here onward if sensitive.
            const remainder = text.slice(i);
            const scrubbedRemainder = scrubMalformedJsonSensitiveFields(remainder);
            if (scrubbedRemainder !== remainder) {
                out += text.slice(cursor, i) + scrubbedRemainder;
                cursor = text.length;
                break;
            }
        }
    }
    const merged = cursor === 0 ? text : out + text.slice(cursor);
    return scrubMalformedJsonSensitiveFields(merged);
}

const SAFE_TRUNCATED_OMISSION = "[diagnostic truncated: oversized content omitted]";
exports.SAFE_TRUNCATED_OMISSION = SAFE_TRUNCATED_OMISSION;
const TRUNCATED_HEAD_MARKER = bufferUtils_1.TRUNCATED_HEAD_MARKER || "[...earlier output truncated...]";
const hasUnclosedOrClippedStructure = bufferUtils_1.hasUnclosedOrClippedStructure;

function stripDiagnosticControlChars(text) {
    return text
        .replace(ANSI_ESCAPE_RE, "")
        .replace(/\r\n?/g, "\n")
        .replace(CONTROL_CHARS_RE, "");
}

function hasTruncationMarker(rawText, strippedText) {
    const check = (value) => value.startsWith(TRUNCATED_HEAD_MARKER + "\n") ||
        value === TRUNCATED_HEAD_MARKER ||
        value.includes("\n" + TRUNCATED_HEAD_MARKER);
    return check(rawText) || check(strippedText);
}

function isHeadClippedDiagnostic(text, options = {}) {
    if (typeof text !== "string" || !text)
        return false;
    const tailBytes = Number.isInteger(options.maxInputBytes) && options.maxInputBytes > 0
        ? options.maxInputBytes
        : MAX_INPUT_TAIL_BYTES;
    if (options.headTruncated === true)
        return true;
    if (Buffer.byteLength(text, "utf8") > tailBytes)
        return true;
    const stripped = stripDiagnosticControlChars(text);
    return hasTruncationMarker(text, stripped);
}

function sanitizeDiagnosticTextInternal(text, options = {}, jsonDepth = 0) {
    if (typeof text !== "string" || !text)
        return "";
    const tailBytes = Number.isInteger(options.maxInputBytes) && options.maxInputBytes > 0
        ? options.maxInputBytes
        : MAX_INPUT_TAIL_BYTES;
    const exceedsBudget = Buffer.byteLength(text, "utf8") > tailBytes;
    const stripped = stripDiagnosticControlChars(text);
    const hasMarker = hasTruncationMarker(text, stripped);
    if (exceedsBudget || hasMarker || options.headTruncated === true) {
        // Fail closed whenever the leading context may have been dropped or truncated.
        return SAFE_TRUNCATED_OMISSION;
    }

    let out = scrubEmbeddedJsonInText(stripped, options, jsonDepth);
    for (const [pattern, replacement] of REDACT_RULES) {
        out = out.replace(pattern, replacement);
    }
    out = redactHomeDirectory(out, options.homeDir);
    if (options.neutralizeDirectives !== false) {
        out = neutralizeRoutingDirectives(out);
    }
    return out;
}

/**
 * Strip terminal control sequences, redact credentials/home paths (including
 * non-scalar JSON object/array values and truncated JSON fragments), and
 * optionally neutralize routing prefixes inside raw diagnostic text.
 */
function sanitizeDiagnosticText(text, options = {}) {
    return sanitizeDiagnosticTextInternal(text, options, 0);
}

function isPlainRecord(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function sanitizeSafeScalar(value, maxStringBytes = MAX_PROJECTED_STRING_BYTES) {
    if (typeof value === "number") {
        return Number.isFinite(value) ? value : undefined;
    }
    if (typeof value === "boolean") {
        return value;
    }
    if (typeof value === "string") {
        const cleaned = sanitizeDiagnosticText(value, { neutralizeDirectives: false });
        return truncateUtf8AndChars(cleaned, maxStringBytes, maxStringBytes);
    }
    return undefined;
}

/**
 * Recursively prune sensitive keys, cap string lengths, bound array sizes, and
 * DROP nodes exceeding `maxDepth` rather than returning raw unpruned values.
 */
function pruneSensitiveStructure(value, depth = 0, options = {}) {
    const maxDepth = Number.isInteger(options.maxDepth) && options.maxDepth >= 0 ? options.maxDepth : MAX_PROJECTED_DEPTH;
    const maxStringBytes = Number.isInteger(options.maxStringBytes) && options.maxStringBytes > 0
        ? options.maxStringBytes
        : MAX_PROJECTED_STRING_BYTES;
    const maxArrayLen = Number.isInteger(options.maxArrayLen) && options.maxArrayLen > 0
        ? options.maxArrayLen
        : MAX_PROJECTED_ARRAY_LEN;

    if (value === null)
        return null;
    if (value === undefined)
        return undefined;

    const scalar = sanitizeSafeScalar(value, maxStringBytes);
    if (scalar !== undefined)
        return scalar;
    if (typeof value !== "object")
        return undefined;

    // Strict hard depth limit: drop instead of returning original value.
    if (depth >= maxDepth)
        return undefined;

    if (Array.isArray(value)) {
        const nextArr = [];
        for (const item of value) {
            if (nextArr.length >= maxArrayLen)
                break;
            const pruned = pruneSensitiveStructure(item, depth + 1, options);
            if (pruned !== undefined) {
                nextArr.push(pruned);
            }
        }
        return nextArr;
    }

    if (!isPlainRecord(value))
        return undefined;

    const out = {};
    for (const [key, val] of Object.entries(value)) {
        if (SENSITIVE_KEY_RE.test(key))
            continue;
        const pruned = pruneSensitiveStructure(val, depth + 1, options);
        if (pruned !== undefined) {
            out[key] = pruned;
        }
    }
    return out;
}

function projectSafeScalarsFromRecord(record, out) {
    if (!isPlainRecord(record))
        return out;
    for (const key of SAFE_SCALAR_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(record, key) || SENSITIVE_KEY_RE.test(key))
            continue;
        const safeVal = sanitizeSafeScalar(record[key], MAX_PROJECTED_STRING_BYTES);
        if (safeVal !== undefined) {
            out[key] = safeVal;
        }
    }
    return out;
}

function sanitizeEffortStringField(rawValue, maxBytes, allowWhitespace = false) {
    if (typeof rawValue !== "string")
        return undefined;
    const rawTrimmed = rawValue.trim();
    if (!rawTrimmed || Buffer.byteLength(rawTrimmed, "utf8") > maxBytes)
        return undefined;
    if (!allowWhitespace && /\s/.test(rawTrimmed))
        return undefined;
    const cleaned = sanitizeDiagnosticText(rawTrimmed, { neutralizeDirectives: false }).trim();
    if (!cleaned ||
        cleaned === SAFE_TRUNCATED_OMISSION ||
        cleaned.includes("[redacted]") ||
        cleaned !== rawTrimmed) {
        return undefined;
    }
    return cleaned;
}

function projectSafeEffortRejection(rawRejection) {
    if (!isPlainRecord(rawRejection))
        return undefined;
    const safeValue = sanitizeEffortStringField(rawRejection.value, 64, false);
    if (!safeValue)
        return undefined;
    const projected = {
        value: safeValue,
        model: "",
        supported: [],
    };
    const safeModel = sanitizeEffortStringField(rawRejection.model, 128, false);
    if (safeModel) {
        projected.model = safeModel;
    }
    if (Array.isArray(rawRejection.supported)) {
        for (const item of rawRejection.supported) {
            if (projected.supported.length >= MAX_PROJECTED_ARRAY_LEN)
                break;
            const safeItem = sanitizeEffortStringField(item, 64, false);
            if (safeItem) {
                projected.supported.push(safeItem);
            }
        }
    }
    return projected;
}

/**
 * Explicitly project only verified retry, quota, effort-rejection, and error-code
 * metadata from a raw provider JSON envelope. Drops unknown nested structures and
 * sensitive key/value pairs. Returns `undefined` when nothing safe remains.
 */
function projectSafeParsedJson(rawJson) {
    if (!isPlainRecord(rawJson))
        return undefined;

    const projected = {};
    projectSafeScalarsFromRecord(rawJson, projected);

    for (const quotaKey of SAFE_QUOTA_CONTAINERS) {
        if (isPlainRecord(rawJson[quotaKey]) && !SENSITIVE_KEY_RE.test(quotaKey)) {
            const safeQuota = projectSafeScalarsFromRecord(rawJson[quotaKey], {});
            if (Object.keys(safeQuota).length > 0) {
                projected[quotaKey] = safeQuota;
            }
        }
    }

    if (isPlainRecord(rawJson.effortRejection)) {
        const safeRejection = projectSafeEffortRejection(rawJson.effortRejection);
        if (safeRejection) {
            projected.effortRejection = safeRejection;
        }
    }

    if (isPlainRecord(rawJson.error)) {
        const safeErr = projectSafeScalarsFromRecord(rawJson.error, {});
        for (const quotaKey of SAFE_QUOTA_CONTAINERS) {
            if (isPlainRecord(rawJson.error[quotaKey])) {
                const nestedQuota = projectSafeScalarsFromRecord(rawJson.error[quotaKey], {});
                if (Object.keys(nestedQuota).length > 0) {
                    safeErr[quotaKey] = nestedQuota;
                }
            }
        }
        if (isPlainRecord(rawJson.error.effortRejection)) {
            const nestedRejection = projectSafeEffortRejection(rawJson.error.effortRejection);
            if (nestedRejection) {
                safeErr.effortRejection = nestedRejection;
            }
        }
        if (Object.keys(safeErr).length > 0) {
            projected.error = safeErr;
        }
    }

    if (isPlainRecord(rawJson.metadata)) {
        const safeMeta = projectSafeScalarsFromRecord(rawJson.metadata, {});
        if (Object.keys(safeMeta).length > 0) {
            projected.metadata = safeMeta;
        }
    }

    if (isPlainRecord(rawJson.result)) {
        const safeResult = projectSafeScalarsFromRecord(rawJson.result, {});
        for (const quotaKey of SAFE_QUOTA_CONTAINERS) {
            if (isPlainRecord(rawJson.result[quotaKey])) {
                const nestedQuota = projectSafeScalarsFromRecord(rawJson.result[quotaKey], {});
                if (Object.keys(nestedQuota).length > 0) {
                    safeResult[quotaKey] = nestedQuota;
                }
            }
        }
        if (isPlainRecord(rawJson.result.effortRejection)) {
            const nestedRejection = projectSafeEffortRejection(rawJson.result.effortRejection);
            if (nestedRejection) {
                safeResult.effortRejection = nestedRejection;
            }
        }
        if (isPlainRecord(rawJson.result.metadata)) {
            const nestedMeta = projectSafeScalarsFromRecord(rawJson.result.metadata, {});
            if (Object.keys(nestedMeta).length > 0) {
                safeResult.metadata = nestedMeta;
            }
        }
        if (Object.keys(safeResult).length > 0) {
            projected.result = safeResult;
        }
    }

    const pruned = pruneSensitiveStructure(projected, 0, {
        maxDepth: MAX_PROJECTED_DEPTH,
        maxStringBytes: MAX_PROJECTED_STRING_BYTES,
    });
    if (!isPlainRecord(pruned) || Object.keys(pruned).length === 0) {
        return undefined;
    }
    return pruned;
}

/**
 * Return a whitelisted, credential-redacted copy of an AgentError so
 * raw secrets and arbitrary provider envelopes cannot cross logger or
 * `agent:error` IPC boundaries while keeping bounded `raw.stderr` and
 * verified retry/quota metadata intact.
 */
function sanitizeAgentErrorPayload(agentError) {
    if (!agentError || typeof agentError !== "object")
        return agentError;

    const sanitized = {};
    for (const key of AGENT_ERROR_WHITELIST_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(agentError, key) || agentError[key] === undefined)
            continue;
        if (key === "message") {
            if (typeof agentError.message === "string") {
                sanitized.message = sanitizeDiagnosticText(agentError.message, { neutralizeDirectives: false });
            }
            continue;
        }
        if (key === "raw") {
            if (isPlainRecord(agentError.raw)) {
                const safeRaw = {};
                for (const rawKey of RAW_WHITELIST_KEYS) {
                    if (!Object.prototype.hasOwnProperty.call(agentError.raw, rawKey) || agentError.raw[rawKey] === undefined)
                        continue;
                    const val = agentError.raw[rawKey];
                    if (val === null) {
                        safeRaw[rawKey] = null;
                    }
                    else if (typeof val === "string") {
                        const sanitizedVal = sanitizeDiagnosticText(val, { neutralizeDirectives: false });
                        safeRaw[rawKey] = Buffer.byteLength(sanitizedVal, "utf8") > MAX_INPUT_TAIL_BYTES
                            ? SAFE_TRUNCATED_OMISSION
                            : sanitizedVal;
                    }
                    else if (typeof val === "number") {
                        if (Number.isFinite(val)) {
                            safeRaw[rawKey] = val;
                        }
                    }
                    else if (typeof val === "boolean") {
                        safeRaw[rawKey] = val;
                    }
                    // Reject unvalidated objects/arrays in `raw`.
                }
                if (Object.keys(safeRaw).length > 0) {
                    sanitized.raw = safeRaw;
                }
            }
            continue;
        }
        if (key === "parsedJson") {
            const projectedJson = projectSafeParsedJson(agentError.parsedJson);
            if (projectedJson !== undefined) {
                sanitized.parsedJson = projectedJson;
            }
            continue;
        }
        sanitized[key] = agentError[key];
    }
    return sanitized;
}

/**
 * Extract a concise, sanitized summary from stderr text. Returns `null` when
 * there is no non-empty diagnostic content.
 */
function buildStderrSummary(stderrText, options = {}) {
    if (typeof stderrText !== "string" || !stderrText.trim())
        return null;
    const maxChars = Number.isInteger(options.maxChars) && options.maxChars > 0 ? options.maxChars : DEFAULT_MAX_CHARS;
    const maxBytes = Number.isInteger(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : DEFAULT_MAX_BYTES;
    const maxLines = Number.isInteger(options.maxLines) && options.maxLines > 0 ? options.maxLines : DEFAULT_MAX_LINES;
    const tailBytes = Number.isInteger(options.maxInputBytes) && options.maxInputBytes > 0
        ? options.maxInputBytes
        : MAX_INPUT_TAIL_BYTES;

    if (options.headTruncated === true) {
        return SAFE_TRUNCATED_OMISSION;
    }

    const strippedInput = stripDiagnosticControlChars(stderrText);
    const hasMarker = hasTruncationMarker(stderrText, strippedInput);
    const exceedsBudget = Buffer.byteLength(stderrText, "utf8") > tailBytes;

    let sanitized;
    if (hasMarker) {
        if (options.verifiedCleanHead !== true) {
            return SAFE_TRUNCATED_OMISSION;
        }
        const markerLine = TRUNCATED_HEAD_MARKER + "\n";
        if (!strippedInput.startsWith(markerLine)) {
            return SAFE_TRUNCATED_OMISSION;
        }
        const retainedBody = strippedInput.slice(markerLine.length);
        if (!retainedBody.trim()) {
            return null;
        }
        if (Buffer.byteLength(retainedBody, "utf8") > tailBytes ||
            retainedBody.includes(TRUNCATED_HEAD_MARKER) ||
            hasUnclosedOrClippedStructure(retainedBody)) {
            return SAFE_TRUNCATED_OMISSION;
        }
        sanitized = sanitizeDiagnosticText(retainedBody, options);
    }
    else if (exceedsBudget) {
        const tail = (0, bufferUtils_1.trimTailUtf8Bytes)(stderrText, tailBytes);
        const firstNl = tail.indexOf("\n");
        if (firstNl === -1) {
            return SAFE_TRUNCATED_OMISSION;
        }
        const cutOffset = stderrText.length - tail.length;
        const droppedHead = stderrText.slice(0, cutOffset + firstNl + 1);
        const retainedBody = tail.slice(firstNl + 1);
        if (!(0, bufferUtils_1.isSafeClippedHead)(droppedHead) ||
            hasUnclosedOrClippedStructure(retainedBody) ||
            retainedBody.includes(TRUNCATED_HEAD_MARKER)) {
            return SAFE_TRUNCATED_OMISSION;
        }
        if (!retainedBody.trim()) {
            return null;
        }
        sanitized = sanitizeDiagnosticText(retainedBody, options);
    }
    else {
        sanitized = sanitizeDiagnosticText(stderrText, options);
    }
    const rawLines = sanitized
        .split("\n")
        .map((line) => line.replace(/[ \t]+/g, " ").trim())
        .filter(Boolean);

    if (rawLines.length === 0)
        return null;

    const deduped = [];
    for (const line of rawLines) {
        if (deduped[deduped.length - 1] !== line) {
            deduped.push(line);
        }
    }

    const matched = deduped.filter((line) => ERROR_LINE_RE.test(line));
    const selected = (matched.length > 0 ? matched.slice(-maxLines) : deduped.slice(-maxLines)).join(" | ");
    const capped = truncateUtf8AndChars(selected, maxChars, maxBytes).trim();
    return capped || null;
}
