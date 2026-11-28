"use strict";
/**
 * Marketplace Service
 *
 * Pure helpers for fetching, caching, and importing playbooks from the
 * Maestro Playbooks marketplace. Extracted from the IPC handler so the
 * web-server (mobile clients) can reuse the same logic without
 * round-tripping through the renderer.
 *
 * Cache + filesystem semantics mirror the IPC handler: 6h TTL on the
 * official manifest, on-demand document fetches, optional local manifest
 * for custom playbooks, SSH-aware import targets.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getCacheFilePath = getCacheFilePath;
exports.getLocalManifestPath = getLocalManifestPath;
exports.isLocalPath = isLocalPath;
exports.rebaseAssetReferences = rebaseAssetReferences;
exports.assertSafeTargetFolderName = assertSafeTargetFolderName;
exports.getMarketplaceManifest = getMarketplaceManifest;
exports.refreshMarketplaceManifest = refreshMarketplaceManifest;
exports.getMarketplaceDocument = getMarketplaceDocument;
exports.getMarketplaceReadme = getMarketplaceReadme;
exports.importMarketplacePlaybook = importMarketplacePlaybook;
exports.createLocalManifestWatcher = createLocalManifestWatcher;
const promises_1 = __importDefault(require("fs/promises"));
const fs_1 = __importDefault(require("fs"));
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const crypto_1 = __importDefault(require("crypto"));
const logger_1 = require("../utils/logger");
const fetchWithTimeout_1 = require("../utils/fetchWithTimeout");
const marketplace_types_1 = require("../../shared/marketplace-types");
const marketplace_compatibility_1 = require("../../shared/marketplace-compatibility");
const remote_fs_1 = require("../utils/remote-fs");
const sentry_1 = require("../utils/sentry");
const GITHUB_RAW_BASE = 'https://raw.githubusercontent.com/RunMaestro/Maestro-Playbooks/main';
const MANIFEST_URL = `${GITHUB_RAW_BASE}/manifest.json`;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
/**
 * Request budget for marketplace downloads. These are playbook markdown and
 * assets pulled from GitHub raw on a user-initiated action, so the user is
 * waiting on them: a stalled socket must surface as an error, not a spinner
 * that never resolves.
 */
const MARKETPLACE_FETCH_TIMEOUT_MS = 30000;
const LOG_CONTEXT = '[Marketplace]';
function getCacheFilePath(app) {
    return path_1.default.join(app.getPath('userData'), 'marketplace-cache.json');
}
function getLocalManifestPath(app) {
    return path_1.default.join(app.getPath('userData'), 'local-manifest.json');
}
/**
 * Whether `pathStr` references the local filesystem (absolute or `~`-prefixed)
 * rather than a GitHub manifest path. Exported so the IPC + WS callers can
 * gate access - only locally-trusted (IPC) flows may resolve local paths.
 */
function isLocalPath(pathStr) {
    if (path_1.default.isAbsolute(pathStr))
        return true;
    if (pathStr.startsWith('~/') || pathStr.startsWith('~\\'))
        return true;
    return false;
}
function resolveTildePath(pathStr) {
    if (pathStr.startsWith('~/') || pathStr.startsWith('~\\')) {
        return path_1.default.join(os_1.default.homedir(), pathStr.slice(2));
    }
    return pathStr;
}
/**
 * Validate a `targetFolderName` from an untrusted client (e.g. mobile WS).
 * Rejects path separators and traversal sequences so the folder cannot
 * escape `autoRunFolderPath`. Throws `MarketplaceImportError` on bad input.
 */
/**
 * Points a playbook's asset references at the folder it was imported into.
 *
 * Exchange playbooks reference bundled files as `{{AUTORUN_FOLDER}}/assets/...`
 * (the documented convention), but the import writes them to
 * `<autoRunFolderPath>/<targetFolderName>/assets/`, and `{{AUTORUN_FOLDER}}`
 * expands to the Auto Run root, so the reference never resolved. Rewriting the
 * reference at import keeps `{{AUTORUN_FOLDER}}` meaning the root everywhere
 * else and keeps each playbook's assets in its own folder.
 */
