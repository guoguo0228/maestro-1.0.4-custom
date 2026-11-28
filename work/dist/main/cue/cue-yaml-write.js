"use strict";
/**
 * Write-side helpers for Maestro Cue configuration files (sibling to the
 * read-side `cue-yaml-loader`). These are shared by every surface that rewrites
 * `cue.yaml` - the engine's self-destruct path (`cue-self-destruct.ts`) and the
 * CLI scheduler (`cli/commands/cue-schedule.ts`) - so the comment-preservation
 * and atomic-write logic lives in exactly one place.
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
exports.extractLeadingCommentBlock = extractLeadingCommentBlock;
exports.writeCueYamlAtomicSync = writeCueYamlAtomicSync;
const fs = __importStar(require("fs"));
/**
 * Extract the leading comment block from a raw YAML file - every line at the
 * top of the file that is either blank or starts with `#`. Returns the block
 * including its trailing newline, or an empty string if none.
 *
 * Most `cue.yaml` files carry a `# Pipeline: …` header that lives only in YAML
 * comments; preserving it keeps pipeline metadata intact across a rewrite.
 */
function extractLeadingCommentBlock(raw) {
    const lines = raw.split('\n');
    const headerLines = [];
    for (const line of lines) {
        const trimmed = line.trimStart();
        if (trimmed.length === 0 || trimmed.startsWith('#')) {
            headerLines.push(line);
            continue;
        }
        break;
    }
    if (headerLines.length === 0)
        return '';
    return headerLines.join('\n') + '\n';
}
/**
 * Write `content` to `filePath` atomically (synchronous): write to a sibling
 * `.tmp` file, then rename over the target. A crash mid-write leaves the
 * original file intact rather than a truncated, unparseable `cue.yaml`. On
 * failure the temp file is cleaned up on a best-effort basis and the error is
 * rethrown so the caller can surface it.
 */
function writeCueYamlAtomicSync(filePath, content) {
    const tmpPath = filePath + '.tmp';
    try {
        fs.writeFileSync(tmpPath, content, 'utf-8');
        fs.renameSync(tmpPath, filePath);
    }
    catch (err) {
        try {
            fs.unlinkSync(tmpPath);
        }
        catch {
            // ignore - original file is still intact
        }
        throw err;
    }
}
