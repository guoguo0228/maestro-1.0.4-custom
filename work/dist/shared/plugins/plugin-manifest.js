"use strict";
/**
 * Maestro plugin manifest (plugin.json) contract and validator.
 *
 * This is the frozen public shape every plugin ships. It is validated with a
 * hand-rolled pure validator (the same convention as src/shared/pianola/storage.ts)
 * rather than a schema library, so it can be bundled into the renderer, the main
 * process, and the CLI without pulling in a runtime dependency.
 *
 * Phase 0 (foundations) only PARSES manifests and lists them; nothing in
 * `contributes` is wired into a registry yet. The contribution sub-shapes are
 * therefore captured loosely here (validated structurally, not semantically) and
 * tightened per contribution point as each lands in Phase 1+.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PLUGIN_ID_PATTERN = exports.PLUGIN_CATEGORIES = exports.PLUGIN_TIERS = void 0;
exports.isPluginCategory = isPluginCategory;
exports.validatePluginManifest = validatePluginManifest;
exports.isManifestHostCompatible = isManifestHostCompatible;
const host_api_1 = require("./host-api");
const permissions_1 = require("./permissions");
exports.PLUGIN_TIERS = [0, 1, 2];
exports.PLUGIN_CATEGORIES = [
    'automation',
    'agents',
    'insights',
    'ui',
    'data',
    'devtools',
    'other',
];
function isPluginCategory(value) {
    return typeof value === 'string' && exports.PLUGIN_CATEGORIES.includes(value);
}
/**
 * Allowed plugin id shape: reverse-DNS-ish or kebab-case, 3-100 chars, starting
 * with a letter. Kept strict so an id is always safe to use as an object key, a
 * log token, and (after a separate folder-name guard) a directory name.
 */
exports.PLUGIN_ID_PATTERN = /^[a-z][a-z0-9]*([._-][a-z0-9]+)*$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)*$/;
/** `YYYY-MM-DD`. Calendar-day precision only: a release date is a day, not an instant. */
const RELEASE_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim() !== '';
}
function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/**
 * Validate one parsed plugin.json object.
 *
 * Returns the typed manifest plus a list of human-readable errors. When any
 * fatal error is present `manifest` is null. This never throws on bad input -
 * callers (discovery, IPC) decide how to surface the errors.
 *
 * Host-API compatibility is intentionally NOT a fatal error here: a manifest can
 * be perfectly well-formed yet target a different host major. Discovery records
 * such a plugin with an `incompatible` status so the user sees it and learns
 * why, rather than the manifest silently vanishing. Callers that want to gate on
 * compatibility should additionally call isHostApiCompatible.
 */
