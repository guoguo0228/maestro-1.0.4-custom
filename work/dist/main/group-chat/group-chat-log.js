"use strict";
/**
 * @file group-chat-log.ts
 * @description Pipe-delimited log format utilities for Group Chat feature.
 *
 * Log format: TIMESTAMP|FROM|CONTENT
 * - TIMESTAMP: ISO 8601 format (e.g., 2024-01-15T10:30:00.000Z)
 * - FROM: Participant name (user, moderator, or agent name)
 * - CONTENT: Message content with escaped characters
 *
 * Escaping rules (order matters for escaping: backslashes first, then pipes, then newlines):
 * - Backslashes (\) -> \\
 * - Pipes (|) -> \|
 * - Newlines (\n) -> \n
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
exports.escapeContent = escapeContent;
exports.unescapeContent = unescapeContent;
exports.formatLogLine = formatLogLine;
exports.appendToLog = appendToLog;
exports.readLog = readLog;
exports.readLastMessageTimestamp = readLastMessageTimestamp;
let onMessageAppended;
exports.onMessageAppended = listener => { onMessageAppended = listener; };
exports.saveImage = saveImage;
const fs = __importStar(require("fs/promises"));
const path = __importStar(require("path"));
const uuid_1 = require("uuid");
/**
 * Escapes content for storage in the pipe-delimited log format.
 * - Backslashes are escaped as \\\\
 * - Pipes are escaped as \\|
 * - Newlines are escaped as \\n
 *
 * Order matters: escape backslashes first, then pipes, then newlines.
 *
 * @param content - Raw content to escape
 * @returns Escaped content safe for log storage
 */
function escapeContent(content) {
    return content.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, '\\n');
}
/**
 * Reverses escaping to restore original content from log format.
 *
 * Uses a single pass with alternation to correctly handle all escape sequences.
 * This prevents issues where \\n (escaped backslash + n) would be incorrectly
 * interpreted as an escaped newline.
 *
 * @param escaped - Escaped content from log
 * @returns Original unescaped content
 */
function unescapeContent(escaped) {
    // Use a single regex with alternation to handle all escapes correctly.
    // \\\\  matches escaped backslash
    // \\n   matches escaped newline
    // \\|   matches escaped pipe (note: \| in regex is just |, but \\| is backslash-pipe)
    return escaped.replace(/\\\\|\\n|\\\|/g, (match) => {
        switch (match) {
            case '\\\\':
                return '\\';
            case '\\n':
                return '\n';
            case '\\|':
                return '|';
            default:
                return match;
        }
    });
}
/**
 * Build one pipe-delimited chat-log line, including the trailing newline.
 *
 * Exported so the shutdown path (quit-handler) can write exactly the same
 * format synchronously with `appendFileSync`, and so tests can assert the
 * on-disk shape without spawning a process.
 */
function formatLogLine(timestamp, from, content, readOnly, imageFilenames, turn = {}) {
    const escapedContent = escapeContent(String(content ?? ''));
    // Format: TIMESTAMP|FROM|CONTENT[|readOnly][|images:file1,file2,...]
    let line = `${timestamp}|${from}|${escapedContent}`;
    if (readOnly) {
        line += '|readOnly';
    }
    if (imageFilenames && imageFilenames.length > 0) {
        line += `|images:${imageFilenames.join(',')}`;
    }
    if (turn && turn.messageId) line += '|messageId:' + encodeURIComponent(turn.messageId);
    if (turn && ['standard', 'readonly', 'full'].includes(turn.permissionMode)) line += '|mode:' + turn.permissionMode;
    if (turn?.invitation) line += '|invite:' + encodeURIComponent(JSON.stringify(turn.invitation));
    return line + '\n';
}
/**
 * One append chain per log file.
 *
 * Multiple callers write the same chat.log concurrently (user message,
 * moderator response, participant response, system notices). Each append is
 * small, but without a chain two async `appendFile` calls can complete out of
 * call order, which reorders the transcript. Keying by path also keeps two
 * rooms independent.
 */
