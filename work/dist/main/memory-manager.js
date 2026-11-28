"use strict";
/**
 * Memory Manager - read/write a provider's persistent memory files.
 *
 * Two providers keep a memory store Maestro can browse, and they lay it out
 * differently, so every operation here runs against a `MemoryLayout` rather
 * than a hard-coded path:
 *
 *   Claude Code - one store PER PROJECT, flat:
 *     <CLAUDE_CONFIG_DIR>/projects/<encoded-path>/memory/
 *       ├── MEMORY.md                 (index, one line per entry)
 *       └── <name>.md                 (individual entries w/ YAML frontmatter)
 *     where <encoded-path> is the project's absolute path with every
 *     non-alphanumeric character replaced by '-' (see encodeClaudeProjectPath).
 *
 *   Codex - one store PER ACCOUNT, nested, written by Codex's own consolidation:
 *     <CODEX_HOME>/memories/
 *       ├── MEMORY.md, memory_summary.md, raw_memories.md   (generated)
 *       ├── rollout_summaries/*.md                           (one per session)
 *       ├── skills/<name>/*.md
 *       └── extensions/<name>/...                            (ad_hoc notes, ...)
 *     A person adds to it through `extensions/ad_hoc/notes/`, which Codex folds
 *     into the generated files on its next pass, so that is where a new memory
 *     is created.
 *
 * Which account dir a store lives under is resolved by the caller (see
 * `memory-location.ts`); this module is pure filesystem work over the layout.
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
exports.MEMORY_INDEX_FILE = void 0;
exports.memoryLayoutFor = memoryLayoutFor;
exports.listMemoryEntries = listMemoryEntries;
exports.readMemoryEntry = readMemoryEntry;
exports.writeMemoryEntry = writeMemoryEntry;
exports.createMemoryEntry = createMemoryEntry;
exports.deleteMemoryEntry = deleteMemoryEntry;
exports.searchMemoryEntries = searchMemoryEntries;
exports.findOrphanMemories = findOrphanMemories;
const fs = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const pathUtils_1 = require("../shared/pathUtils");
const agentMemory_1 = require("../shared/agentMemory");
Object.defineProperty(exports, "MEMORY_INDEX_FILE", { enumerable: true, get: function () { return agentMemory_1.MEMORY_INDEX_FILE; } });
/** Files Codex regenerates on every consolidation pass. */
const CODEX_GENERATED_FILES = new Set([agentMemory_1.MEMORY_INDEX_FILE, 'memory_summary.md', 'raw_memories.md']);
/** Longest body excerpt a search match carries back to the list row. */
const SNIPPET_MAX_CHARS = 120;
/**
 * The memory layout for a provider, given the account dir its agent runs under
 * (`CLAUDE_CONFIG_DIR` / `CODEX_HOME`, already resolved).
 */
function memoryLayoutFor(toolType, options) {
    switch (toolType) {
        case 'claude-code':
            return {
                directoryPath: path.join(options.accountDir, 'projects', (0, pathUtils_1.encodeClaudeProjectPath)(options.projectPath), 'memory'),
                scope: 'project',
                nested: false,
                newEntryDir: '',
                tracksLinks: true,
                isProtected: (name) => name === agentMemory_1.MEMORY_INDEX_FILE,
            };
        case 'codex':
            return {
                directoryPath: path.join(options.accountDir, 'memories'),
                scope: 'account',
                nested: true,
                newEntryDir: 'extensions/ad_hoc/notes',
                tracksLinks: false,
                // An extension's instructions.md is what tells Codex how to read
                // that extension, so deleting it silently disables the extension.
                isProtected: (name) => CODEX_GENERATED_FILES.has(name) || /^extensions\/[^/]+\/instructions\.md$/.test(name),
            };
        default:
            throw new Error(`Memory viewer is not supported for agent "${toolType}"`);
    }
}
function layoutInfo(layout) {
    return {
        scope: layout.scope,
        nested: layout.nested,
        newEntryDir: layout.newEntryDir,
        tracksLinks: layout.tracksLinks,
    };
}
/**
 * Resolve an entry name to an absolute path inside the memory root, refusing
 * anything that could reach outside it. A nested layout accepts `/`-separated
 * segments; no layout accepts `..`, a backslash, an empty segment, or a dot
 * segment (`.git` lives in the Codex root and is not a memory).
 */
