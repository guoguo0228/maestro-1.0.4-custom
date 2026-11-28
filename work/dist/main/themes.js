"use strict";
/**
 * Theme exports for the main process
 *
 * This file re-exports themes from the shared location.
 * The canonical theme definitions are in src/shared/themes.ts
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getThemeById = exports.DEFAULT_CUSTOM_THEME_COLORS = exports.THEMES = void 0;
var themes_1 = require("../shared/themes");
Object.defineProperty(exports, "THEMES", { enumerable: true, get: function () { return themes_1.THEMES; } });
Object.defineProperty(exports, "DEFAULT_CUSTOM_THEME_COLORS", { enumerable: true, get: function () { return themes_1.DEFAULT_CUSTOM_THEME_COLORS; } });
Object.defineProperty(exports, "getThemeById", { enumerable: true, get: function () { return themes_1.getThemeById; } });
