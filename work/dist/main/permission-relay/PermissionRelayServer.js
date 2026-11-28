"use strict";
/**
 * PermissionRelayServer: a Maestro-owned unix-domain socket (named pipe on
 * Windows) that the stdio MCP bridge dials back to.
 *
 * Security model: the socket file is created with 0600 permissions in the
 * app's userData dir, so only the current OS user can connect - filesystem
 * permissions are the auth boundary. There is NO TCP port and NO network
 * surface. Every message additionally carries a per-spawn token; an unknown
 * token is rejected. This is deliberately different from
 * `src/main/web-server/WebServer.ts`, which binds 0.0.0.0 and must not be
 * reused for permission decisions.
 *
 * The server is transport-only: it forwards each request to an injected
 * `onRequest` callback (which surfaces it to the renderer) and awaits the
 * user's decision via the registry's pending map. It has no Electron
 * dependency, which keeps it unit-testable.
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
exports.permissionRelayServer = exports.PermissionRelayServer = void 0;
const net = __importStar(require("net"));
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const crypto_1 = require("crypto");
const logger_1 = require("../utils/logger");
const registry_1 = require("./registry");
const question_request_1 = require("./question-request");
const LOG_CONTEXT = '[PermissionRelay]';
class PermissionRelayServer {
    constructor() {
        this.server = null;
        this.socketPath = null;
        this.onRequest = null;
        this.starting = null;
    }
    /** Set the callback that surfaces requests to the user (renderer). */
    setOnRequest(cb) {
        this.onRequest = cb;
    }
    /** True once the socket is listening. */
    isRunning() {
        return this.server !== null && this.socketPath !== null;
    }
    /**
     * Lazily start the socket. Idempotent: concurrent callers share one start.
     * Returns the socket path (or named-pipe path on Windows) to embed in the
     * bridge env.
     */
    async ensureStarted(userDataDir) {
        if (this.socketPath && this.server) {
            return this.socketPath;
        }
        if (this.starting) {
            return this.starting;
        }
        this.starting = this.start(userDataDir).finally(() => {
            this.starting = null;
        });
        return this.starting;
    }
    resolveSocketPath(userDataDir) {
        if (process.platform === 'win32') {
            // Named pipes are per-user by default ACL; unique per app instance.
            return `\\\\.\\pipe\\maestro-permission-relay-${process.pid}`;
        }
        // Prefer userData, but macOS caps unix socket paths at ~104 bytes. Fall
        // back to tmpdir when the userData-based path would be too long.
        const preferred = path.join(userDataDir, 'permission-relay.sock');
        if (preferred.length <= 100) {
            return preferred;
        }
        return path.join(os.tmpdir(), `maestro-relay-${process.pid}.sock`);
    }
    async start(userDataDir) {
        const socketPath = this.resolveSocketPath(userDataDir);
        // Remove any stale socket file from a previous unclean shutdown.
        if (process.platform !== 'win32') {
            try {
                fs.unlinkSync(socketPath);
            }
            catch {
                // Not present - fine.
            }
        }
        const server = net.createServer((socket) => this.handleConnection(socket));
        // Create the socket with 0600 from the start. listen() creates the socket
        // file immediately, so a later chmod leaves a window where another local
        // user could connect (on a permissive umask like 022). Constraining the
        // umask around listen() makes the file restrictive at creation time; the
        // chmod below is a belt-and-suspenders backstop. Not applicable on win32
        // (named pipes are per-user by ACL and umask has no effect).
        const prevUmask = process.platform !== 'win32' ? process.umask(0o177) : undefined;
        try {
            await new Promise((resolve, reject) => {
                server.once('error', reject);
                server.listen(socketPath, () => {
                    server.removeListener('error', reject);
                    resolve();
                });
            });
        }
        finally {
            if (prevUmask !== undefined) {
                process.umask(prevUmask);
            }
        }
        // Backstop: ensure 0600 even if the umask path was ineffective.
        if (process.platform !== 'win32') {
            try {
                fs.chmodSync(socketPath, 0o600);
            }
            catch (e) {
                logger_1.logger.warn('Failed to chmod relay socket to 0600', LOG_CONTEXT, {
                    socketPath,
                    error: e instanceof Error ? e.message : String(e),
                });
            }
        }
        this.server = server;
        this.socketPath = socketPath;
        logger_1.logger.info('Permission relay socket listening', LOG_CONTEXT, { socketPath });
        return socketPath;
    }
    handleConnection(socket) {
        let buffer = '';
        socket.setEncoding('utf8');
        socket.on('data', (chunk) => {
            buffer += chunk;
            let newlineIndex;
            while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
                const line = buffer.slice(0, newlineIndex).trim();
                buffer = buffer.slice(newlineIndex + 1);
                if (line.length === 0) {
                    continue;
                }
                this.handleLine(socket, line);
            }
        });
        socket.on('error', (err) => {
            logger_1.logger.debug('Relay socket connection error', LOG_CONTEXT, { error: err.message });
        });
    }
    handleLine(socket, line) {
        let msg;
        try {
            msg = JSON.parse(line);
        }
        catch {
            logger_1.logger.warn('Relay received unparseable line', LOG_CONTEXT);
            return;
        }
        if (msg.type === 'hello') {
            const ok = (0, registry_1.lookupBinding)(msg.token) !== undefined;
            this.send(socket, {
                type: 'hello-ack',
                ok,
                ...(ok ? {} : { error: 'unknown token' }),
            });
            return;
        }
        if (msg.type === 'permission-request') {
            void this.handlePermissionRequest(socket, msg);
            return;
        }
    }
    async handlePermissionRequest(socket, msg) {
        const binding = (0, registry_1.lookupBinding)(msg.token);
        // The bridge's `requestId` is its local correlation id; echo it back so
        // the bridge can match the response to its outstanding tools/call.
        const bridgeRequestId = msg.requestId;
        if (!binding) {
            // Unknown/expired token: deny. Never leak that the token was invalid
            // as an "allow".
            this.send(socket, {
                type: 'permission-response',
                requestId: bridgeRequestId,
                decision: { behavior: 'deny', message: 'Unrecognized permission relay token.' },
            });
            return;
        }
        if (!this.onRequest) {
            // No UI wired: fail closed.
            this.send(socket, {
                type: 'permission-response',
                requestId: bridgeRequestId,
                decision: { behavior: 'deny', message: 'Permission UI unavailable.' },
            });
            return;
        }
        // Server-side globally-unique id used as the pending key + renderer id.
        const requestId = (0, crypto_1.randomUUID)();
        const input = msg.input ?? {};
        // AskUserQuestion is surfaced as a question picker, not an allow/deny
        // prompt. Ordinary tools return null here and stay byte-for-byte unchanged.
        const questionFields = (0, question_request_1.parseQuestionRequest)(msg.toolName, input);
        const request = {
            requestId,
            token: msg.token,
            sessionId: binding.sessionId,
            tabId: binding.tabId,
            toolName: msg.toolName,
            input,
            createdAt: Date.now(),
            ...(questionFields ?? {}),
        };
        const decisionPromise = (0, registry_1.createPending)(requestId, msg.token);
        this.onRequest(request);
        const decision = await decisionPromise;
        this.send(socket, {
            type: 'permission-response',
            requestId: bridgeRequestId,
            decision,
        });
    }
    send(socket, msg) {
        if (socket.destroyed) {
            return;
        }
        try {
            socket.write(JSON.stringify(msg) + '\n');
        }
        catch (e) {
            logger_1.logger.debug('Failed to write to relay socket', LOG_CONTEXT, {
                error: e instanceof Error ? e.message : String(e),
            });
        }
    }
    /** Stop the server and remove the socket file. */
    stop() {
        if (this.server) {
            this.server.close();
            this.server = null;
        }
        if (this.socketPath && process.platform !== 'win32') {
            try {
                fs.unlinkSync(this.socketPath);
            }
            catch {
                // Already gone.
            }
        }
        this.socketPath = null;
    }
}
exports.PermissionRelayServer = PermissionRelayServer;
/** Singleton used by the main process. */
exports.permissionRelayServer = new PermissionRelayServer();
