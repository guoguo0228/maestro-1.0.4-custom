"use strict";
/**
 * Structured logging utility for the main process
 * Logs are stored in memory and can be retrieved via IPC
 *
 * On Windows, logs are also written to a file for easier debugging:
 * %APPDATA%/Maestro/logs/maestro-debug.log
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
exports.logger = void 0;
const events_1 = require("events");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
const logger_types_1 = require("../../shared/logger-types");
const platformDetection_1 = require("../../shared/platformDetection");
const serializeError_1 = require("../../shared/serializeError");
/**
 * Get the platform-specific logs directory path.
 * On Windows: %APPDATA%/Maestro/logs
 * On macOS: ~/Library/Application Support/Maestro/logs
 * On Linux: ~/.config/Maestro/logs (or XDG_CONFIG_HOME)
 */
function getLogsDir() {
    let appDataDir;
    if ((0, platformDetection_1.isWindows)()) {
        appDataDir = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    }
    else if ((0, platformDetection_1.isMacOS)()) {
        appDataDir = path.join(os.homedir(), 'Library', 'Application Support');
    }
    else {
        appDataDir = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    }
    return path.join(appDataDir, 'Maestro', 'logs');
}
/**
 * Get today's local date as a YYYY-MM-DD string.
 */
function getTodayDateString() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}
/**
 * Get the path to the debug log file with today's date.
 * Returns a dated filename: maestro-debug-YYYY-MM-DD.log using local date.
 */
