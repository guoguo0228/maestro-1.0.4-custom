"use strict";
/**
 * Claude Account Identity Reader
 *
 * Filesystem half of `src/shared/claudeAccountIdentity.ts`: read
 * `<configDir>/.claude.json` and hand the parsed blob to the shared pure
 * parser. Kept separate from the parser so the shape logic stays testable
 * without an fs mock, and so the renderer never imports a Node module.
 *
 * Never throws. A missing dir, an unreadable file, or a malformed JSON blob all
 * resolve to `null`, and every consumer treats null as "unknown account" and
 * falls back to the config-dir name. Losing the email is a cosmetic downgrade;
 * failing a usage sample over it would not be.
 *
 * No caching here. The only caller is the usage sampler, which already pays a
 * multi-second `maestro-p --status` spawn per account, so one ~100KB read
 * alongside it is noise. Adding a cache would introduce a staleness window
 * exactly where correctness matters: `/login` rewrites this file, and a cached
 * identity would keep labeling the row with the account the user just left.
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.readClaudeAccountIdentity = readClaudeAccountIdentity;
const fs = __importStar(require("fs"));
const path_1 = __importDefault(require("path"));
const logger_1 = require("../utils/logger");
const claudeAccountIdentity_1 = require("../../shared/claudeAccountIdentity");
const LOG_CONTEXT = '[ClaudeAccountIdentity]';
/**
 * Read the Anthropic account logged into `configDir`, or null when the file is
 * absent / unreadable / malformed / carries no `oauthAccount`.
 */
async function readClaudeAccountIdentity(configDir) {
    const configPath = path_1.default.join(configDir, '.claude.json');
    let raw;
    try {
        raw = await fs.promises.readFile(configPath, 'utf8');
    }
    catch {
        // A config dir with no `.claude.json` is normal (never logged in here).
        // Not worth a log line per sample.
        return null;
    }
    try {
        return (0, claudeAccountIdentity_1.parseClaudeAccountIdentity)(JSON.parse(raw));
    }
    catch (err) {
        logger_1.logger.warn('Failed to parse .claude.json for account identity', LOG_CONTEXT, {
            configPath,
            error: err instanceof Error ? err.message : String(err),
        });
        return null;
    }
}
