"use strict";
/**
 * Web Server Module Index
 *
 * Main entry point for the web server module.
 * Re-exports all public types, classes, and utilities.
 *
 * Import from this module:
 *   import { WebServer } from './web-server';
 *   import type { Theme, LiveSessionInfo } from './web-server';
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.WsRoute = exports.StaticRoutes = exports.ApiRoutes = exports.CallbackRegistry = exports.LiveSessionManager = exports.BroadcastService = exports.WebSocketMessageHandler = exports.WebServer = void 0;
// ============ Main Export ============
// Export the WebServer class
var WebServer_1 = require("./WebServer");
Object.defineProperty(exports, "WebServer", { enumerable: true, get: function () { return WebServer_1.WebServer; } });
// ============ Handlers ============
var handlers_1 = require("./handlers");
Object.defineProperty(exports, "WebSocketMessageHandler", { enumerable: true, get: function () { return handlers_1.WebSocketMessageHandler; } });
// ============ Services ============
var services_1 = require("./services");
Object.defineProperty(exports, "BroadcastService", { enumerable: true, get: function () { return services_1.BroadcastService; } });
// ============ Managers ============
var managers_1 = require("./managers");
Object.defineProperty(exports, "LiveSessionManager", { enumerable: true, get: function () { return managers_1.LiveSessionManager; } });
Object.defineProperty(exports, "CallbackRegistry", { enumerable: true, get: function () { return managers_1.CallbackRegistry; } });
// ============ Routes ============
var routes_1 = require("./routes");
Object.defineProperty(exports, "ApiRoutes", { enumerable: true, get: function () { return routes_1.ApiRoutes; } });
Object.defineProperty(exports, "StaticRoutes", { enumerable: true, get: function () { return routes_1.StaticRoutes; } });
Object.defineProperty(exports, "WsRoute", { enumerable: true, get: function () { return routes_1.WsRoute; } });
