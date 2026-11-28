"use strict";
/**
 * Settings Metadata
 *
 * Centralized metadata for all Maestro settings, used by both
 * the CLI (settings commands) and the main process (defaults).
 *
 * Each entry provides:
 *  - description: human-readable explanation for LLM context and CLI --verbose output
 *  - type: the expected JS type or union (for display/validation)
 *  - default: the default value (or a function returning one for platform-dependent defaults)
 *  - sensitive: true for keys that should be masked in list output
 *  - category: logical grouping for organized display
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CATEGORY_ORDER = exports.CATEGORY_LABELS = exports.SENSITIVE_KEYS = exports.SETTINGS_METADATA = void 0;
exports.getSettingDefault = getSettingDefault;
exports.getSettingMetadata = getSettingMetadata;
exports.getAllDefaults = getAllDefaults;
const settingsMetadataAppearance_1 = require("./settingsMetadataAppearance");
const settingsMetadataEditor_1 = require("./settingsMetadataEditor");
const settingsMetadataCore_1 = require("./settingsMetadataCore");
const settingsMetadataConnectivity_1 = require("./settingsMetadataConnectivity");
const settingsMetadataAutomation_1 = require("./settingsMetadataAutomation");
const settingsMetadataExperience_1 = require("./settingsMetadataExperience");
const settingsMetadataFeatures_1 = require("./settingsMetadataFeatures");
// ============================================================================
// Settings Registry
// ============================================================================
exports.SETTINGS_METADATA = {
    ...settingsMetadataAppearance_1.APPEARANCE_SETTINGS_METADATA,
    ...settingsMetadataEditor_1.EDITOR_SETTINGS_METADATA,
    ...settingsMetadataCore_1.CORE_SETTINGS_METADATA,
    ...settingsMetadataConnectivity_1.CONNECTIVITY_SETTINGS_METADATA,
    ...settingsMetadataAutomation_1.AUTOMATION_SETTINGS_METADATA,
    ...settingsMetadataExperience_1.EXPERIENCE_SETTINGS_METADATA,
    ...settingsMetadataFeatures_1.FEATURES_SETTINGS_METADATA,
};
// ============================================================================
// Helpers
// ============================================================================
/** All known sensitive setting keys */
exports.SENSITIVE_KEYS = new Set(Object.entries(exports.SETTINGS_METADATA)
    .filter(([, meta]) => meta.sensitive)
    .map(([key]) => key));
/** All setting categories in display order */
exports.CATEGORY_LABELS = {
    appearance: 'Appearance',
    editor: 'Editor & UI',
    shell: 'Shell & Terminal',
    notifications: 'Notifications',
    updates: 'Updates & Reporting',
    logging: 'Logging',
    web: 'Web Interface',
    ssh: 'SSH Remote',
    stats: 'Stats & Tracking',
    accessibility: 'Accessibility & Performance',
    'document-graph': 'Document Graph',
    context: 'Context Management',
    'file-indexing': 'File Indexing',
    integrations: 'Integrations',
    onboarding: 'Onboarding',
    advanced: 'Advanced',
    internal: 'Internal (auto-managed)',
};
/** Category display order */
exports.CATEGORY_ORDER = [
    'appearance',
    'editor',
    'shell',
    'notifications',
    'updates',
    'logging',
    'web',
    'ssh',
    'file-indexing',
    'context',
    'document-graph',
    'stats',
    'accessibility',
    'integrations',
    'onboarding',
    'advanced',
    'internal',
];
/**
 * Get the default value for a setting key.
 * Returns undefined for unknown keys.
 */
function getSettingDefault(key) {
    return exports.SETTINGS_METADATA[key]?.default;
}
/**
 * Get metadata for a setting key.
 * Returns undefined for unknown keys.
 */
function getSettingMetadata(key) {
    return exports.SETTINGS_METADATA[key];
}
/**
 * Build a complete defaults object from the metadata registry.
 */
function getAllDefaults() {
    const defaults = {};
    for (const [key, meta] of Object.entries(exports.SETTINGS_METADATA)) {
        defaults[key] = meta.default;
    }
    return defaults;
}
