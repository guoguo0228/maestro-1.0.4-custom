'use strict';
const fs = require('node:fs');

const BASE = String.raw`C:\Program Files\Maestro 1.0.4\resources\app.asar`;

function openArchive(file = BASE) {
    const fd = fs.openSync(file, 'r');
    function bufferAt(offset, length) {
        const bytes = Buffer.alloc(length);
        if (fs.readSync(fd, bytes, 0, length, offset) !== length) throw new Error('Incomplete ASAR read');
        return bytes;
    }
    try {
        const head = bufferAt(0, 16);
        const dataStart = 8 + head.readUInt32LE(4);
        const header = JSON.parse(bufferAt(16, head.readUInt32LE(12)).toString('utf8'));
        return {
            read(filePath) {
                const entry = filePath.split('/').reduce((node, key) => node?.files?.[key], header);
                if (!entry || entry.unpacked || entry.offset === undefined) throw new Error('Missing ASAR entry: ' + filePath);
                return bufferAt(dataStart + Number(entry.offset), entry.size).toString('utf8');
            },
            close() { fs.closeSync(fd); }
        };
    } catch (error) {
        fs.closeSync(fd);
        throw error;
    }
}

module.exports = { openArchive, BASE };

