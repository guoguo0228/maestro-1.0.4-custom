"use strict";
/**
 * CLI activity file watcher.
 * Watches for changes to cli-activity.json to detect CLI playbook runs.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCliWatcher = createCliWatcher;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const logger_1 = require("../utils/logger");
const safe_send_1 = require("../utils/safe-send");
/**
 * Creates a CLI activity watcher that monitors cli-activity.json for changes.
 * Uses fs.watch() for event-driven detection when CLI is running playbooks.
 *
 * @param deps - Dependencies including mainWindow getter and userData path getter
 * @returns CliWatcher instance with start/stop methods
 */
function createCliWatcher(deps) {
    const { getMainWindow, getUserDataPath } = deps;
    const safeSend = (0, safe_send_1.createSafeSend)(getMainWindow);
    let watcher = null;
    return {
        start: () => {
            const cliActivityPath = path_1.default.join(getUserDataPath(), 'cli-activity.json');
            const cliActivityDir = path_1.default.dirname(cliActivityPath);
            // Ensure directory exists for watching
            if (!fs_1.default.existsSync(cliActivityDir)) {
                fs_1.default.mkdirSync(cliActivityDir, { recursive: true });
            }
            // Watch the directory for file changes (handles file creation/deletion)
            // Using directory watch because fs.watch on non-existent file throws
            try {
                watcher = fs_1.default.watch(cliActivityDir, (_eventType, filename) => {
                    if (filename === 'cli-activity.json') {
                        logger_1.logger.debug('CLI activity file changed, notifying renderer', 'CliActivityWatcher');
                        safeSend('cli:activityChange');
                    }
                });
                watcher.on('error', (error) => {
                    logger_1.logger.error(`CLI activity watcher error: ${error.message}`, 'CliActivityWatcher');
                });
                logger_1.logger.info('CLI activity watcher started', 'Startup');
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                const stack = error instanceof Error ? error.stack : undefined;
                logger_1.logger.error(`Failed to start CLI activity watcher: ${message}`, 'CliActivityWatcher', {
                    stack,
                });
            }
        },
        stop: () => {
            if (watcher) {
                watcher.close();
                watcher = null;
            }
        },
        getWatcher: () => watcher,
    };
}
