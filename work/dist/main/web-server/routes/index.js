"use strict";
/**
 * Web Server Routes Index
 *
 * Re-exports all route modules for the web server.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.WsRoute = exports.StaticRoutes = exports.ImageRoutes = exports.MediaRoutes = exports.ConcertoRoutes = exports.AuthRoutes = exports.ApiRoutes = void 0;
var apiRoutes_1 = require("./apiRoutes");
Object.defineProperty(exports, "ApiRoutes", { enumerable: true, get: function () { return apiRoutes_1.ApiRoutes; } });
// Note: HistoryEntry type is exported from shared/types.ts (canonical location)
var authRoutes_1 = require("./authRoutes");
Object.defineProperty(exports, "AuthRoutes", { enumerable: true, get: function () { return authRoutes_1.AuthRoutes; } });
var concertoRoutes_1 = require("./concertoRoutes");
Object.defineProperty(exports, "ConcertoRoutes", { enumerable: true, get: function () { return concertoRoutes_1.ConcertoRoutes; } });
var mediaRoutes_1 = require("./mediaRoutes");
Object.defineProperty(exports, "MediaRoutes", { enumerable: true, get: function () { return mediaRoutes_1.MediaRoutes; } });
var imageRoutes_1 = require("./imageRoutes");
Object.defineProperty(exports, "ImageRoutes", { enumerable: true, get: function () { return imageRoutes_1.ImageRoutes; } });
var staticRoutes_1 = require("./staticRoutes");
Object.defineProperty(exports, "StaticRoutes", { enumerable: true, get: function () { return staticRoutes_1.StaticRoutes; } });
var wsRoute_1 = require("./wsRoute");
Object.defineProperty(exports, "WsRoute", { enumerable: true, get: function () { return wsRoute_1.WsRoute; } });
