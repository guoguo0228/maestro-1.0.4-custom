"use strict";
/**
 * File Tree domain WebSocket message handlers.
 *
 * Extracted from WebSocketMessageHandler.ts. Handles: refresh_file_tree, get_file_tree.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleRefreshFileTree = handleRefreshFileTree;
exports.handleGetFileTree = handleGetFileTree;
const path_1 = __importDefault(require("path"));
const promises_1 = __importDefault(require("fs/promises"));
const logger_1 = require("../../../utils/logger");
const shared_1 = require("./shared");
/**
 * Handle refresh_file_tree message - refresh the file tree for a session
 */
function handleRefreshFileTree(ctx, client, message) {
    const sessionId = message.sessionId;
    logger_1.logger.info(`[Web] Received refresh_file_tree message: session=${sessionId}`, shared_1.LOG_CONTEXT);
    if (!sessionId) {
        ctx.sendError(client, 'Missing sessionId');
        return;
    }
    if (!ctx.callbacks.refreshFileTree) {
        ctx.sendError(client, 'File tree refresh not configured');
        return;
    }
    ctx.callbacks
        .refreshFileTree(sessionId)
        .then((success) => {
        ctx.send(client, {
            type: 'refresh_file_tree_result',
            success,
            sessionId,
            requestId: message.requestId,
        });
    })
        .catch((error) => {
        ctx.sendError(client, `Failed to refresh file tree: ${error.message}`);
    });
}
/**
 * Handle get_file_tree message - read directory tree for file explorer
 * Uses Node.js fs directly (no IPC to renderer needed)
 */
function handleGetFileTree(ctx, client, message) {
    const sessionId = message.sessionId;
    const dirPath = message.path;
    const maxDepth = Math.min(message.maxDepth || 3, 5);
    if (!dirPath) {
        ctx.sendError(client, 'Missing path for get_file_tree');
        return;
    }
    // Validate dirPath is within the session's working directory
    const sessionDetail = ctx.callbacks.getSessionDetail?.(sessionId);
    if (!sessionDetail?.cwd) {
        ctx.sendError(client, 'Cannot resolve session working directory');
        return;
    }
    const resolvedDir = path_1.default.resolve(dirPath);
    const resolvedCwd = path_1.default.resolve(sessionDetail.cwd);
    if (!resolvedDir.startsWith(resolvedCwd + path_1.default.sep) && resolvedDir !== resolvedCwd) {
        ctx.sendError(client, 'Requested path is outside the session working directory');
        return;
    }
    buildFileTree(dirPath, maxDepth)
        .then((tree) => {
        ctx.send(client, {
            type: 'file_tree_data',
            sessionId,
            tree,
            path: dirPath,
            requestId: message.requestId,
        });
    })
        .catch((error) => {
        ctx.send(client, {
            type: 'file_tree_data',
            sessionId,
            tree: [],
            error: error.message,
            path: dirPath,
            requestId: message.requestId,
        });
    });
}
/**
 * Recursively build a file tree from a directory path
 */
async function buildFileTree(dirPath, maxDepth, currentDepth = 0) {
    // Common ignore patterns
    const IGNORE = new Set([
        'node_modules',
        '.git',
        '.next',
        '.nuxt',
        'dist',
        'build',
        '.cache',
        '__pycache__',
        '.tox',
        '.mypy_cache',
        '.pytest_cache',
        'venv',
        '.venv',
        'target',
        '.idea',
        '.vscode',
        '.DS_Store',
        'Thumbs.db',
        '.turbo',
        'coverage',
        '.nyc_output',
        '.parcel-cache',
        '.svelte-kit',
    ]);
    try {
        const entries = await promises_1.default.readdir(dirPath, { withFileTypes: true });
        const result = [];
        // Sort: folders first, then alphabetically
        const sorted = entries
            .filter((e) => !IGNORE.has(e.name) && !e.name.startsWith('.'))
            .sort((a, b) => {
            if (a.isDirectory() && !b.isDirectory())
                return -1;
            if (!a.isDirectory() && b.isDirectory())
                return 1;
            return a.name.localeCompare(b.name);
        });
        for (const entry of sorted) {
            const fullPath = path_1.default.join(dirPath, entry.name);
            if (entry.isDirectory()) {
                const children = currentDepth < maxDepth
                    ? await buildFileTree(fullPath, maxDepth, currentDepth + 1)
                    : undefined;
                result.push({
                    name: entry.name,
                    type: 'folder',
                    children,
                    path: fullPath,
                });
            }
            else {
                result.push({
                    name: entry.name,
                    type: 'file',
                    path: fullPath,
                });
            }
        }
        return result;
    }
    catch {
        // Permission denied or other errors - return empty
        return [];
    }
}
