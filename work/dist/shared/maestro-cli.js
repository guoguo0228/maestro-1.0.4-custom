"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAESTRO_CLI_PATH_ARG_PREFIX = void 0;
/**
 * argv flag prefix used to pass the resolved on-disk maestro-cli.js path from
 * the main process into the (sandboxed) renderer preload. The preload strips
 * this prefix off its process.argv entry and exposes the value as
 * `window.maestro.maestroCliPath`.
 */
exports.MAESTRO_CLI_PATH_ARG_PREFIX = '--maestro-cli-path=';
