"use strict";
/**
 * Shared types and utilities for Maestro
 *
 * This module exports types that are used across multiple parts of the application:
 * - Main process (Electron)
 * - Renderer process (Desktop React app)
 * - Web interface (Mobile and Desktop web builds)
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
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
__exportStar(require("./theme-types"), exports);
__exportStar(require("./templateVariables"), exports);
__exportStar(require("./gitUtils"), exports);
__exportStar(require("./emojiUtils"), exports);
__exportStar(require("./treeUtils"), exports);
__exportStar(require("./stringUtils"), exports);
__exportStar(require("./pathUtils"), exports);
