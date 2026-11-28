"use strict";
/**
 * External Tools Collector
 *
 * Collects information about external dependencies:
 * - Available shells (no paths)
 * - Git availability and version
 * - gh CLI status
 * - cloudflared status
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.collectExternalTools = collectExternalTools;
const shellDetector_1 = require("../../utils/shellDetector");
const execFile_1 = require("../../utils/execFile");
const cliDetection_1 = require("../../utils/cliDetection");
/**
 * Collect information about external tools and dependencies.
 * No installation paths are included - only availability and versions.
 */
async function collectExternalTools() {
    const result = {
        shells: [],
        git: {
            available: false,
        },
        github: {
            ghCliInstalled: false,
            ghCliAuthenticated: false,
        },
        cloudflared: {
            installed: false,
        },
    };
    // Detect available shells (no paths)
    try {
        const shells = await (0, shellDetector_1.detectShells)();
        result.shells = shells.map((shell) => ({
            id: shell.id,
            name: shell.name,
            available: shell.available,
        }));
    }
    catch {
        // Shells detection failed, leave empty
    }
    // Check git availability
    try {
        const gitResult = await (0, execFile_1.execFileNoThrow)('git', ['--version']);
        if (gitResult.exitCode === 0) {
            result.git.available = true;
            const match = gitResult.stdout.match(/git version (\S+)/);
            if (match) {
                result.git.version = match[1];
            }
        }
    }
    catch {
        // Git not available
    }
    // Check gh CLI installation and authentication
    try {
        const ghResult = await (0, execFile_1.execFileNoThrow)('gh', ['--version']);
        if (ghResult.exitCode === 0) {
            result.github.ghCliInstalled = true;
            const authResult = await (0, execFile_1.execFileNoThrow)('gh', ['auth', 'status']);
            result.github.ghCliAuthenticated = authResult.exitCode === 0;
        }
    }
    catch {
        // gh CLI not available
    }
    // Check cloudflared
    try {
        result.cloudflared.installed = await (0, cliDetection_1.isCloudflaredInstalled)();
    }
    catch {
        // cloudflared not available
    }
    return result;
}
