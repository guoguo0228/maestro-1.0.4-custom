"use strict";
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
exports.needsWindowsShell = needsWindowsShell;
exports.execFileNoThrow = execFileNoThrow;
exports.execFileBufferNoThrow = execFileBufferNoThrow;
exports.execFileStreaming = execFileStreaming;
exports.execFileSyncNoThrow = execFileSyncNoThrow;
const child_process_1 = require("child_process");
const util_1 = require("util");
const path = __importStar(require("path"));
const platformDetection_1 = require("../../shared/platformDetection");
// Cycle-safe: processTree only reaches back into this module from inside its
// own function bodies, so neither module's top level depends on the other.
const processTree_1 = require("./processTree");
const execFileAsync = (0, util_1.promisify)(child_process_1.execFile);
// Maximum buffer size for command output (100MB).
// Sized to comfortably hold large remote-fs reads (e.g., multi-MB session
// transcripts streamed back over SSH via `cat`) without truncating mid-file.
const EXEC_MAX_BUFFER = 100 * 1024 * 1024;
/**
 * Determine if a command needs shell execution on Windows
 * - Batch files (.cmd, .bat) always need shell
 * - Commands without extensions normally need PATHEXT resolution via shell,
 *   BUT we avoid shell for known commands that have .exe variants (git, node, etc.)
 *   to prevent percent-sign escaping issues in arguments
 * - Executables (.exe, .com) can run directly
 */
function needsWindowsShell(command) {
    const lowerCommand = command.toLowerCase();
    // Batch files always need shell
    if (lowerCommand.endsWith('.cmd') || lowerCommand.endsWith('.bat')) {
        return true;
    }
    // Known executables don't need shell
    if (lowerCommand.endsWith('.exe') || lowerCommand.endsWith('.com')) {
        return false;
    }
    // Commands without extension: skip shell for known commands that have .exe variants
    // This prevents issues like % being interpreted as environment variables on Windows
    // Extract basename to handle full paths like 'C:\Program Files\Git\bin\git'
    // Use regex to handle both Unix (/) and Windows (\) path separators
    const knownExeCommands = new Set([
        'git',
        'gh',
        'node',
        'npm',
        'npx',
        'yarn',
        'pnpm',
        'python',
        'python3',
        'pip',
        'pip3',
    ]);
    const commandBaseName = lowerCommand.split(/[\\/]/).pop() || lowerCommand;
    if (knownExeCommands.has(commandBaseName)) {
        return false;
    }
    // Other commands without extension still need shell for PATHEXT resolution
    const hasExtension = path.extname(command).length > 0;
    return !hasExtension;
}
/**
 * Keyed by `keyof ExecOptions` so adding a field to the interface without
 * listing it here is a compile error, not a silent misclassification.
 */
const EXEC_OPTIONS_FIELD_NAMES = {
    input: true,
    timeout: true,
    env: true,
};
const EXEC_OPTIONS_FIELDS = new Set(Object.keys(EXEC_OPTIONS_FIELD_NAMES));
/**
 * Distinguish the legacy `options: NodeJS.ProcessEnv` signature from the
 * structured `ExecOptions` form. Key presence alone is ambiguous - a real
 * environment variable can be named `input`, `timeout`, or `env` - and value
 * type alone isn't enough either: a real ExecOptions.input and a same-named
 * env var are both strings, and `{ timeout: undefined }` is valid
 * ExecOptions that no type check can distinguish from "key absent".
 *
 * What actually is unambiguous: every real caller's legacy env dict carries
 * other environment variables alongside anything that happens to collide
 * with a reserved name (PATH, HOME, ... - checked against every call site in
 * this codebase). So if literally every key present is one of the three
 * ExecOptions fields, it cannot be a real environment - a lone `{ input:
 * 'x' }` is ExecOptions, but `{ input: 'x', PATH: '/bin' }` is a legacy env
 * dict that happens to define a var called `input`. Combined with the
 * value-shape checks (which still catch the case where an ExecOptions value
 * is typed but sits alongside a field this function doesn't know about) that
 * closes the gap for both known collision shapes.
 */
