'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const selection = require('../main/security/guardian/antigravity-model-selection');

let currentDirectory;
// Store only wire IDs for headless consumers. Discovery still refreshes against the source.
function useAntigravityCatalogDirectory(dataDir) {
    const directory = path.join(dataDir, 'antigravity-model-catalogs');
    if (directory === currentDirectory) return;
    currentDirectory = directory;
    const filename = scope => path.join(directory, scope === null ? 'local.json'
        : 'ssh-' + createHash('sha256').update(String(scope)).digest('hex') + '.json');
    selection.useSnapshots({
        read(scope) {
            try {
                const ids = JSON.parse(fs.readFileSync(filename(scope), 'utf8'));
                return Array.isArray(ids) && ids.every(id => typeof id === 'string') ? ids : null;
            } catch { return null; }
        },
        write(scope, ids) {
            const target = filename(scope), temp = target + '.' + randomUUID() + '.tmp';
            try {
                fs.mkdirSync(directory, { recursive: true });
                fs.writeFileSync(temp, JSON.stringify(ids), { flag: 'wx', mode: 0o600 });
                fs.renameSync(temp, target);
            } catch { /* Discovery remains usable in a read-only profile. */ }
            finally { try { fs.unlinkSync(temp); } catch {} }
        },
        remove(scope) { try { fs.unlinkSync(filename(scope)); } catch {} },
    });
}
module.exports = { useAntigravityCatalogDirectory };