function rebaseAssetReferences(text, targetFolderName) {
    if (!targetFolderName.trim())
        return text;
    return text.replace(/\{\{AUTORUN_FOLDER\}\}\/assets(?![\w.-])/gi, () => `{{AUTORUN_FOLDER}}/${targetFolderName}/assets`);
}
function assertSafeTargetFolderName(targetFolderName) {
    if (!targetFolderName || targetFolderName.trim() === '') {
        throw new marketplace_types_1.MarketplaceImportError('targetFolderName is required');
    }
    const trimmed = targetFolderName.trim();
    if (trimmed.includes('..') ||
        trimmed.includes('/') ||
        trimmed.includes('\\') ||
        trimmed.startsWith('~') ||
        path_1.default.isAbsolute(trimmed)) {
        throw new marketplace_types_1.MarketplaceImportError(`targetFolderName must be a single folder name without separators: ${targetFolderName}`);
    }
}
function validateSafePath(basePath, requestedFile) {
    const realBase = path_1.default.resolve(basePath);
    const resolved = path_1.default.resolve(basePath, requestedFile);
    if (!resolved.startsWith(realBase + path_1.default.sep) && resolved !== realBase) {
        throw new marketplace_types_1.MarketplaceFetchError(`Path traversal blocked: ${requestedFile}`);
    }
    return resolved;
}
async function readLocalManifest(app) {
    const localManifestPath = getLocalManifestPath(app);
    try {
        const content = await promises_1.default.readFile(localManifestPath, 'utf-8');
        const data = JSON.parse(content);
        if (!data.playbooks || !Array.isArray(data.playbooks)) {
            logger_1.logger.warn('Invalid local manifest structure: missing playbooks array', LOG_CONTEXT);
            return null;
        }
        logger_1.logger.info(`Loaded local manifest with ${data.playbooks.length} playbook(s)`, LOG_CONTEXT);
        return data;
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            return null;
        }
        logger_1.logger.warn('Failed to read local manifest, ignoring', LOG_CONTEXT, { error });
        return null;
    }
}
/**
 * `documents[].filename` names a document WITHOUT its `.md` extension, and
 * every consumer appends one: the fetch URL, the file the import writes, the
 * saved playbook entry, and the label in the Marketplace modal. Some official
 * manifest entries carry the extension anyway (`Agent-Prompt.md`), so the
 * fetch asked GitHub for `Agent-Prompt.md.md`, got a 404, and the whole import
 * failed (MAESTRO-QB). Strip it once, here, so every consumer agrees.
 */
