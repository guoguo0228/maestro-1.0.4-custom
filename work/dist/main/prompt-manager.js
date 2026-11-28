"use strict";
/**
 * Prompt Manager - Core System Prompts
 *
 * Loads all core prompts from disk exactly once at application startup.
 * User customizations are stored separately and take precedence over bundled defaults.
 *
 * Architecture (same as SpecKit/OpenSpec):
 * - Bundled prompts: Resources/prompts/core/*.md (read-only)
 * - User customizations: userData/core-prompts-customizations.json
 * - On load: User customization wins if isModified=true, else bundled
 * - On save: Writes to customizations JSON AND updates in-memory cache immediately
 * - On reset: Removes from customizations JSON AND updates in-memory cache immediately
 *
 * Directives:
 * - {{INCLUDE:name}} - full inlining. Resolves recursively (max depth 3) with cycle detection.
 *   Use for foundational content the recipient must always have (e.g., file-access rules).
 * - {{REF:name}} - expands to just the absolute on-disk path of the bundled `.md`, in the host
 *   OS's native separator format. Nothing else - no bullet, no description, no quoting. Authors
 *   wrap the directive with whatever surrounding prose, list markers, or context they want.
 *   Use for heavy reference material the agent only needs in some sessions; the agent reads the
 *   file on demand. NOTE: the path serves the bundled file, not user customizations from
 *   Settings → Maestro Prompts. Agents that need customization-aware content should fetch via
 *   `maestro-cli prompts get <name>` instead.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.initializePrompts = initializePrompts;
exports.getPrompt = getPrompt;
exports.getAllPrompts = getAllPrompts;
exports.savePrompt = savePrompt;
exports.resetPrompt = resetPrompt;
exports.getBundledDefault = getBundledDefault;
exports.arePromptsInitialized = arePromptsInitialized;
exports.getAllPromptIds = getAllPromptIds;
exports.getPromptsPath = getPromptsPath;
exports.listPromptFiles = listPromptFiles;
const electron_1 = require("electron");
const crypto_1 = __importDefault(require("crypto"));
const promises_1 = __importDefault(require("fs/promises"));
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const logger_1 = require("./utils/logger");
const promptDefinitions_1 = require("../shared/promptDefinitions");
const promptIncludes_1 = require("../shared/promptIncludes");
const LOG_CONTEXT = '[PromptManager]';
const promptCache = new Map();
let initialized = false;
function hashContent(content) {
    return crypto_1.default.createHash('sha256').update(content, 'utf-8').digest('hex');
}
// Serialize disk writes to prevent concurrent read-modify-write races
let writeLock = Promise.resolve();
function withWriteLock(fn) {
    const next = writeLock.then(fn, fn);
    writeLock = next.then(() => { }, () => { });
    return next;
}
// ============================================================================
// Path Helpers
// ============================================================================
function getBundledPromptsPath() {
    if (electron_1.app.isPackaged) {
        return path_1.default.join(process.resourcesPath, 'prompts', 'core');
    }
    return path_1.default.join(__dirname, '..', '..', 'src', 'prompts');
}
function getCustomizationsPath() {
    return path_1.default.join(electron_1.app.getPath('userData'), 'core-prompts-customizations.json');
}
// ============================================================================
// Customizations Storage
// ============================================================================
async function loadUserCustomizations() {
    const filePath = getCustomizationsPath();
    try {
        const content = await promises_1.default.readFile(filePath, 'utf-8');
        return JSON.parse(content);
    }
    catch (error) {
        // File not existing is expected (no customizations yet)
        const err = error;
        if (err?.code === 'ENOENT') {
            return null;
        }
        // Any other error (malformed JSON, permission denied, disk corruption)
        // is a real problem - log it so users know their customizations failed to load
        logger_1.logger.error(`Failed to load prompt customizations from ${filePath}: ${String(error)}`, LOG_CONTEXT);
        throw error;
    }
}
async function saveUserCustomizations(data) {
    await promises_1.default.writeFile(getCustomizationsPath(), JSON.stringify(data, null, 2), 'utf-8');
}
// ============================================================================
// Public API
// ============================================================================
/**
 * Initialize all prompts from disk. Called once at app startup.
 * Loads bundled prompts, then overlays user customizations.
 */
