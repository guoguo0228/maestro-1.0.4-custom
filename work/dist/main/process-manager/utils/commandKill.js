"use strict";
// src/main/process-manager/utils/commandKill.ts
Object.defineProperty(exports, "__esModule", { value: true });
exports.killPty = exports.killProcessTreeNow = void 0;
exports.sweepStragglers = sweepStragglers;
const execFile_1 = require("../../utils/execFile");
const processTree_1 = require("../../utils/processTree");
/**
 * Kill a command's whole process tree RIGHT NOW, with SIGKILL.
 *
 * Re-exported from `utils/processTree` so the process-manager callers keep one
 * import site. That module is the canonical implementation and is shared with
 * `execFileStreaming`, whose Cancel needs exactly the same guarantee.
 */
var processTree_2 = require("../../utils/processTree");
Object.defineProperty(exports, "killProcessTreeNow", { enumerable: true, get: function () { return processTree_2.killProcessTreeNow; } });
/**
 * Kill a PTY, dropping the POSIX signal on Windows.
 *
 * Re-exported from `shared/ptyKill` so the process-manager callers keep one
 * import site, exactly as `killProcessTreeNow` is above. The implementation
 * lives in `shared/` because the standalone `maestro-p` CLI drives its own PTY
 * and must follow the same rule (Sentry MAESTRO-XZ).
 */
var ptyKill_1 = require("../../../shared/ptyKill");
Object.defineProperty(exports, "killPty", { enumerable: true, get: function () { return ptyKill_1.killPty; } });
/**
 * Best-effort async sweep for anything that outlived the synchronous kill.
 *
 * Deliberately fire-and-forget: the tree is already dead by the time this runs,
 * so it exists only to catch a process that was mid-fork during the kill. Never
 * awaited, and never gates the UI.
 */
function sweepStragglers(pid) {
    void (0, execFile_1.execFileNoThrow)('ps', ['-eo', 'pid=,ppid=']).then(({ stdout }) => {
        if (!stdout)
            return;
        for (const line of stdout.split('\n')) {
            const [childRaw, parentRaw] = line.trim().split(/\s+/);
            if (Number(parentRaw) === pid && Number(childRaw)) {
                (0, processTree_1.killQuiet)(Number(childRaw), 'SIGKILL');
            }
        }
    });
}