function resolveExecOptions(options) {
    if (!options) {
        return { env: undefined, input: undefined, timeout: undefined };
    }
    const opts = options;
    const keys = Object.keys(opts);
    const allKeysAreExecOptionsFields = keys.length > 0 && keys.every((k) => EXEC_OPTIONS_FIELDS.has(k));
    const isExecOptions = allKeysAreExecOptionsFields ||
        ('timeout' in opts && typeof opts.timeout === 'number') ||
        ('env' in opts && opts.env !== null && typeof opts.env === 'object');
    if (isExecOptions) {
        return { env: opts.env, input: opts.input, timeout: opts.timeout };
    }
    // Legacy signature: the whole object is the env to use.
    return { env: options, input: undefined, timeout: undefined };
}
/**
 * Safely execute a command without shell injection vulnerabilities
 * Uses execFile instead of exec to prevent shell interpretation
 *
 * On Windows, batch files and commands without extensions are handled
 * by enabling shell mode, since execFile cannot directly execute them.
 *
 * @param command - The command to execute
 * @param args - Arguments to pass to the command
 * @param cwd - Working directory for the command
 * @param options - Additional options (input for stdin, env for environment)
 */
async function execFileNoThrow(command, args = [], cwd, options) {
    const { env, input, timeout } = resolveExecOptions(options);
    // If input is provided, use spawn instead of execFile to write to stdin
    if (input !== undefined) {
        return execFileWithInput(command, args, cwd, input, timeout, env);
    }
    try {
        // On Windows, some commands need shell execution
        // This is safe because we're executing a specific file path, not user input
        const useShell = (0, platformDetection_1.isWindows)() && needsWindowsShell(command);
        const { stdout, stderr } = await execFileAsync(command, args, {
            cwd,
            env,
            encoding: 'utf8',
            maxBuffer: EXEC_MAX_BUFFER,
            shell: useShell,
            timeout,
        });
        return {
            stdout,
            stderr,
            exitCode: 0,
        };
    }
    catch (error) {
        // execFile throws on non-zero exit codes
        // Use ?? instead of || to correctly handle exit code 0 (which is falsy but valid)
        // When execFile kills a process due to timeout, error.killed is true and
        // error.code is undefined (process didn't exit normally). We surface this
        // as 'ETIMEDOUT' so callers (e.g., remote-fs retry logic) can detect it.
        // Note: maxBuffer kills also set error.killed, but those have
        // error.code = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', so we exclude them.
        const isTimeout = timeout && error.killed && !error.code;
        return {
            stdout: error.stdout || '',
            stderr: isTimeout
                ? `${error.stderr || ''}\nETIMEDOUT: process timed out after ${timeout}ms`
                : error.stderr || error.message || '',
            exitCode: isTimeout ? 'ETIMEDOUT' : (error.code ?? 1),
        };
    }
}
/**
 * Binary-safe sibling of `execFileNoThrow`: captures stdout as a raw Buffer
 * instead of a utf8 string. Use this for reading binary blobs (e.g. `git show`
 * of an image at a ref) where decoding to a string would corrupt the data.
 *
 * Crucially this is async (promisified `execFile`), so it does NOT block the
 * Electron main-process event loop the way `spawnSync` does - a large blob or a
 * slow git object lookup no longer freezes the whole UI.
 */
async function execFileBufferNoThrow(command, args = [], cwd, maxBuffer = EXEC_MAX_BUFFER) {
    try {
        const useShell = (0, platformDetection_1.isWindows)() && needsWindowsShell(command);
        const { stdout, stderr } = await execFileAsync(command, args, {
            cwd,
            encoding: 'buffer',
            maxBuffer,
            shell: useShell,
        });
        return {
            // With `encoding: 'buffer'` Node returns Buffers at runtime even though
            // the promisified type signature still says string.
            stdout: stdout,
            stderr: stderr?.toString() ?? '',
            exitCode: 0,
        };
    }
    catch (error) {
        return {
            stdout: Buffer.isBuffer(error.stdout) ? error.stdout : Buffer.alloc(0),
            stderr: error.stderr?.toString() || error.message || '',
            exitCode: error.code ?? 1,
        };
    }
}
/**
 * Streaming sibling of `execFileNoThrow`: invokes `onChunk` as output arrives
 * instead of only handing back the buffered result at exit.
 *
 * Use this for long-running commands whose progress the user should watch live
 * (e.g. `git pull` / `git push` in the Git command modal). The full output is
 * still captured and returned so callers don't have to re-assemble chunks.
 */
