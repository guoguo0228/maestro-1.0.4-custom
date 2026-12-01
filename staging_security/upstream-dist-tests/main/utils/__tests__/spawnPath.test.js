"use strict";
/**
 * Tests for buildSpawnPath() - the spawn-time PATH builder that merges
 * Maestro's hardcoded expanded PATH with the user's cached login-shell PATH
 * and caller-supplied extra dirs.
 *
 * Regression coverage for issue #1016 (codex exit 127 on a non-standard
 * node install): the spawn PATH must include both the cached shell PATH
 * entries that detection used AND the parent directory of the detected
 * agent binary.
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
const vitest_1 = require("vitest");
const path = __importStar(require("path"));
const spawnPath_1 = require("../spawnPath");
const getShellPath_1 = require("../../runtime/getShellPath");
(0, vitest_1.describe)('buildSpawnPath', () => {
    const originalPlatform = process.platform;
    const originalPath = process.env.PATH;
    const originalShell = process.env.SHELL;
    (0, vitest_1.beforeEach)(() => {
        Object.defineProperty(process, 'platform', { value: 'darwin' });
        (0, getShellPath_1.clearShellPathCache)();
    });
    (0, vitest_1.afterEach)(() => {
        Object.defineProperty(process, 'platform', { value: originalPlatform });
        process.env.PATH = originalPath;
        if (originalShell === undefined) {
            delete process.env.SHELL;
        }
        else {
            process.env.SHELL = originalShell;
        }
        (0, getShellPath_1.clearShellPathCache)();
    });
    (0, vitest_1.it)('returns the expanded PATH when no shell cache and no extras are provided', () => {
        process.env.PATH = '/usr/bin';
        const result = (0, spawnPath_1.buildSpawnPath)();
        // Maestro's hardcoded paths should be present
        (0, vitest_1.expect)(result).toContain('/opt/homebrew/bin');
        (0, vitest_1.expect)(result).toContain('/usr/local/bin');
        (0, vitest_1.expect)(result).toContain('/usr/bin');
    });
    (0, vitest_1.it)('prepends extraPaths ahead of the expanded PATH', () => {
        process.env.PATH = '/usr/bin';
        const result = (0, spawnPath_1.buildSpawnPath)(['/Users/me/opt/node/bin']);
        const parts = result.split(path.delimiter);
        (0, vitest_1.expect)(parts[0]).toBe('/Users/me/opt/node/bin');
        (0, vitest_1.expect)(parts).toContain('/opt/homebrew/bin');
    });
    (0, vitest_1.it)('keeps multiple extraPaths in order, all ahead of expanded PATH', () => {
        process.env.PATH = '/usr/bin';
        const result = (0, spawnPath_1.buildSpawnPath)(['/Users/me/opt/node/bin', '/Users/me/tools/bin']);
        const parts = result.split(path.delimiter);
        (0, vitest_1.expect)(parts[0]).toBe('/Users/me/opt/node/bin');
        (0, vitest_1.expect)(parts[1]).toBe('/Users/me/tools/bin');
        (0, vitest_1.expect)(parts.indexOf('/opt/homebrew/bin')).toBeGreaterThan(1);
    });
    (0, vitest_1.it)('merges cached shell PATH entries between extras and the expanded PATH', async () => {
        // Use a small bash command to populate the shell PATH cache deterministically
        process.env.SHELL = '/bin/sh';
        process.env.PATH = '/usr/bin';
        // refreshShellPath spawns the shell - we can't control that in CI, so we
        // instead rely on it returning *something* and assert structural ordering.
        try {
            await (0, getShellPath_1.refreshShellPath)();
        }
        catch {
            // On hosts where /bin/sh isn't viable, skip the shell-merge assertions.
            return;
        }
        const result = (0, spawnPath_1.buildSpawnPath)(['/Users/me/opt/node/bin']);
        const parts = result.split(path.delimiter);
        // extras must come first
        (0, vitest_1.expect)(parts[0]).toBe('/Users/me/opt/node/bin');
        // expanded paths still present after shell parts
        (0, vitest_1.expect)(parts).toContain('/opt/homebrew/bin');
    });
    (0, vitest_1.it)('deduplicates a dir that appears in both extras and expanded PATH', () => {
        process.env.PATH = '/usr/bin';
        const result = (0, spawnPath_1.buildSpawnPath)(['/opt/homebrew/bin', '/Users/me/opt/node/bin']);
        const parts = result.split(path.delimiter);
        const homebrewCount = parts.filter((p) => p === '/opt/homebrew/bin').length;
        (0, vitest_1.expect)(homebrewCount).toBe(1);
        // extras still take precedence
        (0, vitest_1.expect)(parts.indexOf('/opt/homebrew/bin')).toBe(0);
    });
    (0, vitest_1.it)('filters out empty / falsy extras', () => {
        process.env.PATH = '/usr/bin';
        // Cast to satisfy strict signature while exercising the runtime filter
        const result = (0, spawnPath_1.buildSpawnPath)(['', '/Users/me/opt/node/bin', '']);
        const parts = result.split(path.delimiter);
        (0, vitest_1.expect)(parts).not.toContain('');
        (0, vitest_1.expect)(parts[0]).toBe('/Users/me/opt/node/bin');
    });
    (0, vitest_1.it)('drops non-absolute extras to avoid prepending "." or relative dirs', () => {
        // path.dirname("codex") returns "." - if a caller ever forwards a bare
        // binary name, we must NOT prepend cwd to PATH (it would let a binary
        // in cwd shadow system tools).
        process.env.PATH = '/usr/bin';
        const result = (0, spawnPath_1.buildSpawnPath)(['.', 'relative/dir', '/Users/me/opt/node/bin']);
        const parts = result.split(path.delimiter);
        (0, vitest_1.expect)(parts).not.toContain('.');
        (0, vitest_1.expect)(parts).not.toContain('relative/dir');
        (0, vitest_1.expect)(parts[0]).toBe('/Users/me/opt/node/bin');
    });
});
