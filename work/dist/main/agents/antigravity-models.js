"use strict";
const { stripAnsi } = require("../utils/stripAnsi");
const { groupAntigravityModels, rememberModels, forgetModels } = require("../security/guardian/antigravity-model-selection");

function parseAntigravityModelRows(output) {
    const entries = new Map();
    for (const line of stripAnsi(output || '').split(/\r?\n/)) {
        const fields = line.trim().split(/\t+/);
        const id = fields[0].trim();
        if (!/^[A-Za-z0-9][\w./:-]*$/.test(id) || /^(?:models?:?|id)$/i.test(id)) continue;
        const displayName = fields[1]?.trim();
        if (!entries.has(id) || (displayName && !entries.get(id).displayName)) {
            entries.set(id, displayName ? {id, displayName} : {id});
        }
    }
    return [...entries.values()];
}

function parseAntigravityModels(output) {
    return parseAntigravityModelRows(output).map(row => row.id);
}
function emptyCatalog() { return { models: [], entries: [], groups: [] }; }

// The legacy and metadata endpoints share both the in-flight listing and its result.
class AntigravityCatalogCache {
    constructor(ttl) { this.ttl = ttl; this.slots = new Map(); }
    clear(scope) { this.slots.delete(scope); forgetModels(scope); }
    async read(scope, load, force = false) {
        let slot = this.slots.get(scope);
        if (!slot) { slot = { time: 0 }; this.slots.set(scope, slot); }
        if (slot.pending) return slot.pending;
        if (!force && slot.catalog && Date.now() - slot.time < this.ttl) return slot.catalog;
        slot.pending = Promise.resolve().then(load).then(output => {
            const entries = parseAntigravityModelRows(output);
            if (!entries.length) return slot.catalog ?? emptyCatalog();
            const models = entries.map(entry => entry.id);
            const catalog = { models, entries, groups: groupAntigravityModels(entries) };
            if (this.slots.get(scope) !== slot) return emptyCatalog();
            slot.catalog = catalog;
            slot.time = Date.now();
            rememberModels(scope, models);
            return catalog;
        }).catch(() => slot.catalog ?? emptyCatalog()).finally(() => { delete slot.pending; });
        return slot.pending;
    }
}
module.exports = { parseAntigravityModels, parseAntigravityModelRows, AntigravityCatalogCache, emptyCatalog };
