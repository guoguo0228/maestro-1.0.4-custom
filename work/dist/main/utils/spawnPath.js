"use strict";
/**
 * Spawn-time PATH builder that merges Maestro's hardcoded expanded PATH with
 * the user's cached login-shell PATH and any caller-supplied extra dirs.
 *
 * Why this exists:
 * Agent detection (`path-prober.ts`) uses `getExpandedEnvWithShell()`, which
 * inherits the user's login-shell PATH. That lets us find binaries installed
 * in non-standard locations (e.g. a custom `~/opt/node/bin` outside nvm/fnm/
 * volta/asdf). But the spawn path historically used only
 * `buildExpandedPath()` from `shared/pathUtils`, which knows the hardcoded
 * version-manager and Homebrew paths but NOT the user's custom shell
 * additions.
 *
 * Result: Maestro could detect an agent it couldn't actually run - the
 * script's shebang (e.g. `#!/usr/bin/env node`) couldn't find `node` in the
 * narrower spawn PATH. See issue #1016 for the codex-exit-127 repro.
 *
 * Precedence (highest first):
 *   1. extraPaths supplied by caller (e.g. dirname of the detected agent)
 *   2. Cached shell PATH (matches what detection saw)
 *   3. buildExpandedPath() defaults (Homebrew, nvm/fnm/volta/..., system bins)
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
exports.buildSpawnPath = buildSpawnPath;
const path = __importStar(require("path"));
const pathUtils_1 = require("../../shared/pathUtils");
const getShellPath_1 = require("../runtime/getShellPath");
/**
 * Build a spawn PATH that merges the user's cached shell PATH and any extra
 * dirs into Maestro's expanded PATH. Synchronous - uses the cached shell
 * PATH; returns the bare expanded PATH if no probe has completed.
 */
function buildSpawnPath(extraPaths) {
    const delimiter = path.delimiter;
    const expanded = (0, pathUtils_1.buildExpandedPath)();
    const expandedParts = expanded.split(delimiter).filter(Boolean);
    const shellPath = (0, getShellPath_1.peekShellPath)();
    const shellParts = shellPath ? shellPath.split(delimiter).filter(Boolean) : [];
    // Only absolute paths are safe to prepend - a "." or other relative dir
    // would let a binary in the spawn cwd shadow system tools.
    const extras = (extraPaths || []).filter((p) => Boolean(p) && path.isAbsolute(p));
    const seen = new Set();
    const result = [];
    for (const list of [extras, shellParts, expandedParts]) {
        for (const p of list) {
            if (!seen.has(p)) {
                seen.add(p);
                result.push(p);
            }
        }
    }
    return result.join(delimiter);
}
