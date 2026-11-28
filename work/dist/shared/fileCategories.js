"use strict";
/**
 * File Category Classification
 *
 * One extension table answering two related questions that were previously
 * answered by private sets inside `FileSearchModal`:
 *
 *   1. "Can Maestro open this file at all?" (`isPreviewableFile`)
 *   2. "Which bucket does it belong to?" (`getFileCategory`)
 *
 * Both answers come from the SAME table on purpose. A file that classifies
 * into a category but is not previewable would show up under a filter pill and
 * then refuse to open; a previewable file with no category would be reachable
 * only through `All` and invisible everywhere else. Deriving one from the other
 * makes both failures impossible: every previewable file has exactly one
 * category, and every categorized file is previewable.
 *
 * Audio and video are NOT listed here - they come from `mediaTypes.ts`, which
 * is the single source of truth for what Chromium can actually decode. A second
 * copy would eventually list a container the player cannot open.
 *
 * Lives in `shared/` (no Electron or React imports) so the CLI and main process
 * can classify a path without pulling in the renderer.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.IMAGE_FILE_EXTENSIONS = exports.DATA_FILE_EXTENSIONS = exports.DOC_FILE_EXTENSIONS = exports.CODE_FILE_EXTENSIONS = exports.FILE_CATEGORY_LABELS = exports.FILE_CATEGORIES = void 0;
exports.getFileExtension = getFileExtension;
exports.getFileCategory = getFileCategory;
exports.isPreviewableFile = isPreviewableFile;
exports.matchesFileCategory = matchesFileCategory;
const mediaTypes_1 = require("./mediaTypes");
/** Buckets a file can fall into, in the order their filter pills are drawn. */
exports.FILE_CATEGORIES = ['code', 'docs', 'data', 'media', 'other'];
/** Human labels for the filter pills. */
exports.FILE_CATEGORY_LABELS = {
    all: 'All',
    code: 'Code',
    docs: 'Docs',
    data: 'Data',
    media: 'Media',
    other: 'Other',
};
/** Source files, markup, stylesheets, and build scripts. */
exports.CODE_FILE_EXTENSIONS = new Set([
    // General purpose languages
    'js',
    'jsx',
    'ts',
    'tsx',
    'mjs',
    'cjs',
    'mts',
    'cts',
    'py',
    'rb',
    'php',
    'java',
    'c',
    'cpp',
    'cc',
    'h',
    'hpp',
    'cs',
    'go',
    'rs',
    'swift',
    'kt',
    'scala',
    'clj',
    'ex',
    'exs',
    'lua',
    'r',
    'pl',
    'pm',
    'dart',
    'zig',
    'nim',
    'hs',
    'erl',
    // Shell and query languages
    'sh',
    'bash',
    'zsh',
    'fish',
    'ps1',
    'bat',
    'cmd',
    'sql',
    'graphql',
    'gql',
    // Markup and styles
    'html',
    'htm',
    'css',
    'scss',
    'sass',
    'less',
    'vue',
    'svelte',
    'astro',
    // Build tooling
    'cmake',
    'gradle',
    'mk',
]);
/** Prose: things a human reads rather than runs. */
exports.DOC_FILE_EXTENSIONS = new Set([
    'md',
    'mdx',
    'markdown',
    'rst',
    'adoc',
    'txt',
    'text',
    'pdf',
    'doc',
    'docx',
    'odt',
    'rtf',
    'ppt',
    'pptx',
    'epub',
]);
/** Structured data, configuration, logs, and spreadsheets. */
exports.DATA_FILE_EXTENSIONS = new Set([
    'json',
    'jsonl',
    'ndjson',
    'yaml',
    'yml',
    'toml',
    'xml',
    'ini',
    'cfg',
    'conf',
    'env',
    'properties',
    'plist',
    'csv',
    'tsv',
    'log',
    'parquet',
    'xls',
    'xlsx',
    'ods',
    'lock',
]);
/** Still images. Audio and video are resolved through `mediaTypes.ts`. */
exports.IMAGE_FILE_EXTENSIONS = new Set([
    'png',
    'jpg',
    'jpeg',
    'gif',
    'webp',
    'svg',
    'ico',
    'bmp',
    'tiff',
    'tif',
    'avif',
    'heic',
]);
/**
 * Extensionless filenames that are still real files, mapped to their bucket.
 * Matched case-insensitively against the whole basename.
 */
const BARE_FILENAME_CATEGORIES = {
    makefile: 'code',
    dockerfile: 'code',
    gemfile: 'code',
    rakefile: 'code',
    procfile: 'code',
    brewfile: 'code',
    license: 'docs',
    readme: 'docs',
    changelog: 'docs',
    authors: 'docs',
    contributing: 'docs',
    notice: 'docs',
};
/**
 * Lowercase extension of a path, or `''` when it has none.
 *
 * Splits on the basename so a dot in a parent directory is ignored, and treats
 * a leading dot as part of the name (`.gitignore` has no extension, it IS the
 * name) rather than as an extension separator.
 */
function getFileExtension(filePath) {
    const lastSlash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
    const name = filePath.slice(lastSlash + 1).toLowerCase();
    const lastDot = name.lastIndexOf('.');
    if (lastDot <= 0)
        return '';
    return name.slice(lastDot + 1);
}
/** Basename of a path, lowercased. */
function baseName(filePath) {
    const lastSlash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
    return filePath.slice(lastSlash + 1).toLowerCase();
}
/**
 * Which bucket a file belongs to, or `null` when Maestro cannot open it.
 *
 * `null` and `'other'` mean different things: `null` is "not a file we list at
 * all" (a binary, an archive, an unknown extension), while `'other'` is a file
 * we can open that simply does not fit the four named buckets.
 */
function getFileCategory(filePath) {
    const name = baseName(filePath);
    // Dotfiles with no second dot (.gitignore, .bashrc, .env) are config text.
    if (name.startsWith('.') && !name.includes('.', 1))
        return 'data';
    const bare = BARE_FILENAME_CATEGORIES[name];
    if (bare)
        return bare;
    if ((0, mediaTypes_1.getMediaKind)(name))
        return 'media';
    const ext = getFileExtension(name);
    if (!ext)
        return null;
    if (exports.IMAGE_FILE_EXTENSIONS.has(ext))
        return 'media';
    if (exports.CODE_FILE_EXTENSIONS.has(ext))
        return 'code';
    if (exports.DOC_FILE_EXTENSIONS.has(ext))
        return 'docs';
    if (exports.DATA_FILE_EXTENSIONS.has(ext))
        return 'data';
    return null;
}
/**
 * Whether Maestro can preview a file or hand it to the OS. Derived from
 * `getFileCategory` so the two can never disagree.
 */
function isPreviewableFile(filePath) {
    return getFileCategory(filePath) !== null;
}
/**
 * Whether a file passes the given filter. `'all'` passes everything, including
 * files whose category could not be determined.
 */
function matchesFileCategory(filePath, filter) {
    if (filter === 'all')
        return true;
    return getFileCategory(filePath) === filter;
}
