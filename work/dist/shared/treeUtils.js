"use strict";
/**
 * Shared tree traversal utilities for file trees
 *
 * These utilities provide common patterns for walking tree structures,
 * reducing duplication across the codebase.
 *
 * @example Basic usage - collect all file paths
 * ```typescript
 * const paths = walkTree(fileTree, {
 *   onFile: (node, path) => path,
 * });
 * ```
 *
 * @example Collect files with metadata
 * ```typescript
 * const entries = walkTree(fileTree, {
 *   onFile: (node, path) => ({ relativePath: path, filename: node.name }),
 * });
 * ```
 *
 * @example Collect files and folders separately
 * ```typescript
 * const result = walkTreePartitioned(fileTree);
 * // result.files: Set<string>
 * // result.folders: Set<string>
 * ```
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.walkTreePartitioned = walkTreePartitioned;
exports.getAllFilePaths = getAllFilePaths;
exports.getAllFolderPaths = getAllFolderPaths;
exports.buildFileIndex = buildFileIndex;
/**
 * Walk a tree structure recursively, collecting results from callbacks
 *
 * This is a generic tree walker that can be used to:
 * - Build flat indexes of all files/folders
 * - Collect paths matching certain criteria
 * - Transform tree data into other structures
 *
 * @param nodes - Array of tree nodes to walk
 * @param options - Callbacks and configuration
 * @returns Array of collected results (non-undefined values from callbacks)
 *
 * @example Collect all file paths
 * ```typescript
 * const filePaths = walkTree(tree, {
 *   onFile: (_, path) => path,
 * });
 * ```
 *
 * @example Collect all folder paths
 * ```typescript
 * const folderPaths = walkTree(tree, {
 *   onFolder: (_, path) => path,
 * });
 * ```
 *
 * @example Build file index with metadata
 * ```typescript
 * const index = walkTree(tree, {
 *   onFile: (node, path) => ({
 *     relativePath: path,
 *     filename: node.name,
 *     extension: node.name.split('.').pop(),
 *   }),
 * });
 * ```
 */
function walkTree(nodes, options) {
    const { onFile, onFolder, basePath = '' } = options;
    const results = [];
    function walk(nodeList, currentPath) {
        for (const node of nodeList) {
            const nodePath = currentPath ? `${currentPath}/${node.name}` : node.name;
            if (node.type === 'file') {
                if (onFile) {
                    const result = onFile(node, nodePath);
                    if (result !== undefined) {
                        results.push(result);
                    }
                }
            }
            else if (node.type === 'folder') {
                if (onFolder) {
                    const result = onFolder(node, nodePath);
                    if (result !== undefined) {
                        results.push(result);
                    }
                }
                if (node.children) {
                    walk(node.children, nodePath);
                }
            }
        }
    }
    walk(nodes, basePath);
    return results;
}
/**
 * Walk a tree and partition paths into files and folders
 *
 * This is a convenience function for the common pattern of collecting
 * file and folder paths separately into Sets.
 *
 * @param nodes - Array of tree nodes to walk
 * @param basePath - Optional initial path prefix
 * @returns Object with `files` and `folders` Sets containing full paths
 *
 * @example
 * ```typescript
 * const { files, folders } = walkTreePartitioned(fileTree);
 * console.log(`Found ${files.size} files in ${folders.size} folders`);
 * ```
 */
function walkTreePartitioned(nodes, basePath = '') {
    const files = new Set();
    const folders = new Set();
    walkTree(nodes, {
        basePath,
        onFile: (_, path) => {
            files.add(path);
        },
        onFolder: (_, path) => {
            folders.add(path);
        },
    });
    return { files, folders };
}
/**
 * Get all file paths from a tree
 *
 * Convenience function equivalent to:
 * ```typescript
 * walkTree(nodes, { onFile: (_, path) => path })
 * ```
 *
 * Note: This is a public convenience wrapper, though currently only used in tests.
 * Kept for API completeness alongside getAllFolderPaths.
 *
 * @param nodes - Array of tree nodes
 * @param basePath - Optional initial path prefix
 * @returns Array of file paths
 */
function getAllFilePaths(nodes, basePath = '') {
    return walkTree(nodes, {
        basePath,
        onFile: (_, path) => path,
    });
}
/**
 * Get all folder paths from a tree
 *
 * Convenience function equivalent to:
 * ```typescript
 * walkTree(nodes, { onFolder: (_, path) => path })
 * ```
 *
 * @param nodes - Array of tree nodes
 * @param basePath - Optional initial path prefix
 * @returns Array of folder paths
 */
function getAllFolderPaths(nodes, basePath = '') {
    return walkTree(nodes, {
        basePath,
        onFolder: (_, path) => path,
    });
}
/**
 * Build a flat index of all files in the tree
 *
 * Creates an array of entries with relativePath and filename,
 * useful for quick file lookups and wiki-style link resolution.
 *
 * @param nodes - Array of tree nodes
 * @param basePath - Optional initial path prefix
 * @returns Array of FilePathEntry objects
 *
 * @example
 * ```typescript
 * const entries = buildFileIndex(fileTree);
 * const allPaths = new Set(entries.map(e => e.relativePath));
 * ```
 */
function buildFileIndex(nodes, basePath = '') {
    return walkTree(nodes, {
        basePath,
        onFile: (node, path) => ({
            relativePath: path,
            filename: node.name,
        }),
    });
}
