"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseAntigravityModels = parseAntigravityModels;
const stripAnsi_1 = require("../utils/stripAnsi");
/** agy models prints a tab-separated model ID and display name per row. */
function parseAntigravityModels(output) {
    const ids = new Set();
    for (const line of (0, stripAnsi_1.stripAnsi)(output).split(/\r?\n/)) {
        const row = /^\s*([A-Za-z0-9][\w./:-]*)\t+\S/.exec(line);
        if (row)
            ids.add(row[1]);
    }
    return [...ids];
}
