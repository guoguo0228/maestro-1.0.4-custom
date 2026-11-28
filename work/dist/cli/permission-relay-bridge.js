"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// src/main/permission-relay/bridge.ts
var net = __toESM(require("net"));

// src/main/permission-relay/types.ts
var RELAY_MCP_SERVER_NAME = "maestro_permissions";
var RELAY_MCP_TOOL_NAME = "approve";
var RELAY_PERMISSION_PROMPT_TOOL = `mcp__${RELAY_MCP_SERVER_NAME}__${RELAY_MCP_TOOL_NAME}`;
var RELAY_SOCKET_ENV = "MAESTRO_RELAY_SOCKET";
var RELAY_TOKEN_ENV = "MAESTRO_RELAY_TOKEN";
var RELAY_DECISION_TIMEOUT_MS = 3e5;

// src/main/permission-relay/bridge.ts
var PROTOCOL_VERSION_DEFAULT = "2024-11-05";
var SERVER_INFO = { name: "maestro-permissions", version: "1.0.0" };
function logStderr(message) {
  process.stderr.write(`[maestro-relay-bridge] ${message}
`);
}
function writeMessage(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}
function writeResult(id, result) {
  writeMessage({ jsonrpc: "2.0", id, result });
}
function writeError(id, code, message) {
  writeMessage({ jsonrpc: "2.0", id, error: { code, message } });
}
var socketPath = process.env[RELAY_SOCKET_ENV];
var token = process.env[RELAY_TOKEN_ENV];
var socket = null;
var socketReady = null;
var localReqCounter = 0;
var pending = /* @__PURE__ */ new Map();
function connectSocket() {
  if (socketReady) {
    return socketReady;
  }
  socketReady = new Promise((resolve, reject) => {
    if (!socketPath || !token) {
      reject(new Error("relay socket path/token missing from env"));
      return;
    }
    const s = net.createConnection(socketPath);
    s.setEncoding("utf8");
    let buffer = "";
    s.on("connect", () => {
      socket = s;
      sendToServer(s, { type: "hello", token });
      resolve(s);
    });
    s.on("data", (chunk) => {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line.length > 0) {
          handleServerLine(line);
        }
      }
    });
    s.on("error", (err) => {
      logStderr(`socket error: ${err.message}`);
      reject(err);
    });
    s.on("close", () => {
      socket = null;
      socketReady = null;
      for (const [, resolvePending] of pending) {
        resolvePending({ behavior: "deny", message: "Permission relay disconnected." });
      }
      pending.clear();
    });
  });
  return socketReady;
}
function sendToServer(s, msg) {
  s.write(JSON.stringify(msg) + "\n");
}
function handleServerLine(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    logStderr("unparseable line from server");
    return;
  }
  if (msg.type === "permission-response") {
    const resolvePending = pending.get(msg.requestId);
    if (resolvePending) {
      pending.delete(msg.requestId);
      resolvePending(msg.decision);
    }
  }
}
async function requestDecision(toolName, input) {
  let s;
  try {
    s = await connectSocket();
  } catch (e) {
    return {
      behavior: "deny",
      message: `Could not reach Maestro permission relay: ${e instanceof Error ? e.message : String(e)}`
    };
  }
  const requestId = `b${++localReqCounter}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      resolve({ behavior: "deny", message: "Permission request timed out." });
    }, RELAY_DECISION_TIMEOUT_MS + 5e3);
    if (typeof timer.unref === "function") {
      timer.unref();
    }
    pending.set(requestId, (decision) => {
      clearTimeout(timer);
      resolve(decision);
    });
    sendToServer(s, {
      type: "permission-request",
      token,
      requestId,
      toolName,
      input
    });
  });
}
async function handleRpc(msg) {
  const { id, method, params } = msg;
  if (id === void 0 || id === null) {
    return;
  }
  switch (method) {
    case "initialize": {
      const clientProtocol = params?.protocolVersion ?? PROTOCOL_VERSION_DEFAULT;
      writeResult(id, {
        protocolVersion: clientProtocol,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO
      });
      return;
    }
    case "ping": {
      writeResult(id, {});
      return;
    }
    case "tools/list": {
      writeResult(id, {
        tools: [
          {
            name: RELAY_MCP_TOOL_NAME,
            description: "Maestro permission prompt. Routes Claude Code tool-permission requests to the Maestro UI for an interactive allow/deny decision.",
            inputSchema: {
              type: "object",
              properties: {
                tool_name: {
                  type: "string",
                  description: "The tool Claude is requesting permission to use."
                },
                input: {
                  type: "object",
                  description: "The proposed input for that tool."
                }
              },
              required: ["tool_name", "input"]
            }
          }
        ]
      });
      return;
    }
    case "tools/call": {
      const name = params?.name;
      const args = params?.arguments ?? {};
      if (name !== RELAY_MCP_TOOL_NAME) {
        writeError(id, -32602, `Unknown tool: ${String(name)}`);
        return;
      }
      const toolName = args.tool_name ?? "unknown";
      const toolInput = args.input ?? {};
      const decision = await requestDecision(toolName, toolInput);
      const payload = decision.behavior === "allow" ? { behavior: "allow", updatedInput: decision.updatedInput ?? toolInput } : { behavior: "deny", message: decision.message };
      writeResult(id, {
        content: [{ type: "text", text: JSON.stringify(payload) }]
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
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (line.length === 0) {
        continue;
      }
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        logStderr("unparseable rpc line from stdin");
        continue;
      }
      void handleRpc(msg);
    }
  });
  process.stdin.on("end", () => {
    if (socket) {
      socket.end();
    }
    process.exit(0);
  });
  logStderr("bridge started");
}
main();
//# sourceMappingURL=permission-relay-bridge.js.map
