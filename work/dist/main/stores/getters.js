"use strict";
/**
 * Store Getters
 *
 * Public getter functions for accessing store instances.
 * All getters throw if stores haven't been initialized.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getBootstrapStore = getBootstrapStore;
exports.getSettingsStore = getSettingsStore;
exports.getSessionsStore = getSessionsStore;
exports.getGroupsStore = getGroupsStore;
exports.getAgentConfigsStore = getAgentConfigsStore;
exports.getAgentCapabilitiesStore = getAgentCapabilitiesStore;
exports.getWindowStateStore = getWindowStateStore;
exports.getClaudeSessionOriginsStore = getClaudeSessionOriginsStore;
exports.getAgentSessionOriginsStore = getAgentSessionOriginsStore;
exports.getSyncPath = getSyncPath;
exports.getProductionDataPath = getProductionDataPath;
exports.getSshRemoteById = getSshRemoteById;
const instances_1 = require("./instances");
const logger_1 = require("../utils/logger");
// ============================================================================
// Initialization Check
// ============================================================================
function ensureInitialized() {
    if (!(0, instances_1.isInitialized)()) {
        throw new Error('Stores not initialized. Call initializeStores() first.');
    }
}
// ============================================================================
// Store Getters
// ============================================================================
function getBootstrapStore() {
    const { bootstrapStore } = (0, instances_1.getStoreInstances)();
    if (!bootstrapStore) {
        throw new Error('Stores not initialized. Call initializeStores() first.');
    }
    return bootstrapStore;
}
function getSettingsStore() {
    ensureInitialized();
    return (0, instances_1.getStoreInstances)().settingsStore;
}
function getSessionsStore() {
    ensureInitialized();
    return (0, instances_1.getStoreInstances)().sessionsStore;
}
function getGroupsStore() {
    ensureInitialized();
    return (0, instances_1.getStoreInstances)().groupsStore;
}
function getAgentConfigsStore() {
    ensureInitialized();
    return (0, instances_1.getStoreInstances)().agentConfigsStore;
}
function getAgentCapabilitiesStore() {
    ensureInitialized();
    return (0, instances_1.getStoreInstances)().agentCapabilitiesStore;
}
function getWindowStateStore() {
    ensureInitialized();
    return (0, instances_1.getStoreInstances)().windowStateStore;
}
function getClaudeSessionOriginsStore() {
    ensureInitialized();
    return (0, instances_1.getStoreInstances)().claudeSessionOriginsStore;
}
function getAgentSessionOriginsStore() {
    ensureInitialized();
    return (0, instances_1.getStoreInstances)().agentSessionOriginsStore;
}
// ============================================================================
// Path Getters
// ============================================================================
/**
 * Get the sync path. Must be called after initializeStores().
 */
function getSyncPath() {
    const { syncPath } = (0, instances_1.getCachedPaths)();
    if (syncPath === null) {
        throw new Error('Stores not initialized. Call initializeStores() first.');
    }
    return syncPath;
}
/**
 * Get the production data path. Must be called after initializeStores().
 */
function getProductionDataPath() {
    const { productionDataPath } = (0, instances_1.getCachedPaths)();
    if (productionDataPath === null) {
        throw new Error('Stores not initialized. Call initializeStores() first.');
    }
    return productionDataPath;
}
// ============================================================================
// Convenience Functions
// ============================================================================
/** Logged at most once per process - see getSshRemoteById. */
let warnedAboutMalformedSshRemotes = false;
/**
 * Get SSH remote configuration by ID from the settings store.
 * Returns undefined if not found.
 *
 * `settings.json` is a plain file in userData that users hand-edit and that
 * sync tools rewrite, and electron-store only substitutes the `[]` default when
 * the key is absent - not when it holds a non-array. A malformed value used to
 * take down every caller with `sshRemotes.find is not a function`, including
 * the Right Bar's git:status/git:numstat polls on agents that use no SSH remote
 * at all (MAESTRO-YB/YC). Treat an unusable value as "no remotes configured"
 * and warn once so the bad file is still diagnosable.
 *
 * The same corruption that yields a non-array yields an array with junk in it
 * (`[null, {...}]`, `["remote-1"]`), so the elements are checked too: reading
 * `.id` off a null entry throws exactly the same way the missing `.find` did.
 */
function getSshRemoteById(sshRemoteId) {
    const sshRemotes = getSettingsStore().get('sshRemotes', []);
    if (!Array.isArray(sshRemotes)) {
        warnAboutMalformedSshRemotes(`expected an array, got ${typeof sshRemotes}`);
        return undefined;
    }
    let sawMalformedEntry = false;
    const match = sshRemotes.find((remote) => {
        if (!remote || typeof remote !== 'object') {
            sawMalformedEntry = true;
            return false;
        }
        return remote.id === sshRemoteId;
    });
    if (sawMalformedEntry) {
        warnAboutMalformedSshRemotes('one or more entries are not objects');
    }
    return match;
}
function warnAboutMalformedSshRemotes(detail) {
    if (warnedAboutMalformedSshRemotes)
        return;
    warnedAboutMalformedSshRemotes = true;
    logger_1.logger.warn(`Ignoring malformed 'sshRemotes' setting (${detail})`, 'Settings');
}
