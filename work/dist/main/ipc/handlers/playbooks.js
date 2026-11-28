"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerPlaybooksHandlers = registerPlaybooksHandlers;
const electron_1 = require("electron");
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const crypto_1 = __importDefault(require("crypto"));
const fs_1 = require("fs");
const archiver_1 = __importDefault(require("archiver"));
const zip_archive_1 = require("../../utils/zip-archive");
const logger_1 = require("../../utils/logger");
const ipcHandler_1 = require("../../utils/ipcHandler");
const LOG_CONTEXT = '[Playbooks]';
// Helper to create handler options with consistent context
const handlerOpts = (operation, logSuccess = true) => ({
    context: LOG_CONTEXT,
    operation,
    logSuccess,
});
/**
 * Get path to playbooks file for a session
 */
function getPlaybooksFilePath(app, sessionId) {
    const userDataPath = app.getPath('userData');
    return path_1.default.join(userDataPath, 'playbooks', `${sessionId}.json`);
}
/**
 * Read playbooks from file
 */
async function readPlaybooks(app, sessionId) {
    const filePath = getPlaybooksFilePath(app, sessionId);
    try {
        const content = await promises_1.default.readFile(filePath, 'utf-8');
        const data = JSON.parse(content);
        return Array.isArray(data.playbooks) ? data.playbooks : [];
    }
    catch {
        // File doesn't exist or is invalid, return empty array
        return [];
    }
}
/**
 * Write playbooks to file
 */
async function writePlaybooks(app, sessionId, playbooks) {
    const filePath = getPlaybooksFilePath(app, sessionId);
    const dir = path_1.default.dirname(filePath);
    // Ensure the playbooks directory exists
    await promises_1.default.mkdir(dir, { recursive: true });
    // Write the playbooks file
    await promises_1.default.writeFile(filePath, JSON.stringify({ playbooks }, null, 2), 'utf-8');
}
/**
 * Register all Playbooks-related IPC handlers.
 *
 * These handlers provide playbook CRUD operations:
 * - List all playbooks for a session
 * - Create a new playbook
 * - Update an existing playbook
 * - Delete a playbook
 * - Export a playbook to ZIP file
 * - Import a playbook from ZIP file
 */
