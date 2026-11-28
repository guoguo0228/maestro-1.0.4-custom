"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.stripAnsi = void 0;
/**
 * Re-export stripAnsiCodes from shared/stringUtils for backwards compatibility.
 * The canonical implementation lives in src/shared/stringUtils.ts.
 */
var stringUtils_1 = require("../../shared/stringUtils");
Object.defineProperty(exports, "stripAnsi", { enumerable: true, get: function () { return stringUtils_1.stripAnsiCodes; } });
