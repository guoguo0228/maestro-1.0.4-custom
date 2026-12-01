"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const childProcessInfo_1 = require("../childProcessInfo");
// Note: this test mocks execFile (not exec) - the implementation uses execFile
// which is safe from shell injection by design.
// Mock child_process.execFile
vitest_1.vi.mock('child_process', () => {
    const mockExecFile = vitest_1.vi.fn();
    return {
        execFile: mockExecFile,
        default: { execFile: mockExecFile },
    };
});
// Mock platform detection
vitest_1.vi.mock('../../../../shared/platformDetection', () => ({
    isWindows: vitest_1.vi.fn(() => false),
}));
const child_process_1 = require("child_process");
const platformDetection_1 = require("../../../../shared/platformDetection");
const mockExecFile = vitest_1.vi.mocked(child_process_1.execFile);
const mockIsWindows = vitest_1.vi.mocked(platformDetection_1.isWindows);
(0, vitest_1.describe)('getChildProcesses', () => {
    (0, vitest_1.beforeEach)(() => {
        vitest_1.vi.clearAllMocks();
        mockIsWindows.mockReturnValue(false);
    });
    (0, vitest_1.it)('returns empty array when pgrep finds no children', async () => {
        // First call: ps --ppid fails (macOS)
        mockExecFile.mockImplementationOnce((_cmd, _args, _opts, cb) => {
            cb(new Error('not supported'), '', '');
            return {};
        });
        // Second call: ps -o (fallback, also fails to trigger darwin path)
        mockExecFile.mockImplementationOnce((_cmd, _args, _opts, cb) => {
            cb(new Error('no match'), '', '');
            return {};
        });
        // Third call: pgrep -P (darwin fallback, no children)
        mockExecFile.mockImplementationOnce((_cmd, _args, _opts, cb) => {
            cb(new Error('no children'), '', '');
            return {};
        });
        const result = await (0, childProcessInfo_1.getChildProcesses)(12345);
        (0, vitest_1.expect)(result).toEqual([]);
    });
    (0, vitest_1.it)('parses pgrep + ps output on macOS (darwin fallback)', async () => {
        // First call: ps --ppid fails (macOS doesn't support --ppid)
        mockExecFile.mockImplementationOnce((_cmd, _args, _opts, cb) => {
            cb(new Error('not supported'), '', '');
            return {};
        });
        // Second call: ps -o (fallback check, triggers darwin path)
        mockExecFile.mockImplementationOnce((_cmd, _args, _opts, cb) => {
            cb(null, '', '');
            return {};
        });
        // Third call: pgrep -P returns child PIDs
        mockExecFile.mockImplementationOnce((_cmd, _args, _opts, cb) => {
            cb(null, '100\n200\n', '');
            return {};
        });
        // Fourth call: ps -o pid=,comm= for those PIDs
        mockExecFile.mockImplementationOnce((_cmd, _args, _opts, cb) => {
            cb(null, '  100 node\n  200 python\n', '');
            return {};
        });
        const result = await (0, childProcessInfo_1.getChildProcesses)(12345);
        (0, vitest_1.expect)(result).toEqual([
            { pid: 100, command: 'node' },
            { pid: 200, command: 'python' },
        ]);
    });
    (0, vitest_1.it)('filters out shell processes from results', async () => {
        // ps --ppid fails → darwin fallback
        mockExecFile.mockImplementationOnce((_cmd, _args, _opts, cb) => {
            cb(new Error('not supported'), '', '');
            return {};
        });
        mockExecFile.mockImplementationOnce((_cmd, _args, _opts, cb) => {
            cb(null, '', '');
            return {};
        });
        // pgrep returns PIDs
        mockExecFile.mockImplementationOnce((_cmd, _args, _opts, cb) => {
            cb(null, '100\n200\n300\n', '');
            return {};
        });
        // ps shows a mix of shell and non-shell processes
        mockExecFile.mockImplementationOnce((_cmd, _args, _opts, cb) => {
            cb(null, '  100 zsh\n  200 node\n  300 bash\n', '');
            return {};
        });
        const result = await (0, childProcessInfo_1.getChildProcesses)(12345);
        // zsh and bash should be filtered out
        (0, vitest_1.expect)(result).toEqual([{ pid: 200, command: 'node' }]);
    });
    (0, vitest_1.it)('parses Linux ps --ppid output directly', async () => {
        // ps --ppid succeeds on Linux
        mockExecFile.mockImplementationOnce((_cmd, _args, _opts, cb) => {
            cb(null, '  500 npm\n  600 webpack\n', '');
            return {};
        });
        const result = await (0, childProcessInfo_1.getChildProcesses)(12345);
        (0, vitest_1.expect)(result).toEqual([
            { pid: 500, command: 'npm' },
            { pid: 600, command: 'webpack' },
        ]);
    });
    (0, vitest_1.it)('handles Windows with wmic', async () => {
        mockIsWindows.mockReturnValue(true);
        mockExecFile.mockImplementationOnce((_cmd, _args, _opts, cb) => {
            cb(null, 'Node,CommandLine,ProcessId\nHOST,node server.js,999\n', '');
            return {};
        });
        const result = await (0, childProcessInfo_1.getChildProcesses)(12345);
        (0, vitest_1.expect)(result).toEqual([{ pid: 999, command: 'node server.js' }]);
    });
    (0, vitest_1.it)('returns empty array on error', async () => {
        mockIsWindows.mockReturnValue(true);
        mockExecFile.mockImplementationOnce((_cmd, _args, _opts, cb) => {
            cb(new Error('failed'), '', '');
            return {};
        });
        const result = await (0, childProcessInfo_1.getChildProcesses)(12345);
        (0, vitest_1.expect)(result).toEqual([]);
    });
});
(0, vitest_1.describe)('isPidAlive', () => {
    (0, vitest_1.beforeEach)(() => {
        vitest_1.vi.restoreAllMocks();
    });
    (0, vitest_1.it)('reports the current process as alive', () => {
        (0, vitest_1.expect)((0, childProcessInfo_1.isPidAlive)(process.pid)).toBe(true);
    });
    (0, vitest_1.it)('treats a missing process (ESRCH) as dead', () => {
        vitest_1.vi.spyOn(process, 'kill').mockImplementation(() => {
            const err = new Error('kill ESRCH');
            err.code = 'ESRCH';
            throw err;
        });
        (0, vitest_1.expect)((0, childProcessInfo_1.isPidAlive)(4242)).toBe(false);
    });
    (0, vitest_1.it)('treats a foreign-owned process (EPERM) as alive', () => {
        // EPERM means the PID exists but belongs to another user, so the entry
        // must not be reclaimed as stale.
        vitest_1.vi.spyOn(process, 'kill').mockImplementation(() => {
            const err = new Error('kill EPERM');
            err.code = 'EPERM';
            throw err;
        });
        (0, vitest_1.expect)((0, childProcessInfo_1.isPidAlive)(4242)).toBe(true);
    });
    (0, vitest_1.it)('treats absent or non-positive pids as dead without probing', () => {
        const killSpy = vitest_1.vi.spyOn(process, 'kill');
        (0, vitest_1.expect)((0, childProcessInfo_1.isPidAlive)(undefined)).toBe(false);
        (0, vitest_1.expect)((0, childProcessInfo_1.isPidAlive)(0)).toBe(false);
        (0, vitest_1.expect)((0, childProcessInfo_1.isPidAlive)(-1)).toBe(false);
        (0, vitest_1.expect)(killSpy).not.toHaveBeenCalled();
    });
});
