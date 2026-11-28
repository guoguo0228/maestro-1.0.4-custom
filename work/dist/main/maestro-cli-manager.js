"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MaestroCliManager = void 0;
exports.normalizeVersion = normalizeVersion;
exports.getBundledCliCandidates = getBundledCliCandidates;
exports.resolveBundledCliPathSync = resolveBundledCliPathSync;
const electron_1 = require("electron");
const fs_1 = __importDefault(require("fs"));
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const execFile_1 = require("./utils/execFile");
const atomic_json_store_1 = require("./utils/atomic-json-store");
const shell_escape_1 = require("./utils/shell-escape");
const platformDetection_1 = require("../shared/platformDetection");
const pathUtils_1 = require("../shared/pathUtils");
const cliDetection_1 = require("./utils/cliDetection");
const logger_1 = require("./utils/logger");
const CLI_BINARY_NAME = 'maestro-cli';
const BOOTSTRAP_FILE_NAME = `${CLI_BINARY_NAME}-bootstrap.js`;
const LOG_CONTEXT = 'MaestroCliManager';
/**
 * Marker in a shim this installer wrote for the Linux AppImage. Startup repair
 * rewrites such a shim when the recorded AppImage path changes, and leaves any
 * shim without the marker alone.
 */
const APPIMAGE_SHIM_MARKER = '# Maestro CLI shim for the Linux AppImage build.';
/**
 * Script the AppImage shim runs. It rebuilds argv so the CLI reads its own
 * script path at `argv[1]`, then requires the bundled CLI resolved from the
 * mount the current AppImage run created. A real script file (not `-e`) keeps
 * `--version` and `--help` out of Electron's own argument parser.
 */
const APPIMAGE_BOOTSTRAP_SOURCE = `// Maestro CLI bootstrap for the Linux AppImage build.\n` +
    `// The app mounts at a new /tmp/.mount_* path on every launch.\n` +
    `const path = require('path');\n` +
    `const cli = path.join(path.dirname(process.execPath), 'resources', 'maestro-cli.js');\n` +
    `process.argv = [process.execPath, cli, ...process.argv.slice(2)];\n` +
    `require(cli);\n`;
function normalizeVersion(raw) {
    const lines = splitOutputLines(raw);
    const exactVersionLine = lines.find((line) => /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(line));
    if (exactVersionLine)
        return exactVersionLine.replace(/^v/i, '');
    const firstLine = lines[0] || '';
    const semverMatch = firstLine.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
    return semverMatch?.[1] || firstLine.replace(/^v/i, '').trim();
}
function splitOutputLines(output) {
    return output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
}
/** The filesystem refused a write the app has no way to grant itself. */
const PERMISSION_ERROR_CODES = new Set(['EACCES', 'EPERM', 'EROFS']);
function isPermissionError(err) {
    const code = err?.code;
    return typeof code === 'string' && PERMISSION_ERROR_CODES.has(code);
}
/**
 * Candidate on-disk locations for the bundled maestro-cli.js, most-specific
 * first: packaged resources, the built dev output (`dist/cli`), and a path
 * relative to the compiled main bundle. Shared by the async resolver and the
 * sync one below so the two never drift.
 */
function getBundledCliCandidates() {
    const candidates = [];
    // `process.resourcesPath` and `app.getAppPath()` only exist in a real Electron
    // runtime; guard each so this never throws in a plain-Node context (tests) and
    // degrades to just the __dirname-relative candidate instead.
    if (typeof process.resourcesPath === 'string') {
        candidates.push(path_1.default.join(process.resourcesPath, 'maestro-cli.js'));
    }
    try {
        candidates.push(path_1.default.resolve(electron_1.app.getAppPath(), 'dist', 'cli', 'maestro-cli.js'));
    }
    catch {
        // app not ready or not in Electron - skip this candidate.
    }
    candidates.push(path_1.default.resolve(__dirname, '..', 'cli', 'maestro-cli.js'));
    return candidates;
}
/**
 * Synchronously resolve the first bundled maestro-cli.js that exists on disk,
 * or null if none do. Used at window-creation time to hand the renderer the
 * real CLI path (dev vs packaged) via preload, so `{{MAESTRO_CLI_PATH}}` in
 * agent prompts points at a file that actually exists.
 */