async function initializePrompts() {
    if (initialized) {
        logger_1.logger.warn('Prompts already initialized, skipping', LOG_CONTEXT);
        return;
    }
    const promptsPath = getBundledPromptsPath();
    const customizations = await loadUserCustomizations();
    logger_1.logger.info(`Loading ${promptDefinitions_1.CORE_PROMPTS.length} prompts from: ${promptsPath}`, LOG_CONTEXT);
    let customizedCount = 0;
    let driftedCount = 0;
    let backfilled = false;
    const workingCustomizations = customizations ?? { prompts: {} };
    for (const prompt of promptDefinitions_1.CORE_PROMPTS) {
        const filePath = path_1.default.join(promptsPath, prompt.filename);
        // Load bundled content
        let bundledContent;
        try {
            bundledContent = await promises_1.default.readFile(filePath, 'utf-8');
        }
        catch (error) {
            logger_1.logger.error(`Failed to load prompt ${prompt.id} from ${filePath}: ${error}`, LOG_CONTEXT);
            throw new Error(`Failed to load required prompt: ${prompt.id}`);
        }
        const bundledHash = hashContent(bundledContent);
        // Check for user customization
        const customPrompt = workingCustomizations.prompts?.[prompt.id];
        const isModified = customPrompt?.isModified ?? false;
        const content = isModified && customPrompt ? customPrompt.content : bundledContent;
        // Backfill legacy customizations (saved before drift tracking existed) with
        // the current bundled hash. Without a baseline we can't detect drift - the
        // honest choice is "treat current bundled state as the baseline going
        // forward" rather than false-flag every legacy entry as drifted.
        let originalHash = customPrompt?.originalHash;
        if (isModified && customPrompt && !originalHash) {
            originalHash = bundledHash;
            customPrompt.originalHash = bundledHash;
            backfilled = true;
        }
        if (isModified) {
            customizedCount++;
            if (originalHash && originalHash !== bundledHash)
                driftedCount++;
        }
        promptCache.set(prompt.id, { content, isModified, bundledHash, originalHash });
    }
    if (backfilled) {
        try {
            await saveUserCustomizations(workingCustomizations);
        }
        catch (error) {
            // Backfill is best-effort. If the write fails, drift detection just
            // won't activate for legacy entries - they keep working as before.
            logger_1.logger.warn(`Failed to backfill originalHash on customizations: ${error}`, LOG_CONTEXT);
        }
    }
    initialized = true;
    logger_1.logger.info(`Successfully loaded ${promptCache.size} prompts (${customizedCount} customized, ${driftedCount} drifted)`, LOG_CONTEXT);
}
/**
 * Get a prompt by ID. Resolves {{INCLUDE:name}} (full inline) and {{REF:name}}
 * (pointer-style stub) directives in the content.
 */
function getPrompt(id) {
    if (!initialized) {
        throw new Error('Prompts not initialized. Call initializePrompts() first.');
    }
    const cached = promptCache.get(id);
    if (!cached) {
        throw new Error(`Unknown prompt ID: ${id}`);
    }
    const withRefs = resolveRefs(cached.content);
    return (0, promptIncludes_1.resolvePromptIncludes)(withRefs, {
        load: resolveIncludeContent,
        rootId: id,
        onMissing: (name) => logger_1.logger.warn(`Include not found: ${name}`, LOG_CONTEXT),
        onCycle: (name, chain) => logger_1.logger.warn(`Circular include detected: ${name} (visited: ${chain.join(' → ')})`, LOG_CONTEXT),
    });
}
/**
 * Get all prompts with metadata (for UI display).
 */
function getAllPrompts() {
    if (!initialized) {
        throw new Error('Prompts not initialized. Call initializePrompts() first.');
    }
    return promptDefinitions_1.CORE_PROMPTS.map((def) => {
        const cached = promptCache.get(def.id);
        const hasDefaultDrifted = cached.isModified && !!cached.originalHash && cached.originalHash !== cached.bundledHash;
        return {
            id: def.id,
            filename: def.filename,
            description: def.description,
            category: def.category,
            content: cached.content,
            isModified: cached.isModified,
            hasDefaultDrifted,
        };
    });
}
/**
 * Save user's edit to a prompt. Updates both disk and in-memory cache immediately.
 */
async function savePrompt(id, content) {
    const def = promptDefinitions_1.CORE_PROMPTS.find((p) => p.id === id);
    if (!def) {
        throw new Error(`Unknown prompt ID: ${id}`);
    }
    // Snapshot the bundled hash at save time. This becomes the baseline for
    // future drift detection: if the bundled file changes after the user saves,
    // future getAllPrompts() calls will report hasDefaultDrifted = true.
    const cached = promptCache.get(id);
    const bundledHash = cached?.bundledHash ?? hashContent(await readBundledContent(def.filename));
    await withWriteLock(async () => {
        const customizations = (await loadUserCustomizations()) || { prompts: {} };
        customizations.prompts[id] = {
            content,
            isModified: true,
            modifiedAt: new Date().toISOString(),
            originalHash: bundledHash,
        };
        await saveUserCustomizations(customizations);
    });
    // Update in-memory cache immediately
    promptCache.set(id, { content, isModified: true, bundledHash, originalHash: bundledHash });
    logger_1.logger.info(`Saved and applied customization for ${id}`, LOG_CONTEXT);
}
/**
 * Reset a prompt to bundled default. Updates both disk and in-memory cache immediately.
 * Returns the bundled content for UI confirmation.
 */
