"use strict";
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
exports.isPackedPluginArchivePath = isPackedPluginArchivePath;
exports.collectPluginArchiveFiles = collectPluginArchiveFiles;
exports.packPluginArchive = packPluginArchive;
exports.extractPluginArchive = extractPluginArchive;
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const zlib = __importStar(require("zlib"));
const archiver_1 = __importDefault(require("archiver"));
const signing_1 = require("./signing");
const MAX_PACKED_PLUGIN_ARCHIVE_BYTES = 50 * 1024 * 1024;
const MAX_PACKED_PLUGIN_FILES = 5000;
const TAR_BLOCK_BYTES = 512;
const TAR_END_BYTES = TAR_BLOCK_BYTES * 2;
function isPackedPluginArchivePath(sourcePath) {
    const lower = sourcePath.toLowerCase();
    return lower.endsWith('.tgz') || lower.endsWith('.tar.gz');
}
/**
 * Collect plugin-relative POSIX file paths to pack. Uses the same shared
 * exclusion policy as signing/verification. `signature.json` is included: the
 * host verifier needs it to validate the packed bytes after install.
 */
function collectPluginArchiveFiles(dir) {
    const out = [];
    const walk = (current) => {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            if (entry.isSymbolicLink())
                continue;
            const abs = path.join(current, entry.name);
            if (entry.isDirectory()) {
                if (signing_1.SIGNATURE_EXCLUDED_DIRS.has(entry.name))
                    continue;
                walk(abs);
                continue;
            }
            if (!entry.isFile())
                continue;
            const rel = (0, signing_1.normalizeRelPath)(path.relative(dir, abs));
            if ((0, signing_1.isExcludedSignaturePath)(rel))
                continue;
            out.push(rel);
        }
    };
    walk(dir);
    return out.sort();
}
/** Write a plugin directory into a gzip tar archive using plugin-relative paths. */
function packPluginArchive(dir, outPath, files = collectPluginArchiveFiles(dir)) {
    if (files.length === 0)
        throw new Error(`no packable files found in ${dir}`);
    return new Promise((resolve, reject) => {
        const output = fs.createWriteStream(outPath);
        const archive = (0, archiver_1.default)('tar', { gzip: true });
        output.on('close', () => resolve());
        output.on('error', reject);
        archive.on('error', reject);
        archive.pipe(output);
        for (const rel of files) {
            archive.file(path.join(dir, rel), { name: rel });
        }
        void archive.finalize();
    });
}
function parseTarString(block, offset, length) {
    const raw = block.subarray(offset, offset + length);
    const end = raw.indexOf(0);
    return raw.subarray(0, end === -1 ? raw.length : end).toString('utf8');
}
function parseTarOctal(block, offset, length) {
    const raw = parseTarString(block, offset, length).trim();
    if (raw.length === 0)
        return 0;
    if (!/^[0-7]+$/.test(raw))
        throw new Error('invalid tar size field');
    return Number.parseInt(raw, 8);
}
function isZeroBlock(block) {
    return block.every((byte) => byte === 0);
}
function archivePathSegments(entryPath) {
    if (entryPath.includes('\\'))
        throw new Error(`unsafe archive path "${entryPath}"`);
    if (entryPath.startsWith('/') || /^[A-Za-z]:\//.test(entryPath)) {
        throw new Error(`unsafe archive path "${entryPath}"`);
    }
    const normalized = path.posix.normalize(entryPath);
    if (normalized === '.' || normalized.startsWith('../') || normalized === '..') {
        throw new Error(`unsafe archive path "${entryPath}"`);
    }
    const segments = normalized.split('/').filter(Boolean);
    if (segments.length === 0 || segments.some((segment) => segment === '..')) {
        throw new Error(`unsafe archive path "${entryPath}"`);
    }
    return segments;
}
function safeExtractTarget(stagingDir, entryPath) {
    const segments = archivePathSegments(entryPath);
    const target = path.resolve(stagingDir, ...segments);
    const relative = path.relative(stagingDir, target);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new Error(`unsafe archive path "${entryPath}"`);
    }
    return target;
}
function resolveExtractedPluginRoot(stagingDir) {
    if (fs.existsSync(path.join(stagingDir, 'plugin.json')))
        return stagingDir;
    const entries = fs.existsSync(stagingDir)
        ? fs.readdirSync(stagingDir, { withFileTypes: true }).filter((entry) => entry.isDirectory())
        : [];
    if (entries.length === 1) {
        const candidate = path.join(stagingDir, entries[0].name);
        if (fs.existsSync(path.join(candidate, 'plugin.json')))
            return candidate;
    }
    throw new Error('packed plugin archive must contain plugin.json at the root');
}
function extractPluginArchive(archivePath, stagingParent = os.tmpdir()) {
    const resolvedArchive = path.resolve(archivePath);
    const archiveStat = fs.statSync(resolvedArchive);
    if (!archiveStat.isFile())
        throw new Error('packed plugin source is not a file');
    if (archiveStat.size > MAX_PACKED_PLUGIN_ARCHIVE_BYTES) {
        throw new Error('packed plugin archive exceeds size limit');
    }
    fs.mkdirSync(stagingParent, { recursive: true });
    const stagingDir = fs.mkdtempSync(path.join(stagingParent, '__extract-'));
    let fileCount = 0;
    let totalUnpackedBytes = 0;
    try {
        const unpacked = zlib.gunzipSync(fs.readFileSync(resolvedArchive), {
            maxOutputLength: MAX_PACKED_PLUGIN_ARCHIVE_BYTES + TAR_END_BYTES,
        });
        let offset = 0;
        while (offset + TAR_BLOCK_BYTES <= unpacked.length) {
            const header = unpacked.subarray(offset, offset + TAR_BLOCK_BYTES);
            if (isZeroBlock(header))
                break;
            const entryName = parseTarString(header, 0, 100);
            const entryPrefix = parseTarString(header, 345, 155);
            const entryPath = entryPrefix ? `${entryPrefix}/${entryName}` : entryName;
            const size = parseTarOctal(header, 124, 12);
            const typeFlag = parseTarString(header, 156, 1) || '0';
            const contentStart = offset + TAR_BLOCK_BYTES;
            const contentEnd = contentStart + size;
            if (contentEnd > unpacked.length)
                throw new Error('packed plugin archive is truncated');
            if (typeFlag === '1' || typeFlag === '2') {
                throw new Error('packed plugin archive link entries are not allowed');
            }
            const target = safeExtractTarget(stagingDir, entryPath);
            if (typeFlag === '5') {
                fs.mkdirSync(target, { recursive: true });
            }
            else if (typeFlag === '0') {
                fileCount += 1;
                totalUnpackedBytes += size;
                if (fileCount > MAX_PACKED_PLUGIN_FILES) {
                    throw new Error('packed plugin archive contains too many files');
                }
                if (totalUnpackedBytes > MAX_PACKED_PLUGIN_ARCHIVE_BYTES) {
                    throw new Error('packed plugin archive exceeds unpacked size limit');
                }
                fs.mkdirSync(path.dirname(target), { recursive: true });
                fs.writeFileSync(target, unpacked.subarray(contentStart, contentEnd));
            }
            else {
                throw new Error(`packed plugin archive entry type "${typeFlag}" is not supported`);
            }
            offset = contentStart + Math.ceil(size / TAR_BLOCK_BYTES) * TAR_BLOCK_BYTES;
        }
        return {
            root: resolveExtractedPluginRoot(stagingDir),
            cleanup: () => fs.rmSync(stagingDir, { recursive: true, force: true }),
        };
    }
    catch (error) {
        fs.rmSync(stagingDir, { recursive: true, force: true });
        throw error;
    }
}
