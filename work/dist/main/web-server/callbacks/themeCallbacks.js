"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerThemeCallbacks = registerThemeCallbacks;
const themes_1 = require("../../themes");
const history_manager_1 = require("../../history-manager");
function registerThemeCallbacks(server, deps) {
    const { settingsStore } = deps;
    // Set up callback for web server to fetch current theme
    server.setGetThemeCallback(() => {
        const themeId = settingsStore.get('activeThemeId', 'dracula');
        return (0, themes_1.getThemeById)(themeId);
    });
    server.setGetBionifyReadingModeCallback(() => {
        return settingsStore.get('bionifyReadingMode', false);
    });
    // Set up callback for web server to fetch custom AI commands
    server.setGetCustomCommandsCallback(() => {
        const customCommands = settingsStore.get('customAICommands', []);
        return customCommands;
    });
    // Set up callback for web server to fetch history entries
    // Uses HistoryManager for per-session storage
    server.setGetHistoryCallback(async (projectPath, sessionId) => {
        const historyManager = (0, history_manager_1.getHistoryManager)();
        if (sessionId) {
            // Get entries for specific session
            const entries = await historyManager.getEntries(sessionId);
            // Sort by timestamp descending
            entries.sort((a, b) => b.timestamp - a.timestamp);
            return entries;
        }
        if (projectPath) {
            // Get all entries for sessions in this project
            return historyManager.getEntriesByProjectPath(projectPath);
        }
        // Return all entries (for global view)
        return historyManager.getAllEntries();
    });
}
