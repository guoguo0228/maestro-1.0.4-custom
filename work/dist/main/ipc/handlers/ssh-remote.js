"use strict";
/**
 * SSH Remote IPC Handlers
 *
 * Provides IPC handlers for managing SSH remote configurations:
 * - Save (create/update) SSH remote configurations
 * - Delete SSH remote configurations
 * - Get all SSH remote configurations
 * - Get/set the global default SSH remote ID
 * - Test SSH remote connections
 * - Parse SSH config file (~/.ssh/config)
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
exports.registerSshRemoteHandlers = registerSshRemoteHandlers;
const electron_1 = require("electron");
const crypto = __importStar(require("crypto"));
const ssh_remote_manager_1 = require("../../ssh-remote-manager");
const ssh_reachability_1 = require("../../ssh-reachability");
const ipcHandler_1 = require("../../utils/ipcHandler");
const logger_1 = require("../../utils/logger");
const ssh_config_parser_1 = require("../../utils/ssh-config-parser");
const sshOptions_1 = require("../../../shared/sshOptions");
const LOG_CONTEXT = '[SshRemote]';
/**
 * Helper to create handler options with consistent context
 */
const handlerOpts = (operation, logSuccess = true) => ({
    context: LOG_CONTEXT,
    operation,
    logSuccess,
});
/**
 * Get SSH remotes from store
 */
function getSshRemotes(store) {
    return store.get('sshRemotes', []);
}
/**
 * Save SSH remotes to store
 */
function setSshRemotes(store, remotes) {
    store.set('sshRemotes', remotes);
}
/**
 * Get default SSH remote ID from store
 */
function getDefaultSshRemoteId(store) {
    return store.get('defaultSshRemoteId', null);
}
/**
 * Set default SSH remote ID in store
 */
function setDefaultSshRemoteId(store, id) {
    store.set('defaultSshRemoteId', id);
}
/**
 * Register all SSH remote IPC handlers.
 *
 * Handlers:
 * - ssh-remote:saveConfig - Create or update an SSH remote configuration
 * - ssh-remote:deleteConfig - Delete an SSH remote configuration by ID
 * - ssh-remote:getConfigs - Get all SSH remote configurations
 * - ssh-remote:getDefaultId - Get the global default SSH remote ID
 * - ssh-remote:setDefaultId - Set the global default SSH remote ID
 * - ssh-remote:test - Test an SSH remote connection
 */
