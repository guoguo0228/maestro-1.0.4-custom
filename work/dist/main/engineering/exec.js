'use strict';

/**
 * Minimal async process runner used by the SolidWorks setup backend.
 *
 * Design rules:
 *  - never blocks the Electron main process (no spawnSync/execSync);
 *  - never rejects for a normal non-zero exit (callers get { ok, code });
 *  - .cmd/.bat on Windows is routed through cmd.exe, everything else is a
 *    direct spawn (no shell, so paths with spaces stay a single argv item).
 */

const { spawn } = require('node:child_process');

const MAX_STREAM_BYTES = 2 * 1024 * 1024;

function needsCmdShell(command) {
  return process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
}

/**
 * Quote one argument for a `cmd.exe /c` command line. cmd.exe splits unquoted
 * paths at the first space, so .cmd shims (e.g. %APPDATA%\npm\codex.cmd) break
 * when the profile path contains a space. We build one fully quoted command
 * string and pass it with windowsVerbatimArguments: true.
 */
function quoteForCmd(value) {
  const text = String(value);
  if (text === '') return '""';
  if (!/[\s"&|<>^()]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

function buildCmdCommandLine(command, args) {
  return [quoteForCmd(command), ...args.map(quoteForCmd)].join(' ');
}

function isWindows() {
  return process.platform === 'win32';
}

function run(command, args = [], options = {}) {
  const {
    timeoutMs = 120000,
    env,
    cwd,
    onStdout,
    onStderr,
    spawnImpl = spawn,
  } = options;

  return new Promise((resolve) => {
    let child;
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ stdout, stderr, timedOut, ...result });
    };

    let timer = null;
    try {
      const useCmd = needsCmdShell(command);
      let finalCommand = command;
      let finalArgs = args;
      let verbatim = false;
      if (useCmd) {
        finalCommand = process.env.ComSpec || 'cmd.exe';
        // Outer quotes are required by `cmd /s /c`: ""C:\path with space\x.cmd" arg".
        finalArgs = ['/d', '/s', '/c', `"${buildCmdCommandLine(command, args)}"`];
        verbatim = true;
      }
      child = spawnImpl(finalCommand, finalArgs, {
        cwd,
        env: env ? { ...process.env, ...env } : process.env,
        windowsHide: true,
        windowsVerbatimArguments: verbatim || undefined,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      finish({ ok: false, code: null, error, timedOut: false });
      return;
    }

    const append = (stream, chunk) => {
      if (stream.length >= MAX_STREAM_BYTES) return stream;
      const next = stream + chunk.toString('utf8');
      return next.length > MAX_STREAM_BYTES ? next.slice(0, MAX_STREAM_BYTES) : next;
    };

    child.stdout?.on('data', (chunk) => {
      stdout = append(stdout, chunk);
      onStdout?.(chunk.toString('utf8'));
    });
    child.stderr?.on('data', (chunk) => {
      stderr = append(stderr, chunk);
      onStderr?.(chunk.toString('utf8'));
    });

    child.once('error', (error) => {
      finish({ ok: false, code: null, error, timedOut: false });
    });
    child.once('close', (code) => {
      finish({ ok: !timedOut && code === 0, code, timedOut });
    });

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill();
        } catch {
          /* already gone */
        }
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
    }
  });
}

/** `where` on Windows / `which` elsewhere, asynchronously. */
async function findOnPath(binary, options = {}) {
  const command = isWindows() ? 'where.exe' : 'which';
  const result = await run(command, [binary], { timeoutMs: 5000, ...options });
  if (!result.ok) return null;
  const first = result.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  return first || null;
}

module.exports = {
  MAX_STREAM_BYTES,
  isWindows,
  needsCmdShell,
  quoteForCmd,
  buildCmdCommandLine,
  run,
  findOnPath,
};
