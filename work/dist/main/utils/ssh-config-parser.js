"use strict";
/**
 * SSH Config Parser for Maestro.
 *
 * Parses ~/.ssh/config file to extract host configurations.
 * This allows users to leverage their existing SSH config for remote execution
 * without needing to re-enter connection details.
 *
 * Only extracts settings relevant to key-based authentication (no password support).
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
exports.parseSshConfig = parseSshConfig;
exports.parseConfigContent = parseConfigContent;
exports.getSshConfigHostSummary = getSshConfigHostSummary;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const pathUtils_1 = require("../../shared/pathUtils");
const path_access_cache_1 = require("./path-access-cache");
/**
 * Default dependencies using real implementations. `fileExists` is wrapped
 * in {@link PathAccessCache} so consecutive `parseSshConfig` calls (e.g.
 * UI autocomplete refreshes) skip the duplicate stat. Test deps mock
 * `fileExists` directly and bypass the cache entirely.
 */
function getDefaultDeps() {
    return {
        readFile: (filePath) => {
            return fs.readFileSync(filePath, 'utf-8');
        },
        fileExists: (filePath) => {
            return (0, path_access_cache_1.getPathAccessCache)().check(filePath, path_access_cache_1.defaultReadableProbe);
        },
        homeDir: process.env.HOME || process.env.USERPROFILE || '',
    };
}
/**
 * Normalize an IdentityFile path.
 * Handles ~ expansion and resolves %d, %h, %r tokens.
 */
function normalizeIdentityFile(identityFile, host, user, homeDir) {
    let normalized = (0, pathUtils_1.expandTilde)(identityFile, homeDir);
    // Replace common SSH config tokens
    normalized = normalized.replace(/%d/g, homeDir);
    normalized = normalized.replace(/%h/g, host);
    if (user) {
        normalized = normalized.replace(/%r/g, user);
    }
    return normalized;
}
/**
 * Check if a host pattern is a wildcard pattern (e.g., *, ?.example.com)
 */
function isWildcardPattern(pattern) {
    return pattern.includes('*') || pattern.includes('?');
}
/**
 * Parse SSH config file and extract host configurations.
 *
 * The parser:
 * - Handles multi-line Host blocks
 * - Supports the most common directives (HostName, Port, User, IdentityFile, ProxyJump)
 * - Ignores comments and empty lines
 * - Filters out wildcard-only Host patterns (like `Host *`)
 *
 * @param deps Optional dependencies for testing
 * @returns Parsed config with list of hosts
 */
function parseSshConfig(deps) {
    const d = { ...getDefaultDeps(), ...deps };
    const configPath = path.join(d.homeDir, '.ssh', 'config');
    if (!d.fileExists(configPath)) {
        return {
            success: true,
            hosts: [],
            configPath,
        };
    }
    try {
        const content = d.readFile(configPath);
        const hosts = parseConfigContent(content, d.homeDir);
        return {
            success: true,
            hosts,
            configPath,
        };
    }
    catch (err) {
        return {
            success: false,
            hosts: [],
            error: `Failed to parse SSH config: ${err instanceof Error ? err.message : String(err)}`,
            configPath,
        };
    }
}
/**
 * Parse the content of an SSH config file.
 *
 * @param content File content as string
 * @param homeDir Home directory for path expansion
 * @returns Array of parsed host entries
 */
function parseConfigContent(content, homeDir) {
    const lines = content.split(/\r?\n/);
    const hosts = [];
    let currentHost = null;
    for (const rawLine of lines) {
        // Strip comments (# can appear after whitespace)
        const commentIdx = rawLine.indexOf('#');
        const line = (commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine).trim();
        if (!line)
            continue;
        // Parse directive and value
        // SSH config format: Keyword Value (whitespace or = separated)
        const match = line.match(/^(\S+)\s*[=\s]\s*(.+)$/);
        if (!match)
            continue;
        const [, keyword, rawValue] = match;
        const value = rawValue.trim();
        const keywordLower = keyword.toLowerCase();
        if (keywordLower === 'host') {
            // Save previous host if it exists and is not a pure wildcard
            if (currentHost && !isWildcardPattern(currentHost.host)) {
                hosts.push(currentHost);
            }
            // Handle multi-pattern Host lines (e.g., "Host server1 server2")
            // We'll create separate entries for each non-wildcard pattern
            const patterns = value.split(/\s+/);
            // Start with the first non-wildcard pattern as the "main" host
            const mainPattern = patterns.find((p) => !isWildcardPattern(p));
            if (mainPattern) {
                currentHost = { host: mainPattern };
            }
            else {
                // All patterns are wildcards, skip this block
                currentHost = null;
            }
        }
        else if (currentHost) {
            // Apply directive to current host
            switch (keywordLower) {
                case 'hostname':
                    currentHost.hostName = value;
                    break;
                case 'port': {
                    const port = parseInt(value, 10);
                    if (!isNaN(port) && port > 0 && port <= 65535) {
                        currentHost.port = port;
                    }
                    break;
                }
                case 'user':
                    currentHost.user = value;
                    break;
                case 'identityfile':
                    // Normalize the identity file path
                    currentHost.identityFile = normalizeIdentityFile(value, currentHost.hostName || currentHost.host, currentHost.user, homeDir);
                    break;
                case 'proxyjump':
                    currentHost.proxyJump = value;
                    break;
                // Ignore other directives - we only care about connection settings
            }
        }
    }
    // Don't forget the last host
    if (currentHost && !isWildcardPattern(currentHost.host)) {
        hosts.push(currentHost);
    }
    return hosts;
}
/**
 * Get a summary of what an SSH config host provides.
 * Useful for displaying to users what will be auto-filled.
 */
function getSshConfigHostSummary(host) {
    const parts = [];
    if (host.user && host.hostName) {
        parts.push(`${host.user}@${host.hostName}`);
    }
    else if (host.hostName) {
        parts.push(host.hostName);
    }
    else if (host.user) {
        parts.push(`${host.user}@...`);
    }
    if (host.port && host.port !== 22) {
        parts.push(`port ${host.port}`);
    }
    if (host.identityFile) {
        // Show just the filename for brevity
        const keyName = path.basename(host.identityFile);
        parts.push(`key: ${keyName}`);
    }
    return parts.join(', ') || 'No details available';
}
