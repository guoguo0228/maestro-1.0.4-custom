"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.appendToBuffer = appendToBuffer;
const constants_1 = require("../constants");
/**
 * Append to a buffer while enforcing max size limit.
 * If the buffer exceeds maxSize, keeps only the last maxSize bytes.
 */
function appendToBuffer(buffer, data, maxSize = constants_1.MAX_BUFFER_SIZE) {
    const combined = buffer + data;
    if (combined.length <= maxSize) {
        return combined;
    }
    return combined.slice(-maxSize);
}
