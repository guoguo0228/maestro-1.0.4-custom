"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildStreamJsonMessage = buildStreamJsonMessage;
const imageUtils_1 = require("./imageUtils");
/**
 * Build a stream-json message for Claude Code with images and text.
 *
 * Claude Code expects this format:
 * {"type":"user","message":{"role":"user","content":[...]}}
 *
 * Content array should have images first (Claude convention), then text.
 */
function buildStreamJsonMessage(prompt, images) {
    const content = [];
    // Add images first (Claude convention: images before text)
    for (const dataUrl of images) {
        const parsed = (0, imageUtils_1.parseDataUrl)(dataUrl);
        if (parsed) {
            content.push({
                type: 'image',
                source: {
                    type: 'base64',
                    media_type: parsed.mediaType,
                    data: parsed.base64,
                },
            });
        }
    }
    // Add text content
    content.push({
        type: 'text',
        text: prompt,
    });
    const message = {
        type: 'user',
        message: {
            role: 'user',
            content,
        },
    };
    return JSON.stringify(message);
}