function validatePluginManifest(input) {
    const errors = [];
    if (!isPlainObject(input)) {
        return { manifest: null, errors: ['manifest is not a JSON object'] };
    }
    const { id, name, version, tier, maestro, description, author, license, homepage, category, beta, releaseDate, contributes, entry, permissions, } = input;
    if (!isNonEmptyString(id)) {
        errors.push('id is required and must be a non-empty string');
    }
    else if (!exports.PLUGIN_ID_PATTERN.test(id)) {
        errors.push(`id "${id}" is invalid: use lowercase letters, digits, and . _ - separators, starting with a letter`);
    }
    if (!isNonEmptyString(name)) {
        errors.push('name is required and must be a non-empty string');
    }
    if (!isNonEmptyString(version)) {
        errors.push('version is required and must be a non-empty string');
    }
    else if (!SEMVER_PATTERN.test(version)) {
        errors.push(`version "${version}" is not a valid semver version`);
    }
    let normalizedTier = 0;
    if (tier === undefined) {
        errors.push('tier is required (0, 1, or 2)');
    }
    else if (tier !== 0 && tier !== 1 && tier !== 2) {
        errors.push(`tier ${String(tier)} is invalid: must be 0, 1, or 2`);
    }
    else {
        normalizedTier = tier;
    }
    let normalizedMaestro = { minHostApi: '' };
    if (!isPlainObject(maestro)) {
        errors.push('maestro block is required (an object with minHostApi)');
    }
    else if (!isNonEmptyString(maestro.minHostApi)) {
        errors.push('maestro.minHostApi is required and must be a non-empty string');
    }
    else if (!SEMVER_PATTERN.test(maestro.minHostApi)) {
        errors.push(`maestro.minHostApi "${maestro.minHostApi}" is not a valid semver version`);
    }
    else {
        normalizedMaestro = { minHostApi: maestro.minHostApi };
    }
    if (description !== undefined && typeof description !== 'string') {
        errors.push('description, when present, must be a string');
    }
    if (author !== undefined && typeof author !== 'string') {
        errors.push('author, when present, must be a string');
    }
    if (license !== undefined && typeof license !== 'string') {
        errors.push('license, when present, must be a string');
    }
    if (homepage !== undefined && typeof homepage !== 'string') {
        errors.push('homepage, when present, must be a string');
    }
    let normalizedCategory;
    if (category !== undefined) {
        if (typeof category !== 'string') {
            errors.push('category, when present, must be a string');
        }
        else if (!isPluginCategory(category)) {
            errors.push(`category "${category}" is invalid: must be one of ${exports.PLUGIN_CATEGORIES.join(', ')}`);
        }
        else {
            normalizedCategory = category;
        }
    }
    if (beta !== undefined && typeof beta !== 'boolean') {
        errors.push('beta, when present, must be a boolean');
    }
    if (releaseDate !== undefined) {
        if (typeof releaseDate !== 'string') {
            errors.push('releaseDate, when present, must be a string');
        }
        else if (!RELEASE_DATE_PATTERN.test(releaseDate.trim())) {
            errors.push(`releaseDate "${releaseDate}" is invalid: use YYYY-MM-DD`);
        }
        else if (Number.isNaN(Date.parse(`${releaseDate.trim()}T00:00:00Z`))) {
            errors.push(`releaseDate "${releaseDate}" is not a real calendar date`);
        }
    }
    if (contributes !== undefined && !isPlainObject(contributes)) {
        errors.push('contributes, when present, must be an object');
    }
    // Tier-gated code fields. Tier 0 is data-only: it must not declare an entry
    // or permissions. Tier >= 1 runs sandboxed code: it must declare an entry,
    // and its permissions (if any) must parse against the capability vocabulary.
    const isCodeTier = normalizedTier === 1 || normalizedTier === 2;
    let safeEntry;
    if (entry !== undefined && typeof entry !== 'string') {
        errors.push('entry, when present, must be a string');
    }
    else if (typeof entry === 'string') {
        const trimmed = entry.trim();
        if (trimmed === '') {
            errors.push('entry, when present, must be a non-empty string');
        }
        else if (!isSafeRelativeEntry(trimmed)) {
            errors.push(`entry "${entry}" must be a relative path inside the plugin (no .. or absolute)`);
        }
        else {
            safeEntry = trimmed;
        }
    }
    if (isCodeTier && !safeEntry) {
        errors.push(`tier ${normalizedTier} plugins require an "entry" file`);
    }
    if (!isCodeTier && entry !== undefined) {
        errors.push('tier 0 plugins are data-only and must not declare an entry');
    }
    const parsedPermissions = (0, permissions_1.parsePermissions)(permissions);
    for (const e of parsedPermissions.errors)
        errors.push(`permissions: ${e}`);
    if (!isCodeTier && parsedPermissions.requests.length > 0) {
        errors.push('tier 0 plugins are data-only and must not request permissions');
    }
    if (errors.length > 0) {
        return { manifest: null, errors };
    }
    const manifest = {
        id: id.trim(),
        name: name.trim(),
        version: version.trim(),
        tier: normalizedTier,
        maestro: normalizedMaestro,
        ...(isNonEmptyString(description) ? { description: description.trim() } : {}),
        ...(isNonEmptyString(author) ? { author: author.trim() } : {}),
        ...(isNonEmptyString(license) ? { license: license.trim() } : {}),
        ...(isNonEmptyString(homepage) ? { homepage: homepage.trim() } : {}),
        ...(normalizedCategory ? { category: normalizedCategory } : {}),
        ...(beta === true ? { beta: true } : {}),
        ...(isNonEmptyString(releaseDate) ? { releaseDate: releaseDate.trim() } : {}),
        ...(isPlainObject(contributes) ? { contributes } : {}),
        ...(safeEntry ? { entry: safeEntry } : {}),
        ...(parsedPermissions.requests.length > 0 ? { permissions: parsedPermissions.requests } : {}),
    };
    return { manifest, errors: [] };
}
/**
 * An entry path must be relative and stay inside the plugin directory. Rejects
 * absolute paths, `..` traversal, and a leading `~`. Forward or back slashes are
 * allowed as internal separators.
 */
function isSafeRelativeEntry(entry) {
    if (entry.startsWith('~'))
        return false;
    if (entry.startsWith('/') || entry.startsWith('\\'))
        return false;
    if (/^[a-zA-Z]:[\\/]/.test(entry))
        return false; // windows drive-absolute
    const parts = entry.split(/[\\/]+/);
    return !parts.includes('..');
}
/** Convenience: is this manifest loadable on the given host API version? */
function isManifestHostCompatible(manifest, hostVersion) {
    return (0, host_api_1.isHostApiCompatible)(manifest.maestro.minHostApi, hostVersion).compatible;
}
