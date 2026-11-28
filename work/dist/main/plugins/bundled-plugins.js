"use strict";
/**
 * Seeds BUNDLED first-party plugins into the user's plugins dir at startup.
 *
 * Plugins shipped inside the app (extraResources -> <resources>/plugins/<id>)
 * are copied into `pluginsDir()/<id>` so a normal discovery/refresh picks them
 * up - but ONLY when their signature verifies `trusted` against the baked
 * publisher anchor (see `publisher-keys.ts`). That trust gate is what keeps an
 * empty anchor safe: nothing is auto-installed until a real publisher key +
 * signature exist, so the user never gets an orphaned, auto-installed-but-
 * non-runnable plugin they did not choose.
 *
 * Symlinks are never copied (preserves the plugin-dir escape guard). Idempotent:
 * install when absent, when the bundled version is semver-newer, or when the
 * installed copy is not itself trusted (replacing a manual unsigned install).
 * Per-plugin failures are non-fatal. The runtime `trusted` + enable/consent
 * gates still apply after seeding.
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.bundledPluginsRoot = bundledPluginsRoot;
exports.seedBundledPlugins = seedBundledPlugins;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const semver_1 = __importDefault(require("semver"));
const plugin_manifest_1 = require("../../shared/plugins/plugin-manifest");
const plugin_signature_1 = require("./plugin-signature");
const plugin_store_main_1 = require("./plugin-store-main");
const MANIFEST_FILENAME = 'plugin.json';
/**
 * Root of plugins bundled inside the app.
 * - Packaged: extraResources lands them at `<resources>/plugins`.
 * - Dev: the repo's `examples/plugins` tree (this file compiles to
 *   `dist/main/plugins/bundled-plugins.js`).
 * Returns null when no bundled root exists.
 */
function bundledPluginsRoot() {
    const candidates = [];
    if (typeof process.resourcesPath === 'string' && process.resourcesPath.length > 0) {
        candidates.push(path.join(process.resourcesPath, 'plugins'));
    }
    candidates.push(path.resolve(__dirname, '..', '..', '..', 'examples', 'plugins'));
    for (const dir of candidates) {
        try {
            if (fs.statSync(dir).isDirectory())
                return dir;
        }
        catch {
            // Not present at this candidate; try the next.
        }
    }
    return null;
}
/** Parse + validate a plugin dir's manifest. Returns null for an absent or
 * malformed/invalid manifest (both normal "not a usable plugin dir" cases) and
 * rethrows unexpected I/O errors so they reach the caller's onError/Sentry. */
function readManifest(dir) {
    let raw;
    try {
        raw = fs.readFileSync(path.join(dir, MANIFEST_FILENAME), 'utf-8');
    }
    catch (error) {
        // An absent manifest just means "not a plugin dir". Any other I/O failure
        // (permissions, etc.) is unexpected: surface it rather than skip silently.
        if (error.code === 'ENOENT')
            return null;
        throw error;
    }
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch {
        // Malformed JSON -> no usable manifest.
        return null;
    }
    // validatePluginManifest returns { manifest: null } for an invalid shape; an
    // actual throw here would be an unexpected bug, so let it reach onError/Sentry.
    return (0, plugin_manifest_1.validatePluginManifest)(parsed).manifest;
}
/**
 * Copy trusted bundled plugins into the user's plugins dir. See file header.
 */
function seedBundledPlugins(deps) {
    const root = bundledPluginsRoot();
    if (!root)
        return;
    const trusted = deps.trustedKeys();
    let entries;
    try {
        entries = fs.readdirSync(root, { withFileTypes: true });
    }
    catch (error) {
        deps.onError?.(error);
        return;
    }
    const targetRoot = (0, plugin_store_main_1.pluginsDir)();
    for (const entry of entries) {
        if (!entry.isDirectory())
            continue;
        const src = path.join(root, entry.name);
        try {
            const bundled = readManifest(src);
            const id = bundled?.id;
            if (!id || !(0, plugin_store_main_1.isSafePluginFolderName)(id))
                continue;
            // Identity guard: the bundled folder name must equal the declared id, so a
            // signed bundle can never target a DIFFERENT plugin's directory in the
            // writable plugins tree.
            if (entry.name !== id) {
                deps.onLog?.(`bundled plugin dir "${entry.name}" declares id "${id}"; skipped`);
                continue;
            }
            // Trust gate: only seed a bundled plugin that verifies `trusted`.
            const sig = (0, plugin_signature_1.verifyPluginSignature)(src, trusted);
            if (sig.status !== 'trusted') {
                deps.onLog?.(`bundled plugin "${id}" not seeded (signature: ${sig.status})`);
                continue;
            }
            const dest = path.join(targetRoot, id);
            const installed = fs.existsSync(dest) ? readManifest(dest) : null;
            // Re-verify the INSTALLED copy too: a manual unsigned/untrusted install
            // of the same id (even the same version) must be replaced by the trusted
            // bundled copy - not only an absent or older one.
            const installedTrusted = !!installed && (0, plugin_signature_1.verifyPluginSignature)(dest, trusted).status === 'trusted';
            const shouldSeed = !installed ||
                !installedTrusted ||
                (!!bundled.version &&
                    !!installed.version &&
                    !!semver_1.default.valid(bundled.version) &&
                    !!semver_1.default.valid(installed.version) &&
                    semver_1.default.gt(bundled.version, installed.version));
            if (!shouldSeed)
                continue;
            // Stage a full copy into a temp sibling, then atomically swap it in with a
            // backup + rollback, so a failed copy (disk full, permissions) never
            // leaves the install destroyed. Temp names start with '.' so discovery
            // (isSafePluginFolderName) never picks them up. Never copy a symlink: a
            // link in the bundled tree must not become a live link in the writable
            // plugins dir (mirrors install()'s guard).
            fs.mkdirSync(targetRoot, { recursive: true });
            const staging = path.join(targetRoot, `.${id}.seed-tmp`);
            const backup = path.join(targetRoot, `.${id}.seed-bak`);
            fs.rmSync(staging, { recursive: true, force: true });
            fs.rmSync(backup, { recursive: true, force: true });
            fs.cpSync(src, staging, {
                recursive: true,
                filter: (from) => !fs.lstatSync(from).isSymbolicLink(),
            });
            const hadDest = fs.existsSync(dest);
            if (hadDest)
                fs.renameSync(dest, backup);
            try {
                fs.renameSync(staging, dest);
            }
            catch (swapError) {
                if (hadDest)
                    fs.renameSync(backup, dest);
                throw swapError;
            }
            fs.rmSync(backup, { recursive: true, force: true });
            deps.onLog?.(`seeded bundled plugin "${id}" (${bundled.version ?? 'unknown'})`);
        }
        catch (error) {
            deps.onError?.(error);
        }
    }
}
