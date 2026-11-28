"use strict";
/**
 * Shared local HTTP listener for `webhook.received` Cue subscriptions.
 *
 * One process-wide listener serves every webhook subscription across every
 * agent, because a port can only be bound once. Subscriptions register a path
 * segment plus their own authentication material; the server fans a delivery
 * out to every registration on that path that authenticates successfully.
 * That keeps two projects on the same machine from reading each other's
 * payloads even though they share a socket.
 *
 * Lifecycle is refcounted: the socket is opened on the first registration and
 * closed once the last one unregisters, so a user with no webhook pipelines
 * never has a listening port at all.
 *
 * Security posture:
 *  - Binds to 127.0.0.1 unless `MAESTRO_CUE_WEBHOOK_HOST` says otherwise. To
 *    take deliveries from the internet, front the loopback port with a tunnel
 *    (ngrok, cloudflared) or reverse proxy rather than exposing it directly.
 *  - Every registration must carry a secret. Requests are authenticated with
 *    a timing-safe comparison, either by presented secret or by HMAC-SHA256
 *    over the raw body (GitHub / GitLab `sha256=<hex>` style).
 *  - Auth material is stripped from the headers that reach the event payload,
 *    so secrets never land in a prompt, the activity log, or the Cue DB.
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
exports.DEFAULT_CUE_WEBHOOK_PORT = void 0;
exports.getCueWebhookPort = getCueWebhookPort;
exports.getCueWebhookHost = getCueWebhookHost;
exports.buildCueWebhookUrl = buildCueWebhookUrl;
exports.handleCueWebhookRequest = handleCueWebhookRequest;
exports.registerCueWebhook = registerCueWebhook;
exports.resetCueWebhookServerForTests = resetCueWebhookServerForTests;
const crypto = __importStar(require("crypto"));
const http = __importStar(require("http"));
const cue_1 = require("../../shared/cue");
const sentry_1 = require("../utils/sentry");
/** Default port for the Cue webhook listener. Override with `MAESTRO_CUE_WEBHOOK_PORT`. */
exports.DEFAULT_CUE_WEBHOOK_PORT = 17997;
/** Reject bodies larger than this outright - a webhook payload that big is a
 *  misconfiguration, and buffering it would let an unauthenticated caller
 *  balloon main-process memory before we ever check the secret. */
const MAX_BODY_BYTES = 1024 * 1024;
/** After a 413, how much more of an oversized body we will read and throw away
 *  so the answer reaches the sender (closing a socket with unread input makes
 *  TCP reset it, which can discard the 413 in flight). Past this, or past
 *  {@link OVERSIZE_DRAIN_MS}, the connection is simply dropped. */
const OVERSIZE_DRAIN_BYTES = 8 * MAX_BODY_BYTES;
const OVERSIZE_DRAIN_MS = 5000;
/** Raw body retained on the event payload. Payloads are persisted with the run,
 *  so the full megabyte is not worth keeping once filters have run. */
const MAX_STORED_RAW_BODY = 64 * 1024;
/** Bind hosts that keep the listener on the local machine. Anything else gets
 *  a warning at startup, since it exposes an agent trigger to the network. */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
/** Headers that carry authentication material and must never reach a payload. */
const REDACTED_HEADERS = new Set([
    'authorization',
    'proxy-authorization',
    'cookie',
    'x-maestro-cue-secret',
]);
const registrations = new Set();
let server = null;
/** Port the socket actually bound to. Differs from the configured port only
 *  when the user asked for `0` (OS-assigned). Null until `listen` succeeds. */
let boundPort = null;
/** Set once we fail to bind so a broken port doesn't log on every delivery
 *  attempt or retry-storm across session refreshes. */
let bindFailed = false;
/**
 * Configured listener port. Invalid env values fall back to the default.
 * `0` is honored as "let the OS pick a free port", matching the convention
 * `WebServer` already uses; {@link buildCueWebhookUrl} then reports whatever
 * port the socket actually landed on.
 */
