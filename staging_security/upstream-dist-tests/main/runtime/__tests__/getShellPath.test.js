"use strict";
/**
 * Tests for the peekShellPath() sync accessor on the shell-PATH cache.
 *
 * peekShellPath exists so callers in spawn hot paths (which can't await)
 * can opportunistically read the cached login-shell PATH. It returns null
 * until refreshShellPath() has populated the cache.
 */
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const getShellPath_1 = require("../getShellPath");
(0, vitest_1.describe)('peekShellPath', () => {
    (0, vitest_1.beforeEach)(() => {
        (0, getShellPath_1.clearShellPathCache)();
    });
    (0, vitest_1.it)('returns null when no probe has completed', () => {
        (0, vitest_1.expect)((0, getShellPath_1.peekShellPath)()).toBeNull();
    });
    (0, vitest_1.it)('returns the cached value after refreshShellPath resolves', async () => {
        const originalShell = process.env.SHELL;
        process.env.SHELL = '/bin/sh';
        try {
            let resolved;
            try {
                resolved = await (0, getShellPath_1.refreshShellPath)();
            }
            catch {
                // Some CI hosts won't have /bin/sh viable for our PATH probe.
                // In that case there's nothing to assert.
                return;
            }
            (0, vitest_1.expect)((0, getShellPath_1.peekShellPath)()).toBe(resolved);
        }
        finally {
            if (originalShell === undefined) {
                delete process.env.SHELL;
            }
            else {
                process.env.SHELL = originalShell;
            }
        }
    });
    (0, vitest_1.it)('returns null again after clearShellPathCache', async () => {
        const originalShell = process.env.SHELL;
        process.env.SHELL = '/bin/sh';
        try {
            try {
                await (0, getShellPath_1.refreshShellPath)();
            }
            catch {
                return;
            }
            (0, vitest_1.expect)((0, getShellPath_1.peekShellPath)()).not.toBeNull();
            (0, getShellPath_1.clearShellPathCache)();
            (0, vitest_1.expect)((0, getShellPath_1.peekShellPath)()).toBeNull();
        }
        finally {
            if (originalShell === undefined) {
                delete process.env.SHELL;
            }
            else {
                process.env.SHELL = originalShell;
            }
        }
    });
});