function withExtensionlessDocuments(playbook) {
    if (!Array.isArray(playbook.documents))
        return playbook;
    return {
        ...playbook,
        documents: playbook.documents.map((doc) => typeof doc?.filename === 'string'
            ? { ...doc, filename: doc.filename.replace(/\.md$/i, '') }
            : doc),
    };
}
function mergeManifests(official, local) {
    if (!official && !local) {
        return { lastUpdated: new Date().toISOString().split('T')[0], playbooks: [] };
    }
    if (official && !local) {
        return {
            ...official,
            playbooks: official.playbooks.map((p) => ({
                ...withExtensionlessDocuments(p),
                source: 'official',
            })),
        };
    }
    if (!official && local) {
        return {
            ...local,
            playbooks: local.playbooks.map((p) => ({
                ...withExtensionlessDocuments(p),
                source: 'local',
            })),
        };
    }
    const officialPlaybooks = official.playbooks;
    const localPlaybooks = local.playbooks;
    const localMap = new Map();
    for (const playbook of localPlaybooks) {
        if (!playbook.id) {
            logger_1.logger.warn('Local playbook missing required "id" field, skipping', LOG_CONTEXT, {
                title: playbook.title,
            });
            continue;
        }
        if (!playbook.title || !playbook.path || !playbook.documents) {
            logger_1.logger.warn(`Local playbook "${playbook.id}" missing required fields, skipping`, LOG_CONTEXT);
            continue;
        }
        localMap.set(playbook.id, { ...withExtensionlessDocuments(playbook), source: 'local' });
    }
    const mergedPlaybooks = officialPlaybooks.map((official) => {
        const localOverride = localMap.get(official.id);
        if (localOverride) {
            logger_1.logger.info(`Local playbook "${official.id}" overrides official version`, LOG_CONTEXT);
            return localOverride;
        }
        return { ...withExtensionlessDocuments(official), source: 'official' };
    });
    const officialIds = new Set(officialPlaybooks.map((p) => p.id));
    const localOnlyPlaybooks = Array.from(localMap.values()).filter((local) => !officialIds.has(local.id));
    return {
        lastUpdated: official?.lastUpdated || local?.lastUpdated || new Date().toISOString().split('T')[0],
        playbooks: [...mergedPlaybooks, ...localOnlyPlaybooks],
    };
}
async function readCache(app) {
    const cachePath = getCacheFilePath(app);
    try {
        const content = await promises_1.default.readFile(cachePath, 'utf-8');
        const data = JSON.parse(content);
        if (typeof data.fetchedAt !== 'number' ||
            !data.manifest ||
            !Array.isArray(data.manifest.playbooks)) {
            logger_1.logger.warn('Invalid cache structure, ignoring', LOG_CONTEXT);
            return null;
        }
        return data;
    }
    catch (error) {
        if (error.code !== 'ENOENT') {
            logger_1.logger.debug('Cache read error (non-ENOENT)', LOG_CONTEXT, { error });
        }
        return null;
    }
}
async function writeCache(app, manifest) {
    const cachePath = getCacheFilePath(app);
    try {
        const cache = { fetchedAt: Date.now(), manifest };
        await promises_1.default.writeFile(cachePath, JSON.stringify(cache, null, 2), 'utf-8');
    }
    catch (error) {
        logger_1.logger.warn('Failed to write cache', LOG_CONTEXT, { error });
    }
}
function isCacheValid(cache) {
    return Date.now() - cache.fetchedAt < CACHE_TTL_MS;
}
async function fetchManifest() {
    logger_1.logger.info('Fetching manifest from GitHub', LOG_CONTEXT);
    try {
        const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(MANIFEST_URL, {}, MARKETPLACE_FETCH_TIMEOUT_MS);
        if (!response.ok) {
            throw new marketplace_types_1.MarketplaceFetchError(`Failed to fetch manifest: ${response.status} ${response.statusText}`);
        }
        const data = (await response.json());
        if (!data.playbooks || !Array.isArray(data.playbooks)) {
            throw new marketplace_types_1.MarketplaceFetchError('Invalid manifest structure: missing playbooks array');
        }
        return data;
    }
    catch (error) {
        if (error instanceof marketplace_types_1.MarketplaceFetchError)
            throw error;
        throw new marketplace_types_1.MarketplaceFetchError(`Network error fetching manifest: ${error instanceof Error ? error.message : String(error)}`, error);
    }
}
async function fetchDocument(playbookPath, filename) {
    if (filename.includes('..'))
        throw new marketplace_types_1.MarketplaceFetchError('Invalid filename');
    if (isLocalPath(playbookPath)) {
        const resolvedPath = resolveTildePath(playbookPath);
        const docPath = validateSafePath(resolvedPath, `${filename}.md`);
        try {
            return await promises_1.default.readFile(docPath, 'utf-8');
        }
        catch (error) {
            if (error.code === 'ENOENT') {
                throw new marketplace_types_1.MarketplaceFetchError(`Local document not found: ${docPath}`);
            }
            throw new marketplace_types_1.MarketplaceFetchError(`Failed to read local document: ${error instanceof Error ? error.message : String(error)}`, error);
        }
    }
    const url = `${GITHUB_RAW_BASE}/${playbookPath}/${filename}.md`;
    try {
        const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(url, {}, MARKETPLACE_FETCH_TIMEOUT_MS);
        if (!response.ok) {
            if (response.status === 404) {
                throw new marketplace_types_1.MarketplaceFetchError(`Document not found: ${filename}`, { status: 404 });
            }
            throw new marketplace_types_1.MarketplaceFetchError(`Failed to fetch document: ${response.status} ${response.statusText}`);
        }
        return await response.text();
    }
    catch (error) {
        if (error instanceof marketplace_types_1.MarketplaceFetchError)
            throw error;
        throw new marketplace_types_1.MarketplaceFetchError(`Network error fetching document: ${error instanceof Error ? error.message : String(error)}`, error);
    }
}
async function fetchAsset(playbookPath, assetFilename) {
    if (assetFilename.includes('..'))
        throw new marketplace_types_1.MarketplaceFetchError('Invalid filename');
    if (isLocalPath(playbookPath)) {
        const resolvedPath = resolveTildePath(playbookPath);
        const assetPath = validateSafePath(resolvedPath, path_1.default.join('assets', assetFilename));
        try {
            return await promises_1.default.readFile(assetPath);
        }
        catch (error) {
            if (error.code === 'ENOENT') {
                throw new marketplace_types_1.MarketplaceFetchError(`Local asset not found: ${assetPath}`);
            }
            throw new marketplace_types_1.MarketplaceFetchError(`Failed to read local asset: ${error instanceof Error ? error.message : String(error)}`, error);
        }
    }
    const url = `${GITHUB_RAW_BASE}/${playbookPath}/assets/${assetFilename}`;
    try {
        const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(url, {}, MARKETPLACE_FETCH_TIMEOUT_MS);
        if (!response.ok) {
            if (response.status === 404) {
                throw new marketplace_types_1.MarketplaceFetchError(`Asset not found: ${assetFilename}`, { status: 404 });
            }
            throw new marketplace_types_1.MarketplaceFetchError(`Failed to fetch asset: ${response.status} ${response.statusText}`);
        }
        return Buffer.from(await response.arrayBuffer());
    }
    catch (error) {
        if (error instanceof marketplace_types_1.MarketplaceFetchError)
            throw error;
        throw new marketplace_types_1.MarketplaceFetchError(`Network error fetching asset: ${error instanceof Error ? error.message : String(error)}`, error);
    }
}
async function fetchReadme(playbookPath) {
    if (isLocalPath(playbookPath)) {
        const resolvedPath = resolveTildePath(playbookPath);
        const readmePath = validateSafePath(resolvedPath, 'README.md');
        try {
            return await promises_1.default.readFile(readmePath, 'utf-8');
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return null;
            throw new marketplace_types_1.MarketplaceFetchError(`Failed to read local README: ${error instanceof Error ? error.message : String(error)}`, error);
        }
    }
    const url = `${GITHUB_RAW_BASE}/${playbookPath}/README.md`;
    const response = await (0, fetchWithTimeout_1.fetchWithTimeout)(url, {}, MARKETPLACE_FETCH_TIMEOUT_MS);
    if (!response.ok) {
        if (response.status === 404)
            return null;
        throw new marketplace_types_1.MarketplaceFetchError(`Failed to fetch README: ${response.status} ${response.statusText}`);
    }
    return await response.text();
}
/**
 * Get the merged manifest (official + local), serving from cache when valid.
 */