function resolveEntryPath(layout, filename) {
    const segments = filename.split('/');
    const unsafe = !filename ||
        filename.includes('\\') ||
        (!layout.nested && segments.length > 1) ||
        segments.some((s) => !s || s.startsWith('.'));
    if (unsafe) {
        throw new Error(`Unsafe memory filename: ${filename}`);
    }
    if (!filename.toLowerCase().endsWith('.md')) {
        throw new Error(`Memory filenames must end with .md: ${filename}`);
    }
    return path.join(layout.directoryPath, ...segments);
}
/** Every `.md` file under the root, as `/`-separated relative names. */
async function collectMarkdownNames(layout) {
    const names = [];
    const walk = async (relDir) => {
        const dirents = await fs.readdir(path.join(layout.directoryPath, ...relDir.split('/')), {
            withFileTypes: true,
        });
        for (const dirent of dirents) {
            // Dot entries are tooling (`.git`, `.DS_Store`), never memories.
            if (dirent.name.startsWith('.'))
                continue;
            const rel = relDir ? `${relDir}/${dirent.name}` : dirent.name;
            if (dirent.isDirectory()) {
                // Symlinked directories are not followed: they are how a loop gets in.
                if (layout.nested)
                    await walk(rel);
            }
            else if (dirent.name.toLowerCase().endsWith('.md')) {
                names.push(rel);
            }
        }
    };
    await walk('');
    return names;
}
async function listMemoryEntries(layout) {
    const { directoryPath } = layout;
    let names;
    try {
        names = await collectMarkdownNames(layout);
    }
    catch (err) {
        if (err.code === 'ENOENT') {
            return {
                directoryPath,
                exists: false,
                entries: [],
                stats: { fileCount: 0, firstCreatedAt: null, lastModifiedAt: null, totalBytes: 0 },
                layout: layoutInfo(layout),
            };
        }
        throw err;
    }
    const entries = [];
    let firstCreatedMs = null;
    let lastModifiedMs = null;
    let totalBytes = 0;
    for (const name of names) {
        try {
            const stat = await fs.stat(resolveEntryPath(layout, name));
            // birthtime is not reliable on Linux; fall back to mtime.
            const created = stat.birthtimeMs && stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs;
            const modified = stat.mtimeMs;
            entries.push({
                name,
                size: stat.size,
                createdAt: new Date(created).toISOString(),
                modifiedAt: new Date(modified).toISOString(),
                ...(layout.isProtected(name) ? { protected: true } : {}),
            });
            totalBytes += stat.size;
            if (firstCreatedMs === null || created < firstCreatedMs)
                firstCreatedMs = created;
            if (lastModifiedMs === null || modified > lastModifiedMs)
                lastModifiedMs = modified;
        }
        catch {
            // Skip entries we can't stat (may have been deleted between readdir and stat).
        }
    }
    // Sort: MEMORY.md pinned first, others alphabetical.
    entries.sort((a, b) => {
        const aIsIndex = a.name === agentMemory_1.MEMORY_INDEX_FILE;
        const bIsIndex = b.name === agentMemory_1.MEMORY_INDEX_FILE;
        if (aIsIndex && !bIsIndex)
            return -1;
        if (!aIsIndex && bIsIndex)
            return 1;
        return a.name.localeCompare(b.name);
    });
    return {
        directoryPath,
        exists: true,
        entries,
        stats: {
            fileCount: entries.length,
            firstCreatedAt: firstCreatedMs !== null ? new Date(firstCreatedMs).toISOString() : null,
            lastModifiedAt: lastModifiedMs !== null ? new Date(lastModifiedMs).toISOString() : null,
            totalBytes,
        },
        layout: layoutInfo(layout),
    };
}
async function readMemoryEntry(layout, filename) {
    return fs.readFile(resolveEntryPath(layout, filename), 'utf8');
}
async function writeMemoryEntry(layout, filename, content) {
    const full = resolveEntryPath(layout, filename);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content, 'utf8');
}
/**
 * Create a new memory entry with the given filename and starter content.
 * Fails if the file already exists.
 */
