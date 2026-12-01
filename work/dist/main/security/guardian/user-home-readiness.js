'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {parse} = require('./vendor/smol-toml-1.9.1/index.cjs');

// The v0.171.0 readiness RPC checks the deserialized marker and user-record
// versions (windows-sandbox-rs/src/identity.rs). Never give an app-server the
// live home as its writable state directory. Even startup can append logs.
async function readInput(root, parts, limit, signal) {
    signal.throwIfAborted();
    let file = root;
    for (const part of parts) {
        file = path.join(file, part);
        let stat;
        try { stat = await fs.lstat(file); }
        catch (error) { if (error.code === 'ENOENT') return null; throw error; }
        if (stat.isSymbolicLink()) throw Error('redirectedDiagnosticInput');
    }
    if (path.relative(file, await fs.realpath(file)) !== '') throw Error('redirectedDiagnosticInput');
    const handle = await fs.open(file, 'r');
    try {
        const stat = await handle.stat();
        const current = await fs.lstat(file);
        if (!stat.isFile() || stat.size > limit || current.dev !== stat.dev || current.ino !== stat.ino ||
            path.relative(file, await fs.realpath(file)) !== '') throw Error('invalidDiagnosticInput');
        const bytes = Buffer.alloc(stat.size + 1);
        try {
            // Explicit bound even if the file grows between stat and read.
            let offset = 0;
            while (offset < bytes.length) {
                signal.throwIfAborted();
                const {bytesRead} = await handle.read(bytes, offset, bytes.length - offset, offset);
                if (!bytesRead) break;
                offset += bytesRead;
            }
            if (offset !== stat.size) throw Error('changingDiagnosticInput');
            return new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0, offset));
        } finally { bytes.fill(0); }
    } finally { await handle.close(); }
}

function selectSettings(text) {
    const config = text === null ? {} : parse(text);
    // The installed 0.171.0 rejects the legacy inline profile configuration.
    // A session launched with --profile uses its own config layer; query that
    // session if its effective settings are needed.
    if (config.profile !== undefined || config.profiles !== undefined) throw Error('requiresLiveSession');
    const settings = [];
    const mode = config.windows?.sandbox;
    if (mode !== undefined && !['elevated','unelevated','mxc'].includes(mode)) throw Error('invalidDiagnosticInput');
    if (mode) settings.push('windows.sandbox=' + JSON.stringify(mode));
    if (config.features?.prefer_mxc === true) throw Error('requiresLiveSession');
    for (const [key, value] of Object.entries({'windows.allow_mxc':config.windows?.allow_mxc,
        'features.prefer_mxc':config.features?.prefer_mxc,
        'features.elevated_windows_sandbox':config.features?.elevated_windows_sandbox,
        'features.experimental_windows_sandbox':config.features?.experimental_windows_sandbox})) {
        if (value === undefined) continue;
        if (typeof value !== 'boolean') throw Error('invalidDiagnosticInput');
        settings.push(key + '=' + String(value));
    }
    return {settings, elevated:mode === 'elevated' || (!mode && config.features?.elevated_windows_sandbox === true)};
}

function version(value) {
    return Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
}
function markerShape(record) {
    return record && version(record.version) && typeof record.offline_username === 'string' &&
        typeof record.online_username === 'string' &&
        (record.created_at == null || typeof record.created_at === 'string') &&
        (record.allow_local_binding === undefined || typeof record.allow_local_binding === 'boolean') &&
        (record.proxy_ports === undefined || (Array.isArray(record.proxy_ports) &&
            record.proxy_ports.every(p => Number.isInteger(p) && p >= 0 && p <= 65535)));
}
function usersShape(record) {
    return record && version(record.version) &&
        [record.offline, record.online].every(entry => entry && typeof entry.username === 'string' && typeof entry.password === 'string');
}
function jsonVersion(text, valid) {
    if (text === null) return null;
    try {
        const record = JSON.parse(text);
        return valid(record) ? record.version : null;
    } catch { return null; } // Native malformed/missing setup artifacts mean incomplete setup.
}

async function prepareUserHomeProbe(userHome, temporaryHome, signal) {
    if (typeof userHome !== 'string' || !path.isAbsolute(userHome)) throw Error('invalidDiagnosticInput');
    // Resolve the host-supplied root once; no directories or files are created there.
    const root = await fs.realpath(userHome);
    const {settings, elevated} = selectSettings(await readInput(root, ['config.toml'], 4 * 1024 * 1024, signal));
    if (!elevated) return settings;

    const marker = jsonVersion(await readInput(root, ['.sandbox','setup_marker.json'], 65536, signal), markerShape);
    if (marker === null) return settings;
    // Reconstruct only the schema and versions consumed by native readiness.
    // No real names, password blobs, network settings, auth or raw TOML leave memory.
    const users = jsonVersion(await readInput(root, ['.sandbox-secrets','sandbox_users.json'], 65536, signal), usersShape);
    signal.throwIfAborted();
    const tempMarker = path.join(temporaryHome, '.sandbox');
    await fs.mkdir(tempMarker, {mode:0o700});
    await fs.writeFile(path.join(tempMarker, 'setup_marker.json'), JSON.stringify({
        version:marker, offline_username:'diagnostic', online_username:'diagnostic',
    }), {flag:'wx', mode:0o600});
    if (users !== null) {
        const tempUsers = path.join(temporaryHome, '.sandbox-secrets');
        const placeholder = {username:'diagnostic', password:''};
        await fs.mkdir(tempUsers, {mode:0o700});
        await fs.writeFile(path.join(tempUsers,'sandbox_users.json'), JSON.stringify({
            version:users, offline:placeholder, online:placeholder,
        }), {flag:'wx', mode:0o600});
    }
    return settings;
}

module.exports = {prepareUserHomeProbe};