function execFileStreaming(command, args, options) {
    const { cwd, env, onChunk } = options;
    const useShell = (0, platformDetection_1.isWindows)() && needsWindowsShell(command);
    const child = (0, child_process_1.spawn)(command, args, {
        cwd,
        env,
        shell: useShell,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let cancelled = false;
    const collect = (stream) => (data) => {
        const chunk = data.toString();
        if (stream === 'stdout') {
            stdout += chunk;
        }
        else {
            stderr += chunk;
        }
        onChunk(chunk, stream);
    };
    child.stdout?.on('data', collect('stdout'));
    child.stderr?.on('data', collect('stderr'));
    const result = new Promise((resolve) => {
        // Spawn failures emit both 'error' and 'close'. Prefer the errno from
        // 'error' (ENOENT, EACCES, ...) over close's platform-specific sentinel
        // (null / -2 / 1), which would otherwise win the Promise race. That is why
        // 'close' is registered LAST in this block - do not hoist it.
        let spawnErr;
        let settled = false;
        const settle = (payload) => {
            if (settled)
                return;
            settled = true;
            resolve(payload);
        };
        // A cancelled run resolves on `exit`, not `close`. `close` waits for every
        // copy of the stdio pipes to be released, and a grandchild that inherited
        // them (a pre-push hook, say) can hold them open past the kill. The tree
        // kill takes those grandchildren too, but this makes Cancel independent of
        // whether the OS finished tearing the pipes down.
        child.on('exit', () => {
            if (!cancelled)
                return;
            settle({ stdout, stderr, exitCode: 'SIGTERM' });
        });
        child.on('error', (err) => {
            spawnErr = err;
            settle({
                stdout,
                stderr: stderr || err.message,
                // Node stamps spawn failures with a string code (ENOENT, EACCES, ...).
                exitCode: spawnErr.code ?? 1,
            });
        });
        child.on('close', (code) => {
            settle({
                stdout,
                stderr: stderr || spawnErr?.message || '',
                exitCode: cancelled ? 'SIGTERM' : (spawnErr?.code ?? code ?? 1),
            });
        });
    });
    return {
        result,
        cancel: () => {
            cancelled = true;
            // SIGTERM to the direct child is not enough: `git push` runs its hooks
            // as children, so signalling git alone leaves a pre-push test suite
            // running and the transfer neither dead nor finished. Kill the tree.
            if (child.pid)
                (0, processTree_1.killProcessTreeNow)(child.pid, { label: `exec:${command}` });
            else
                child.kill();
        },
    };
}
/**
 * Execute a command with input written to stdin
 * Uses spawn to allow writing to the process stdin
 */
async function execFileWithInput(command, args, cwd, input, timeout, env) {
    return new Promise((resolve) => {
        const useShell = (0, platformDetection_1.isWindows)() && needsWindowsShell(command);
        const child = (0, child_process_1.spawn)(command, args, {
            cwd,
            env,
            shell: useShell,
            stdio: ['pipe', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        let killed = false;
        // spawn() doesn't support timeout natively, so implement it manually
        let timer;
        if (timeout && timeout > 0) {
            timer = setTimeout(() => {
                killed = true;
                child.kill();
            }, timeout);
        }
        child.stdout?.on('data', (data) => {
            stdout += data.toString();
        });
        child.stderr?.on('data', (data) => {
            stderr += data.toString();
        });
        child.on('close', (code) => {
            if (timer)
                clearTimeout(timer);
            resolve({
                stdout,
                stderr: killed ? `${stderr}\nETIMEDOUT: process timed out after ${timeout}ms` : stderr,
                exitCode: killed ? 'ETIMEDOUT' : (code ?? 1),
            });
        });
        child.on('error', (err) => {
            if (timer)
                clearTimeout(timer);
            resolve({
                stdout: '',
                stderr: err.message,
                exitCode: 1,
            });
        });
        // Write input to stdin and close it
        if (child.stdin) {
            child.stdin.write(input);
            child.stdin.end();
        }
    });
}
/**
 * Synchronous, never-throwing variant. Returns '' on any failure.
 *
 * Blocking the main thread is normally the wrong call, so this exists for one
 * narrow case: reading state that becomes UNAVAILABLE if you wait. Killing a
 * process tree is the motivating example - once the parent dies its children
 * are re-parented to launchd/init, so a ppid snapshot taken asynchronously
 * (even a few ms later) can no longer find them. The read has to complete
 * before the kill, and it is only ever triggered by an explicit user action.
 */
function execFileSyncNoThrow(command, args = [], timeout = 2000) {
    try {
        return (0, child_process_1.execFileSync)(command, args, { timeout, encoding: 'utf-8' }).toString();
    }
    catch {
        return '';
    }
}
