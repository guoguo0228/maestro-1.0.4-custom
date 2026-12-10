'use strict';

const { PNG } = require('pngjs');

const LOGICAL_SIZE = 16;
const SCALES = [1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const DIGITS = [
    '111101101101111', '010110010010111', '111001111100111',
    '111001111001111', '101101111001001', '111100111001111',
    '111100111101111', '111001010010010', '111101111101111',
    '111101111001111',
];

function roundedRect(x, y, left, top, width, height, radius) {
    const dx = Math.max(left + radius - x, x - (left + width - radius), 0);
    const dy = Math.max(top + radius - y, y - (top + height - radius), 0);
    return x >= left && y >= top && x < left + width && y < top + height &&
        dx * dx + dy * dy <= radius * radius;
}

function raster(size, count) {
    const png = new PNG({ width: size, height: size });
    if (count === 0) return png;

    const digits = String(count);
    const columns = digits.length <= 4 ? digits.length : Math.min(5, Math.ceil(digits.length / 2));
    const rows = Math.ceil(digits.length / columns);
    const preferred = size / LOGICAL_SIZE * (digits.length === 1 ? 2 : digits.length === 2 ? 1.5 : 1);
    const unit = Math.min(preferred, (size - 1) / (4 * columns - 1), (size - 1) / (6 * rows - 1));
    const height = Math.min(size, Math.max(size * 0.64, (6 * rows - 1) * unit + size / 8));
    const width = digits.length === 1 ? height : Math.min(size, (4 * columns - 1) * unit + size / 7);
    const left = (size - width) / 2;
    const top = (size - height) / 2;
    const radius = digits.length === 1 ? height / 2 : Math.min(height / 2, size / 6);
    const gridTop = Math.round((size - (6 * rows - 1) * unit) / 2);
    const rowStarts = Array.from({ length: rows }, (_, row) => {
        const rowDigits = Math.min(columns, digits.length - row * columns);
        return Math.round((size - (4 * rowDigits - 1) * unit) / 2);
    });

    function isDigit(x, y) {
        const gridY = (y - gridTop) / unit;
        if (gridY < 0) return false;
        const row = Math.floor(gridY / 6);
        const glyphY = Math.floor(gridY % 6);
        if (row >= rows || glyphY >= 5) return false;
        const gridX = (x - rowStarts[row]) / unit;
        if (gridX < 0) return false;
        const column = Math.floor(gridX / 4);
        const glyphX = Math.floor(gridX % 4);
        const digit = digits[row * columns + column];
        return column < columns && glyphX < 3 && digit !== undefined &&
            DIGITS[Number(digit)][glyphY * 3 + glyphX] === '1';
    }

    // Sample an antialiased silhouette independently of the high-contrast digits.
    const samples = [0.125, 0.375, 0.625, 0.875];
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            let covered = 0;
            let white = 0;
            for (const dy of samples) {
                for (const dx of samples) {
                    const px = x + dx;
                    const py = y + dy;
                    if (!roundedRect(px, py, left, top, width, height, radius)) continue;
                    covered++;
                    if (isDigit(px, py)) white++;
                }
            }
            if (covered === 0) continue;
            png.data.set([
                Math.round(147 + 108 * white / covered),
                Math.round(14 + 241 * white / covered),
                Math.round(43 + 212 * white / covered),
                Math.round(255 * covered / 16),
            ], 4 * (y * size + x));
        }
    }
    return png;
}

function makeIcon(nativeImage, count) {
    if (count === 0) return null;
    const icon = nativeImage.createEmpty();
    for (const scaleFactor of SCALES) {
        const rasterSize = LOGICAL_SIZE * scaleFactor;
        icon.addRepresentation({ scaleFactor, buffer: PNG.sync.write(raster(rasterSize, count)) });
    }
    return icon;
}

module.exports = { makeIcon, raster };