async function getMarketplaceManifest(app) {
    const cache = await readCache(app);
    let officialManifest = null;
    let fromCache = false;
    let cacheAge;
    if (cache && isCacheValid(cache)) {
        cacheAge = Date.now() - cache.fetchedAt;
        officialManifest = cache.manifest;
        fromCache = true;
    }
    else {
        try {
            officialManifest = await fetchManifest();
            await writeCache(app, officialManifest);
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.warn('Failed to fetch official manifest from GitHub', LOG_CONTEXT, { error });
            if (cache) {
                cacheAge = Date.now() - cache.fetchedAt;
                officialManifest = cache.manifest;
                fromCache = true;
            }
        }
    }
    const localManifest = await readLocalManifest(app);
    const mergedManifest = mergeManifests(officialManifest, localManifest);
    return { manifest: mergedManifest, fromCache, cacheAge };
}
/**
 * Force refresh the manifest from GitHub, falling back to cache if the
 * network call fails.
 */
async function refreshMarketplaceManifest(app) {
    let officialManifest = null;
    let fromCache = false;
    try {
        officialManifest = await fetchManifest();
        await writeCache(app, officialManifest);
    }
    catch (error) {
        void (0, sentry_1.captureException)(error);
        logger_1.logger.warn('Failed to fetch official manifest during refresh', LOG_CONTEXT, { error });
        const cache = await readCache(app);
        if (cache) {
            officialManifest = cache.manifest;
            fromCache = true;
        }
    }
    const localManifest = await readLocalManifest(app);
    const mergedManifest = mergeManifests(officialManifest, localManifest);
    return { manifest: mergedManifest, fromCache };
}
async function getMarketplaceDocument(playbookPath, filename) {
    const content = await fetchDocument(playbookPath, filename);
    return { content };
}
async function getMarketplaceReadme(playbookPath) {
    const content = await fetchReadme(playbookPath);
    return { content };
}
/**
 * Import a playbook to the Auto Run folder (local or remote via SSH).
 * Mirrors the IPC handler import flow exactly.
 */
