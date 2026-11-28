"use strict";
/**
 * Token usage and cost for a whole Claude Code session, subagents included.
 *
 * Claude Code writes a subagent's conversation to its own transcript at
 * `<sessionId>/subagents/agent-*.jsonl`, beside the parent's `<sessionId>.jsonl`.
 * None of those API calls appear in the parent file, so pricing the parent alone
 * leaves every Task/subagent call out of the session's cost. Every Claude stats
 * reader goes through here rather than calling `computeClaudeUsageCost` on the
 * parent's content directly.
 *
 * Shared because the CLI (sync fs) and the main process (async fs) both price
 * sessions and must agree. Never import this from the renderer.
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
exports.isAbsentTranscriptError = isAbsentTranscriptError;
exports.claudeSubagentDir = claudeSubagentDir;
exports.listClaudeSubagentTranscriptPaths = listClaudeSubagentTranscriptPaths;
exports.iterateClaudeSubagentTranscripts = iterateClaudeSubagentTranscripts;
exports.readClaudeSubagentTranscripts = readClaudeSubagentTranscripts;
exports.readClaudeSubagentTranscriptsSync = readClaudeSubagentTranscriptsSync;
exports.computeClaudeUsageWithSubagents = computeClaudeUsageWithSubagents;
exports.computeClaudeSessionUsage = computeClaudeSessionUsage;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const modelPricing_1 = require("./modelPricing");
/** Read failures that mean "no subagent transcript here", not "something is wrong". */
const ABSENT_CODES = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'EISDIR']);
/** Whether a read failure means the transcript is simply not there. */
function isAbsentTranscriptError(error) {
    const code = error?.code;
    return typeof code === 'string' && ABSENT_CODES.has(code);
}
/** The directory holding a session's subagent transcripts. */
function claudeSubagentDir(sessionFilePath) {
    return path.join(sessionFilePath.replace(/\.jsonl$/, ''), 'subagents');
}
/**
 * Paths of every subagent transcript a session spawned, in a stable order
 * (async). For a caller that streams each file rather than reading it whole.
 * A session with no subagent directory has none.
 */
async function listClaudeSubagentTranscriptPaths(sessionFilePath) {
    const dir = claudeSubagentDir(sessionFilePath);
    let names;
    try {
        names = await fs.promises.readdir(dir);
    }
    catch (error) {
        if (isAbsentTranscriptError(error))
            return [];
        throw error;
    }
    return names
        .filter((n) => n.endsWith('.jsonl'))
        .sort()
        .map((n) => path.join(dir, n));
}
/**
 * Each subagent transcript a session spawned, read one at a time (async). A
 * caller that only folds the contents into a total holds one file at a time
 * instead of every subagent's transcript at once.
 */
async function* iterateClaudeSubagentTranscripts(sessionFilePath) {
    for (const filePath of await listClaudeSubagentTranscriptPaths(sessionFilePath)) {
        let content;
        try {
            content = await fs.promises.readFile(filePath, 'utf-8');
        }
        catch (error) {
            if (isAbsentTranscriptError(error))
                continue;
            throw error;
        }
        yield content;
    }
}
/** Contents of every subagent transcript a session spawned (async). */
async function readClaudeSubagentTranscripts(sessionFilePath) {
    const contents = [];
    for await (const content of iterateClaudeSubagentTranscripts(sessionFilePath)) {
        contents.push(content);
    }
    return contents;
}
/** Contents of every subagent transcript a session spawned (sync, for the CLI). */
function readClaudeSubagentTranscriptsSync(sessionFilePath) {
    const dir = claudeSubagentDir(sessionFilePath);
    let names;
    try {
        names = fs.readdirSync(dir);
    }
    catch (error) {
        if (isAbsentTranscriptError(error))
            return [];
        throw error;
    }
    const contents = [];
    for (const name of names.filter((n) => n.endsWith('.jsonl')).sort()) {
        try {
            contents.push(fs.readFileSync(path.join(dir, name), 'utf-8'));
        }
        catch (error) {
            if (!isAbsentTranscriptError(error))
                throw error;
        }
    }
    return contents;
}
/**
 * Price a session from contents already in hand: its own transcript plus its
 * subagents'. The parser counts each API response once across all of them, so
 * the result is the same as pricing them as one document. They are never joined
 * into one: on a long session with many subagents the joined string can pass
 * V8's maximum string length (MAESTRO-17M).
 */
function computeClaudeUsageWithSubagents(parentContent, subagentContents) {
    const usage = (0, modelPricing_1.createClaudeUsageAccumulator)();
    usage.add(parentContent);
    for (const content of subagentContents)
        usage.add(content);
    return usage.finish();
}
/** Usage and cost for a session file plus its subagents (async), one subagent file at a time. */
async function computeClaudeSessionUsage(sessionFilePath, parentContent) {
    const usage = (0, modelPricing_1.createClaudeUsageAccumulator)();
    usage.add(parentContent);
    for await (const content of iterateClaudeSubagentTranscripts(sessionFilePath)) {
        usage.add(content);
    }
    return usage.finish();
}
