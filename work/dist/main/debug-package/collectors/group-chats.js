"use strict";
/**
 * Group Chats Collector
 *
 * Collects group chat metadata without message content.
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
exports.collectGroupChats = collectGroupChats;
const electron_1 = require("electron");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
/**
 * Count messages in a group chat log file without loading content.
 */
function countMessages(logPath) {
    try {
        if (!fs.existsSync(logPath)) {
            return 0;
        }
        const content = fs.readFileSync(logPath, 'utf-8');
        // Each line is a JSON message
        return content.split('\n').filter((line) => line.trim()).length;
    }
    catch {
        return 0;
    }
}
/**
 * Collect group chat metadata without message content.
 */
async function collectGroupChats() {
    const groupChats = [];
    const groupChatsPath = path.join(electron_1.app.getPath('userData'), 'group-chats');
    if (!fs.existsSync(groupChatsPath)) {
        return groupChats;
    }
    try {
        const files = fs.readdirSync(groupChatsPath);
        for (const file of files) {
            if (!file.endsWith('.json') || file.endsWith('.log.json')) {
                continue;
            }
            const filePath = path.join(groupChatsPath, file);
            try {
                const content = fs.readFileSync(filePath, 'utf-8');
                const chat = JSON.parse(content);
                // Get corresponding log file for message count
                const logPath = path.join(groupChatsPath, `${path.basename(file, '.json')}.log.json`);
                const messageCount = countMessages(logPath);
                const chatInfo = {
                    id: chat.id || path.basename(file, '.json'),
                    moderatorAgentId: chat.moderatorAgentId || chat.moderator?.agentId || 'unknown',
                    participantCount: Array.isArray(chat.participants) ? chat.participants.length : 0,
                    participants: Array.isArray(chat.participants)
                        ? chat.participants.map((p) => ({
                            agentId: p.agentId || 'unknown',
                        }))
                        : [],
                    messageCount,
                    createdAt: chat.createdAt || 0,
                    updatedAt: chat.updatedAt || 0,
                };
                groupChats.push(chatInfo);
            }
            catch {
                // Skip files that can't be parsed
            }
        }
    }
    catch {
        // Directory read failed
    }
    return groupChats;
}
