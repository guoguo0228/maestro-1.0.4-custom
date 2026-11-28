"use strict";
/**
 * App lifecycle module exports.
 * Provides window management, error handling, CLI watching, and quit handling.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSettingsWatcher = exports.createQuitHandler = exports.closeCadenzaHudWindow = exports.getCadenzaHudWindow = exports.deliverCadenzaToExistingHud = exports.deliverCadenzaToHud = exports.ensureCadenzaHudWindow = exports.createWindowManager = exports.createCliWatcher = exports.setupGlobalErrorHandlers = void 0;
var error_handlers_1 = require("./error-handlers");
Object.defineProperty(exports, "setupGlobalErrorHandlers", { enumerable: true, get: function () { return error_handlers_1.setupGlobalErrorHandlers; } });
var cli_watcher_1 = require("./cli-watcher");
Object.defineProperty(exports, "createCliWatcher", { enumerable: true, get: function () { return cli_watcher_1.createCliWatcher; } });
var window_manager_1 = require("./window-manager");
Object.defineProperty(exports, "createWindowManager", { enumerable: true, get: function () { return window_manager_1.createWindowManager; } });
var cadenza_hud_window_1 = require("./cadenza-hud-window");
Object.defineProperty(exports, "ensureCadenzaHudWindow", { enumerable: true, get: function () { return cadenza_hud_window_1.ensureCadenzaHudWindow; } });
Object.defineProperty(exports, "deliverCadenzaToHud", { enumerable: true, get: function () { return cadenza_hud_window_1.deliverCadenzaToHud; } });
Object.defineProperty(exports, "deliverCadenzaToExistingHud", { enumerable: true, get: function () { return cadenza_hud_window_1.deliverCadenzaToExistingHud; } });
Object.defineProperty(exports, "getCadenzaHudWindow", { enumerable: true, get: function () { return cadenza_hud_window_1.getCadenzaHudWindow; } });
Object.defineProperty(exports, "closeCadenzaHudWindow", { enumerable: true, get: function () { return cadenza_hud_window_1.closeCadenzaHudWindow; } });
var quit_handler_1 = require("./quit-handler");
Object.defineProperty(exports, "createQuitHandler", { enumerable: true, get: function () { return quit_handler_1.createQuitHandler; } });
var settings_watcher_1 = require("./settings-watcher");
Object.defineProperty(exports, "createSettingsWatcher", { enumerable: true, get: function () { return settings_watcher_1.createSettingsWatcher; } });
