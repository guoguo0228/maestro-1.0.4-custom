"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.REMARK_GFM_PLUGINS = void 0;
const remark_gfm_1 = __importDefault(require("remark-gfm"));
/**
 * Canonical remark plugin stack for GitHub Flavored Markdown.
 * Keep this shared between renderer and web/mobile render paths.
 */
exports.REMARK_GFM_PLUGINS = [remark_gfm_1.default];