async function resetPrompt(id) {
    const def = promptDefinitions_1.CORE_PROMPTS.find((p) => p.id === id);
    if (!def) {
        throw new Error(`Unknown prompt ID: ${id}`);
    }
    // Read bundled content FIRST - verify it's readable before deleting customization
    const bundledContent = await readBundledContent(def.filename);
    // Only remove customization after confirming bundled file is readable
    await withWriteLock(async () => {
        const customizations = await loadUserCustomizations();
        if (customizations?.prompts?.[id]) {
            delete customizations.prompts[id];
            await saveUserCustomizations(customizations);
        }
    });
    // Update in-memory cache immediately
    promptCache.set(id, {
        content: bundledContent,
        isModified: false,
        bundledHash: hashContent(bundledContent),
        originalHash: undefined,
    });
    logger_1.logger.info(`Reset and applied bundled default for ${id}`, LOG_CONTEXT);
    return bundledContent;
}
/**
 * Read the current bundled (un-customized) content for a prompt. Used by the
 * "View current default" affordance in the Maestro Prompts UI so users can see
 * what shipped after a drift indicator appears.
 */
async function getBundledDefault(id) {
    const def = promptDefinitions_1.CORE_PROMPTS.find((p) => p.id === id);
    if (!def) {
        throw new Error(`Unknown prompt ID: ${id}`);
    }
    return readBundledContent(def.filename);
}
async function readBundledContent(filename) {
    const promptsPath = getBundledPromptsPath();
    return promises_1.default.readFile(path_1.default.join(promptsPath, filename), 'utf-8');
}
/**
 * Check if prompts have been initialized.
 */
function arePromptsInitialized() {
    return initialized;
}
/**
 * Get all prompt IDs.
 */
function getAllPromptIds() {
    return promptDefinitions_1.CORE_PROMPTS.map((p) => p.id);
}
/**
 * Get the platform-resolved path to the prompts directory.
 */
function getPromptsPath() {
    return getBundledPromptsPath();
}
/**
 * List all .md files in the prompts directory, including user-added files
 * that aren't in the catalog. Returns objects with name (without .md) and
 * whether the file is a registered catalog prompt.
 */
async function listPromptFiles() {
    const promptsPath = getBundledPromptsPath();
    const catalogFilenames = new Set(promptDefinitions_1.CORE_PROMPTS.map((p) => p.filename));
    try {
        const entries = await promises_1.default.readdir(promptsPath);
        return entries
            .filter((f) => f.endsWith('.md'))
            .sort()
            .map((filename) => ({
            name: filename.replace(/\.md$/, ''),
            filename,
            isCatalog: catalogFilenames.has(filename),
        }));
    }
    catch (error) {
        logger_1.logger.error(`Failed to list prompt files from ${promptsPath}: ${error}`, LOG_CONTEXT);
        return promptDefinitions_1.CORE_PROMPTS.map((p) => ({
            name: p.id,
            filename: p.filename,
            isCatalog: true,
        }));
    }
}
// ============================================================================
// Directive Resolution
// ============================================================================
const REF_PATTERN = /\{\{REF:([a-zA-Z0-9_-]+)\}\}/g;
/**
 * Expand {{REF:name}} into the absolute on-disk path of the bundled `.md`.
 * `path.resolve` guarantees an absolute path on every OS and emits native
 * separators (`/` on macOS/Linux, `\` on Windows). Nothing else is emitted -
 * authors supply their own surrounding prose. Refs are resolved before
 * includes and are not recursive: a ref produces literal text, not a fetch
 * the resolver follows.
 */
function resolveRefs(content) {
    if (!REF_PATTERN.test(content))
        return content;
    REF_PATTERN.lastIndex = 0;
    const promptsPath = getBundledPromptsPath();
    return content.replace(REF_PATTERN, (match, name) => {
        const def = promptDefinitions_1.CORE_PROMPTS.find((p) => p.id === name);
        if (!def) {
            logger_1.logger.warn(`REF target not found in registry: ${name}`, LOG_CONTEXT);
            return match;
        }
        return path_1.default.resolve(promptsPath, def.filename);
    });
}
function resolveIncludeContent(name) {
    const cached = promptCache.get(name);
    if (cached)
        return cached.content;
    const promptsPath = getBundledPromptsPath();
    const filePath = path_1.default.join(promptsPath, `${name}.md`);
    try {
        return fs_1.default.readFileSync(filePath, 'utf-8');
    }
    catch {
        return null;
    }
}