const appendQueues = new Map();
function enqueueAppend(logPath, task) {
    const previous = appendQueues.get(logPath) || Promise.resolve();
    const run = previous.then(task);
    const tail = run.then(() => undefined, () => undefined);
    appendQueues.set(logPath, tail);
    tail.then(() => {
        if (appendQueues.get(logPath) === tail)
            appendQueues.delete(logPath);
    });
    return run;
}
/**
 * Append a message to the chat log file.
 *
 * Returns the timestamp written into the line, so a caller that also
 * broadcasts the message can use one timestamp for both the log and the live
 * event (no "the event says 12:00:01, the log says 12:00:02" drift).
 *
 * @param logPath - Path to the log file
 * @param from - Sender name (user, moderator, or participant name)
 * @param content - Message content
 * @param readOnly - Optional flag indicating read-only mode
 * @param imageFilenames - Optional array of saved image filenames (not data URLs)
 */
async function appendToLog(logPath, from, content, readOnly, imageFilenames, turn = {}, groupChatId) {
    const timestamp = new Date().toISOString();
    const line = formatLogLine(timestamp, from, content, readOnly, imageFilenames, turn);
    return enqueueAppend(logPath, async () => {
        // Ensure directory exists
        await fs.mkdir(path.dirname(logPath), { recursive: true });
        // Append to file
        await fs.appendFile(logPath, line, 'utf-8');
        // Notify after persistence even when the caller has no transcript broadcast.
        if (groupChatId) onMessageAppended?.(groupChatId, Date.parse(timestamp));
        return timestamp;
    });
}
/**
 * Reads and parses the chat log file.
 *
 * @param logPath - Path to the log file
 * @returns Array of parsed messages
 */
