"use strict";
/**
 * WakaTime heartbeat manager.
 * Detects wakatime-cli on the user's PATH and sends heartbeats
 * when AI agent activity (query-complete events) occurs.
 *
 * Heartbeats are debounced per session (max 1 per 2 minutes) to match
 * WakaTime's own deduplication window.
 *
 * If the CLI is not found, it is automatically downloaded and installed
 * from GitHub releases to ~/.wakatime/.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.WakaTimeManager = exports.WRITE_TOOL_NAMES = void 0;
exports.detectLanguageFromPath = detectLanguageFromPath;
exports.extractFilePathFromToolExecution = extractFilePathFromToolExecution;
const execFile_1 = require("./utils/execFile");
const logger_1 = require("./utils/logger");
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const fs_1 = __importDefault(require("fs"));
const https_1 = __importDefault(require("https"));
const platformDetection_1 = require("../shared/platformDetection");
const sentry_1 = require("./utils/sentry");
const LOG_CONTEXT = '[WakaTime]';
const HEARTBEAT_DEBOUNCE_MS = 120000; // 2 minutes - WakaTime deduplicates within this window
const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000; // Check for CLI updates once per day
/** Map file extensions (without dot, lowercase) to WakaTime language names */
const EXTENSION_LANGUAGE_MAP = new Map([
    ['ts', 'TypeScript'],
    ['tsx', 'TypeScript'],
    ['js', 'JavaScript'],
    ['jsx', 'JavaScript'],
    ['mjs', 'JavaScript'],
    ['cjs', 'JavaScript'],
    ['py', 'Python'],
    ['rb', 'Ruby'],
    ['rs', 'Rust'],
    ['go', 'Go'],
    ['java', 'Java'],
    ['kt', 'Kotlin'],
    ['swift', 'Swift'],
    ['c', 'C'],
    ['cpp', 'C++'],
    ['h', 'C'],
    ['hpp', 'C++'],
    ['cs', 'C#'],
    ['php', 'PHP'],
    ['ex', 'Elixir'],
    ['exs', 'Elixir'],
    ['dart', 'Dart'],
    ['json', 'JSON'],
    ['yaml', 'YAML'],
    ['yml', 'YAML'],
    ['toml', 'TOML'],
    ['md', 'Markdown'],
    ['html', 'HTML'],
    ['css', 'CSS'],
    ['scss', 'SCSS'],
    ['less', 'LESS'],
    ['sql', 'SQL'],
    ['sh', 'Shell Script'],
    ['bash', 'Shell Script'],
    ['zsh', 'Shell Script'],
    ['vue', 'Vue.js'],
    ['svelte', 'Svelte'],
    ['lua', 'Lua'],
    ['zig', 'Zig'],
    ['r', 'R'],
    ['scala', 'Scala'],
    ['clj', 'Clojure'],
    ['erl', 'Erlang'],
    ['hs', 'Haskell'],
    ['ml', 'OCaml'],
    ['nim', 'Nim'],
    ['cr', 'Crystal'],
    ['tf', 'HCL'],
    ['proto', 'Protocol Buffer'],
]);
/**
 * Detect the WakaTime language name from a file path's extension.
 * Returns undefined if the extension is not recognized.
 */
function detectLanguageFromPath(filePath) {
    const ext = path_1.default.extname(filePath).replace(/^\./, '').toLowerCase();
    if (!ext)
        return undefined;
    return EXTENSION_LANGUAGE_MAP.get(ext);
}
/** Tool names that represent file write operations across supported agents */
exports.WRITE_TOOL_NAMES = new Set([
    'Write',
    'Edit',
    'write_to_file',
    'str_replace_based_edit_tool',
    'create_file',
    'write',
    'patch',
    'NotebookEdit',
]);
/**
 * Extract a file path from a tool-execution event if the tool is a write operation.
 * Returns null if the tool is not a write operation or no file path is found.
 */