function registerSshRemoteHandlers(deps) {
    const { settingsStore } = deps;
    /**
     * Save (create or update) an SSH remote configuration.
     *
     * If config.id is provided and exists, updates the existing config.
     * If config.id is not provided or doesn't exist, creates a new config with generated ID.
     *
     * Validates the configuration before saving.
     */
    electron_1.ipcMain.handle('ssh-remote:saveConfig', (0, ipcHandler_1.createIpcHandler)(handlerOpts('saveConfig'), async (config) => {
        const remotes = getSshRemotes(settingsStore);
        // Determine if this is an update or create
        const existingIndex = config.id ? remotes.findIndex((r) => r.id === config.id) : -1;
        const isUpdate = existingIndex !== -1;
        // Build the complete config
        const completeConfig = {
            id: config.id || crypto.randomUUID(),
            name: config.name || 'Unnamed Remote',
            host: config.host || '',
            port: config.port ?? 22,
            username: config.username || '',
            privateKeyPath: config.privateKeyPath || '',
            remoteEnv: config.remoteEnv,
            remoteEnvDisabled: config.remoteEnvDisabled,
            // Normalized rather than passed through: this record can arrive from
            // an older build or a hand-edited settings file, and a reserved key
            // that reached disk would be filtered on every read forever.
            sshOptions: (0, sshOptions_1.normalizeSshOptions)(config.sshOptions),
            // The parked record is normalized on the same terms. It is never
            // resolved into an option set, but a reserved key sitting in it could
            // only ever be switched on into a rejection, so it does not reach disk.
            sshOptionsDisabled: (0, sshOptions_1.normalizeSshOptions)(config.sshOptionsDisabled),
            enabled: config.enabled ?? true,
            useSshConfig: config.useSshConfig,
            sshConfigHost: config.sshConfigHost,
        };
        // Validate the configuration
        const validation = ssh_remote_manager_1.sshRemoteManager.validateConfig(completeConfig);
        if (!validation.valid) {
            throw new Error(`Invalid configuration: ${validation.errors.join('; ')}`);
        }
        if (isUpdate) {
            // Update existing config
            remotes[existingIndex] = completeConfig;
            logger_1.logger.info(`Updated SSH remote "${completeConfig.name}" (${completeConfig.id})`, LOG_CONTEXT);
        }
        else {
            // Add new config
            remotes.push(completeConfig);
            logger_1.logger.info(`Created SSH remote "${completeConfig.name}" (${completeConfig.id})`, LOG_CONTEXT);
        }
        setSshRemotes(settingsStore, remotes);
        return { config: completeConfig };
    }));
    /**
     * Delete an SSH remote configuration by ID.
     *
     * Also clears the default ID if it matches the deleted config.
     */
    electron_1.ipcMain.handle('ssh-remote:deleteConfig', (0, ipcHandler_1.createIpcHandler)(handlerOpts('deleteConfig'), async (id) => {
        const remotes = getSshRemotes(settingsStore);
        const index = remotes.findIndex((r) => r.id === id);
        if (index === -1) {
            throw new Error(`SSH remote not found: ${id}`);
        }
        const deletedName = remotes[index].name;
        remotes.splice(index, 1);
        setSshRemotes(settingsStore, remotes);
        // Clear default if it was the deleted config
        const defaultId = getDefaultSshRemoteId(settingsStore);
        if (defaultId === id) {
            setDefaultSshRemoteId(settingsStore, null);
            logger_1.logger.info(`Cleared default SSH remote (was ${id})`, LOG_CONTEXT);
        }
        logger_1.logger.info(`Deleted SSH remote "${deletedName}" (${id})`, LOG_CONTEXT);
        return {};
    }));
    /**
     * Get all SSH remote configurations.
     */
    electron_1.ipcMain.handle('ssh-remote:getConfigs', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getConfigs', false), async () => {
        const remotes = getSshRemotes(settingsStore);
        return { configs: remotes };
    }));
    /**
     * Get the global default SSH remote ID.
     */
    electron_1.ipcMain.handle('ssh-remote:getDefaultId', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getDefaultId', false), async () => {
        const defaultId = getDefaultSshRemoteId(settingsStore);
        return { id: defaultId };
    }));
    /**
     * Set the global default SSH remote ID.
     *
     * Pass null to clear the default.
     * Validates that the ID exists in the stored configs.
     */
    electron_1.ipcMain.handle('ssh-remote:setDefaultId', (0, ipcHandler_1.createIpcHandler)(handlerOpts('setDefaultId'), async (id) => {
        if (id !== null) {
            // Validate that the ID exists
            const remotes = getSshRemotes(settingsStore);
            const exists = remotes.some((r) => r.id === id);
            if (!exists) {
                throw new Error(`SSH remote not found: ${id}`);
            }
        }
        setDefaultSshRemoteId(settingsStore, id);
        logger_1.logger.info(`Set default SSH remote to ${id ?? 'none'}`, LOG_CONTEXT);
        return {};
    }));
    /**
     * Test an SSH remote connection.
     *
     * Accepts either a config ID (to test stored config) or a full config object
     * (to test before saving).
     */
    electron_1.ipcMain.handle('ssh-remote:test', (0, ipcHandler_1.createIpcHandler)(handlerOpts('test'), async (configOrId, agentCommand) => {
        let config;
        if (typeof configOrId === 'string') {
            // Lookup by ID
            const remotes = getSshRemotes(settingsStore);
            const found = remotes.find((r) => r.id === configOrId);
            if (!found) {
                throw new Error(`SSH remote not found: ${configOrId}`);
            }
            config = found;
        }
        else {
            // Use provided config directly
            config = configOrId;
        }
        logger_1.logger.info(`Testing SSH connection to ${config.host}...`, LOG_CONTEXT);
        const result = await ssh_remote_manager_1.sshRemoteManager.testConnection(config, agentCommand);
        if (result.success) {
            // A passing test proves the saved remote is back; close its outage.
            if (typeof configOrId === 'string')
                (0, ssh_reachability_1.noteSshExit)(configOrId, 0);
            logger_1.logger.info(`SSH connection test successful: ${result.remoteInfo?.hostname || 'unknown host'}`, LOG_CONTEXT);
        }
        else {
            logger_1.logger.warn(`SSH connection test failed: ${result.error}`, LOG_CONTEXT);
        }
        return { result };
    }));
    /**
     * Every remote currently confirmed unreachable. A window or web client that
     * starts while a host is down reads this, since it missed the push.
     */
    electron_1.ipcMain.handle('ssh-remote:getReachability', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getReachability', false), async () => ({
        unreachable: (0, ssh_reachability_1.getUnreachableSshRemotes)(),
    })));
    /**
     * Probe one remote now ("Check Now" in the dialog, `maestro-cli ssh-remote
     * check`). Settles the remote's state and pushes the change, so an open
     * dialog closes itself when the host answers.
     */
    electron_1.ipcMain.handle('ssh-remote:checkReachability', (0, ipcHandler_1.createIpcHandler)(handlerOpts('checkReachability'), async (remoteId) => {
        const reachable = await (0, ssh_reachability_1.checkSshRemote)(remoteId);
        const event = (0, ssh_reachability_1.getUnreachableSshRemotes)().find((e) => e.remoteId === remoteId);
        return { reachable, event };
    }));
    /**
     * Get SSH hosts from ~/.ssh/config file.
     *
     * Parses the user's SSH config file and returns available host entries.
     * This allows auto-filling connection details from existing SSH configurations.
     */
    electron_1.ipcMain.handle('ssh-remote:getSshConfigHosts', (0, ipcHandler_1.createIpcHandler)(handlerOpts('getSshConfigHosts', false), async () => {
        const result = (0, ssh_config_parser_1.parseSshConfig)();
        if (result.success) {
            logger_1.logger.debug(`Found ${result.hosts.length} hosts in SSH config`, LOG_CONTEXT);
        }
        else {
            logger_1.logger.warn(`Failed to parse SSH config: ${result.error}`, LOG_CONTEXT);
        }
        return result;
    }));
    logger_1.logger.debug(`${LOG_CONTEXT} SSH remote IPC handlers registered`);
}