function getCueWebhookPort() {
    const raw = process.env.MAESTRO_CUE_WEBHOOK_PORT;
    if (!raw)
        return exports.DEFAULT_CUE_WEBHOOK_PORT;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
        return exports.DEFAULT_CUE_WEBHOOK_PORT;
    }
    return parsed;
}
/** Resolved bind host. Loopback unless the user explicitly widens it. */
function getCueWebhookHost() {
    const raw = process.env.MAESTRO_CUE_WEBHOOK_HOST?.trim();
    return raw ? raw : '127.0.0.1';
}
/** Delivery URL for a path, for display in logs and the pipeline editor.
 *  Prefers the port the socket actually bound to, which is the only useful
 *  value when the user configured port `0`. */
function buildCueWebhookUrl(path) {
    return `http://${getCueWebhookHost()}:${boundPort ?? getCueWebhookPort()}/cue/${path}`;
}
/**
 * Compare two secrets without leaking length or content through timing.
 * `timingSafeEqual` requires equal-length buffers, so both sides are hashed
 * first - that makes every comparison fixed-width regardless of input.
 */
function secureEquals(a, b) {
    const ha = crypto.createHash('sha256').update(a).digest();
    const hb = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(ha, hb);
}
/**
 * Does this delivery authenticate against `reg`?
 *
 * HMAC mode (registration has `signatureHeader`) compares an HMAC-SHA256 of
 * the raw body, accepting both the bare hex digest and the `sha256=<hex>`
 * prefix GitHub and GitLab send. Otherwise the secret must be presented
 * directly via `X-Maestro-Cue-Secret` or `Authorization: Bearer`.
 *
 * The HMAC is taken over the received *bytes*, not a decoded string. Senders
 * sign the wire bytes, and round-tripping a non-UTF-8 body through
 * `toString('utf8')` substitutes U+FFFD for invalid sequences - re-encoding
 * that would produce a different digest and reject a legitimately signed
 * delivery.
 */
function authenticates(reg, headers, rawBody) {
    if (reg.signatureHeader) {
        const presented = headers[reg.signatureHeader.toLowerCase()];
        if (typeof presented !== 'string' || presented.length === 0)
            return false;
        const digest = crypto.createHmac('sha256', reg.secret).update(rawBody).digest('hex');
        const stripped = presented.startsWith('sha256=')
            ? presented.slice('sha256='.length)
            : presented;
        return secureEquals(stripped, digest);
    }
    const direct = headers['x-maestro-cue-secret'];
    if (typeof direct === 'string' && secureEquals(direct, reg.secret))
        return true;
    const auth = headers.authorization;
    if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
        return secureEquals(auth.slice('Bearer '.length), reg.secret);
    }
    return false;
}
/** Copy request headers, dropping auth material and this registration's
 *  signature header so nothing sensitive reaches the event payload. */