function resolveBundledCliPathSync() {
    for (const candidate of getBundledCliCandidates()) {
        try {
            fs_1.default.accessSync(candidate, fs_1.default.constants.R_OK);
            return candidate;
        }
        catch {
            continue;
        }
    }
    return null;
}
class MaestroCliManager {
    constructor() {
        this.posixPathMarker = '# Added by Maestro CLI installer';
    }
    escapeForWindowsCmd(value) {
        return value.replace(/"/g, '""');
    }
    escapeForPowerShellSingleQuoted(value) {
        return value.replace(/'/g, "''");
    }
    getInstallDir() {
        return path_1.default.join(os_1.default.homedir(), '.local', 'bin');
    }
    getInstallPath() {
        if ((0, platformDetection_1.isWindows)()) {
            return path_1.default.join(this.getInstallDir(), `${CLI_BINARY_NAME}.cmd`);
        }
        return path_1.default.join(this.getInstallDir(), CLI_BINARY_NAME);
    }
    /** The bootstrap sits beside the shim, so both move together. */
    getBootstrapPath(installPath) {
        return path_1.default.join(path_1.default.dirname(installPath), BOOTSTRAP_FILE_NAME);
    }
    /**
     * The AppImage file this process runs from, or null. `APPIMAGE` alone is not
     * enough: the AppImage runtime exports it, so every child process (a dev
     * run, a test run, a shell command) inherits it. Require `APPDIR` as well,
     * and require the running binary to sit inside that mount.
     */
    resolveAppImagePath() {
        const appImagePath = process.env.APPIMAGE;
        const appDir = process.env.APPDIR;
        if (!appImagePath || !appDir)
            return null;
        const execDir = path_1.default.resolve(path_1.default.dirname(process.execPath));
        return execDir === path_1.default.resolve(appDir) ? appImagePath : null;
    }
    async resolveBundledCliPath() {
        const candidates = getBundledCliCandidates();
        logger_1.logger.debug('Resolving bundled maestro-cli.js path', LOG_CONTEXT, { candidates });
        for (const candidate of candidates) {
            try {
                await fs_1.default.promises.access(candidate, fs_1.default.constants.R_OK);
                logger_1.logger.info('Resolved bundled maestro-cli.js', LOG_CONTEXT, { path: candidate });
                return candidate;
            }
            catch (err) {
                logger_1.logger.debug('Bundled CLI candidate not accessible', LOG_CONTEXT, {
                    candidate,
                    error: err instanceof Error ? err.message : String(err),
                });
                continue;
            }
        }
        logger_1.logger.warn('No bundled maestro-cli.js candidate was readable', LOG_CONTEXT, { candidates });
        return null;
    }
    isPathEntryPresent(pathValue, dir) {
        if (!pathValue)
            return false;
        const expected = (0, platformDetection_1.isWindows)() ? path_1.default.normalize(dir).toLowerCase() : path_1.default.normalize(dir);
        return pathValue.split(path_1.default.delimiter).some((entry) => {
            const normalized = (0, platformDetection_1.isWindows)()
                ? path_1.default.normalize(entry.trim()).toLowerCase()
                : path_1.default.normalize(entry.trim());
            return normalized === expected;
        });
    }
    async detectCliPath(useExpandedEnv) {
        const env = useExpandedEnv ? (0, cliDetection_1.getExpandedEnv)() : process.env;
        const whichCommand = (0, platformDetection_1.getWhichCommand)();
        const whichResult = await (0, execFile_1.execFileNoThrow)(whichCommand, [CLI_BINARY_NAME], undefined, env);
        if (whichResult.exitCode !== 0 || !whichResult.stdout.trim()) {
            logger_1.logger.debug('maestro-cli not found on PATH', LOG_CONTEXT, {
                useExpandedEnv,
                whichCommand,
                exitCode: whichResult.exitCode,
                stderr: whichResult.stderr,
            });
            return null;
        }
        const lines = splitOutputLines(whichResult.stdout);
        const resolved = lines[0] || null;
        logger_1.logger.debug('maestro-cli detected on PATH', LOG_CONTEXT, {
            useExpandedEnv,
            whichCommand,
            resolved,
        });
        return resolved;
    }
    async readCliVersion(commandPath) {
        const env = (0, cliDetection_1.getExpandedEnv)();
        const versionResult = await (0, execFile_1.execFileNoThrow)(commandPath, ['--version'], undefined, env);
        if (versionResult.exitCode !== 0 || !versionResult.stdout.trim()) {
            logger_1.logger.warn('Failed to read maestro-cli version', LOG_CONTEXT, {
                commandPath,
                exitCode: versionResult.exitCode,
                stdout: versionResult.stdout,
                stderr: versionResult.stderr,
            });
            return null;
        }
        const version = normalizeVersion(versionResult.stdout);
        logger_1.logger.debug('Read maestro-cli version', LOG_CONTEXT, { commandPath, version });
        return version;
    }
    /**
     * Shims are written via temp file + rename so the rename replaces whatever
     * sits at `installPath` itself. A plain `writeFile` follows a symlink, and a
     * hand-made `~/.local/bin/maestro-cli -> Maestro.app/.../maestro-cli.js` link
     * made it overwrite the app's own bundled CLI with this shim, which then
     * exec'd itself as JavaScript and broke every `maestro-cli` call.
     */
    async writeUnixShim(installPath, bundledCliPath) {
        const appImagePath = this.resolveAppImagePath();
        if (appImagePath) {
            await this.writeAppImageShim(installPath, appImagePath);
            return;
        }
        const safeCliPath = bundledCliPath.replace(/'/g, "'\\''");
        const safeRuntimePath = process.execPath.replace(/'/g, "'\\''");
        const script = `#!/usr/bin/env bash\n` +
            `ELECTRON_RUN_AS_NODE=1 '${safeRuntimePath}' '${safeCliPath}' "$@"\n`;
        logger_1.logger.info('Writing Unix maestro-cli shim', LOG_CONTEXT, {
            installPath,
            bundledCliPath,
            runtimePath: process.execPath,
        });
        await (0, atomic_json_store_1.atomicWriteFile)(installPath, script);
        await fs_1.default.promises.chmod(installPath, 0o755);
    }
    /**
     * AppImage builds run from a temporary mount (`/tmp/.mount_*`) whose name
     * changes on every launch, so a shim recording `process.execPath` breaks at
     * the next start. `$APPIMAGE` holds the stable AppImage file path. Write a
     * shim that re-enters that file in node mode, plus a bootstrap beside it
     * that resolves the bundled CLI from the mount that run creates. The shim
     * then survives a restart, an AppImage update that renames the file, and a
     * closed desktop app.
     */
    async writeAppImageShim(installPath, appImagePath) {
        const bootstrapPath = this.getBootstrapPath(installPath);
        const safeAppImage = (0, shell_escape_1.shellEscape)(appImagePath);
        const safeBootstrap = (0, shell_escape_1.shellEscape)(bootstrapPath);
        const script = `#!/usr/bin/env bash\n` +
            `${APPIMAGE_SHIM_MARKER}\n` +
            `# The app mounts at a new /tmp/.mount_* path on every launch. This shim\n` +
            `# re-enters the AppImage in node mode; the bootstrap resolves the bundled\n` +
            `# CLI from the mount that run creates. Install / Update CLI rewrites it.\n` +
            `set -euo pipefail\n` +
            `\n` +
            `appimage=${safeAppImage}\n` +
            `bootstrap=${safeBootstrap}\n` +
            `\n` +
            `if [ ! -x "$appimage" ]; then\n` +
            `  echo "maestro-cli: the Maestro AppImage is not at $appimage." >&2\n` +
            `  echo "Run Install / Update CLI in Maestro settings." >&2\n` +
            `  exit 127\n` +
            `fi\n` +
            `\n` +
            `if [ ! -f "$bootstrap" ]; then\n` +
            `  echo "maestro-cli: $bootstrap is missing." >&2\n` +
            `  echo "Run Install / Update CLI in Maestro settings." >&2\n` +
            `  exit 127\n` +
            `fi\n` +
            `\n` +
            `ELECTRON_RUN_AS_NODE=1 exec "$appimage" "$bootstrap" "$@"\n`;
        logger_1.logger.info('Writing AppImage maestro-cli shim', LOG_CONTEXT, {
            installPath,
            appImagePath,
            bootstrapPath,
        });
        await (0, atomic_json_store_1.atomicWriteFile)(bootstrapPath, APPIMAGE_BOOTSTRAP_SOURCE);
        await fs_1.default.promises.chmod(bootstrapPath, 0o644);
        await (0, atomic_json_store_1.atomicWriteFile)(installPath, script);
        await fs_1.default.promises.chmod(installPath, 0o755);
    }
    async writeWindowsShim(installPath, bundledCliPath) {
        const escapedCliPath = this.escapeForWindowsCmd(bundledCliPath);
        const escapedRuntimePath = this.escapeForWindowsCmd(process.execPath);
        const script = `@echo off\r\n` +
            `set "ELECTRON_RUN_AS_NODE=1"\r\n` +
            `"${escapedRuntimePath}" "${escapedCliPath}" %*\r\n`;
        logger_1.logger.info('Writing Windows maestro-cli shim', LOG_CONTEXT, {
            installPath,
            bundledCliPath,
            runtimePath: process.execPath,
        });
        await (0, atomic_json_store_1.atomicWriteFile)(installPath, script);
    }
    /**
     * True when the file at `installPath` is a shim this installer wrote: either
     * the current AppImage shim (marker present) or the older shim that recorded
     * a `.mount_*` path. Any other file belongs to the user and stays as is.
     */
    isInstallerShim(contents) {
        if (contents.includes(APPIMAGE_SHIM_MARKER))
            return true;
        // The pre-fix installer wrote exactly two lines, with both paths inside
        // the same AppImage mount. The `.mount_` segment rejects the same shape
        // written for a deb, rpm, or macOS install, and tolerates a non-/tmp
        // TMPDIR. A hand-written wrapper that only mentions these strings is
        // left alone too.
        return /^#!\/usr\/bin\/env bash\r?\nELECTRON_RUN_AS_NODE=1 '([^']*\/\.mount_[^'\/]*)\/maestro' '\1\/resources\/maestro-cli\.js' "\$@"\r?\n?$/.test(contents);
    }
    shimTargetsAppImage(contents, appImagePath) {
        return contents.includes(`appimage=${(0, shell_escape_1.shellEscape)(appImagePath)}`);
    }
    /**
     * Repair the shim when the recorded AppImage path no longer matches the app
     * that is running: an update renamed the file, or an older build recorded a
     * `.mount_*` path that is now gone. Startup runs this, so a failure is
     * logged and never thrown. Returns true when the shim was rewritten.
     */
    async healAppImageShim() {
        const appImagePath = this.resolveAppImagePath();
        if (!appImagePath || (0, platformDetection_1.isWindows)())
            return false;
        const installPath = this.getInstallPath();
        let contents;
        try {
            contents = await fs_1.default.promises.readFile(installPath, 'utf-8');
        }
        catch {
            return false;
        }
        if (!this.isInstallerShim(contents))
            return false;
        if (contents.includes(APPIMAGE_SHIM_MARKER) &&
            this.shimTargetsAppImage(contents, appImagePath)) {
            return false;
        }
        try {
            await fs_1.default.promises.mkdir(this.getInstallDir(), { recursive: true });
            await this.writeAppImageShim(installPath, appImagePath);
            logger_1.logger.info('Repaired AppImage maestro-cli shim', LOG_CONTEXT, {
                installPath,
                appImagePath,
            });
            return true;
        }
        catch (err) {
            logger_1.logger.warn('Could not repair AppImage maestro-cli shim', LOG_CONTEXT, {
                installPath,
                appImagePath,
                error: err instanceof Error ? err.message : String(err),
            });
            return false;
        }
    }
    async ensurePosixPathExport(installDir) {
        const home = os_1.default.homedir();
        const shellName = path_1.default.basename(process.env.SHELL || '').toLowerCase();
        const rcFiles = new Set();
        if (shellName === 'zsh')
            rcFiles.add('.zshrc');
        if (shellName === 'bash')
            rcFiles.add('.bashrc');
        if (rcFiles.size === 0) {
            rcFiles.add('.profile');
        }
        const normalizedInstallDir = path_1.default.resolve(installDir);
        const normalizedHome = path_1.default.resolve(home);
        const expectedEntry = normalizedInstallDir.startsWith(`${normalizedHome}${path_1.default.sep}`)
            ? `$HOME/${path_1.default.relative(normalizedHome, normalizedInstallDir).replace(/\\/g, '/')}`
            : normalizedInstallDir.replace(/\\/g, '/');
        const exportLine = `export PATH="${expectedEntry}:$PATH"`;
        let updated = false;
        const filesUpdated = [];
        let error;
        logger_1.logger.info('Ensuring POSIX PATH export for maestro-cli', LOG_CONTEXT, {
            installDir,
            shellName,
            rcFiles: Array.from(rcFiles),
            exportLine,
        });
        for (const rcFile of rcFiles) {
            const rcPath = path_1.default.join(home, rcFile);
            let contents = '';
            try {
                contents = await fs_1.default.promises.readFile(rcPath, 'utf-8');
            }
            catch (err) {
                logger_1.logger.debug('Shell rc file not readable; will create if write succeeds', LOG_CONTEXT, {
                    rcPath,
                    error: err instanceof Error ? err.message : String(err),
                });
                contents = '';
            }
            if (contents.includes(this.posixPathMarker) || contents.includes(exportLine)) {
                logger_1.logger.debug('Shell rc already contains PATH export; skipping', LOG_CONTEXT, { rcPath });
                continue;
            }
            const prefix = contents.length > 0 && !contents.endsWith('\n') ? '\n' : '';
            const snippet = `${prefix}${this.posixPathMarker}\n${exportLine}\n`;
            try {
                await fs_1.default.promises.appendFile(rcPath, snippet, 'utf-8');
                logger_1.logger.info('Appended maestro-cli PATH export to rc file', LOG_CONTEXT, { rcPath });
                updated = true;
                filesUpdated.push(rcPath);
            }
            catch (err) {
                logger_1.logger.error('Failed to append PATH export to rc file', LOG_CONTEXT, {
                    rcPath,
                    error: err instanceof Error ? err.message : String(err),
                });
                // The shim is already installed by now; only the PATH line failed.
                // A shell rc file the app may not write (owned by root, locked by a
                // dotfile manager, or blocked by macOS privacy controls) is the
                // user's to fix, so hand them the line instead of failing the whole
                // install with an exception (MAESTRO-177, MAESTRO-15Z).
                if (!isPermissionError(err))
                    throw err;
                error = `Could not add maestro-cli to PATH: ${rcPath} is not writable. Add this line to it yourself: ${exportLine}`;
            }
        }
        return { updated, files: filesUpdated, error };
    }
    async ensureWindowsUserPath(installDir) {
        const escapedInstallDir = this.escapeForPowerShellSingleQuoted(installDir);
        const script = [
            `$installDir = '${escapedInstallDir}'`,
            "$current = [Environment]::GetEnvironmentVariable('Path', 'User')",
            "if (-not $current) { $current = '' }",
            "$parts = @($current -split ';' | Where-Object { $_ -and $_.Trim() -ne '' })",
            'if ($parts -notcontains $installDir) {',
            "  $newPath = (($parts + $installDir) | Select-Object -Unique) -join ';'",
            "  [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')",
            '}',
        ].join('\n');
        // Use the executable name so execFileNoThrow does not route the command
        // through cmd.exe, which would reinterpret PowerShell's pipe characters.
        const result = await (0, execFile_1.execFileNoThrow)('powershell.exe', [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            script,
        ]);
        if (result.exitCode !== 0) {
            logger_1.logger.error('Failed to update Windows user PATH for maestro-cli', LOG_CONTEXT, {
                exitCode: result.exitCode,
                stdout: result.stdout,
                stderr: result.stderr,
            });
        }
        return result.exitCode === 0;
    }
    async pathExists(filePath) {
        try {
            await fs_1.default.promises.access(filePath, fs_1.default.constants.F_OK);
            return true;
        }
        catch {
            return false;
        }
    }
    async checkStatus() {
        const expectedVersion = normalizeVersion(electron_1.app.getVersion());
        const installDir = this.getInstallDir();
        const bundledCliPath = await this.resolveBundledCliPath();
        const inPathCommand = await this.detectCliPath(false);
        const expandedCommand = await this.detectCliPath(true);
        const installPath = this.getInstallPath();
        const installShimExists = await this.pathExists(installPath);
        const commandPath = expandedCommand || (installShimExists ? installPath : null);
        const inPath = Boolean(inPathCommand);
        const inShellPath = Boolean(expandedCommand);
        const installed = Boolean(commandPath);
        const installedVersion = commandPath ? await this.readCliVersion(commandPath) : null;
        const versionMatch = Boolean(installedVersion) && (0, pathUtils_1.compareVersions)(installedVersion || '', expectedVersion) === 0;
        const status = {
            expectedVersion,
            installed,
            inPath,
            inShellPath,
            commandPath,
            installedVersion,
            versionMatch,
            needsInstallOrUpdate: !installed || !versionMatch,
            installDir,
            bundledCliPath,
        };
        logger_1.logger.info('Checked maestro-cli status', LOG_CONTEXT, {
            expectedVersion,
            installedVersion,
            installed,
            inPath,
            inShellPath,
            versionMatch,
            commandPath,
            installShimExists,
            installDir,
            bundledCliPath,
        });
        return status;
    }
    async installOrUpdate() {
        const installDir = this.getInstallDir();
        const installPath = this.getInstallPath();
        logger_1.logger.info('Starting maestro-cli install/update', LOG_CONTEXT, {
            installDir,
            installPath,
            platform: process.platform,
            electronVersion: process.versions.electron,
            nodeVersion: process.versions.node,
            runtimePath: process.execPath,
            resourcesPath: process.resourcesPath,
            appPath: electron_1.app.getAppPath(),
        });
        const bundledCliPath = await this.resolveBundledCliPath();
        if (!bundledCliPath) {
            const candidates = getBundledCliCandidates();
            logger_1.logger.error('Unable to locate bundled maestro-cli.js in app resources', LOG_CONTEXT, {
                candidates,
            });
            throw new Error(`Unable to locate bundled maestro-cli.js in app resources. Tried: ${candidates.join(', ')}`);
        }
        try {
            await fs_1.default.promises.mkdir(installDir, { recursive: true });
            logger_1.logger.debug('Ensured install directory exists', LOG_CONTEXT, { installDir });
        }
        catch (err) {
            logger_1.logger.error('Failed to create install directory', LOG_CONTEXT, {
                installDir,
                error: err instanceof Error ? err.message : String(err),
            });
            throw err;
        }
        try {
            if ((0, platformDetection_1.isWindows)()) {
                await this.writeWindowsShim(installPath, bundledCliPath);
            }
            else {
                await this.writeUnixShim(installPath, bundledCliPath);
            }
            logger_1.logger.info('maestro-cli shim written', LOG_CONTEXT, { installPath });
        }
        catch (err) {
            logger_1.logger.error('Failed to write maestro-cli shim', LOG_CONTEXT, {
                installPath,
                bundledCliPath,
                error: err instanceof Error ? err.message : String(err),
            });
            throw err;
        }
        let pathUpdated = false;
        let shellFilesUpdated = [];
        let pathUpdateError;
        const alreadyInPath = this.isPathEntryPresent(process.env.PATH, installDir);
        logger_1.logger.debug('PATH membership check for install dir', LOG_CONTEXT, {
            installDir,
            alreadyInPath,
        });
        if (!alreadyInPath) {
            if ((0, platformDetection_1.isWindows)()) {
                pathUpdated = await this.ensureWindowsUserPath(installDir);
                if (!pathUpdated) {
                    pathUpdateError = 'Failed to update Windows user PATH for maestro-cli';
                }
            }
            else {
                const result = await this.ensurePosixPathExport(installDir);
                pathUpdated = result.updated;
                shellFilesUpdated = result.files;
                pathUpdateError = result.error;
            }
        }
        const status = await this.checkStatus();
        const shimVersion = await this.readCliVersion(installPath);
        const executionSucceeded = shimVersion !== null;
        const success = status.installed &&
            status.versionMatch &&
            executionSucceeded &&
            pathUpdateError === undefined;
        logger_1.logger.info('maestro-cli install/update finished', LOG_CONTEXT, {
            success,
            executionSucceeded,
            shimVersion,
            pathUpdated,
            shellFilesUpdated,
            pathUpdateError,
            installed: status.installed,
            versionMatch: status.versionMatch,
            commandPath: status.commandPath,
        });
        if (!success) {
            logger_1.logger.warn('maestro-cli install/update completed with issues', LOG_CONTEXT, {
                reasonInstalled: status.installed,
                reasonVersionMatch: status.versionMatch,
                reasonExecutionSucceeded: executionSucceeded,
                pathUpdateError,
            });
        }
        return {
            success,
            status,
            pathUpdated,
            pathUpdateError,
            restartRequired: pathUpdated,
            shellFilesUpdated,
        };
    }
}
exports.MaestroCliManager = MaestroCliManager;