async function createMemoryEntry(layout, filename, content) {
    const full = resolveEntryPath(layout, filename);
    await fs.mkdir(path.dirname(full), { recursive: true });
    try {
        // wx flag: fail if exists.
        const handle = await fs.open(full, 'wx');
        try {
            await handle.writeFile(content, 'utf8');
        }
        finally {
            await handle.close();
        }
    }
    catch (err) {
        if (err.code === 'EEXIST') {
            throw new Error(`A memory file named "${filename}" already exists`);
        }
        throw err;
    }
}
async function deleteMemoryEntry(layout, filename) {
    const full = resolveEntryPath(layout, filename);
    // The index, and files the provider regenerates, should not be casually deleted.
    if (layout.isProtected(filename)) {
        throw new Error(`${filename} is managed by the agent and cannot be deleted from the viewer`);
    }
    await fs.unlink(full);
}
/**
 * Case-insensitive keyword search across memory files.
 *
 * Matches on the filename AND on the file body, because the viewer's filter box
 * is how the user finds a memory they only remember the contents of. Returns
 * the matching entries in the same pinned/alphabetical order `listMemoryEntries`
 * uses, each carrying the first matching body line so the list row can show why
 * it matched.
 *
 * An empty/whitespace query returns every entry (no filter applied).
 */
async function searchMemoryEntries(layout, query) {
    const { entries } = await listMemoryEntries(layout);
    const needle = query.trim().toLowerCase();
    if (!needle)
        return entries.map((e) => ({ name: e.name, matchedName: false }));
    const matches = [];
    for (const entry of entries) {
        const matchedName = entry.name.toLowerCase().includes(needle);
        let snippet;
        try {
            const content = await fs.readFile(resolveEntryPath(layout, entry.name), 'utf8');
            const line = content
                .split('\n')
                .find((l) => l.toLowerCase().includes(needle))
                ?.trim();
            if (line)
                snippet = line.length > SNIPPET_MAX_CHARS ? `${line.slice(0, SNIPPET_MAX_CHARS)}…` : line;
        }
        catch {
            // Unreadable file (deleted mid-search): fall back to the name match alone.
        }
        if (matchedName || snippet)
            matches.push({ name: entry.name, matchedName, snippet });
    }
    return matches;
}
/**
 * Find memories nothing links to, and links that point at nothing.
 *
 * Resolution deliberately accepts BOTH ways these files address each other,
 * because both are in active use and a checker that knows only one reports
 * mass false positives:
 *   - the filename stem (`[[project_foo]]` -> `project_foo.md`), which is what
 *     the Document Graph resolves, and
 *   - the frontmatter `name:` slug, which is what the memory instructions tell
 *     the agent to write and what most existing entries actually use.
 *
 * Separator-insensitive on top of that (`-` vs `_`): the two spellings are a
 * single character apart, the mistake is invisible in rendered markdown, and
 * treating them as different targets is how a correct-looking index ends up
 * pointing nowhere.
 *
 * MEMORY.md is never an orphan - it is the index, so nothing is expected to
 * point at it. A layout that does not link its entries (`tracksLinks: false`)
 * reports nothing, since every entry would read as unlinked.
 */
async function findOrphanMemories(layout) {
    if (!layout.tracksLinks)
        return { orphans: [], brokenLinks: [] };
    const { entries } = await listMemoryEntries(layout);
    /** Normalize a link target so `-` and `_` spellings collapse together. */
    const normalize = (value) => value
        .trim()
        .toLowerCase()
        .replace(/\.(md|markdown)$/, '')
        .replace(/[-_]/g, '-');
    // Every alias a file answers to: its stem and its frontmatter name.
    const aliasToFile = new Map();
    const contents = new Map();
    for (const entry of entries) {
        let content = '';
        try {
            content = await fs.readFile(resolveEntryPath(layout, entry.name), 'utf8');
        }
        catch {
            // Unreadable mid-scan. It still exists as a link TARGET, so register
            // its filename alias and move on rather than reporting it orphaned.
        }
        contents.set(entry.name, content);
        aliasToFile.set(normalize(entry.name), entry.name);
        const frontMatterName = /^name:\s*(.+)$/m.exec(content)?.[1];
        if (frontMatterName)
            aliasToFile.set(normalize(frontMatterName), entry.name);
    }
    const referenced = new Set();
    const brokenLinks = [];
    for (const [source, content] of contents) {
        const targets = [];
        for (const match of content.matchAll(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g)) {
            targets.push(match[1]);
        }
        for (const match of content.matchAll(/\]\(([^)]+\.(?:md|markdown))\)/gi)) {
            targets.push(match[1]);
        }
        for (const target of targets) {
            const resolved = aliasToFile.get(normalize(target));
            if (!resolved) {
                brokenLinks.push({ source, target: target.trim() });
                continue;
            }
            // A file linking to itself does not make it referenced.
            if (resolved !== source)
                referenced.add(resolved);
        }
    }
    const orphans = entries
        .map((e) => e.name)
        .filter((name) => name !== agentMemory_1.MEMORY_INDEX_FILE && !referenced.has(name));
    return { orphans, brokenLinks };
}
