"use strict";
/**
 * @file zip-archive.ts
 * @description Read a zip in memory without extract-to-disk.
 *
 * Playbook import, Cue backup inspect/restore, and the debug-package tests
 * only need entry names and bytes. adm-zip's extractAllTo is what GHSA-vwc7-r8mq-g2x9
 * is about (overwrite follows a destination symlink). There is no patched
 * adm-zip release, so read here and write with fs after checking the dest
 * is a real file, not a symlink.
 *
 * unzipSync inflates every selected entry. Pass `names` or `filter` so a
 * caller that only needs `manifest.json` does not expand the rest, and the
 * default original-size / entry-count caps refuse a zip bomb before the
 * bytes land in the main process.
 *
 * Caps bound inflation of selected entries, not ingest. The compressed
 * file is read with readFileSync before any cap runs. That is fine for a
 * zip already sitting on disk.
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
exports.DEFAULT_ZIP_MAX_ORIGINAL_SIZE = exports.DEFAULT_ZIP_MAX_ENTRIES = void 0;
exports.isUnsafeZipEntryName = isUnsafeZipEntryName;
exports.readZipArchive = readZipArchive;
exports.extractZipTo = extractZipTo;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const fflate_1 = require("fflate");
/** Default cap on how many entries a read will inflate. */
exports.DEFAULT_ZIP_MAX_ENTRIES = 10000;
/** Default cap on aggregate uncompressed size of inflated entries (256 MiB). */
exports.DEFAULT_ZIP_MAX_ORIGINAL_SIZE = 256 * 1024 * 1024;
function normalizeZipEntryName(name) {
    return name.replace(/\\/g, '/').replace(/^\.\//, '');
}
function isUnsafeZipEntryName(name) {
    const rel = normalizeZipEntryName(name);
    if (!rel || rel.includes('\0'))
        return true;
    if (rel.startsWith('/') || /^[a-zA-Z]:/.test(rel))
        return true;
    return rel.split('/').some((part) => part === '..');
}
function toEntry(entryName, bytes) {
    const isDirectory = entryName.endsWith('/');
    return {
        entryName,
        isDirectory,
        size: bytes.byteLength,
        getData: () => Buffer.from(bytes),
    };
}
function selectedForRead(file, allowedNames, filter) {
    const name = normalizeZipEntryName(file.name);
    if (allowedNames && !allowedNames.has(name))
        return false;
    if (filter && !filter(file))
        return false;
    return true;
}
/**
 * Load a zip from disk. Throws if the file is missing or not a zip, or if
 * selected entries exceed the size / count caps.
 */
function readZipArchive(filePath, options) {
    const raw = fs.readFileSync(filePath);
    const maxEntries = options?.maxEntries ?? exports.DEFAULT_ZIP_MAX_ENTRIES;
    const maxOriginalSize = options?.maxOriginalSize ?? exports.DEFAULT_ZIP_MAX_ORIGINAL_SIZE;
    const allowedNames = options?.names ? new Set(options.names.map(normalizeZipEntryName)) : null;
    let selectedCount = 0;
    let selectedOriginalSize = 0;
    let refuse;
    const unzipped = (0, fflate_1.unzipSync)(new Uint8Array(raw), {
        filter(file) {
            if (refuse)
                return false;
            if (!selectedForRead(file, allowedNames, options?.filter))
                return false;
            selectedCount += 1;
            if (selectedCount > maxEntries) {
                refuse = new Error(`Refusing zip: more than ${maxEntries} entries`);
                return false;
            }
            selectedOriginalSize += file.originalSize;
            if (selectedOriginalSize > maxOriginalSize) {
                refuse = new Error(`Refusing zip: expanded size exceeds ${maxOriginalSize} bytes`);
                return false;
            }
            return true;
        },
    });
    if (refuse)
        throw refuse;
    const byName = new Map();
    let inflatedBytes = 0;
    for (const [name, bytes] of Object.entries(unzipped)) {
        const entryName = normalizeZipEntryName(name);
        if (!entryName)
            continue;
        inflatedBytes += bytes.byteLength;
        if (inflatedBytes > maxOriginalSize) {
            throw new Error(`Refusing zip: expanded size exceeds ${maxOriginalSize} bytes`);
        }
        byName.set(entryName, toEntry(entryName, bytes));
    }
    return {
        getEntries() {
            return [...byName.values()];
        },
        getEntry(name) {
            return byName.get(normalizeZipEntryName(name));
        },
    };
}
function assertNoSymlinkOnPath(destRoot, target) {
    const rel = path.relative(destRoot, target);
    if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
        throw new Error(`Refusing zip entry outside destination: ${rel || target}`);
    }
    let current = destRoot;
    for (const part of rel.split(path.sep)) {
        if (!part || part === '.')
            continue;
        current = path.join(current, part);
        let stat;
        try {
            stat = fs.lstatSync(current);
        }
        catch (err) {
            if (err.code === 'ENOENT')
                return;
            throw err;
        }
        if (stat.isSymbolicLink()) {
            throw new Error(`Refusing to write through symlink: ${current}`);
        }
    }
}
/**
 * Write zip entries under destDir. Refuses zip-slip names, will not
 * overwrite a destination that is already a symlink, and will not write
 * through an intermediate path component that is already a symlink.
 */
function extractZipTo(zipPath, destDir) {
    fs.mkdirSync(destDir, { recursive: true });
    const destRoot = fs.realpathSync(destDir);
    const zip = readZipArchive(zipPath);
    for (const entry of zip.getEntries()) {
        if (entry.isDirectory)
            continue;
        if (isUnsafeZipEntryName(entry.entryName)) {
            throw new Error(`Refusing zip entry outside destination: ${entry.entryName}`);
        }
        const dest = path.resolve(destRoot, entry.entryName);
        const inside = dest === destRoot || dest.startsWith(destRoot + path.sep);
        if (!inside) {
            throw new Error(`Refusing zip entry outside destination: ${entry.entryName}`);
        }
        assertNoSymlinkOnPath(destRoot, dest);
        const parent = path.dirname(dest);
        fs.mkdirSync(parent, { recursive: true });
        assertNoSymlinkOnPath(destRoot, dest);
        const realParent = fs.realpathSync(parent);
        if (realParent !== destRoot && !realParent.startsWith(destRoot + path.sep)) {
            throw new Error(`Refusing zip entry outside destination: ${entry.entryName}`);
        }
        if (fs.existsSync(dest) && fs.lstatSync(dest).isSymbolicLink()) {
            throw new Error(`Refusing to overwrite symlink: ${entry.entryName}`);
        }
        fs.writeFileSync(dest, entry.getData());
    }
}