async function importMarketplacePlaybook(opts) {
    const { app, playbookId, targetFolderName, autoRunFolderPath, sessionId, sshConfig } = opts;
    const isRemote = !!sshConfig;
    assertSafeTargetFolderName(targetFolderName);
    logger_1.logger.info(`Importing playbook "${playbookId}" to "${targetFolderName}"${isRemote ? ' (remote via SSH)' : ''}`, LOG_CONTEXT);
    // Re-resolve manifest (cache-aware) so local + official playbooks are visible
    const cache = await readCache(app);
    let officialManifest = null;
    if (cache && isCacheValid(cache)) {
        officialManifest = cache.manifest;
    }
    else {
        try {
            officialManifest = await fetchManifest();
            await writeCache(app, officialManifest);
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            // Fall back to stale cache if present so a transient fetch failure
            // during import doesn't drop official playbooks the UI is still
            // showing from the same stale cache via getMarketplaceManifest().
            // Otherwise the user sees a visible playbook that import then
            // claims doesn't exist.
            if (cache) {
                officialManifest = cache.manifest;
                logger_1.logger.warn('Failed to fetch official manifest during import; falling back to stale cache', LOG_CONTEXT, { error });
            }
            else {
                logger_1.logger.warn('Failed to fetch official manifest during import, continuing with local only', LOG_CONTEXT, { error });
            }
        }
    }
    const localManifest = await readLocalManifest(app);
    const manifest = mergeManifests(officialManifest, localManifest);
    const marketplacePlaybook = manifest.playbooks.find((p) => p.id === playbookId);
    if (!marketplacePlaybook) {
        throw new marketplace_types_1.MarketplaceImportError(`Playbook not found: ${playbookId}`);
    }
    // Defense-in-depth: re-check compatibility at the service layer even
    // though the UI disables install for incompatible tiles. Protects future
    // bypass paths (CLI, deep link, programmatic install, mobile WS).
    const runningVersion = app.getVersion();
    if (!(0, marketplace_compatibility_1.isCompatible)(marketplacePlaybook, runningVersion)) {
        throw new marketplace_types_1.MarketplaceImportError(`This playbook requires Maestro ${marketplacePlaybook.minMaestroVersion}+; ` +
            `you have ${runningVersion}. Update Maestro and try again.`);
    }
    const targetPath = isRemote
        ? autoRunFolderPath.endsWith('/')
            ? `${autoRunFolderPath}${targetFolderName}`
            : `${autoRunFolderPath}/${targetFolderName}`
        : path_1.default.join(autoRunFolderPath, targetFolderName);
    if (isRemote) {
        const mkdirResult = await (0, remote_fs_1.mkdirRemote)(targetPath, sshConfig, true);
        if (!mkdirResult.success) {
            throw new marketplace_types_1.MarketplaceImportError(`Failed to create remote directory: ${mkdirResult.error}`);
        }
    }
    else {
        await promises_1.default.mkdir(targetPath, { recursive: true });
    }
    const importedDocs = [];
    for (const doc of marketplacePlaybook.documents) {
        try {
            const content = rebaseAssetReferences(await fetchDocument(marketplacePlaybook.path, doc.filename), targetFolderName);
            const docPath = isRemote
                ? `${targetPath}/${doc.filename}.md`
                : path_1.default.join(targetPath, `${doc.filename}.md`);
            if (isRemote) {
                const writeResult = await (0, remote_fs_1.writeFileRemote)(docPath, content, sshConfig);
                if (!writeResult.success) {
                    throw new Error(writeResult.error || 'Failed to write remote file');
                }
            }
            else {
                await promises_1.default.writeFile(docPath, content, 'utf-8');
            }
            importedDocs.push(doc.filename);
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.warn(`Failed to import document ${doc.filename}`, LOG_CONTEXT, { error });
        }
    }
    // Refuse to persist a playbook whose documents all failed to write -
    // the per-doc loop is intentionally tolerant so one bad file doesn't
    // block the rest, but if every doc failed we'd otherwise create a
    // playbook with `documents: []`, return success, close the marketplace
    // sheet, and leave the user with an unusable imported entry.
    if (marketplacePlaybook.documents.length > 0 && importedDocs.length === 0) {
        throw new marketplace_types_1.MarketplaceImportError(`Failed to import any documents for playbook: ${marketplacePlaybook.title}`);
    }
    // Build effective asset list (local: union manifest + discovered files)
    const manifestAssets = marketplacePlaybook.assets ?? [];
    let effectiveAssets = manifestAssets;
    if (isLocalPath(marketplacePlaybook.path)) {
        const discoveredAssets = [];
        const resolvedPlaybookPath = resolveTildePath(marketplacePlaybook.path);
        const localAssetsPath = path_1.default.join(resolvedPlaybookPath, 'assets');
        try {
            const entries = await promises_1.default.readdir(localAssetsPath);
            for (const entry of entries) {
                const entryPath = path_1.default.join(localAssetsPath, entry);
                try {
                    const stat = await promises_1.default.stat(entryPath);
                    if (stat.isFile())
                        discoveredAssets.push(entry);
                }
                catch (error) {
                    void (0, sentry_1.captureException)(error);
                }
            }
        }
        catch (error) {
            if (error.code !== 'ENOENT') {
                logger_1.logger.warn(`Failed to read local assets directory: ${localAssetsPath}`, LOG_CONTEXT, {
                    error,
                });
            }
        }
        effectiveAssets = Array.from(new Set([...manifestAssets, ...discoveredAssets]));
    }
    const importedAssets = [];
    if (effectiveAssets.length > 0) {
        const assetsPath = isRemote ? `${targetPath}/assets` : path_1.default.join(targetPath, 'assets');
        if (isRemote) {
            const mkdirResult = await (0, remote_fs_1.mkdirRemote)(assetsPath, sshConfig, true);
            if (!mkdirResult.success) {
                logger_1.logger.warn(`Failed to create remote assets directory: ${mkdirResult.error}`, LOG_CONTEXT);
            }
        }
        else {
            await promises_1.default.mkdir(assetsPath, { recursive: true });
        }
        for (const assetFilename of effectiveAssets) {
            try {
                const content = await fetchAsset(marketplacePlaybook.path, assetFilename);
                const assetPath = isRemote
                    ? `${assetsPath}/${assetFilename}`
                    : path_1.default.join(assetsPath, assetFilename);
                if (isRemote) {
                    const writeResult = await (0, remote_fs_1.writeFileRemote)(assetPath, content, sshConfig);
                    if (!writeResult.success) {
                        throw new Error(writeResult.error || 'Failed to write remote asset file');
                    }
                }
                else {
                    await promises_1.default.writeFile(assetPath, content);
                }
                importedAssets.push(assetFilename);
            }
            catch (error) {
                void (0, sentry_1.captureException)(error);
                logger_1.logger.warn(`Failed to import asset ${assetFilename}`, LOG_CONTEXT, { error });
            }
        }
    }
    // Persist only documents that actually wrote to disk so the playbook
    // never references missing files. Filter manifest order against the
    // importedDocs success set.
    const importedDocSet = new Set(importedDocs);
    const now = Date.now();
    const newPlaybook = {
        id: crypto_1.default.randomUUID(),
        name: marketplacePlaybook.title,
        createdAt: now,
        updatedAt: now,
        documents: marketplacePlaybook.documents
            .filter((d) => importedDocSet.has(d.filename))
            .map((d) => ({
            filename: targetFolderName ? `${targetFolderName}/${d.filename}` : d.filename,
            resetOnCompletion: d.resetOnCompletion,
        })),
        loopEnabled: marketplacePlaybook.loopEnabled,
        maxLoops: marketplacePlaybook.maxLoops,
        prompt: rebaseAssetReferences(marketplacePlaybook.prompt ?? '', targetFolderName),
    };
    const playbooksDir = path_1.default.join(app.getPath('userData'), 'playbooks');
    await promises_1.default.mkdir(playbooksDir, { recursive: true });
    const playbooksFilePath = path_1.default.join(playbooksDir, `${sessionId}.json`);
    let playbooks = [];
    try {
        const content = await promises_1.default.readFile(playbooksFilePath, 'utf-8');
        const data = JSON.parse(content);
        playbooks = Array.isArray(data.playbooks) ? data.playbooks : [];
    }
    catch (error) {
        // ENOENT is normal (first save). Anything else (corrupt JSON, EACCES,
        // etc.) means there's existing user data we couldn't read - refuse
        // to silently overwrite it, since starting from [] would drop their
        // previously-saved playbooks on the next write.
        if (error.code !== 'ENOENT') {
            void (0, sentry_1.captureException)(error);
            throw new marketplace_types_1.MarketplaceImportError(`Failed to read existing playbooks file (refusing to overwrite): ${error instanceof Error ? error.message : String(error)}`, error);
        }
    }
    playbooks.push(newPlaybook);
    await promises_1.default.writeFile(playbooksFilePath, JSON.stringify({ playbooks }, null, 2), 'utf-8');
    logger_1.logger.info(`Successfully imported playbook "${marketplacePlaybook.title}" with ${importedDocs.length} documents and ${importedAssets.length} assets`, LOG_CONTEXT);
    return { playbook: newPlaybook, importedDocs, importedAssets };
}
/**
 * File watcher for the local manifest. Used by the IPC layer to broadcast
 * `marketplace:manifestChanged` events to the renderer.
 */