function registerPlaybooksHandlers(deps) {
    const { getMainWindow, app } = deps;
    // List all playbooks for a session
    electron_1.ipcMain.handle('playbooks:list', (0, ipcHandler_1.createIpcHandler)(handlerOpts('list'), async (sessionId) => {
        const playbooks = await readPlaybooks(app, sessionId);
        logger_1.logger.info(`Listed ${playbooks.length} playbooks for session ${sessionId}`, LOG_CONTEXT);
        return { playbooks };
    }));
    // Create a new playbook
    electron_1.ipcMain.handle('playbooks:create', (0, ipcHandler_1.createIpcHandler)(handlerOpts('create'), async (sessionId, playbook) => {
        const playbooks = await readPlaybooks(app, sessionId);
        // Create new playbook with generated ID and timestamps
        const now = Date.now();
        const newPlaybook = {
            id: crypto_1.default.randomUUID(),
            name: playbook.name,
            createdAt: now,
            updatedAt: now,
            documents: playbook.documents,
            loopEnabled: playbook.loopEnabled,
            maxLoops: playbook.maxLoops,
            prompt: playbook.prompt,
            taskSelectionMode: playbook.taskSelectionMode,
        };
        // Include worktree settings if provided
        if (playbook.worktreeSettings) {
            newPlaybook.worktreeSettings = playbook.worktreeSettings;
        }
        // Add to list and save
        playbooks.push(newPlaybook);
        await writePlaybooks(app, sessionId, playbooks);
        logger_1.logger.info(`Created playbook "${playbook.name}" for session ${sessionId}`, LOG_CONTEXT);
        return { playbook: newPlaybook };
    }));
    // Update an existing playbook
    electron_1.ipcMain.handle('playbooks:update', (0, ipcHandler_1.createIpcHandler)(handlerOpts('update'), async (sessionId, playbookId, updates) => {
        const playbooks = await readPlaybooks(app, sessionId);
        // Find the playbook to update
        const index = playbooks.findIndex((p) => p.id === playbookId);
        if (index === -1) {
            throw new Error('Playbook not found');
        }
        // Update the playbook
        const updatedPlaybook = {
            ...playbooks[index],
            ...updates,
            updatedAt: Date.now(),
        };
        playbooks[index] = updatedPlaybook;
        await writePlaybooks(app, sessionId, playbooks);
        logger_1.logger.info(`Updated playbook "${updatedPlaybook.name}" for session ${sessionId}`, LOG_CONTEXT);
        return { playbook: updatedPlaybook };
    }));
    // Delete a playbook
    electron_1.ipcMain.handle('playbooks:delete', (0, ipcHandler_1.createIpcHandler)(handlerOpts('delete'), async (sessionId, playbookId) => {
        const playbooks = await readPlaybooks(app, sessionId);
        // Find the playbook to delete
        const index = playbooks.findIndex((p) => p.id === playbookId);
        if (index === -1) {
            throw new Error('Playbook not found');
        }
        const deletedName = playbooks[index].name;
        // Remove from list and save
        playbooks.splice(index, 1);
        await writePlaybooks(app, sessionId, playbooks);
        logger_1.logger.info(`Deleted playbook "${deletedName}" from session ${sessionId}`, LOG_CONTEXT);
        return {};
    }));
    // Delete all playbooks for a session (used when session is deleted)
    electron_1.ipcMain.handle('playbooks:deleteAll', (0, ipcHandler_1.createIpcHandler)(handlerOpts('deleteAll'), async (sessionId) => {
        const filePath = getPlaybooksFilePath(app, sessionId);
        try {
            await promises_1.default.unlink(filePath);
            logger_1.logger.info(`Deleted all playbooks for session ${sessionId}`, LOG_CONTEXT);
        }
        catch (error) {
            // File doesn't exist, that's fine
            if (error.code !== 'ENOENT') {
                throw error;
            }
        }
        return {};
    }));
    // Export a playbook as a ZIP file
    electron_1.ipcMain.handle('playbooks:export', (0, ipcHandler_1.createIpcHandler)(handlerOpts('export'), async (sessionId, playbookId, autoRunFolderPath) => {
        const playbooks = await readPlaybooks(app, sessionId);
        const playbook = playbooks.find((p) => p.id === playbookId);
        if (!playbook) {
            throw new Error('Playbook not found');
        }
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            throw new Error('No main window available');
        }
        // Show save dialog
        const result = await electron_1.dialog.showSaveDialog(mainWindow, {
            title: 'Export Playbook',
            defaultPath: `${playbook.name.replace(/[^a-zA-Z0-9-_]/g, '_')}.maestro-playbook.zip`,
            filters: [
                { name: 'Maestro Playbook', extensions: ['maestro-playbook.zip'] },
                { name: 'All Files', extensions: ['*'] },
            ],
        });
        if (result.canceled || !result.filePath) {
            throw new Error('Export cancelled');
        }
        const zipPath = result.filePath;
        // Create ZIP archive
        const output = (0, fs_1.createWriteStream)(zipPath);
        const archive = (0, archiver_1.default)('zip', { zlib: { level: 9 } });
        // Wait for archive to finish
        const archivePromise = new Promise((resolve, reject) => {
            output.on('close', () => resolve());
            archive.on('error', (err) => reject(err));
        });
        archive.pipe(output);
        // Create manifest JSON (playbook settings without the id - will be regenerated on import)
        const manifest = {
            version: 1,
            name: playbook.name,
            documents: playbook.documents,
            loopEnabled: playbook.loopEnabled,
            maxLoops: playbook.maxLoops,
            prompt: playbook.prompt,
            taskSelectionMode: playbook.taskSelectionMode,
            worktreeSettings: playbook.worktreeSettings,
            exportedAt: Date.now(),
        };
        // Add manifest to archive
        archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
        // Add each document markdown file
        for (const doc of playbook.documents) {
            const docPath = path_1.default.join(autoRunFolderPath, `${doc.filename}.md`);
            try {
                const content = await promises_1.default.readFile(docPath, 'utf-8');
                archive.append(content, { name: `documents/${doc.filename}.md` });
            }
            catch {
                // Document file doesn't exist, skip it but log warning
                logger_1.logger.warn(`Document ${doc.filename}.md not found during export`, LOG_CONTEXT);
            }
        }
        // Add assets/ folder if it exists
        // Assets are stored in a subfolder relative to the first document's directory
        if (playbook.documents.length > 0) {
            const firstDocFilename = playbook.documents[0].filename;
            const docDir = path_1.default.dirname(firstDocFilename);
            const assetsDir = path_1.default.join(autoRunFolderPath, docDir, 'assets');
            try {
                const assetFiles = await promises_1.default.readdir(assetsDir);
                for (const assetFile of assetFiles) {
                    const assetPath = path_1.default.join(assetsDir, assetFile);
                    const stat = await promises_1.default.stat(assetPath);
                    if (stat.isFile()) {
                        const content = await promises_1.default.readFile(assetPath);
                        archive.append(content, { name: `assets/${assetFile}` });
                        logger_1.logger.debug(`Added asset to export: ${assetFile}`, LOG_CONTEXT);
                    }
                }
            }
            catch {
                // assets/ folder doesn't exist, that's fine
                logger_1.logger.debug('No assets/ folder found during export', LOG_CONTEXT);
            }
        }
        // Finalize archive
        await archive.finalize();
        await archivePromise;
        logger_1.logger.info(`Exported playbook "${playbook.name}" to ${zipPath}`, LOG_CONTEXT);
        return { filePath: zipPath };
    }));
    // Import a playbook from a ZIP file
    electron_1.ipcMain.handle('playbooks:import', (0, ipcHandler_1.createIpcHandler)(handlerOpts('import'), async (sessionId, autoRunFolderPath) => {
        const mainWindow = getMainWindow();
        if (!mainWindow) {
            throw new Error('No main window available');
        }
        // Show open dialog
        const result = await electron_1.dialog.showOpenDialog(mainWindow, {
            title: 'Import Playbook',
            filters: [
                { name: 'Maestro Playbook', extensions: ['maestro-playbook.zip', 'zip'] },
                { name: 'All Files', extensions: ['*'] },
            ],
            properties: ['openFile'],
        });
        if (result.canceled || result.filePaths.length === 0) {
            throw new Error('Import cancelled');
        }
        const zipPath = result.filePaths[0];
        const zip = (0, zip_archive_1.readZipArchive)(zipPath);
        const zipEntries = zip.getEntries();
        // Find and parse manifest
        const manifestEntry = zipEntries.find((e) => e.entryName === 'manifest.json');
        if (!manifestEntry) {
            throw new Error('Invalid playbook file: missing manifest.json');
        }
        const manifest = JSON.parse(manifestEntry.getData().toString('utf-8'));
        // Validate manifest
        if (!manifest.name || !Array.isArray(manifest.documents)) {
            throw new Error('Invalid playbook manifest');
        }
        // Extract document files to autorun folder
        const importedDocs = [];
        for (const entry of zipEntries) {
            if (entry.entryName.startsWith('documents/') && entry.entryName.endsWith('.md')) {
                const filename = path_1.default.basename(entry.entryName);
                const destPath = path_1.default.join(autoRunFolderPath, filename);
                // Ensure autorun folder exists
                await promises_1.default.mkdir(autoRunFolderPath, { recursive: true });
                // Write document file
                await promises_1.default.writeFile(destPath, entry.getData().toString('utf-8'), 'utf-8');
                importedDocs.push(filename.replace('.md', ''));
            }
        }
        // Extract asset files to assets/ subfolder
        const importedAssets = [];
        for (const entry of zipEntries) {
            if (entry.entryName.startsWith('assets/') && !entry.isDirectory) {
                const filename = path_1.default.basename(entry.entryName);
                const assetsDir = path_1.default.join(autoRunFolderPath, 'assets');
                const destPath = path_1.default.join(assetsDir, filename);
                // Ensure assets folder exists
                await promises_1.default.mkdir(assetsDir, { recursive: true });
                // Write asset file (binary-safe)
                await promises_1.default.writeFile(destPath, entry.getData());
                importedAssets.push(filename);
                logger_1.logger.debug(`Imported asset: ${filename}`, LOG_CONTEXT);
            }
        }
        // Create new playbook entry
        const playbooks = await readPlaybooks(app, sessionId);
        const now = Date.now();
        const newPlaybook = {
            id: crypto_1.default.randomUUID(),
            name: manifest.name,
            createdAt: now,
            updatedAt: now,
            documents: manifest.documents,
            loopEnabled: manifest.loopEnabled ?? false,
            maxLoops: manifest.maxLoops,
            prompt: manifest.prompt || '',
            taskSelectionMode: manifest.taskSelectionMode,
            worktreeSettings: manifest.worktreeSettings,
        };
        // Add to list and save
        playbooks.push(newPlaybook);
        await writePlaybooks(app, sessionId, playbooks);
        logger_1.logger.info(`Imported playbook "${manifest.name}" with ${importedDocs.length} documents and ${importedAssets.length} assets`, LOG_CONTEXT);
        return { playbook: newPlaybook, importedDocs, importedAssets };
    }));
    logger_1.logger.debug(`${LOG_CONTEXT} Playbooks IPC handlers registered`);
}
