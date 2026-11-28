"use strict";
/**
 * Codex installer - writes the `maestro-coworking` MCP entry into
 * `~/.codex/config.toml` using a sentinel-delimited block so we can
 * locate it on uninstall without parsing TOML (which would lose
 * user comments and key ordering).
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
exports.codexInstaller = void 0;
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const atomic_json_store_1 = require("../../utils/atomic-json-store");
const coworking_types_1 = require("../coworking-types");
const SENTINEL_BEGIN = '# >>> maestro-coworking BEGIN - managed by Maestro, do not edit';
const SENTINEL_END = '# <<< maestro-coworking END';
function configPath() {
    return path.join(os.homedir(), '.codex', 'config.toml');
}
async function readConfig() {
    try {
        return await fs.promises.readFile(configPath(), 'utf8');
    }
    catch (err) {
        if (err?.code === 'ENOENT')
            return null;
        throw err;
    }
}
async function writeConfig(content) {
    await fs.promises.mkdir(path.dirname(configPath()), { recursive: true });
    // Atomic write so a crash mid-write can't truncate the user's config.toml.
    await (0, atomic_json_store_1.atomicWriteFile)(configPath(), content);
}
function tomlString(value) {
    // Conservative escape: backslashes and double quotes.
    return '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}
function tomlStringArray(values) {
    return '[' + values.map(tomlString).join(', ') + ']';
}
function tomlInlineEnv(env) {
    const entries = Object.entries(env).map(([k, v]) => `${k} = ${tomlString(v)}`);
    return '{ ' + entries.join(', ') + ' }';
}
function buildBlock(spec) {
    const lines = [
        SENTINEL_BEGIN,
        `[mcp_servers.${coworking_types_1.COWORKING_MCP_SERVER_NAME}]`,
        `command = ${tomlString(spec.command)}`,
        `args = ${tomlStringArray(spec.args)}`,
    ];
    if (Object.keys(spec.env).length > 0) {
        lines.push(`env = ${tomlInlineEnv(spec.env)}`);
    }
    lines.push(SENTINEL_END);
    return lines.join('\n');
}
function findBlock(content) {
    const start = content.indexOf(SENTINEL_BEGIN);
    if (start === -1)
        return null;
    const endMarker = content.indexOf(SENTINEL_END, start);
    if (endMarker === -1)
        return null;
    return { start, end: endMarker + SENTINEL_END.length };
}
exports.codexInstaller = {
    agentId: 'codex',
    configPath,
    async isInstalled() {
        const content = await readConfig();
        if (!content)
            return false;
        return findBlock(content) !== null;
    },
    async install(spec) {
        const block = buildBlock(spec);
        const existing = await readConfig();
        if (existing == null) {
            await writeConfig(block + '\n');
            return;
        }
        const found = findBlock(existing);
        if (found) {
            const replaced = existing.slice(0, found.start) + block + existing.slice(found.end);
            await writeConfig(replaced);
            return;
        }
        // Append, ensuring exactly one blank line between user content and our block.
        const sep = existing.endsWith('\n\n') ? '' : existing.endsWith('\n') ? '\n' : '\n\n';
        await writeConfig(existing + sep + block + '\n');
    },
    async uninstall() {
        const existing = await readConfig();
        if (!existing)
            return;
        const found = findBlock(existing);
        if (!found)
            return;
        // Trim a single trailing newline (and at most one blank-line separator we may have added).
        let endTrim = found.end;
        if (existing[endTrim] === '\n')
            endTrim += 1;
        // If a blank line precedes our block, drop one (mirror the install spacing).
        let startTrim = found.start;
        if (startTrim >= 2 && existing[startTrim - 1] === '\n' && existing[startTrim - 2] === '\n') {
            startTrim -= 1;
        }
        const updated = existing.slice(0, startTrim) + existing.slice(endTrim);
        await writeConfig(updated);
    },
};