function extractFilePathFromToolExecution(toolExecution) {
    if (!exports.WRITE_TOOL_NAMES.has(toolExecution.toolName))
        return null;
    const input = toolExecution.state?.input;
    if (!input || typeof input !== 'object')
        return null;
    const filePath = input.file_path ?? input.path;
    if (typeof filePath === 'string' && filePath.length > 0)
        return filePath;
    return null;
}
/** Map Node.js platform to WakaTime release naming */
function getWakaTimePlatform() {
    switch (process.platform) {
        case 'darwin':
            return 'darwin';
        case 'win32':
            return 'windows';
        case 'linux':
            return 'linux';
        default:
            return null;
    }
}
/** Map Node.js arch to WakaTime release naming */
function getWakaTimeArch() {
    switch (process.arch) {
        case 'arm64':
            return 'arm64';
        case 'x64':
            return 'amd64';
        case 'ia32':
            return '386';
        default:
            return null;
    }
}
/** Download a URL to a file, following redirects (GitHub → S3) */
function downloadFile(url, destPath, maxRedirects = 5) {
    return new Promise((resolve, reject) => {
        if (maxRedirects <= 0) {
            reject(new Error('Too many redirects'));
            return;
        }
        https_1.default
            .get(url, (response) => {
            // Follow redirects (GitHub releases redirect to S3)
            if (response.statusCode &&
                response.statusCode >= 300 &&
                response.statusCode < 400 &&
                response.headers.location) {
                response.resume(); // consume response to free up memory
                downloadFile(response.headers.location, destPath, maxRedirects - 1).then(resolve, reject);
                return;
            }
            if (response.statusCode !== 200) {
                response.resume();
                reject(new Error(`Download failed with status ${response.statusCode}`));
                return;
            }
            const fileStream = fs_1.default.createWriteStream(destPath);
            response.pipe(fileStream);
            fileStream.on('finish', () => {
                fileStream.close();
                resolve();
            });
            fileStream.on('error', (err) => {
                fs_1.default.unlink(destPath, () => { }); // clean up partial file
                reject(err);
            });
        })
            .on('error', reject);
    });
}
/** Fetch JSON from a URL, following redirects */
function fetchJson(url, maxRedirects = 5) {
    return new Promise((resolve, reject) => {
        if (maxRedirects <= 0) {
            reject(new Error('Too many redirects'));
            return;
        }
        const parsedUrl = new URL(url);
        const options = {
            hostname: parsedUrl.hostname,
            path: parsedUrl.pathname + parsedUrl.search,
            headers: { 'User-Agent': 'maestro-wakatime' },
        };
        https_1.default
            .get(options, (response) => {
            if (response.statusCode &&
                response.statusCode >= 300 &&
                response.statusCode < 400 &&
                response.headers.location) {
                response.resume();
                fetchJson(response.headers.location, maxRedirects - 1).then(resolve, reject);
                return;
            }
            if (response.statusCode !== 200) {
                response.resume();
                reject(new Error(`HTTP ${response.statusCode}`));
                return;
            }
            let data = '';
            response.on('data', (chunk) => {
                data += chunk.toString();
            });
            response.on('end', () => {
                try {
                    resolve(JSON.parse(data));
                }
                catch (err) {
                    void (0, sentry_1.captureException)(err);
                    reject(err);
                }
            });
        })
            .on('error', reject);
    });
}
/** How long a successfully-detected branch is cached before re-checking (5 min). */
const BRANCH_CACHE_TTL_MS = 5 * 60 * 1000;
class WakaTimeManager {
    constructor(settingsStore, appVersion) {
        this.lastHeartbeatPerSession = new Map();
        this.branchCache = new Map();
        this.languageCache = new Map();
        this.cliPath = null;
        this.cliDetected = false;
        this.detecting = null;
        this.installing = null;
        this.lastUpdateCheck = 0;
        this.settingsStore = settingsStore;
        this.appVersion = appVersion;
    }
    /**
     * Build the `--plugin` string WakaTime uses for editor attribution.
     *
     * The origin rides in the editor name so a WakaTime `slice_by=editor` query
     * separates desktop chat from Cue runs from CLI/playbook runs. Without it
     * every surface collapses into one "Maestro" bucket and there is no way to
     * tell which one is actually driving the time.
     */
    pluginString(origin = 'desktop') {
        const editor = origin === 'desktop' ? 'maestro' : `maestro-${origin}`;
        return `${editor}/${this.appVersion} maestro-wakatime/${this.appVersion}`;
    }
    /** Get the expected local install path for the WakaTime CLI binary */
    getLocalBinaryPath() {
        const plat = getWakaTimePlatform();
        const arch = getWakaTimeArch();
        if (!plat || !arch)
            return null;
        const binaryName = `wakatime-cli-${plat}-${arch}${(0, platformDetection_1.isWindows)() ? '.exe' : ''}`;
        return path_1.default.join(os_1.default.homedir(), '.wakatime', binaryName);
    }
    /** Detect wakatime-cli on PATH or in ~/.wakatime/ */
    async detectCli() {
        if (this.cliDetected)
            return this.cliPath !== null;
        // Concurrent callers share the in-flight probe. Answering them from
        // `cliPath` before the probe settles reported "not installed" for a CLI
        // that was about to be found, and kicked off a redundant download.
        if (!this.detecting) {
            this.detecting = this.probeCli().finally(() => {
                this.cliDetected = true;
                this.detecting = null;
            });
        }
        return this.detecting;
    }
    async probeCli() {
        // Try common binary names on PATH
        for (const cmd of ['wakatime-cli', 'wakatime']) {
            const result = await (0, execFile_1.execFileNoThrow)(cmd, ['--version']);
            if (result.exitCode === 0) {
                this.cliPath = cmd;
                logger_1.logger.info(`Found WakaTime CLI: ${cmd} (${result.stdout.trim()})`, LOG_CONTEXT);
                return true;
            }
        }
        // Check the auto-installed binary in ~/.wakatime/
        const localPath = this.getLocalBinaryPath();
        if (localPath && fs_1.default.existsSync(localPath)) {
            const result = await (0, execFile_1.execFileNoThrow)(localPath, ['--version']);
            if (result.exitCode === 0) {
                this.cliPath = localPath;
                logger_1.logger.info(`Found WakaTime CLI: ${localPath} (${result.stdout.trim()})`, LOG_CONTEXT);
                return true;
            }
        }
        logger_1.logger.debug('WakaTime CLI not found on PATH or in ~/.wakatime/', LOG_CONTEXT);
        return false;
    }
    /**
     * Ensure the WakaTime CLI is installed.
     * If already available (on PATH or in ~/.wakatime/), returns true immediately.
     * Otherwise, downloads and installs it from GitHub releases.
     * Guards against concurrent installation attempts.
     */
    async ensureCliInstalled() {
        // If already detected, return early
        if (await this.detectCli()) {
            // Fire-and-forget background update check (at most once per day)
            const now = Date.now();
            if (now - this.lastUpdateCheck >= UPDATE_CHECK_INTERVAL_MS) {
                this.lastUpdateCheck = now;
                this.checkForUpdate().catch((err) => logger_1.logger.debug(`Update check failed: ${err}`, LOG_CONTEXT));
            }
            return true;
        }
        // Guard against concurrent installs
        if (this.installing)
            return this.installing;
        this.installing = this.doInstall();
        try {
            return await this.installing;
        }
        finally {
            this.installing = null;
        }
    }
    async doInstall() {
        const plat = getWakaTimePlatform();
        const arch = getWakaTimeArch();
        if (!plat || !arch) {
            logger_1.logger.warn(`Unsupported platform/arch for WakaTime CLI auto-install: ${process.platform}/${process.arch}`, LOG_CONTEXT);
            return false;
        }
        const binaryName = `wakatime-cli-${plat}-${arch}${(0, platformDetection_1.isWindows)() ? '.exe' : ''}`;
        const zipName = `wakatime-cli-${plat}-${arch}.zip`;
        const downloadUrl = `https://github.com/wakatime/wakatime-cli/releases/latest/download/${zipName}`;
        const installDir = path_1.default.join(os_1.default.homedir(), '.wakatime');
        const zipPath = path_1.default.join(os_1.default.tmpdir(), zipName);
        try {
            logger_1.logger.info(`Downloading WakaTime CLI from ${downloadUrl}`, LOG_CONTEXT);
            // Ensure install directory exists
            fs_1.default.mkdirSync(installDir, { recursive: true });
            // Download the zip
            await downloadFile(downloadUrl, zipPath);
            logger_1.logger.info('WakaTime CLI download complete, extracting...', LOG_CONTEXT);
            // Extract
            if ((0, platformDetection_1.isWindows)()) {
                // Use PowerShell to extract on Windows
                const extractResult = await (0, execFile_1.execFileNoThrow)('powershell', [
                    '-Command',
                    `Expand-Archive -Force -Path '${zipPath}' -DestinationPath '${installDir}'`,
                ]);
                if (extractResult.exitCode !== 0) {
                    logger_1.logger.warn(`Failed to extract WakaTime CLI: ${extractResult.stderr}`, LOG_CONTEXT);
                    return false;
                }
            }
            else {
                // Use unzip on macOS/Linux
                const extractResult = await (0, execFile_1.execFileNoThrow)('unzip', ['-o', zipPath, '-d', installDir]);
                if (extractResult.exitCode !== 0) {
                    logger_1.logger.warn(`Failed to extract WakaTime CLI: ${extractResult.stderr}`, LOG_CONTEXT);
                    return false;
                }
            }
            // Make executable on macOS/Linux
            const binaryPath = path_1.default.join(installDir, binaryName);
            if (!(0, platformDetection_1.isWindows)()) {
                fs_1.default.chmodSync(binaryPath, 0o755);
            }
            // Update state
            this.cliPath = binaryPath;
            this.cliDetected = false; // Reset so next detectCli() re-checks
            logger_1.logger.info(`WakaTime CLI installed successfully at ${binaryPath}`, LOG_CONTEXT);
            return true;
        }
        catch (err) {
            logger_1.logger.warn(`Failed to auto-install WakaTime CLI: ${err instanceof Error ? err.message : String(err)}`, LOG_CONTEXT);
            return false;
        }
        finally {
            // Clean up zip file
            try {
                fs_1.default.unlinkSync(zipPath);
            }
            catch {
                /* ignore */
            }
        }
    }
    /**
     * Check if the installed CLI is outdated and update if needed.
     * Fetches the latest release tag from GitHub and compares it to the
     * currently installed version. If they differ, re-downloads the CLI.
     */
    async checkForUpdate() {
        try {
            // Get the latest release tag from GitHub
            const release = (await fetchJson('https://api.github.com/repos/wakatime/wakatime-cli/releases/latest'));
            const latestTag = release?.tag_name;
            if (!latestTag) {
                logger_1.logger.debug('Could not determine latest WakaTime CLI version from GitHub', LOG_CONTEXT);
                return;
            }
            // Get the currently installed version
            if (!this.cliPath)
                return;
            const result = await (0, execFile_1.execFileNoThrow)(this.cliPath, ['--version']);
            if (result.exitCode !== 0)
                return;
            const currentVersion = result.stdout.trim();
            // Compare - latestTag is like "v1.73.1", currentVersion is like "wakatime-cli 1.73.1" or "v1.73.1"
            // Normalize both to just the numeric version
            const normalize = (v) => v.replace(/^(wakatime-cli\s+|v)/i, '').trim();
            const latest = normalize(latestTag);
            const current = normalize(currentVersion);
            if (latest === current) {
                logger_1.logger.debug(`WakaTime CLI is up to date (${current})`, LOG_CONTEXT);
                return;
            }
            logger_1.logger.info(`WakaTime CLI update available: ${current} → ${latest}`, LOG_CONTEXT);
            // Reset detection state and re-install
            this.cliDetected = false;
            this.cliPath = null;
            await this.doInstall();
        }
        catch (err) {
            logger_1.logger.debug(`WakaTime CLI update check failed: ${err instanceof Error ? err.message : String(err)}`, LOG_CONTEXT);
        }
    }
    /**
     * Read the WakaTime API key from ~/.wakatime.cfg (INI format).
     * Falls back to empty string if the file doesn't exist or can't be parsed.
     */
    readApiKeyFromConfig() {
        try {
            const cfgPath = path_1.default.join(os_1.default.homedir(), '.wakatime.cfg');
            if (!fs_1.default.existsSync(cfgPath))
                return '';
            const content = fs_1.default.readFileSync(cfgPath, 'utf-8');
            const match = content.match(/^api_key\s*=\s*(.+)$/m);
            return match ? match[1].trim() : '';
        }
        catch {
            return '';
        }
    }
    /**
     * Detect the primary programming language for a project directory by checking
     * for well-known config/manifest files. Result is cached per session.
     */
    detectLanguage(sessionId, cwd) {
        const cached = this.languageCache.get(sessionId);
        if (cached !== undefined)
            return cached || null;
        // Ordered by specificity - first match wins
        const markers = [
            ['tsconfig.json', 'TypeScript'],
            ['package.json', 'JavaScript'],
            ['Cargo.toml', 'Rust'],
            ['go.mod', 'Go'],
            ['pyproject.toml', 'Python'],
            ['setup.py', 'Python'],
            ['requirements.txt', 'Python'],
            ['Gemfile', 'Ruby'],
            ['pom.xml', 'Java'],
            ['build.gradle', 'Java'],
            ['build.gradle.kts', 'Kotlin'],
            ['*.csproj', 'C#'],
            ['Package.swift', 'Swift'],
            ['CMakeLists.txt', 'C++'],
            ['Makefile', 'C'],
            ['composer.json', 'PHP'],
            ['mix.exs', 'Elixir'],
            ['pubspec.yaml', 'Dart'],
            ['deno.json', 'TypeScript'],
        ];
        for (const [file, language] of markers) {
            if (file.startsWith('*')) {
                // Glob-style: check if any file matches the extension
                try {
                    const ext = file.slice(1); // e.g., '.csproj'
                    const entries = fs_1.default.readdirSync(cwd);
                    if (entries.some((e) => e.endsWith(ext))) {
                        this.languageCache.set(sessionId, language);
                        return language;
                    }
                }
                catch {
                    /* ignore */
                }
            }
            else {
                if (fs_1.default.existsSync(path_1.default.join(cwd, file))) {
                    this.languageCache.set(sessionId, language);
                    return language;
                }
            }
        }
        this.languageCache.set(sessionId, '');
        return null;
    }
    /**
     * Detect the current git branch for a project directory.
     * Successful results are cached per session with a TTL so branch switches
     * are picked up. Failures are never cached - the next heartbeat retries.
     */
    async detectBranch(sessionId, cwd) {
        const cached = this.branchCache.get(sessionId);
        if (cached && cached.branch && Date.now() - cached.timestamp < BRANCH_CACHE_TTL_MS) {
            return cached.branch;
        }
        const result = await (0, execFile_1.execFileNoThrow)('git', ['rev-parse', '--abbrev-ref', 'HEAD'], cwd);
        const branch = result.exitCode === 0 ? result.stdout.trim() : '';
        if (branch) {
            this.branchCache.set(sessionId, { branch, timestamp: Date.now() });
        }
        else {
            // Don't cache failures - retry on next heartbeat
            this.branchCache.delete(sessionId);
        }
        return branch || null;
    }
    /** Send a heartbeat for a session's activity */
    async sendHeartbeat(sessionId, projectName, projectCwd, sourceOrContext) {
        const ctx = typeof sourceOrContext === 'string' ? { source: sourceOrContext } : (sourceOrContext ?? {});
        const source = ctx.source;
        // Check if enabled
        const enabled = this.settingsStore.get('wakatimeEnabled', false);
        if (!enabled)
            return;
        let apiKey = this.settingsStore.get('wakatimeApiKey', '');
        if (!apiKey) {
            apiKey = this.readApiKeyFromConfig();
        }
        if (!apiKey)
            return;
        // Debounce per session
        const now = Date.now();
        const lastBeat = this.lastHeartbeatPerSession.get(sessionId) || 0;
        if (now - lastBeat < HEARTBEAT_DEBOUNCE_MS)
            return;
        // Ensure CLI is available (auto-installs if needed)
        if (!(await this.ensureCliInstalled())) {
            logger_1.logger.warn('WakaTime CLI not available - skipping heartbeat', LOG_CONTEXT);
            return;
        }
        this.lastHeartbeatPerSession.set(sessionId, now);
        const args = [
            '--key',
            apiKey,
            '--entity',
            'Maestro',
            '--entity-type',
            'app',
            '--project',
            projectName,
            '--plugin',
            this.pluginString(ctx.origin),
            '--category',
            source === 'auto' ? 'ai coding' : 'building',
        ];
        // Probe the project directory only when it is on THIS machine. For an
        // SSH session `projectCwd` names a directory on the remote host, and
        // reading a same-named local directory would report the wrong branch
        // and language rather than none at all.
        if (projectCwd && !ctx.isRemote) {
            const language = this.detectLanguage(sessionId, projectCwd);
            if (language) {
                args.push('--language', language);
            }
            const branch = await this.detectBranch(sessionId, projectCwd);
            if (branch) {
                args.push('--alternate-branch', branch);
            }
        }
        const result = await (0, execFile_1.execFileNoThrow)(this.cliPath, args);
        if (result.exitCode === 0) {
            logger_1.logger.debug(`Heartbeat sent for session ${sessionId} (${projectName})`, LOG_CONTEXT);
        }
        else {
            logger_1.logger.warn(`Heartbeat failed for ${sessionId}: ${result.stderr}`, LOG_CONTEXT);
        }
    }
    /**
     * Send file-level heartbeats for files modified during a query.
     * The first file is sent as the primary heartbeat via CLI args;
     * remaining files are batched via --extra-heartbeats on stdin.
     */
    async sendFileHeartbeats(files, projectName, projectCwd, sourceOrContext) {
        if (files.length === 0)
            return;
        const ctx = typeof sourceOrContext === 'string' ? { source: sourceOrContext } : (sourceOrContext ?? {});
        const source = ctx.source;
        const enabled = this.settingsStore.get('wakatimeEnabled', false);
        if (!enabled)
            return;
        const detailedTracking = this.settingsStore.get('wakatimeDetailedTracking', false);
        if (!detailedTracking)
            return;
        let apiKey = this.settingsStore.get('wakatimeApiKey', '');
        if (!apiKey) {
            apiKey = this.readApiKeyFromConfig();
        }
        if (!apiKey)
            return;
        if (!(await this.ensureCliInstalled())) {
            logger_1.logger.warn('WakaTime CLI not available - skipping file heartbeats', LOG_CONTEXT);
            return;
        }
        // Same local-probe rule as sendHeartbeat: a remote cwd must not be read
        // off this machine's disk.
        const branch = projectCwd && !ctx.isRemote
            ? await this.detectBranch(`file:${projectCwd}`, projectCwd)
            : null;
        const primary = files[0];
        const args = [
            '--key',
            apiKey,
            '--entity',
            primary.filePath,
            '--entity-type',
            'file',
            '--write',
            '--project',
            projectName,
            '--plugin',
            this.pluginString(ctx.origin),
            '--category',
            source === 'auto' ? 'ai coding' : 'building',
            '--time',
            String(primary.timestamp / 1000),
        ];
        const primaryLanguage = detectLanguageFromPath(primary.filePath);
        if (primaryLanguage) {
            args.push('--language', primaryLanguage);
        }
        if (branch) {
            args.push('--alternate-branch', branch);
        }
        const extraFiles = files.slice(1);
        if (extraFiles.length > 0) {
            args.push('--extra-heartbeats');
        }
        const extraArray = extraFiles.map((f) => {
            const obj = {
                entity: f.filePath,
                type: 'file',
                is_write: true,
                time: f.timestamp / 1000,
                category: source === 'auto' ? 'ai coding' : 'building',
                project: projectName,
            };
            const lang = detectLanguageFromPath(f.filePath);
            if (lang)
                obj.language = lang;
            if (branch)
                obj.branch = branch;
            return obj;
        });
        const result = await (0, execFile_1.execFileNoThrow)(this.cliPath, args, projectCwd, extraFiles.length > 0 ? { input: JSON.stringify(extraArray) } : undefined);
        if (result.exitCode === 0) {
            logger_1.logger.info('Sent file heartbeats', LOG_CONTEXT, { count: files.length });
        }
        else {
            logger_1.logger.warn(`File heartbeats failed: ${result.stderr}`, LOG_CONTEXT, { count: files.length });
        }
    }
    /** Get the resolved CLI path (null if not yet detected/installed) */
    getCliPath() {
        return this.cliPath;
    }
    /** Clean up stale session entries */
    removeSession(sessionId) {
        this.lastHeartbeatPerSession.delete(sessionId);
        this.branchCache.delete(sessionId);
        this.languageCache.delete(sessionId);
    }
}
exports.WakaTimeManager = WakaTimeManager;