function createLocalManifestWatcher(app, onChange, debounceMs = 500) {
    let watcher;
    let debounceTimer;
    const localManifestPath = getLocalManifestPath(app);
    try {
        watcher = fs_1.default.watch(localManifestPath, () => {
            if (debounceTimer)
                clearTimeout(debounceTimer);
            debounceTimer = setTimeout(onChange, debounceMs);
        });
        // Prevent runtime errors (e.g. Windows UNKNOWN, file removed) from
        // becoming unhandled rejections. Recoverable filesystem codes stay
        // warn-only; novel failure modes get reported to Sentry so we keep
        // production visibility.
        watcher.on('error', (error) => {
            const code = error.code;
            if (code === 'ENOENT' || code === 'EPERM' || code === 'UNKNOWN') {
                logger_1.logger.warn(`Local manifest watcher error (${code}): ${error.message}`, LOG_CONTEXT);
                return;
            }
            void (0, sentry_1.captureException)(error, { operation: 'marketplace:localManifestWatcher' });
            logger_1.logger.warn(`Local manifest watcher error: ${error.message}`, LOG_CONTEXT);
        });
    }
    catch (error) {
        if (error.code !== 'ENOENT') {
            logger_1.logger.warn('Failed to setup local manifest watcher (non-fatal)', LOG_CONTEXT, { error });
        }
    }
    return {
        stop() {
            if (debounceTimer) {
                clearTimeout(debounceTimer);
                debounceTimer = undefined;
            }
            if (watcher) {
                try {
                    watcher.close();
                }
                catch (error) {
                    void (0, sentry_1.captureException)(error);
                }
                watcher = undefined;
            }
        },
    };
}