async function readLog(logPath) {
    try {
        const content = await fs.readFile(logPath, 'utf-8');
        if (!content.trim()) {
            return [];
        }
        const lines = content.split('\n').filter((line) => line.trim());
        const messages = [];
        for (const line of lines) {
            // Find unescaped pipes to split the line
            const pipeIndices = [];
            let backslashes = 0;
            for (let i = 0; i < line.length; i++) {
                if (line[i] === '|' && backslashes % 2 === 0) pipeIndices.push(i);
                backslashes = line[i] === '\\' ? backslashes + 1 : 0;
            }
            // Need at least 2 pipes for TIMESTAMP|FROM|CONTENT
            if (pipeIndices.length >= 2) {
                const timestamp = line.substring(0, pipeIndices[0]);
                const from = line.substring(pipeIndices[0] + 1, pipeIndices[1]);
                // Parse optional trailing fields (readOnly, images:...)
                let escapedContent;
                let readOnly = false;
                let imageFilenames, messageId, permissionMode, invitation;
                if (pipeIndices.length >= 3) {
                    escapedContent = line.substring(pipeIndices[1] + 1, pipeIndices[2]);
                    // Parse remaining fields after content
                    for (let fi = 2; fi < pipeIndices.length; fi++) {
                        const nextEnd = fi + 1 < pipeIndices.length ? pipeIndices[fi + 1] : line.length;
                        const field = line.substring(pipeIndices[fi] + 1, nextEnd);
                        if (field.startsWith('messageId:')) {
                            try { messageId = decodeURIComponent(field.slice(10)); } catch { /* legacy or malformed marker */ }
                        } else if (field.startsWith('invite:')) {
                            try { invitation = JSON.parse(decodeURIComponent(field.slice(7))); } catch {}
                        } else if (/^mode:(standard|full|readonly)$/.test(field)) {
                            permissionMode = field.slice(5);
                        } else if (field === 'readOnly') {
                            readOnly = true;
                        }
                        else if (field.startsWith('images:')) {
                            imageFilenames = field.substring(7).split(',').filter(Boolean);
                        }
                    }
                    // If there's only one trailing field and it's neither readOnly nor images:, it's part of content
                    // This handles the edge case of the last field
                    if (pipeIndices.length === 3) {
                        const trailingField = line.substring(pipeIndices[2] + 1);
                        if (trailingField !== 'readOnly' && !trailingField.startsWith('images:') && !messageId && !permissionMode) {
                            // Not a known flag - re-parse as content extending to end
                            escapedContent = line.substring(pipeIndices[1] + 1);
                            readOnly = false;
                            imageFilenames = undefined;
                        }
                    }
                }
                else {
                    escapedContent = line.substring(pipeIndices[1] + 1);
                }
                messages.push({
                    timestamp,
                    from,
                    content: unescapeContent(escapedContent),
                    ...(invitation && { invitation }), ...(messageId && { messageId }), ...(permissionMode && { permissionMode }),
                    ...(readOnly && { readOnly: true }),
                    ...(imageFilenames && imageFilenames.length > 0 && { images: imageFilenames }),
                });
            }
        }
        return messages;
    }
    catch (error) {
        if (error.code === 'ENOENT') {
            return [];
        }
        throw error;
    }
}
// Read only the tail in the common case. Skip incomplete leading lines and corrupt trailing lines.
function lastTimestampIn(text, start) {
    if (start === -1) return null;
    let end = text.length;
    while (end > start) {
        const lineStart = text.lastIndexOf('\n', end - 1) + 1;
        const match = /^(\d{4}-\d{2}-\d{2}T[^|\r\n]+)\|(?:\\.|[^|\\\r\n])+\|/.exec(text.slice(lineStart, end));
        const timestamp = match ? Date.parse(match[1]) : NaN;
        if (Number.isFinite(timestamp)) return timestamp;
        end = lineStart - 1;
    }
    return null;
}
async function readLastMessageTimestamp(logPath) {
    let file;
    try {
        file = await fs.open(logPath, 'r');
        const { size } = await file.stat();
        if (!size) return null;
        const start = Math.max(0, size - 64 * 1024);
        const buffer = Buffer.alloc(size - start);
        const { bytesRead } = await file.read(buffer, 0, buffer.length, start);
        const tail = buffer.toString('utf8', 0, bytesRead);
        const firstBreak = start ? tail.indexOf('\n') : -1;
        const timestamp = lastTimestampIn(tail, start && firstBreak < 0 ? -1 : firstBreak + 1);
        if (timestamp !== null || start === 0) return timestamp;
        // An oversized message or a corrupt tail can put the last valid line outside the block.
        return lastTimestampIn(await file.readFile('utf8'), 0);
    }
    catch {
        return null;
    }
    finally {
        await file?.close();
    }
}
/** Allowed image file extensions */
const ALLOWED_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
/**
 * Save an image to the group chat's images directory.
 * Returns the filename for reference in chat log.
 *
 * @param imagesDir - Path to the images directory
 * @param imageBuffer - The image data as a Buffer
 * @param originalFilename - Original filename to extract extension from
 * @returns The generated filename for the saved image
 * @throws Error if extension is invalid or path traversal is detected
 */
async function saveImage(imagesDir, imageBuffer, originalFilename) {
    const ext = path.extname(originalFilename).toLowerCase() || '.png';
    // Validate extension against whitelist
    if (!ALLOWED_IMAGE_EXTENSIONS.includes(ext)) {
        throw new Error(`Invalid image extension: ${ext}. Allowed: ${ALLOWED_IMAGE_EXTENSIONS.join(', ')}`);
    }
    const filename = `image-${(0, uuid_1.v4)().slice(0, 8)}${ext}`;
    const filepath = path.join(imagesDir, filename);
    // Defense-in-depth: verify resolved path stays within expected directory
    const resolvedPath = path.resolve(filepath);
    const resolvedDir = path.resolve(imagesDir);
    if (!resolvedPath.startsWith(resolvedDir + path.sep) && resolvedPath !== resolvedDir) {
        throw new Error('Path traversal attempt detected');
    }
    await fs.mkdir(imagesDir, { recursive: true });
    await fs.writeFile(filepath, imageBuffer);
    return filename;
}