function getLogFilePath() {
    return path.join(getLogsDir(), `maestro-debug-${getTodayDateString()}.log`);
}
class Logger extends events_1.EventEmitter {
    constructor() {
        super();
        this.logs = [];
        this.maxLogs = logger_types_1.DEFAULT_MAX_LOGS;
        this.minLevel = 'info'; // Default log level
        this.fileLogEnabled = false;
        this.logFileStream = null;
        this.currentLogDate = '';
        this.consoleToStderr = false;
        this.levelPriority = logger_types_1.LOG_LEVEL_PRIORITY;
        this.logFilePath = getLogFilePath();
        this.currentLogDate = getTodayDateString();
        // Enable file logging in the Windows desktop main process by default.
        // CLI bundles also import this module, but process.type is undefined when
        // Electron runs as Node; initializing the desktop logger there pollutes
        // command output such as `maestro-cli --version`.
        if ((0, platformDetection_1.isWindows)() && process.type === 'browser') {
            this.enableFileLogging();
        }
    }
    createLogFileStream(filePath) {
        const fd = fs.openSync(filePath, 'a');
        let stream;
        try {
            stream = fs.createWriteStream(filePath, { fd, autoClose: true });
        }
        catch (error) {
            fs.closeSync(fd);
            throw error;
        }
        stream.on('error', (error) => {
            if (this.logFileStream === stream) {
                const fileLogEnabled = this.fileLogEnabled;
                const logFilePath = this.logFilePath;
                void Promise.resolve().then(() => __importStar(require('./sentry'))).then(({ captureException }) => captureException(error, {
                    fileLogEnabled,
                    logFilePath,
                }))
                    .catch(() => { });
                this.logFileStream = null;
                this.fileLogEnabled = false;
                console.error('[Logger] File log stream error:', error);
            }
        });
        return stream;
    }
    /**
     * Enable logging to a file. Useful for debugging on Windows where
     * console output may not be easily accessible.
     */
    enableFileLogging() {
        if (this.fileLogEnabled)
            return;
        try {
            // Ensure the logs directory exists
            const logsDir = getLogsDir();
            if (!fs.existsSync(logsDir)) {
                fs.mkdirSync(logsDir, { recursive: true });
            }
            // Set current date and log file path to today's values
            this.currentLogDate = getTodayDateString();
            this.logFilePath = getLogFilePath();
            // Migrate legacy maestro-debug.log if it exists
            try {
                const legacyPath = path.join(logsDir, 'maestro-debug.log');
                if (fs.existsSync(legacyPath)) {
                    const stat = fs.statSync(legacyPath);
                    const mtime = stat.mtime;
                    const year = mtime.getFullYear();
                    const month = String(mtime.getMonth() + 1).padStart(2, '0');
                    const day = String(mtime.getDate()).padStart(2, '0');
                    const mtimeDate = `${year}-${month}-${day}`;
                    const targetPath = path.join(logsDir, `maestro-debug-${mtimeDate}.log`);
                    if (!fs.existsSync(targetPath)) {
                        fs.renameSync(legacyPath, targetPath);
                        console.error(`[Logger] Migrated legacy log file to maestro-debug-${mtimeDate}.log`);
                    }
                    else {
                        // Target dated file already exists; remove the legacy file to prevent orphans
                        fs.unlinkSync(legacyPath);
                        console.error(`[Logger] Removed legacy log file (dated file already exists)`);
                    }
                }
            }
            catch (migrationError) {
                console.error('[Logger] Failed to migrate legacy log file:', migrationError);
            }
            // Open log file in append mode
            this.logFileStream = this.createLogFileStream(this.logFilePath);
            this.fileLogEnabled = true;
            // Write a startup marker
            const startupMsg = `\n${'='.repeat(80)}\n[${new Date().toISOString()}] Maestro started - File logging enabled\nPlatform: ${process.platform}, Node: ${process.version}\nLog file: ${this.logFilePath}\n${'='.repeat(80)}\n`;
            this.logFileStream.write(startupMsg);
            // Clean up old log files
            this.cleanOldLogs();
            console.error(`[Logger] File logging enabled: ${this.logFilePath}`);
        }
        catch (error) {
            console.error(`[Logger] Failed to enable file logging:`, error);
        }
    }
    /**
     * Disable file logging
     */
    disableFileLogging() {
        if (!this.fileLogEnabled)
            return;
        if (this.logFileStream) {
            this.logFileStream.end();
            this.logFileStream = null;
        }
        this.fileLogEnabled = false;
    }
    /**
     * Check if the date has changed and rotate to a new log file if needed.
     * Closes the old stream, opens a new one for today's date, and triggers cleanup.
     */
    rotateIfNeeded() {
        try {
            const todayDate = getTodayDateString();
            if (todayDate === this.currentLogDate)
                return;
            // Close old stream if it exists
            if (this.logFileStream) {
                this.logFileStream.end();
                this.logFileStream = null;
            }
            // Stage today's log file, but don't advance state until the new stream exists
            const nextLogFilePath = getLogFilePath();
            // Ensure the logs directory exists
            const logsDir = getLogsDir();
            if (!fs.existsSync(logsDir)) {
                fs.mkdirSync(logsDir, { recursive: true });
            }
            // Open new log file in append mode
            this.logFileStream = this.createLogFileStream(nextLogFilePath);
            this.logFilePath = nextLogFilePath;
            this.currentLogDate = todayDate;
            // Write rotation marker
            const startupMsg = `\n${'='.repeat(80)}\n[${new Date().toISOString()}] Maestro log rotated - new log file\nPlatform: ${process.platform}, Node: ${process.version}\nLog file: ${this.logFilePath}\n${'='.repeat(80)}\n`;
            this.logFileStream.write(startupMsg);
            // Clean up old log files
            this.cleanOldLogs();
        }
        catch (error) {
            console.error('[Logger] Failed to rotate log file:', error);
            // Disable file logging so callers know logs are no longer being written to disk
            this.fileLogEnabled = false;
            this.logFileStream = null;
        }
    }
    /**
     * Remove log files older than 7 days.
     * Uses console.log for cleanup messages to avoid circular issues during startup.
     */
    cleanOldLogs() {
        try {
            const logsDir = getLogsDir();
            const files = fs.readdirSync(logsDir);
            const logFilePattern = /^maestro-debug-(\d{4}-\d{2}-\d{2})\.log$/;
            const now = new Date();
            // Use UTC calendar-day arithmetic to avoid DST edge cases
            const todayDay = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
            for (const file of files) {
                const match = file.match(logFilePattern);
                if (!match)
                    continue;
                const [yearStr, monthStr, dayStr] = match[1].split('-');
                const fileDay = Date.UTC(parseInt(yearStr, 10), parseInt(monthStr, 10) - 1, parseInt(dayStr, 10)) /
                    86400000;
                const ageInDays = todayDay - fileDay;
                if (ageInDays > 7) {
                    try {
                        fs.unlinkSync(path.join(logsDir, file));
                        console.error(`[Logger] Cleaned up old log file: ${file}`);
                    }
                    catch (deleteError) {
                        console.error(`[Logger] Failed to delete old log file ${file}:`, deleteError);
                    }
                }
            }
        }
        catch (error) {
            console.error('[Logger] Failed to clean old log files:', error);
        }
    }
    /**
     * Get the path to the log file
     */
    getLogFilePath() {
        return this.logFilePath;
    }
    /**
     * Check if file logging is enabled
     */
    isFileLoggingEnabled() {
        return this.fileLogEnabled;
    }
    setLogLevel(level) {
        this.minLevel = level;
    }
    getLogLevel() {
        return this.minLevel;
    }
    setMaxLogBuffer(max) {
        this.maxLogs = max;
        // Trim logs if current size exceeds new max
        if (this.logs.length > this.maxLogs) {
            this.logs = this.logs.slice(-this.maxLogs);
        }
    }
    getMaxLogBuffer() {
        return this.maxLogs;
    }
    /**
     * Send every console echo to stderr, whatever its level.
     *
     * For processes whose stdout is a data channel rather than a diagnostics
     * stream: `maestro-cli` reuses main-process modules (the WakaTime manager,
     * agent spawning) and prints JSON on stdout, so an `info` line echoed there
     * by `console.info` corrupts output that scripts parse.
     */
    routeConsoleToStderr() {
        this.consoleToStderr = true;
    }
    shouldLog(level) {
        return this.levelPriority[level] >= this.levelPriority[this.minLevel];
    }
    addLog(entry) {
        // A raw Error stringifies to `{}`; keep its message and stack.
        if (entry.data !== undefined)
            entry.data = (0, serializeError_1.toLoggableData)(entry.data);
        this.logs.push(entry);
        // Keep only the last maxLogs entries
        if (this.logs.length > this.maxLogs) {
            this.logs = this.logs.slice(-this.maxLogs);
        }
        // Emit event for real-time log streaming
        this.emit('newLog', entry);
        // Format the log message
        const timestamp = new Date(entry.timestamp).toISOString();
        const prefix = `[${timestamp}] [${entry.level.toUpperCase()}]${entry.context ? ` [${entry.context}]` : ''}`;
        const message = `${prefix} ${entry.message}`;
        // Check if we need to rotate to a new day's log file
        if (this.fileLogEnabled) {
            this.rotateIfNeeded();
        }
        // Write to file if enabled (on Windows by default)
        if (this.fileLogEnabled && this.logFileStream) {
            try {
                const dataStr = entry.data ? ` ${JSON.stringify(entry.data)}` : '';
                this.logFileStream.write(`${message}${dataStr}\n`);
            }
            catch {
                // Silently ignore file write errors to avoid infinite loops
            }
        }
        // Also output to console for development
        // Wrapped in try-catch to handle EPIPE errors when stdout/stderr is disconnected
        // (e.g., when a parent process consuming output dies unexpectedly)
        // Fixes MAESTRO-5C
        try {
            if (this.consoleToStderr) {
                console.error(message, entry.data || '');
                return;
            }
            switch (entry.level) {
                case 'error':
                    console.error(message, entry.data || '');
                    break;
                case 'warn':
                    console.warn(message, entry.data || '');
                    break;
                case 'info':
                    console.info(message, entry.data || '');
                    break;
                case 'debug':
                    console.log(message, entry.data || '');
                    break;
                case 'toast':
                    // Toast notifications logged with info styling (purple in LogViewer)
                    console.info(message, entry.data || '');
                    break;
                case 'autorun':
                    // Auto Run logs for workflow tracking (orange in LogViewer)
                    console.info(message, entry.data || '');
                    break;
                case 'cue':
                    // Cue event-driven automation logs (teal in LogViewer)
                    console.info(message, entry.data || '');
                    break;
            }
        }
        catch {
            // Silently ignore EPIPE errors - console is disconnected
            // Other errors are also ignored to prevent infinite loops
        }
    }
    debug(message, context, data) {
        if (!this.shouldLog('debug'))
            return;
        this.addLog({
            timestamp: Date.now(),
            level: 'debug',
            message,
            context,
            data,
        });
    }
    info(message, context, data) {
        if (!this.shouldLog('info'))
            return;
        this.addLog({
            timestamp: Date.now(),
            level: 'info',
            message,
            context,
            data,
        });
    }
    warn(message, context, data) {
        if (!this.shouldLog('warn'))
            return;
        this.addLog({
            timestamp: Date.now(),
            level: 'warn',
            message,
            context,
            data,
        });
    }
    error(message, context, data) {
        if (!this.shouldLog('error'))
            return;
        this.addLog({
            timestamp: Date.now(),
            level: 'error',
            message,
            context,
            data,
        });
    }
    toast(message, context, data) {
        // Toast notifications are always logged (they're user-facing notifications)
        this.addLog({
            timestamp: Date.now(),
            level: 'toast',
            message,
            context,
            data,
        });
    }
    autorun(message, context, data) {
        // Auto Run logs are always logged (workflow tracking cannot be turned off)
        this.addLog({
            timestamp: Date.now(),
            level: 'autorun',
            message,
            context,
            data,
        });
    }
    cue(message, context, data) {
        // Cue logs are always logged (event-driven automation tracking)
        this.addLog({
            timestamp: Date.now(),
            level: 'cue',
            message,
            context,
            data,
        });
    }
    getLogs(filter) {
        let filtered = [...this.logs];
        if (filter?.level) {
            const minPriority = this.levelPriority[filter.level];
            filtered = filtered.filter((log) => this.levelPriority[log.level] >= minPriority);
        }
        if (filter?.context) {
            filtered = filtered.filter((log) => log.context === filter.context);
        }
        if (filter?.limit) {
            filtered = filtered.slice(-filter.limit);
        }
        return filtered;
    }
    clearLogs() {
        this.logs = [];
    }
}
// Export singleton instance
exports.logger = new Logger();