function sanitizeHeaders(headers, signatureHeader) {
    const signature = signatureHeader?.toLowerCase();
    const out = {};
    for (const [key, value] of Object.entries(headers)) {
        if (value === undefined)
            continue;
        if (REDACTED_HEADERS.has(key) || key === signature)
            continue;
        out[key] = Array.isArray(value) ? value.join(', ') : value;
    }
    return out;
}
/** Vendor event name, best-effort across the common webhook providers. */
function resolveVendorEvent(headers) {
    const candidates = ['x-maestro-event', 'x-github-event', 'x-gitlab-event', 'x-event-key'];
    for (const key of candidates) {
        const value = headers[key];
        if (typeof value === 'string' && value.length > 0)
            return value;
    }
    return '';
}
/** Vendor delivery id, falling back to a locally generated one. */
function resolveDeliveryId(headers) {
    const candidates = ['x-github-delivery', 'x-request-id', 'x-maestro-delivery'];
    for (const key of candidates) {
        const value = headers[key];
        if (typeof value === 'string' && value.length > 0)
            return value;
    }
    return crypto.randomUUID();
}
function respond(res, status, body, options = {}) {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        ...(options.closeConnection ? { connection: 'close' } : {}),
    });
    res.end(payload);
}
/** Read the request body, aborting once it exceeds {@link MAX_BODY_BYTES}. */
function readBody(req) {
    return new Promise((resolve) => {
        const chunks = [];
        let size = 0;
        let settled = false;
        const settle = (result) => {
            if (settled)
                return;
            settled = true;
            resolve(result);
        };
        req.on('data', (chunk) => {
            size += chunk.length;
            if (settled) {
                // Draining the remainder of an oversized body (see OVERSIZE_DRAIN_BYTES).
                if (size > OVERSIZE_DRAIN_BYTES)
                    req.destroy();
                return;
            }
            if (size > MAX_BODY_BYTES) {
                // Stop buffering but do NOT destroy yet: tearing the socket down
                // here kills it before the 413 is written, and the sender sees a
                // reset connection instead of the documented answer. The rest is
                // drained (bounded) and the caller answers 413.
                settle({ kind: 'too-large' });
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => settle({ kind: 'ok', body: Buffer.concat(chunks) }));
        req.on('error', () => settle({ kind: 'stream-error' }));
    });
}
/**
 * Handle one inbound request. Exported for tests so the routing, auth, and
 * fan-out rules can be exercised without binding a real socket.
 */
async function handleCueWebhookRequest(req, res) {
    if (req.method !== 'POST') {
        respond(res, 405, { error: 'Only POST is accepted' });
        return;
    }
    // `req.url` is path + query; the query string is not part of the route.
    const pathname = (req.url ?? '').split('?')[0];
    const match = /^\/cue\/(.+)$/.exec(pathname);
    if (!match) {
        respond(res, 404, { error: 'Unknown webhook path' });
        return;
    }
    // A malformed percent-escape (`/cue/%`) makes decodeURIComponent throw. That
    // is a bad request, not a server fault - treat it as an unknown path rather
    // than letting it surface as a 500 and a Sentry report.
    let decoded;
    try {
        decoded = decodeURIComponent(match[1]);
    }
    catch {
        respond(res, 404, { error: 'Unknown webhook path' });
        return;
    }
    const path = (0, cue_1.normalizeWebhookPath)(decoded);
    const targets = [...registrations].filter((reg) => reg.path === path);
    if (targets.length === 0) {
        respond(res, 404, { error: 'Unknown webhook path' });
        return;
    }
    const read = await readBody(req);
    if (read.kind === 'too-large') {
        // Answer, then let the bounded drain in readBody finish the upload so
        // the 413 is not lost to a reset; drop the connection if it drags on.
        respond(res, 413, { error: 'Payload too large' }, { closeConnection: true });
        const drainTimer = setTimeout(() => req.destroy(), OVERSIZE_DRAIN_MS);
        drainTimer.unref?.();
        req.once('end', () => clearTimeout(drainTimer));
        req.once('close', () => clearTimeout(drainTimer));
        return;
    }
    if (read.kind === 'stream-error') {
        respond(res, 400, { error: 'Could not read request body' });
        return;
    }
    const rawBody = read.body;
    const authenticated = targets.filter((reg) => authenticates(reg, req.headers, rawBody));
    if (authenticated.length === 0) {
        // Log against every subscription on this path: the operator needs to
        // know which pipeline was targeted by a rejected delivery.
        for (const reg of targets) {
            reg.onLog('warn', `[CUE] webhook delivery to "/cue/${path}" rejected (bad secret)`);
        }
        respond(res, 401, { error: 'Unauthorized' });
        return;
    }
    // Decode to text only now that the signature has been checked against the
    // original bytes. Truncation is applied on the byte buffer so a body that
    // straddles the cap can't be cut mid-codepoint.
    const decodedBody = rawBody.toString('utf8');
    // Parse once and share the result: JSON.parse on a megabyte per matching
    // subscription is wasted work, and every consumer wants the same object.
    let parsed = null;
    try {
        parsed = decodedBody.length > 0 ? JSON.parse(decodedBody) : null;
    }
    catch {
        // Non-JSON bodies (form posts, plain text) are legitimate - the raw body
        // still reaches the prompt via {{CUE_WEBHOOK_BODY}}.
        parsed = null;
    }
    const event = resolveVendorEvent(req.headers);
    const deliveryId = resolveDeliveryId(req.headers);
    const receivedAt = new Date().toISOString();
    const truncatedRaw = rawBody.length > MAX_STORED_RAW_BODY
        ? rawBody.subarray(0, MAX_STORED_RAW_BODY).toString('utf8')
        : decodedBody;
    for (const reg of authenticated) {
        reg.onDelivery({
            path,
            event,
            deliveryId,
            receivedAt,
            headers: sanitizeHeaders(req.headers, reg.signatureHeader),
            body: parsed,
            rawBody: truncatedRaw,
        });
    }
    respond(res, 202, { accepted: authenticated.length });
}
/** Open the shared socket if it isn't already listening. */
function ensureServerStarted(onLog) {
    if (server || bindFailed)
        return;
    const port = getCueWebhookPort();
    const host = getCueWebhookHost();
    const instance = http.createServer((req, res) => {
        void handleCueWebhookRequest(req, res).catch((err) => {
            // A throw here means a bug in our own handler, not a bad request -
            // answer the caller and report it rather than hanging the socket.
            respond(res, 500, { error: 'Internal error' });
            void (0, sentry_1.captureException)(err, { operation: 'cueWebhookRequest' });
        });
    });
    instance.on('error', (err) => {
        bindFailed = true;
        server = null;
        boundPort = null;
        const detail = err.code === 'EADDRINUSE'
            ? `port ${port} is already in use - set MAESTRO_CUE_WEBHOOK_PORT to a free port and restart Maestro`
            : err.message;
        onLog('error', `[CUE] webhook listener failed to start: ${detail}`);
    });
    instance.listen(port, host, () => {
        const address = instance.address();
        boundPort = address && typeof address === 'object' ? address.port : port;
        onLog('cue', `[CUE] webhook listener started on http://${host}:${boundPort}/cue/`);
        // Binding past loopback puts an agent trigger on the network. It's a
        // supported choice, but a silent one is a footgun - say so once, at the
        // moment it takes effect.
        if (!LOOPBACK_HOSTS.has(host)) {
            onLog('warn', `[CUE] webhook listener is bound to ${host}, not loopback - any host that can reach this port may trigger agents (secrets still required). Prefer 127.0.0.1 behind a tunnel or reverse proxy.`);
        }
    });
    server = instance;
}
/** Close the shared socket once nothing is registered against it. */
function stopServerIfIdle() {
    if (registrations.size > 0 || !server)
        return;
    const instance = server;
    server = null;
    boundPort = null;
    bindFailed = false;
    instance.close();
}
/**
 * Register a webhook subscription with the shared listener.
 *
 * Returns an unregister function; the trigger source calls it from `stop()`,
 * which also tears the socket down when it removes the last registration.
 */
function registerCueWebhook(reg) {
    registrations.add(reg);
    ensureServerStarted(reg.onLog);
    let released = false;
    return () => {
        if (released)
            return; // idempotent - trigger source stop() may repeat
        released = true;
        registrations.delete(reg);
        stopServerIfIdle();
    };
}
/** Test-only: drop all registrations and close the socket. */
function resetCueWebhookServerForTests() {
    registrations.clear();
    bindFailed = false;
    boundPort = null;
    if (server) {
        server.close();
        server = null;
    }
}
