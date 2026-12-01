"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
// Stub getShellPath before importing path-prober
vitest_1.vi.mock('../../runtime/getShellPath', () => ({
    getShellPath: vitest_1.vi.fn(),
}));
vitest_1.vi.mock('../../../main/utils/execFile', () => ({
    execFileNoThrow: vitest_1.vi.fn(),
}));
vitest_1.vi.mock('../../../main/utils/logger', () => ({
    logger: { debug: vitest_1.vi.fn(), warn: vitest_1.vi.fn(), info: vitest_1.vi.fn(), error: vitest_1.vi.fn() },
}));
const path_prober_1 = require("../../../main/agents/path-prober");
const getShellPath_1 = require("../../runtime/getShellPath");
const execFile_1 = require("../../../main/utils/execFile");
(0, vitest_1.describe)('path-prober shell path integration', () => {
    (0, vitest_1.beforeEach)(() => {
        vitest_1.vi.clearAllMocks();
    });
    (0, vitest_1.it)('should include shell PATH entries and prefer them when resolving with which', async () => {
        // Stub shell path to include a custom bin
        getShellPath_1.getShellPath.mockResolvedValue('/tmp/custom/bin');
        const env = await (0, path_prober_1.getExpandedEnvWithShell)();
        (0, vitest_1.expect)(env.PATH).toContain('/tmp/custom/bin');
        // Simulate which finding binary in shell path
        execFile_1.execFileNoThrow.mockResolvedValue({
            exitCode: 0,
            stdout: '/tmp/custom/bin/node\n',
            stderr: '',
        });
        const result = await (0, path_prober_1.checkBinaryExists)('node');
        (0, vitest_1.expect)(result.exists).toBe(true);
        (0, vitest_1.expect)(result.path).toBe('/tmp/custom/bin/node');
    });
    (0, vitest_1.it)('falls back to base PATH when getShellPath rejects and checkBinaryExists uses base PATH', async () => {
        // Simulate shell probe failing
        getShellPath_1.getShellPath.mockRejectedValue(new Error('fail'));
        const env = await (0, path_prober_1.getExpandedEnvWithShell)();
        // Should still return an env with a PATH (the base expanded PATH)
        (0, vitest_1.expect)(env.PATH).toBeDefined();
        (0, vitest_1.expect)((env.PATH ?? '').length).toBeGreaterThan(0);
        // Simulate which/where finding binary in base PATH
        execFile_1.execFileNoThrow.mockResolvedValue({
            exitCode: 0,
            stdout: '/usr/bin/node\n',
            stderr: '',
        });
        const result = await (0, path_prober_1.checkBinaryExists)('node');
        (0, vitest_1.expect)(result.exists).toBe(true);
        (0, vitest_1.expect)(result.path).toBe('/usr/bin/node');
    });
});
