"use strict";
/**
 * Stdio MCP bridge for the Claude Code permission relay.
 *
 * Claude Code spawns this script as an MCP server (via `--mcp-config`) and is
 * told to use its `approve` tool for permission prompts (via
 * `--permission-prompt-tool`). When Claude wants to run a non-allowed tool it
 * calls `approve`; this bridge forwards the request over a unix-domain socket
 * to the Maestro main process, waits for the user's decision, and returns it.
 *
 * Runs as a standalone Node process (under Electron via ELECTRON_RUN_AS_NODE),
 * so it must use ONLY Node builtins. It imports runtime constants from
 * `./types`, which is likewise builtins-only, keeping the compiled
 * `dist/main/permission-relay/bridge.js` self-contained.
 *
 * PROTOCOL DISCIPLINE: stdout carries ONLY newline-delimited JSON-RPC. All
 * diagnostics go to stderr.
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
const net = __importStar(require("net"));
const types_1 = require("./types");
const PROTOCOL_VERSION_DEFAULT = '2024-11-05';
const SERVER_INFO = { name: 'maestro-permissions', version: '1.0.0' };
function logStderr(message) {
    process.stderr.write(`[maestro-relay-bridge] ${message}\n`);
}
// --- JSON-RPC output (stdout) ---
function writeMessage(msg) {
    process.stdout.write(JSON.stringify(msg) + '\n');
}
function writeResult(id, result) {
    writeMessage({ jsonrpc: '2.0', id, result });
}
function writeError(id, code, message) {
    writeMessage({ jsonrpc: '2.0', id, error: { code, message } });
}
// --- Socket to Maestro ---
const socketPath = process.env[types_1.RELAY_SOCKET_ENV];
const token = process.env[types_1.RELAY_TOKEN_ENV];
let socket = null;
let socketReady = null;
let localReqCounter = 0;
const pending = new Map();
function connectSocket() {
    if (socketReady) {
        return socketReady;
    }
    socketReady = new Promise((resolve, reject) => {
        if (!socketPath || !token) {
            reject(new Error('relay socket path/token missing from env'));
            return;
        }
        const s = net.createConnection(socketPath);
        s.setEncoding('utf8');
        let buffer = '';
        s.on('connect', () => {
            socket = s;
            sendToServer(s, { type: 'hello', token });
            resolve(s);
        });
        s.on('data', (chunk) => {
            buffer += chunk;
            let idx;
            while ((idx = buffer.indexOf('\n')) !== -1) {
                const line = buffer.slice(0, idx).trim();
                buffer = buffer.slice(idx + 1);
                if (line.length > 0) {
                    handleServerLine(line);
                }
            }
        });
        s.on('error', (err) => {
            logStderr(`socket error: ${err.message}`);
            reject(err);
        });
        s.on('close', () => {
            socket = null;
            socketReady = null;
            // Deny anything still waiting - the relay is gone.
            for (const [, resolvePending] of pending) {
                resolvePending({ behavior: 'deny', message: 'Permission relay disconnected.' });
            }
            pending.clear();
        });
    });
    return socketReady;
}
function sendToServer(s, msg) {
    s.write(JSON.stringify(msg) + '\n');
}
function handleServerLine(line) {
    let msg;
    try {
        msg = JSON.parse(line);
    }
    catch {
        logStderr('unparseable line from server');
        return;
    }
    if (msg.type === 'permission-response') {
        const resolvePending = pending.get(msg.requestId);
        if (resolvePending) {
            pending.delete(msg.requestId);
            resolvePending(msg.decision);
        }
    }
    // hello-ack is informational; nothing to do.
}
/** Forward a permission request to Maestro and await the decision. */
async function requestDecision(toolName, input) {
    let s;
    try {
        s = await connectSocket();
    }
    catch (e) {
        return {
            behavior: 'deny',
            message: `Could not reach Maestro permission relay: ${e instanceof Error ? e.message : String(e)}`,
        };
    }
    const requestId = `b${++localReqCounter}`;
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            pending.delete(requestId);
            resolve({ behavior: 'deny', message: 'Permission request timed out.' });
        }, types_1.RELAY_DECISION_TIMEOUT_MS + 5000);
        if (typeof timer.unref === 'function') {
            timer.unref();
        }
        pending.set(requestId, (decision) => {
            clearTimeout(timer);
            resolve(decision);
        });
        sendToServer(s, {
            type: 'permission-request',
            token: token,
            requestId,
            toolName,
            input,
        });
    });
}
// --- MCP request handling (stdin) ---
async function handleRpc(msg) {
    const { id, method, params } = msg;
    // Notifications (no id) require no response.
    if (id === undefined || id === null) {
        return;
    }
    switch (method) {
        case 'initialize': {
            const clientProtocol = params?.protocolVersion ?? PROTOCOL_VERSION_DEFAULT;
            writeResult(id, {
                protocolVersion: clientProtocol,
                capabilities: { tools: {} },
                serverInfo: SERVER_INFO,
            });
            return;
        }
        case 'ping': {
            writeResult(id, {});
            return;
        }
        case 'tools/list': {
            writeResult(id, {
                tools: [
                    {
                        name: types_1.RELAY_MCP_TOOL_NAME,
                        description: 'Maestro permission prompt. Routes Claude Code tool-permission ' +
                            'requests to the Maestro UI for an interactive allow/deny decision.',
                        inputSchema: {
                            type: 'object',
                            properties: {
                                tool_name: {
                                    type: 'string',
                                    description: 'The tool Claude is requesting permission to use.',
                                },
                                input: {
                                    type: 'object',
                                    description: 'The proposed input for that tool.',
                                },
                            },
                            required: ['tool_name', 'input'],
                        },
                    },
                ],
            });
            return;
        }
        case 'tools/call': {
            const name = params?.name;
            const args = params?.arguments ?? {};
            if (name !== types_1.RELAY_MCP_TOOL_NAME) {
                writeError(id, -32602, `Unknown tool: ${String(name)}`);
                return;
            }
            const toolName = args.tool_name ?? 'unknown';
            const toolInput = args.input ?? {};
            const decision = await requestDecision(toolName, toolInput);
            // The permission-prompt-tool contract: result text is the JSON of the
            // PermissionResult. On allow, echo the (unchanged) input as updatedInput.
            const payload = decision.behavior === 'allow'
                ? { behavior: 'allow', updatedInput: decision.updatedInput ?? toolInput }
                : { behavior: 'deny', message: decision.message };
            writeResult(id, {
                content: [{ type: 'text', text: JSON.stringify(payload) }],
            });
            return;
        }
        default: {
            writeError(id, -32601, `Method not found: ${String(method)}`);
            return;
        }
    }
}
function main() {
    let buffer = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
        buffer += chunk;
        let idx;
        while ((idx = buffer.indexOf('\n')) !== -1) {
            const line = buffer.slice(0, idx).trim();
            buffer = buffer.slice(idx + 1);
            if (line.length === 0) {
                continue;
            }
            let msg;
            try {
                msg = JSON.parse(line);
            }
            catch {
                logStderr('unparseable rpc line from stdin');
                continue;
            }
            void handleRpc(msg);
        }
    });
    process.stdin.on('end', () => {
        if (socket) {
            socket.end();
        }
        process.exit(0);
    });
    logStderr('bridge started');
}
main();
