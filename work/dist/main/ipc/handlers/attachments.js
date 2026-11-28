"use strict";
/**
 * Attachments IPC Handlers
 *
 * This module handles IPC calls for session attachment operations:
 * - save: Save an image attachment for a session
 * - load: Load an attachment as base64 data URL
 * - delete: Delete an attachment
 * - list: List all attachments for a session
 * - getPath: Get the attachments directory path for a session
 *
 * Attachments are stored in userData/attachments/{sessionId}/{filename}
 *
 * Extracted from main/index.ts to improve code organization.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerAttachmentsHandlers = registerAttachmentsHandlers;
const electron_1 = require("electron");
const path_1 = __importDefault(require("path"));
const promises_1 = __importDefault(require("fs/promises"));
const logger_1 = require("../../utils/logger");
const sentry_1 = require("../../utils/sentry");
const dataUrl_1 = require("../../../shared/dataUrl");
/**
 * Sanitize a sessionId to prevent path traversal attacks.
 * Strips directory separators and '..' components, then verifies the
 * resolved path stays within the expected attachments base directory.
 */
function sanitizeSessionId(sessionId, baseDir) {
    if (!sessionId ||
        sessionId.includes('/') ||
        sessionId.includes('\\') ||
        sessionId.includes('..')) {
        throw new Error(`Invalid session ID: ${sessionId}`);
    }
    const safe = path_1.default.basename(sessionId);
    if (!safe || safe === '.' || safe === '..') {
        throw new Error(`Invalid session ID: ${sessionId}`);
    }
    // Belt-and-suspenders: verify resolved path is inside the base directory
    const resolved = path_1.default.resolve(baseDir, safe);
    if (!resolved.startsWith(baseDir + path_1.default.sep) && resolved !== baseDir) {
        throw new Error(`Invalid session ID: path escapes attachments directory`);
    }
    return safe;
}
/**
 * Register all attachments-related IPC handlers.
 */
function registerAttachmentsHandlers(deps) {
    const { app } = deps;
    // Save an image attachment for a session
    electron_1.ipcMain.handle('attachments:save', async (_event, sessionId, base64Data, filename) => {
        try {
            const userDataPath = app.getPath('userData');
            const attachmentsBase = path_1.default.join(userDataPath, 'attachments');
            const safeSessionId = sanitizeSessionId(sessionId, attachmentsBase);
            const attachmentsDir = path_1.default.join(attachmentsBase, safeSessionId);
            // Ensure the attachments directory exists
            await promises_1.default.mkdir(attachmentsDir, { recursive: true });
            // Extract the base64 content (remove data:image/...;base64, prefix if present)
            const parsed = (0, dataUrl_1.parseBase64DataUrl)(base64Data);
            const subtype = parsed ? (0, dataUrl_1.mediaSubtype)(parsed.mediaType) : null;
            const extension = subtype && /^[a-zA-Z]+$/.test(subtype) ? subtype : null;
            let buffer;
            let finalFilename = filename;
            if (parsed && extension) {
                buffer = Buffer.from(parsed.base64, 'base64');
                // Update filename with correct extension if not already present
                if (!filename.includes('.')) {
                    finalFilename = `${filename}.${extension}`;
                }
            }
            else {
                // Assume raw base64
                buffer = Buffer.from(base64Data, 'base64');
            }
            // Sanitize filename to prevent path traversal attacks
            finalFilename = path_1.default.basename(finalFilename);
            const filePath = path_1.default.join(attachmentsDir, finalFilename);
            await promises_1.default.writeFile(filePath, buffer);
            logger_1.logger.info(`Saved attachment: ${filePath}`, 'Attachments', {
                sessionId,
                filename: finalFilename,
                size: buffer.length,
            });
            return { success: true, path: filePath, filename: finalFilename };
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('Error saving attachment', 'Attachments', error);
            return { success: false, error: String(error) };
        }
    });
    // Load an attachment as base64 data URL
    electron_1.ipcMain.handle('attachments:load', async (_event, sessionId, filename) => {
        try {
            const userDataPath = app.getPath('userData');
            const attachmentsBase = path_1.default.join(userDataPath, 'attachments');
            const safeSessionId = sanitizeSessionId(sessionId, attachmentsBase);
            // Sanitize filename to prevent path traversal attacks
            const safeFilename = path_1.default.basename(filename);
            const filePath = path_1.default.join(attachmentsBase, safeSessionId, safeFilename);
            const buffer = await promises_1.default.readFile(filePath);
            const base64 = buffer.toString('base64');
            // Determine MIME type from extension
            const ext = path_1.default.extname(filename).toLowerCase().slice(1);
            const mimeTypes = {
                png: 'image/png',
                jpg: 'image/jpeg',
                jpeg: 'image/jpeg',
                gif: 'image/gif',
                webp: 'image/webp',
                svg: 'image/svg+xml',
            };
            const mimeType = mimeTypes[ext] || 'image/png';
            logger_1.logger.debug(`Loaded attachment: ${filePath}`, 'Attachments', {
                sessionId,
                filename,
                size: buffer.length,
            });
            return { success: true, dataUrl: `data:${mimeType};base64,${base64}` };
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('Error loading attachment', 'Attachments', error);
            return { success: false, error: String(error) };
        }
    });
    // Delete an attachment
    electron_1.ipcMain.handle('attachments:delete', async (_event, sessionId, filename) => {
        try {
            const userDataPath = app.getPath('userData');
            const attachmentsBase = path_1.default.join(userDataPath, 'attachments');
            const safeSessionId = sanitizeSessionId(sessionId, attachmentsBase);
            // Sanitize filename to prevent path traversal attacks
            const safeFilename = path_1.default.basename(filename);
            const filePath = path_1.default.join(attachmentsBase, safeSessionId, safeFilename);
            await promises_1.default.unlink(filePath);
            logger_1.logger.info(`Deleted attachment: ${filePath}`, 'Attachments', { sessionId, filename });
            return { success: true };
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('Error deleting attachment', 'Attachments', error);
            return { success: false, error: String(error) };
        }
    });
    // List all attachments for a session
    electron_1.ipcMain.handle('attachments:list', async (_event, sessionId) => {
        try {
            const userDataPath = app.getPath('userData');
            const attachmentsBase = path_1.default.join(userDataPath, 'attachments');
            const safeSessionId = sanitizeSessionId(sessionId, attachmentsBase);
            const attachmentsDir = path_1.default.join(attachmentsBase, safeSessionId);
            try {
                const files = await promises_1.default.readdir(attachmentsDir);
                const imageFiles = files.filter((f) => /\.(png|jpg|jpeg|gif|webp|svg)$/i.test(f));
                logger_1.logger.debug(`Listed attachments for session: ${sessionId}`, 'Attachments', {
                    count: imageFiles.length,
                });
                return { success: true, files: imageFiles };
            }
            catch (err) {
                if (err.code === 'ENOENT') {
                    // Directory doesn't exist yet - no attachments
                    return { success: true, files: [] };
                }
                throw err;
            }
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('Error listing attachments', 'Attachments', error);
            return { success: false, error: String(error), files: [] };
        }
    });
    // Get the attachments directory path for a session
    electron_1.ipcMain.handle('attachments:getPath', async (_event, sessionId) => {
        const userDataPath = app.getPath('userData');
        const attachmentsBase = path_1.default.join(userDataPath, 'attachments');
        const safeSessionId = sanitizeSessionId(sessionId, attachmentsBase);
        const attachmentsDir = path_1.default.join(attachmentsBase, safeSessionId);
        return { success: true, path: attachmentsDir };
    });
}
