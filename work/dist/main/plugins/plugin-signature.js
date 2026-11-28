"use strict";
/**
 * Plugin signature verification (main process).
 *
 * Computes the SHA-256 of every file in a plugin directory, checks the set and
 * hashes match the plugin's signature.json EXACTLY (no extra, missing, or
 * altered files), then verifies the ed25519 signature over the canonical payload
 * and resolves trust against the trusted-key set.
 *
 * The "exact set" check is the important one: verifying only the listed files
 * would let an attacker ADD an unlisted malicious file (e.g. a second require
 * target) without breaking the signature. We require the on-disk file set to be
 * identical to the signed set.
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
exports.computePluginContentHash = computePluginContentHash;
exports.verifyPluginSignature = verifyPluginSignature;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const crypto_1 = require("crypto");
const signing_1 = require("../../shared/plugins/signing");
/** SHA-256 (lowercase hex) of a file's bytes. */
function hashFile(absPath) {
    const buf = fs.readFileSync(absPath);
    return (0, crypto_1.createHash)('sha256').update(buf).digest('hex');
}
/**
 * Recursively map every file in `dir` to its plugin-relative POSIX path and
 * SHA-256, excluding the signature file itself and anything the shared
 * exclusion policy strips (node_modules/, .git/, *.pem, *.key) so the signer,
 * packer, and verifier agree on one file set.
 *
 * Symlinks are NOT skipped silently: a symlink can point outside the plugin and
 * is never legitimate signed content, and silently skipping it would let a
 * signed plugin ship an unsigned symlink (a real escape - see the security
 * review). Encountering ANY symlink throws, and the caller maps that to an
 * `invalid` signature so the plugin will not run.
 */
function hashTree(dir) {
    const out = {};
    const walk = (current) => {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            const abs = path.join(current, entry.name);
            if (entry.isSymbolicLink()) {
                throw new Error(`plugin contains a symlink: ${(0, signing_1.normalizeRelPath)(path.relative(dir, abs))}`);
            }
            if (entry.isDirectory()) {
                if (signing_1.SIGNATURE_EXCLUDED_DIRS.has(entry.name))
                    continue;
                walk(abs);
                continue;
            }
            if (!entry.isFile())
                continue;
            const rel = (0, signing_1.normalizeRelPath)(path.relative(dir, abs));
            if (rel === signing_1.SIGNATURE_FILENAME)
                continue;
            if ((0, signing_1.isExcludedSignaturePath)(rel))
                continue;
            out[rel] = hashFile(abs);
        }
    };
    walk(dir);
    return out;
}
/**
 * A stable content digest of a plugin directory - the same file set and hashing
 * the signer uses, hashed once more into a single hex digest. The authorization
 * ledger binds a grant to this value, so if ANY plugin file changes after
 * consent the digest changes and the plugin must be re-consented. Throws on a
 * symlink (same policy as the signer); the caller treats a throw as
 * un-authorizable (disabled).
 */
function computePluginContentHash(dir) {
    const payload = (0, signing_1.buildSigningPayload)(hashTree(dir));
    return (0, crypto_1.createHash)('sha256').update(payload, 'utf-8').digest('hex');
}
/** Do two file-hash maps describe exactly the same files with the same hashes? */
function fileSetsMatch(a, b) {
    const aKeys = Object.keys(a).sort();
    const bKeys = Object.keys(b).sort();
    if (aKeys.length !== bKeys.length)
        return false;
    for (let i = 0; i < aKeys.length; i++) {
        if (aKeys[i] !== bKeys[i])
            return false;
        if (a[aKeys[i]].toLowerCase() !== b[bKeys[i]].toLowerCase())
            return false;
    }
    return true;
}
/** Verify an ed25519 signature (base64) over `payload` with a base64 SPKI key. */
function verifyEd25519(payload, publicKeyB64, signatureB64) {
    try {
        const keyObject = (0, crypto_1.createPublicKey)({
            key: Buffer.from(publicKeyB64, 'base64'),
            format: 'der',
            type: 'spki',
        });
        return (0, crypto_1.verify)(null, Buffer.from(payload, 'utf-8'), keyObject, Buffer.from(signatureB64, 'base64'));
    }
    catch {
        // Malformed key or signature bytes => not verifiable => not valid.
        return false;
    }
}
/**
 * Resolve a plugin directory's signature status against the trusted key set.
 *
 * - 'unsigned'  : no signature.json present.
 * - 'invalid'   : signature.json malformed, file set/hashes mismatch, or the
 *                 ed25519 signature does not verify (tampered or corrupt).
 * - 'untrusted' : signature verifies (integrity ok) but the signer key is not
 *                 in the trusted set (unknown publisher).
 * - 'trusted'   : signature verifies AND the signer key is trusted.
 */
function verifyPluginSignature(pluginDir, trustedKeys) {
    const sigPath = path.join(pluginDir, signing_1.SIGNATURE_FILENAME);
    let raw;
    try {
        raw = fs.readFileSync(sigPath, 'utf-8');
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return { status: 'unsigned' };
        throw error;
    }
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch {
        return { status: 'invalid', detail: 'signature.json is not valid JSON' };
    }
    const { manifest, errors } = (0, signing_1.validateSignatureManifest)(parsed);
    if (!manifest) {
        return { status: 'invalid', detail: errors.join('; ') };
    }
    let actual;
    try {
        actual = hashTree(pluginDir);
    }
    catch (err) {
        // A symlink (or unreadable tree) makes the signed file set unverifiable.
        return {
            status: 'invalid',
            signerKey: manifest.publicKey,
            detail: err instanceof Error ? err.message : 'could not hash plugin files',
        };
    }
    if (!fileSetsMatch(actual, manifest.files)) {
        return {
            status: 'invalid',
            signerKey: manifest.publicKey,
            detail: 'plugin files do not match the signed file set',
        };
    }
    const payload = (0, signing_1.buildSigningPayload)(manifest.files);
    if (!verifyEd25519(payload, manifest.publicKey, manifest.signature)) {
        return { status: 'invalid', signerKey: manifest.publicKey, detail: 'signature did not verify' };
    }
    return {
        status: (0, signing_1.isTrustedKey)(manifest.publicKey, trustedKeys) ? 'trusted' : 'untrusted',
        signerKey: manifest.publicKey,
    };
}
