"use strict";
// src/main/opencode-server/sdk-loader.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadOpencodeSdk = loadOpencodeSdk;
const dynamicImport = new Function('specifier', 'return import(specifier)');
let cached = null;
/** Load the OpenCode SDK once and cache the module namespace. */
function loadOpencodeSdk() {
    if (!cached) {
        // Clear the cache on failure so a transient import error (e.g. a mid-install
        // race) doesn't permanently poison every future load with the rejected
        // promise. Successful loads stay cached.
        cached = dynamicImport('@opencode-ai/sdk').catch((err) => {
            cached = null;
            throw err;
        });
    }
    return cached;
}
