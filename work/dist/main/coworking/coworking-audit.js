"use strict";
/**
 * Audit trail for coworking tool calls (browser AND terminal).
 *
 * Every coworking tool dispatched by the bridge is recorded (invoked or denied)
 * so users can see what agents did to their browser tabs and terminals. The sink
 * is wired once at main bootstrap (`createDefaultBrowserAuditSink`: a system-log
 * line plus a best-effort JSONL append under userData). `recordBrowserAudit` is
 * a no-op until a sink is set, so unit tests stay isolated and can inject a
 * capturing sink.
 *
 * Redaction: page/terminal content is never recorded; free-form `eval` code and
 * typed text are reduced to lengths; navigate/newTab URLs are stripped to
 * origin+path (query strings and fragments, where auth tokens live, are
 * reduced to character counts). The JSONL sink is written owner-only (0600).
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
exports.setBrowserAuditSink = setBrowserAuditSink;
exports.recordBrowserAudit = recordBrowserAudit;
exports.redactBrowserOpDetail = redactBrowserOpDetail;
exports.createDefaultBrowserAuditSink = createDefaultBrowserAuditSink;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const electron_1 = require("electron");
const logger_1 = require("../utils/logger");
const sentry_1 = require("../utils/sentry");
let sink = null;
/** Wire the audit sink. Called once at main bootstrap; tests inject a capturing sink. */
function setBrowserAuditSink(custom) {
    sink = custom;
}
/** Record one coworking browser tool call. No-op until a sink is wired. */
function recordBrowserAudit(entry) {
    if (!sink)
        return;
    sink(entry);
}
/** Redacted one-line summary of an interaction op for the audit detail field. */
function redactBrowserOpDetail(op) {
    switch (op.kind) {
        case 'navigate':
            return `url=${redactUrl(op.url)}`;
        case 'click':
            return `selector=${op.selector.slice(0, 120)}`;
        case 'type':
            return `selector=${op.selector.slice(0, 120)} textLen=${op.text.length}`;
        case 'eval':
            return `codeLen=${op.code.length}`;
        case 'waitFor':
            return `selector=${op.selector.slice(0, 120)}${op.timeoutMs !== undefined ? ` timeoutMs=${op.timeoutMs}` : ''}`;
        case 'newTab':
            return `${op.url !== undefined ? `url=${redactUrl(op.url)}` : 'url=<default>'}${op.ephemeral ? ' ephemeral' : ''}`;
        default:
            return '';
    }
}
/** Strip query string and fragment from a URL before it hits the audit log,
 *  that's where session tokens and magic-link secrets live. Non-URL navigate
 *  targets (search text) are reduced to a character count: free-form search
 *  queries can carry secrets just like query strings, so they never log verbatim. */
function redactUrl(raw) {
    try {
        const u = new URL(raw);
        const query = u.search.length > 1 ? ` queryChars=${u.search.length - 1}` : '';
        const hash = u.hash.length > 1 ? ` hashChars=${u.hash.length - 1}` : '';
        return `${u.origin}${u.pathname}${query}${hash}`;
    }
    catch {
        return `<non-url textChars=${raw.length}>`;
    }
}
/** Soft cap on the JSONL audit file. Past this size we stop appending rather
 *  than rotate: the trail is best-effort, and rotating on the main process
 *  would cost more than the lost lines are worth. */
const MAX_AUDIT_FILE_BYTES = 5 * 1024 * 1024;
/** Best-effort, non-blocking append of one audit line. Skips the write once the
 *  file passes the soft size cap. Never rejects: failures go to Sentry so a
 *  disk/permission error can't crash the main process. */
async function appendAuditLine(file, line) {
    try {
        const existing = await fs.promises.stat(file).catch(() => null);
        if (existing && existing.size >= MAX_AUDIT_FILE_BYTES)
            return;
        // mode 0600 applies when the file is first created so the audit trail
        // isn't world/group-readable.
        await fs.promises.appendFile(file, line, { mode: 0o600 });
    }
    catch (err) {
        (0, sentry_1.captureException)(err instanceof Error ? err : new Error(String(err)), {
            operation: 'coworking:browserAudit',
        });
    }
}
/** Default sink: a system-log line (visible in the Log Viewer) plus a best-effort
 *  JSONL append under userData. */
function createDefaultBrowserAuditSink() {
    return (entry) => {
        const op = entry.opKind ? `:${entry.opKind}` : '';
        const detail = entry.detail ? ` ${entry.detail}` : '';
        logger_1.logger.info(`[Coworking][Browser] ${entry.status} ${entry.tool}${op} session=${entry.sessionId}${entry.agentType ? ' agent=' + entry.agentType : ''}${detail}`, 'Coworking');
        const file = path.join(electron_1.app.getPath('userData'), 'coworking-browser-audit.jsonl');
        // Fire-and-forget: appending must never block the Electron main event
        // loop on a coworking tool call. Errors are captured inside appendAuditLine.
        void appendAuditLine(file, JSON.stringify(entry) + '\n');
    };
}
