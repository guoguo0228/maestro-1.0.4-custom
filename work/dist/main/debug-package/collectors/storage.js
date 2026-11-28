"use strict";
/**
 * Storage Collector
 *
 * Collects storage locations and sizes.
 * - Paths are replaced with opaque descriptors (shape only, no names)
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
exports.collectStorage = collectStorage;
const electron_1 = require("electron");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const sanitize_1 = require("./sanitize");
/**
 * Get the size of a directory recursively.
 */
function getDirectorySize(dirPath) {
    try {
        if (!fs.existsSync(dirPath)) {
            return 0;
        }
        const stats = fs.statSync(dirPath);
        if (!stats.isDirectory()) {
            return stats.size;
        }
        let totalSize = 0;
        const files = fs.readdirSync(dirPath);
        for (const file of files) {
            const filePath = path.join(dirPath, file);
            try {
                const fileStats = fs.statSync(filePath);
                if (fileStats.isDirectory()) {
                    totalSize += getDirectorySize(filePath);
                }
                else {
                    totalSize += fileStats.size;
                }
            }
            catch {
                // Skip files we can't access
            }
        }
        return totalSize;
    }
    catch {
        return 0;
    }
}
/**
 * Get the size of a file.
 */
function getFileSize(filePath) {
    try {
        if (!fs.existsSync(filePath)) {
            return 0;
        }
        const stats = fs.statSync(filePath);
        return stats.size;
    }
    catch {
        return 0;
    }
}
/**
 * Collect storage information.
 */
async function collectStorage(bootstrapStore) {
    const userDataPath = electron_1.app.getPath('userData');
    const historyPath = path.join(userDataPath, 'history');
    const groupChatsPath = path.join(userDataPath, 'group-chats');
    // Check for custom sync path
    const customSyncPath = bootstrapStore?.get('customSyncPath');
    const dataPath = customSyncPath || userDataPath;
    // Storage file paths
    const sessionsFile = path.join(dataPath, 'maestro-sessions.json');
    const result = {
        paths: {
            userData: (0, sanitize_1.redactPath)(userDataPath),
            sessions: (0, sanitize_1.redactPath)(dataPath),
            history: (0, sanitize_1.redactPath)(historyPath),
            logs: (0, sanitize_1.redactPath)(userDataPath),
            groupChats: (0, sanitize_1.redactPath)(groupChatsPath),
            customSyncPath: customSyncPath ? '[SET]' : undefined,
        },
        sizes: {
            sessionsBytes: getFileSize(sessionsFile),
            historyBytes: getDirectorySize(historyPath),
            logsBytes: 0, // We don't store logs to disk by default
            groupChatsBytes: getDirectorySize(groupChatsPath),
            totalBytes: 0,
        },
    };
    // Calculate total
    result.sizes.totalBytes =
        result.sizes.sessionsBytes +
            result.sizes.historyBytes +
            result.sizes.logsBytes +
            result.sizes.groupChatsBytes;
    return result;
}
