"use strict";
/**
 * Task scanner provider for Maestro Cue task.pending subscriptions.
 *
 * Polls markdown files matching a glob pattern for unchecked tasks (- [ ]),
 * tracks content hashes to avoid re-triggering on unchanged files,
 * and fires one CueEvent per file that has pending tasks.
 *
 * Follows the same factory pattern as cue-file-watcher.ts and cue-github-poller.ts.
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
exports.extractPendingTasks = extractPendingTasks;
exports.buildTaskPendingPayload = buildTaskPendingPayload;
exports.scanTaskFilesNow = scanTaskFilesNow;
exports.createCueTaskScanner = createCueTaskScanner;
const crypto = __importStar(require("crypto"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const picomatch_1 = __importDefault(require("picomatch"));
const cue_types_1 = require("./cue-types");
/**
 * Parse a markdown file's content and extract all unchecked tasks.
 * Returns the list of pending tasks with line numbers and text.
 */
function extractPendingTasks(content) {
    const tasks = [];
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // Match: optional whitespace, list marker (- * +), space, [ ], space, then task text
        if (/^\s*[-*+]\s+\[ \]/.test(line)) {
            const text = line.replace(/^\s*[-*+]\s+\[ \]\s*/, '').trim();
            if (text.length > 0) {
                tasks.push({ line: i + 1, text });
            }
        }
    }
    return tasks;
}
/**
 * Build the CueEvent payload for a markdown file that has pending tasks.
 *
 * Shared by the polling scanner and the manual-trigger path (Run Now / CLI)
 * so both surfaces produce identical `task.pending` template variables
 * ({{CUE_TASK_LIST}}, {{CUE_TASK_COUNT}}, {{CUE_TASK_FILE}}, etc.).
 */
function buildTaskPendingPayload(absPath, relPath, content, tasks) {
    return {
        path: absPath,
        filename: path.basename(relPath),
        directory: path.dirname(absPath),
        extension: path.extname(relPath),
        taskCount: tasks.length,
        taskList: tasks.map((t) => `L${t.line}: ${t.text}`).join('\n'),
        tasks,
        content: content.slice(0, 10000),
    };
}
/**
 * Recursively walk a directory and return all file paths (relative to root).
 */
function walkDir(dir, root) {
    const results = [];
    let entries;
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    }
    catch (err) {
        if (dir === root)
            throw err;
        return results;
    }
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            // Skip common non-content directories
            if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.next') {
                continue;
            }
            results.push(...walkDir(fullPath, root));
        }
        else if (entry.isFile()) {
            results.push(path.relative(root, fullPath));
        }
    }
    return results;
}
/**
 * Walk `projectRoot`, match files against `watchGlob`, and return every file
 * that currently has at least one pending task.
 *
 * Unlike the polling scanner, this does NO content-hash dedup: it always
 * reports the current task state. It is the "scan right now" primitive used by
 * manual triggers (dashboard Run Now, `maestro-cli cue trigger`), where the
 * user explicitly asked to act on whatever tasks are open this instant,
 * regardless of whether the polling scanner has already seen the file.
 */
function scanTaskFilesNow(projectRoot, watchGlob) {
    const isMatch = (0, picomatch_1.default)(watchGlob);
    const results = [];
    for (const relPath of walkDir(projectRoot, projectRoot)) {
        if (!isMatch(relPath))
            continue;
        const absPath = path.resolve(projectRoot, relPath);
        let content;
        try {
            content = fs.readFileSync(absPath, 'utf-8');
        }
        catch {
            continue;
        }
        const tasks = extractPendingTasks(content);
        if (tasks.length === 0)
            continue;
        results.push({ relPath, absPath, content, tasks });
    }
    return results;
}
/**
 * Creates a task scanner for a Cue task.pending subscription.
 * Returns a cleanup function to stop scanning.
 */
function createCueTaskScanner(config) {
    const { watchGlob, pollMinutes, projectRoot, onEvent, onLog, triggerName } = config;
    const isActive = config.isActive ?? (() => true);
    let stopped = false;
    let initialTimeout = null;
    let pollInterval = null;
    // Track content hashes per file to only trigger on changes
    const fileHashes = new Map();
    const isMatch = (0, picomatch_1.default)(watchGlob);
    function hashContent(content) {
        return crypto.createHash('sha256').update(content).digest('hex');
    }
    async function doScan() {
        if (stopped)
            return;
        // Visibility-aware pause: skip the entire tick when inactive.
        // The interval keeps firing so we resume cleanly on the next visible
        // tick - no need to tear down and re-create timers.
        if (!isActive())
            return;
        try {
            const allFiles = walkDir(projectRoot, projectRoot);
            const matchedFiles = allFiles.filter((f) => isMatch(f));
            for (const relPath of matchedFiles) {
                if (stopped)
                    return;
                const absPath = path.resolve(projectRoot, relPath);
                let content;
                try {
                    content = fs.readFileSync(absPath, 'utf-8');
                }
                catch {
                    continue;
                }
                // Check if content changed since last scan
                const hash = hashContent(content);
                const prevHash = fileHashes.get(relPath);
                if (prevHash === hash) {
                    continue;
                }
                fileHashes.set(relPath, hash);
                // On first scan, seed the hash but don't fire events
                if (prevHash === undefined) {
                    onLog('info', `[CUE] "${triggerName}" seeded task file: ${relPath}`);
                    continue;
                }
                // Extract pending tasks
                const pendingTasks = extractPendingTasks(content);
                if (pendingTasks.length === 0) {
                    continue;
                }
                const event = (0, cue_types_1.createCueEvent)('task.pending', triggerName, buildTaskPendingPayload(absPath, relPath, content, pendingTasks));
                onEvent(event);
            }
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            onLog('error', `[CUE] Task scan error for "${triggerName}": ${message}`);
        }
    }
    // Initial scan after 2-second delay (same pattern as GitHub poller)
    initialTimeout = setTimeout(() => {
        if (stopped)
            return;
        doScan().then(() => {
            if (stopped)
                return;
            pollInterval = setInterval(() => {
                doScan();
            }, pollMinutes * 60 * 1000);
        });
    }, 2000);
    return () => {
        stopped = true;
        if (initialTimeout) {
            clearTimeout(initialTimeout);
            initialTimeout = null;
        }
        if (pollInterval) {
            clearInterval(pollInterval);
            pollInterval = null;
        }
    };
}
