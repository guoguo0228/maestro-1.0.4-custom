"use strict";
/**
 * Plugin signing contract (pure, bundle-safe).
 *
 * A signed plugin ships a `signature.json` alongside its files. The signature
 * covers a DETERMINISTIC payload built from the SHA-256 of every other file in
 * the plugin directory, so any tampering (including swapping the manifest or the
 * entry code) invalidates it. ed25519 sign/verify uses node:crypto and lives in
 * the main process (src/main/plugins/plugin-signature.ts); this module owns only
 * the on-disk shape and the canonical payload construction, which must be
 * identical on the signer and verifier sides - hence pure and shared.
 *
 * Trust is layered on top of integrity:
 * - integrity = "the files match what was signed" (signature verifies).
 * - trust = "the signing key is one Maestro recognizes" (key in trusted set).
 * A plugin can be integral but untrusted (valid signature, unknown publisher).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SIGNATURE_EXCLUDED_DIRS = exports.SIGNATURE_ALGORITHM = exports.SIGNATURE_FILENAME = void 0;
exports.buildSigningPayload = buildSigningPayload;
exports.normalizeRelPath = normalizeRelPath;
exports.isExcludedSignaturePath = isExcludedSignaturePath;
exports.validateSignatureManifest = validateSignatureManifest;
exports.isTrustedKey = isTrustedKey;
/** Filename of the detached signature manifest inside a plugin directory. */
exports.SIGNATURE_FILENAME = 'signature.json';
/** The only signature algorithm supported. */
exports.SIGNATURE_ALGORITHM = 'ed25519';
const SHA256_HEX = /^[0-9a-f]{64}$/;
function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/**
 * Build the canonical bytes that get signed/verified from the file-hash map.
 * Deterministic: paths are normalized to POSIX, lowercased-hex hashes, sorted by
 * path, and joined with newlines as `path:hash`. The signer and verifier MUST
 * produce byte-identical output, so this format is frozen.
 *
 * `signature.json` itself is never included (a file cannot sign its own hash).
 */
function buildSigningPayload(files) {
    const entries = Object.entries(files)
        .filter(([path]) => normalizeRelPath(path) !== exports.SIGNATURE_FILENAME)
        .map(([path, hash]) => [normalizeRelPath(path), hash.toLowerCase()])
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return entries.map(([path, hash]) => `${path}:${hash}`).join('\n');
}
/** Normalize a plugin-relative path to POSIX with no leading `./` or slashes. */
function normalizeRelPath(path) {
    return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}
/**
 * Directory names pruned from a plugin's signed file set AND its pack archive.
 * Dependency installs (node_modules) and VCS metadata (.git) are never part of
 * distributable, signed content: large, non-deterministic, and (for
 * node_modules) routinely full of symlinks the signer rejects.
 */
exports.SIGNATURE_EXCLUDED_DIRS = new Set(['node_modules', '.git']);
/** Signing-key / secret files (*.pem, *.key): never signed and never packed. */
const SIGNATURE_SECRET_FILE = /\.(pem|key)$/i;
/**
 * Single exclusion policy shared by the CLI signer, the CLI packer, and the host
 * verifier so all three agree on a plugin's file set. A path is excluded when it
 * lives under an excluded directory (node_modules/, .git/) or is a secret key
 * file (*.pem, *.key).
 *
 * `signature.json` is intentionally NOT covered here: the signer omits it from
 * the hashed payload (a file cannot sign its own hash) while the packer SHIPS it
 * so the host can verify. That single special case is handled at each call site.
 */
function isExcludedSignaturePath(rel) {
    const norm = normalizeRelPath(rel);
    if (norm.split('/').some((segment) => exports.SIGNATURE_EXCLUDED_DIRS.has(segment)))
        return true;
    return SIGNATURE_SECRET_FILE.test(norm);
}
/**
 * Validate a parsed signature.json. Returns the typed manifest or a list of
 * errors. Strict: a malformed signature manifest is treated as no usable
 * signature (the caller maps that to 'invalid'/'unsigned' as appropriate).
 */
function validateSignatureManifest(input) {
    const errors = [];
    if (!isPlainObject(input))
        return { manifest: null, errors: ['signature is not an object'] };
    const { algorithm, publicKey, signature, files } = input;
    if (algorithm !== exports.SIGNATURE_ALGORITHM) {
        errors.push(`unsupported signature algorithm "${String(algorithm)}"`);
    }
    if (typeof publicKey !== 'string' || publicKey.trim() === '') {
        errors.push('publicKey must be a non-empty base64 string');
    }
    if (typeof signature !== 'string' || signature.trim() === '') {
        errors.push('signature must be a non-empty base64 string');
    }
    if (!isPlainObject(files)) {
        errors.push('files must be an object of path -> sha256');
    }
    else {
        for (const [path, hash] of Object.entries(files)) {
            if (typeof hash !== 'string' || !SHA256_HEX.test(hash.toLowerCase())) {
                errors.push(`file "${path}" has an invalid sha256 hash`);
            }
        }
    }
    if (errors.length > 0)
        return { manifest: null, errors };
    const validatedFiles = {};
    for (const [path, hash] of Object.entries(files)) {
        validatedFiles[normalizeRelPath(path)] = hash.toLowerCase();
    }
    return {
        manifest: {
            algorithm: exports.SIGNATURE_ALGORITHM,
            publicKey: publicKey.trim(),
            signature: signature.trim(),
            files: validatedFiles,
        },
        errors: [],
    };
}
/** Is this public key (base64) in the trusted set? Constant-ish membership. */
function isTrustedKey(publicKey, trustedKeys) {
    const key = publicKey.trim();
    return trustedKeys.some((k) => k.trim() === key);
}
