"use strict";
/**
 * Stats Database Core Class
 *
 * Manages the SQLite database lifecycle: initialization, integrity checks,
 * corruption recovery, VACUUM scheduling, and connection management.
 *
 * CRUD operations are delegated to focused modules (query-events, auto-run,
 * session-lifecycle, aggregations, ...).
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.StatsDB = void 0;
exports.describeRecovery = describeRecovery;
const better_sqlite3_1 = __importDefault(require("better-sqlite3"));
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
const electron_1 = require("electron");
const logger_1 = require("../utils/logger");
const utils_1 = require("./utils");
const schema_1 = require("./schema");
const migrations_1 = require("./migrations");
const query_events_1 = require("./query-events");
const query_events_buffer_1 = require("./query-events-buffer");
const auto_run_1 = require("./auto-run");
const session_lifecycle_1 = require("./session-lifecycle");
const resilience_1 = require("./resilience");
const wizard_runs_1 = require("./wizard-runs");
const aggregations_1 = require("./aggregations");
const delegation_1 = require("./delegation");
const image_annotations_1 = require("./image-annotations");
const shortcut_usage_1 = require("./shortcut-usage");
const token_speed_1 = require("./token-speed");
const multi_window_usage_1 = require("./multi-window-usage");
const sentry_1 = require("../utils/sentry");
/**
 * Errno codes that mean a WAL/SHM sidecar could not be removed for an
 * environmental reason rather than a Maestro defect: the file is still held
 * open by another process (EBUSY - the usual Windows result when a second
 * instance or a worktree build has the database open), we lack permission to
 * unlink it (EPERM/EACCES/EROFS), or it vanished between the existsSync check
 * and the unlink (ENOENT). Removal is best-effort, so none of these deserve a
 * Sentry report (MAESTRO-TX).
 */
const EXPECTED_SIDECAR_ERROR_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EROFS', 'ENOENT']);
function isExpectedSidecarError(error) {
    const code = error?.code;
    return typeof code === 'string' && EXPECTED_SIDECAR_ERROR_CODES.has(code);
}
/**
 * The one-shot notice for a damaged database that `initialize()` replaced.
 * Exported for tests.
 */
function describeRecovery(recovery, opened) {
    const kept = recovery.corruptedPath
        ? ` The damaged file was kept at ${recovery.corruptedPath}.`
        : '';
    let userMessage;
    if (!opened) {
        userMessage =
            'The usage statistics database was damaged and could not be recreated, so usage is not being recorded this session.' +
                kept;
    }
    else if (recovery.restoredFromBackup) {
        const backupDay = recovery.backupPath?.match(/(\d{4}-\d{2}-\d{2})$/)?.[1];
        userMessage =
            `The usage statistics database was damaged and has been restored from ${backupDay ? `the backup of ${backupDay}` : 'a backup'}. Usage recorded after that backup is no longer shown.` +
                kept;
    }
    else {
        userMessage =
            'The usage statistics database was damaged and no usable backup was found, so a new one was started. Earlier Usage Dashboard history is no longer shown.' +
                kept;
    }
    return {
        success: opened,
        wasReset: true,
        backupPath: recovery.corruptedPath,
        error: recovery.error,
        userMessage,
    };
}
/**
 * StatsDB manages the SQLite database for usage statistics.
 */
class StatsDB {
    constructor() {
        this.db = null;
        this.initialized = false;
        /** Set when `initialize()` had to replace a damaged database; see getInitializationResult. */
        this.initializationResult = null;
        this.dbPath = path.join(electron_1.app.getPath('userData'), 'stats.db');
    }
    // ============================================================================
    // Database Accessor
    // ============================================================================
    /**
     * Get the underlying database handle, throwing if not initialized.
     * Replaces the repeated `if (!this.db) throw` guard clauses.
     */
    get database() {
        if (!this.db)
            throw new Error('Database not initialized');
        return this.db;
    }
    // ============================================================================
    // Lifecycle
    // ============================================================================
    /**
     * Initialize the database - create file, tables, and indexes.
     *
     * If the database is corrupted, this method will:
     * 1. Backup the corrupted database file
     * 2. Delete the corrupted file and any associated WAL/SHM files
     * 3. Create a fresh database
     */
    initialize() {
        if (this.initialized) {
            return;
        }
        try {
            const dir = path.dirname(this.dbPath);
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
            const dbExists = fs.existsSync(this.dbPath);
            if (dbExists) {
                const db = this.openWithCorruptionHandling();
                if (!db) {
                    throw new Error('Failed to open or recover database');
                }
                this.db = db;
            }
            else {
                this.db = new better_sqlite3_1.default(this.dbPath);
            }
            // Enable WAL mode for better concurrent access
            this.db.pragma('journal_mode = WAL');
            // Create the _meta table for internal key-value storage
            this.db.prepare(schema_1.CREATE_META_TABLE_SQL).run();
            // Run migrations
            (0, migrations_1.runMigrations)(this.db);
            this.initialized = true;
            logger_1.logger.info(`Stats database initialized at ${this.dbPath}`, utils_1.LOG_CONTEXT);
            // Create daily backup (keeps last 7 days)
            this.createDailyBackupIfNeeded();
            // Schedule VACUUM to run weekly instead of on every startup
            this.vacuumIfNeededWeekly();
        }
        catch (error) {
            logger_1.logger.error(`Failed to initialize stats database: ${error}`, utils_1.LOG_CONTEXT);
            throw error;
        }
    }
    /**
     * Close the database connection.
     *
     * Flushes the query-event write buffer first. Buffered events are persisted
     * by a `before-quit` listener of their own, but listener order across modules
     * is not guaranteed and the quit handler re-emits `before-quit`, so that flush
     * could land *after* this close - writing against a dead connection, throwing,
     * and losing the batch (MAESTRO-ZC). Flushing here means the last events of a
     * session are written while the handle is unambiguously open, and the later
     * listener finds an empty buffer and no-ops.
     *
     * Only the lifecycle close does this. The corruption-recovery paths close
     * `this.db` directly, on purpose: flushing into a database we already believe
     * is corrupt would just turn one fault into two.
     */
    close() {
        if (this.db) {
            (0, query_events_buffer_1.flushQueryEventsSync)();
            this.db.close();
            this.db = null;
            this.initialized = false;
            // Clear all statement caches
            (0, query_events_1.clearQueryEventCache)();
            (0, auto_run_1.clearAutoRunCache)();
            (0, session_lifecycle_1.clearSessionLifecycleCache)();
            (0, resilience_1.clearResilienceCache)();
            (0, wizard_runs_1.clearWizardRunsCache)();
            (0, image_annotations_1.clearImageAnnotationCache)();
            (0, shortcut_usage_1.clearShortcutUsageCache)();
            (0, token_speed_1.clearTokenSpeedCache)();
            (0, multi_window_usage_1.clearMultiWindowUsageCache)();
            (0, aggregations_1.clearAggregationCache)();
            logger_1.logger.info('Stats database closed', utils_1.LOG_CONTEXT);
        }
    }
    /**
     * Check if database is initialized and ready
     */
    isReady() {
        return this.initialized && this.db !== null;
    }
    /**
     * Get the database file path
     */
    getDbPath() {
        return this.dbPath;
    }
    /**
     * Get the database file size in bytes.
     */
    getDatabaseSize() {
        try {
            const stats = fs.statSync(this.dbPath);
            return stats.size;
        }
        catch {
            return 0;
        }
    }
    // ============================================================================
    // VACUUM
    // ============================================================================
    /**
     * Run VACUUM on the database to reclaim unused space and optimize structure.
     */
    vacuum() {
        if (!this.db) {
            return { success: false, bytesFreed: 0, error: 'Database not initialized' };
        }
        try {
            const sizeBefore = this.getDatabaseSize();
            logger_1.logger.info(`Starting VACUUM (current size: ${(sizeBefore / 1024 / 1024).toFixed(2)} MB)`, utils_1.LOG_CONTEXT);
            this.db.prepare('VACUUM').run();
            const sizeAfter = this.getDatabaseSize();
            const bytesFreed = sizeBefore - sizeAfter;
            logger_1.logger.info(`VACUUM completed: ${(sizeBefore / 1024 / 1024).toFixed(2)} MB -> ${(sizeAfter / 1024 / 1024).toFixed(2)} MB (freed ${(bytesFreed / 1024 / 1024).toFixed(2)} MB)`, utils_1.LOG_CONTEXT);
            return { success: true, bytesFreed };
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger_1.logger.error(`VACUUM failed: ${errorMessage}`, utils_1.LOG_CONTEXT);
            return { success: false, bytesFreed: 0, error: errorMessage };
        }
    }
    /**
     * Conditionally vacuum the database if it exceeds a size threshold.
     *
     * @param thresholdBytes - Size threshold in bytes (default: 100MB)
     */
    vacuumIfNeeded(thresholdBytes = 100 * 1024 * 1024) {
        const databaseSize = this.getDatabaseSize();
        if (databaseSize < thresholdBytes) {
            logger_1.logger.debug(`Database size (${(databaseSize / 1024 / 1024).toFixed(2)} MB) below vacuum threshold (${(thresholdBytes / 1024 / 1024).toFixed(2)} MB), skipping VACUUM`, utils_1.LOG_CONTEXT);
            return { vacuumed: false, databaseSize };
        }
        logger_1.logger.info(`Database size (${(databaseSize / 1024 / 1024).toFixed(2)} MB) exceeds vacuum threshold (${(thresholdBytes / 1024 / 1024).toFixed(2)} MB), running VACUUM`, utils_1.LOG_CONTEXT);
        const result = this.vacuum();
        return { vacuumed: true, databaseSize, result };
    }
    /**
     * Run VACUUM only if it hasn't been run in the last 7 days.
     *
     * Stores the last vacuum timestamp in the database's _meta table
     * instead of an external file.
     *
     * @param intervalMs - Minimum time between vacuums (default: 7 days)
     */
    vacuumIfNeededWeekly(intervalMs = 7 * 24 * 60 * 60 * 1000) {
        try {
            // Read last vacuum timestamp from _meta table
            const row = this.database
                .prepare("SELECT value FROM _meta WHERE key = 'last_vacuum_at'")
                .get();
            const lastVacuum = row ? parseInt(row.value, 10) || 0 : 0;
            const now = Date.now();
            const timeSinceLastVacuum = now - lastVacuum;
            if (timeSinceLastVacuum < intervalMs) {
                const daysRemaining = ((intervalMs - timeSinceLastVacuum) / (24 * 60 * 60 * 1000)).toFixed(1);
                logger_1.logger.debug(`Skipping VACUUM (last run ${((now - lastVacuum) / (24 * 60 * 60 * 1000)).toFixed(1)} days ago, next in ${daysRemaining} days)`, utils_1.LOG_CONTEXT);
                return;
            }
            // Run VACUUM if database is large enough
            const result = this.vacuumIfNeeded();
            if (result.vacuumed) {
                // Update timestamp in _meta table
                this.database
                    .prepare("INSERT OR REPLACE INTO _meta (key, value) VALUES ('last_vacuum_at', ?)")
                    .run(String(now));
                logger_1.logger.info('Updated VACUUM timestamp in _meta table', utils_1.LOG_CONTEXT);
            }
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            // Non-fatal - log and continue
            logger_1.logger.warn(`Failed to check/update VACUUM schedule: ${error}`, utils_1.LOG_CONTEXT);
        }
    }
    // ============================================================================
    // Integrity & Corruption Handling
    // ============================================================================
    /**
     * Check the integrity of the database using SQLite's PRAGMA integrity_check.
     */
    checkIntegrity() {
        if (!this.db) {
            return { ok: false, errors: ['Database not initialized'] };
        }
        try {
            const result = this.db.pragma('integrity_check');
            if (result.length === 1 && result[0].integrity_check === 'ok') {
                return { ok: true, errors: [] };
            }
            const errors = result.map((row) => row.integrity_check);
            return { ok: false, errors };
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            return { ok: false, errors: [errorMessage] };
        }
    }
    /**
     * Checkpoint WAL to flush pending writes into the main database file,
     * then copy the database file to the destination path.
     *
     * Plain fs.copyFileSync on a WAL-mode database can produce an incomplete
     * copy because committed data may still reside in the -wal file.
     * PRAGMA wal_checkpoint(TRUNCATE) forces all WAL content into the main
     * file and resets the WAL, making the .db file self-contained.
     */
    safeBackupCopy(destPath) {
        if (this.db) {
            this.db.pragma('wal_checkpoint(TRUNCATE)');
        }
        fs.copyFileSync(this.dbPath, destPath);
    }
    /**
     * Create a backup of the current database file.
     */
    backupDatabase() {
        try {
            if (!fs.existsSync(this.dbPath)) {
                return { success: false, error: 'Database file does not exist' };
            }
            const timestamp = Date.now();
            const backupPath = `${this.dbPath}.backup.${timestamp}`;
            this.safeBackupCopy(backupPath);
            logger_1.logger.info(`Created database backup at ${backupPath}`, utils_1.LOG_CONTEXT);
            return { success: true, backupPath };
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger_1.logger.error(`Failed to create database backup: ${errorMessage}`, utils_1.LOG_CONTEXT);
            return { success: false, error: errorMessage };
        }
    }
    // ============================================================================
    // Daily Backup System
    // ============================================================================
    /**
     * Create a daily backup if one hasn't been created today.
     * Automatically rotates old backups to keep only the last 7 days.
     */
    createDailyBackupIfNeeded() {
        try {
            if (!fs.existsSync(this.dbPath)) {
                return;
            }
            const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
            const dailyBackupPath = `${this.dbPath}.daily.${today}`;
            // Check if today's backup already exists
            if (fs.existsSync(dailyBackupPath)) {
                logger_1.logger.debug(`Daily backup already exists for ${today}`, utils_1.LOG_CONTEXT);
                return;
            }
            // Create today's backup (checkpoint WAL first so the copy is self-contained)
            this.safeBackupCopy(dailyBackupPath);
            logger_1.logger.info(`Created daily backup: ${dailyBackupPath}`, utils_1.LOG_CONTEXT);
            // Rotate old backups (keep last 7 days)
            this.rotateOldBackups(7);
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.warn(`Failed to create daily backup: ${error}`, utils_1.LOG_CONTEXT);
        }
    }
    /**
     * Remove daily backups older than the specified number of days.
     */
    rotateOldBackups(keepDays) {
        try {
            const dir = path.dirname(this.dbPath);
            const baseName = path.basename(this.dbPath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const files = fs.readdirSync(dir);
            const cutoffDate = new Date();
            cutoffDate.setDate(cutoffDate.getDate() - keepDays);
            const cutoffStr = cutoffDate.toISOString().split('T')[0];
            let removedCount = 0;
            for (const file of files) {
                // Match daily backup pattern: stats.db.daily.YYYY-MM-DD
                const dailyMatch = file.match(new RegExp(`^${baseName}\\.daily\\.(\\d{4}-\\d{2}-\\d{2})$`));
                if (dailyMatch) {
                    const backupDate = dailyMatch[1];
                    if (backupDate < cutoffStr) {
                        const fullPath = path.join(dir, file);
                        fs.unlinkSync(fullPath);
                        removedCount++;
                        logger_1.logger.debug(`Removed old daily backup: ${file}`, utils_1.LOG_CONTEXT);
                    }
                }
            }
            if (removedCount > 0) {
                logger_1.logger.info(`Rotated ${removedCount} old daily backup(s)`, utils_1.LOG_CONTEXT);
            }
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.warn(`Failed to rotate old backups: ${error}`, utils_1.LOG_CONTEXT);
        }
    }
    /**
     * Get available daily backups sorted by date (newest first).
     */
    getAvailableBackups() {
        try {
            const dir = path.dirname(this.dbPath);
            const baseName = path.basename(this.dbPath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const files = fs.readdirSync(dir);
            const backups = [];
            for (const file of files) {
                // Match daily backup pattern
                const dailyMatch = file.match(new RegExp(`^${baseName}\\.daily\\.(\\d{4}-\\d{2}-\\d{2})$`));
                if (dailyMatch) {
                    const fullPath = path.join(dir, file);
                    const stats = fs.statSync(fullPath);
                    backups.push({
                        path: fullPath,
                        date: dailyMatch[1],
                        size: stats.size,
                    });
                }
                // Also include timestamp-based backups (legacy format)
                const timestampMatch = file.match(new RegExp(`^${baseName}\\.backup\\.(\\d+)$`));
                if (timestampMatch) {
                    const fullPath = path.join(dir, file);
                    const stats = fs.statSync(fullPath);
                    const timestamp = parseInt(timestampMatch[1], 10);
                    const date = new Date(timestamp).toISOString().split('T')[0];
                    backups.push({
                        path: fullPath,
                        date: date,
                        size: stats.size,
                    });
                }
            }
            // Sort by date descending (newest first)
            return backups.sort((a, b) => b.date.localeCompare(a.date));
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.warn(`Failed to list backups: ${error}`, utils_1.LOG_CONTEXT);
            return [];
        }
    }
    /**
     * Restore database from a backup file.
     * Returns true if restoration was successful.
     */
    restoreFromBackup(backupPath) {
        try {
            if (!fs.existsSync(backupPath)) {
                logger_1.logger.error(`Backup file does not exist: ${backupPath}`, utils_1.LOG_CONTEXT);
                return false;
            }
            // Close current database if open
            if (this.db) {
                try {
                    this.db.close();
                }
                catch {
                    // Ignore errors closing database
                }
                this.db = null;
                this.initialized = false;
            }
            // Remove WAL and SHM files if they exist
            const walPath = `${this.dbPath}-wal`;
            const shmPath = `${this.dbPath}-shm`;
            if (fs.existsSync(walPath))
                fs.unlinkSync(walPath);
            if (fs.existsSync(shmPath))
                fs.unlinkSync(shmPath);
            // Remove current database if it exists
            if (fs.existsSync(this.dbPath)) {
                fs.unlinkSync(this.dbPath);
            }
            // Copy backup to main database path
            fs.copyFileSync(backupPath, this.dbPath);
            logger_1.logger.info(`Restored database from backup: ${backupPath}`, utils_1.LOG_CONTEXT);
            return true;
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error(`Failed to restore from backup: ${error}`, utils_1.LOG_CONTEXT);
            return false;
        }
    }
    /**
     * Handle a corrupted database by attempting to restore from the latest backup.
     * If no backup is available, creates a fresh database.
     */
    recoverFromCorruption() {
        logger_1.logger.warn('Attempting to recover from database corruption...', utils_1.LOG_CONTEXT);
        let corruptedPath;
        try {
            // Close current database if open
            if (this.db) {
                try {
                    this.db.close();
                }
                catch {
                    // Ignore errors closing corrupted database
                }
                this.db = null;
                this.initialized = false;
            }
            // First, backup the corrupted database for forensics
            if (fs.existsSync(this.dbPath)) {
                const timestamp = Date.now();
                const corruptedBackupPath = `${this.dbPath}.corrupted.${timestamp}`;
                try {
                    fs.renameSync(this.dbPath, corruptedBackupPath);
                    corruptedPath = corruptedBackupPath;
                    logger_1.logger.warn(`Corrupted database moved to: ${corruptedBackupPath}`, utils_1.LOG_CONTEXT);
                }
                catch {
                    logger_1.logger.error('Failed to backup corrupted database', utils_1.LOG_CONTEXT);
                    fs.unlinkSync(this.dbPath);
                }
            }
            // Delete WAL and SHM files
            const walPath = `${this.dbPath}-wal`;
            const shmPath = `${this.dbPath}-shm`;
            if (fs.existsSync(walPath))
                fs.unlinkSync(walPath);
            if (fs.existsSync(shmPath))
                fs.unlinkSync(shmPath);
            // Try to restore from the latest backup
            const backups = this.getAvailableBackups();
            for (const backup of backups) {
                logger_1.logger.info(`Attempting to restore from backup: ${backup.path} (${backup.date})`, utils_1.LOG_CONTEXT);
                // Remove stale WAL/SHM sidecar files from backup before validating.
                // These leftovers from previous sessions can cause false integrity failures.
                this.removeStaleWalFiles(backup.path);
                // Try to validate the backup before restoring
                try {
                    const testDb = new better_sqlite3_1.default(backup.path, { readonly: true });
                    const result = testDb.pragma('integrity_check');
                    testDb.close();
                    if (result.length === 1 && result[0].integrity_check === 'ok') {
                        // Backup is valid, restore it
                        if (this.restoreFromBackup(backup.path)) {
                            logger_1.logger.info(`Successfully restored database from backup: ${backup.date}`, utils_1.LOG_CONTEXT);
                            return {
                                recovered: true,
                                backupPath: backup.path,
                                restoredFromBackup: true,
                                corruptedPath,
                            };
                        }
                    }
                    else {
                        logger_1.logger.warn(`Backup ${backup.date} failed integrity check, trying next...`, utils_1.LOG_CONTEXT);
                    }
                }
                catch (error) {
                    void (0, sentry_1.captureException)(error);
                    logger_1.logger.warn(`Backup ${backup.date} is unreadable: ${error}, trying next...`, utils_1.LOG_CONTEXT);
                }
            }
            // No valid backup found, will create fresh database
            logger_1.logger.warn('No valid backup found, will create fresh database', utils_1.LOG_CONTEXT);
            return {
                recovered: true,
                restoredFromBackup: false,
                corruptedPath,
            };
        }
        catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            logger_1.logger.error(`Failed to recover from database corruption: ${errorMessage}`, utils_1.LOG_CONTEXT);
            return {
                recovered: false,
                error: errorMessage,
                corruptedPath,
            };
        }
    }
    /**
     * Remove stale WAL and SHM sidecar files for a database path.
     * These can cause false corruption detection when left over from crashes.
     */
    removeStaleWalFiles(dbFilePath) {
        const walPath = `${dbFilePath}-wal`;
        const shmPath = `${dbFilePath}-shm`;
        try {
            if (fs.existsSync(walPath)) {
                fs.unlinkSync(walPath);
                logger_1.logger.debug(`Removed stale WAL file: ${walPath}`, utils_1.LOG_CONTEXT);
            }
            if (fs.existsSync(shmPath)) {
                fs.unlinkSync(shmPath);
                logger_1.logger.debug(`Removed stale SHM file: ${shmPath}`, utils_1.LOG_CONTEXT);
            }
        }
        catch (error) {
            // Best-effort cleanup: the sidecars are only removed to avoid a false
            // corruption verdict, and SQLite recovers from a live WAL on its own.
            // The listed codes all mean "another process still holds these files"
            // or "we may not touch them" - environmental, never a Maestro bug.
            // EBUSY in particular is the normal Windows result when a second
            // instance (or a worktree build) has the database open (MAESTRO-TX).
            if (!isExpectedSidecarError(error)) {
                void (0, sentry_1.captureException)(error);
            }
            logger_1.logger.warn(`Failed to remove stale WAL/SHM files for ${dbFilePath}: ${error}`, utils_1.LOG_CONTEXT);
        }
    }
    /**
     * Attempt to open and validate a database, handling corruption if detected.
     *
     * Removes stale WAL/SHM sidecar files before opening to prevent false
     * corruption detection caused by leftover files from previous crashes.
     */
    openWithCorruptionHandling() {
        // Remove stale WAL/SHM files that may cause false corruption detection
        this.removeStaleWalFiles(this.dbPath);
        try {
            const db = new better_sqlite3_1.default(this.dbPath);
            const result = db.pragma('integrity_check');
            if (result.length === 1 && result[0].integrity_check === 'ok') {
                return db;
            }
            const errors = result.map((row) => row.integrity_check);
            logger_1.logger.error(`Database integrity check failed: ${errors.join(', ')}`, utils_1.LOG_CONTEXT);
            db.close();
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error(`Failed to open database: ${error}`, utils_1.LOG_CONTEXT);
        }
        const recoveryResult = this.recoverFromCorruption();
        if (!recoveryResult.recovered) {
            logger_1.logger.error('Database corruption recovery failed, creating fresh database', utils_1.LOG_CONTEXT);
        }
        // Always ensure a valid database exists after recovery attempt
        try {
            if (!fs.existsSync(this.dbPath)) {
                // No file exists (recovery may not have restored a backup) - create fresh
                const db = new better_sqlite3_1.default(this.dbPath);
                logger_1.logger.info('Fresh database created after corruption recovery', utils_1.LOG_CONTEXT);
                this.initializationResult = describeRecovery(recoveryResult, true);
                return db;
            }
            const db = new better_sqlite3_1.default(this.dbPath);
            logger_1.logger.info('Database opened after corruption recovery', utils_1.LOG_CONTEXT);
            this.initializationResult = describeRecovery(recoveryResult, true);
            return db;
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error(`Failed to create database after recovery: ${error}`, utils_1.LOG_CONTEXT);
            this.initializationResult = describeRecovery(recoveryResult, false);
            return null;
        }
    }
    // ============================================================================
    // Migration Queries (delegated)
    // ============================================================================
    getMigrationHistory() {
        return (0, migrations_1.getMigrationHistory)(this.database);
    }
    getCurrentVersion() {
        return (0, migrations_1.getCurrentVersion)(this.database);
    }
    getTargetVersion() {
        return (0, migrations_1.getTargetVersion)();
    }
    hasPendingMigrations() {
        return (0, migrations_1.hasPendingMigrations)(this.database);
    }
    // ============================================================================
    // Query Events (delegated)
    // ============================================================================
    insertQueryEvent(event) {
        return (0, query_events_1.insertQueryEvent)(this.database, event);
    }
    getQueryEvents(range, filters) {
        return (0, query_events_1.getQueryEvents)(this.database, range, filters);
    }
    // ============================================================================
    // Auto Run (delegated)
    // ============================================================================
    insertAutoRunSession(session) {
        return (0, auto_run_1.insertAutoRunSession)(this.database, session);
    }
    updateAutoRunSession(id, updates) {
        return (0, auto_run_1.updateAutoRunSession)(this.database, id, updates);
    }
    getAutoRunSessions(range) {
        return (0, auto_run_1.getAutoRunSessions)(this.database, range);
    }
    insertAutoRunTask(task) {
        return (0, auto_run_1.insertAutoRunTask)(this.database, task);
    }
    getAutoRunTasks(autoRunSessionId) {
        return (0, auto_run_1.getAutoRunTasks)(this.database, autoRunSessionId);
    }
    finishAutoRunSession(id, duration, tasksCompleted, tasksTotal) {
        return (0, auto_run_1.finishAutoRunSession)(this.database, id, duration, tasksCompleted, tasksTotal);
    }
    getAutoRunTurnsByHour(range) {
        return (0, auto_run_1.getAutoRunTurnsByHour)(this.database, range);
    }
    // ============================================================================
    // Resilience Events (delegated)
    // ============================================================================
    recordResilienceEvent(event) {
        return (0, resilience_1.recordResilienceEvent)(this.database, event);
    }
    getResilienceEvents(range) {
        return (0, resilience_1.getResilienceEvents)(this.database, range);
    }
    // ============================================================================
    // Wizard Runs (delegated)
    // ============================================================================
    recordWizardRun(run) {
        return (0, wizard_runs_1.recordWizardRun)(this.database, run);
    }
    getWizardRuns(range) {
        return (0, wizard_runs_1.getWizardRuns)(this.database, range);
    }
    // ============================================================================
    // Session Lifecycle (delegated)
    // ============================================================================
    recordSessionCreated(event) {
        return (0, session_lifecycle_1.recordSessionCreated)(this.database, event);
    }
    recordSessionClosed(sessionId, closedAt) {
        return (0, session_lifecycle_1.recordSessionClosed)(this.database, sessionId, closedAt);
    }
    getSessionLifecycleEvents(range) {
        return (0, session_lifecycle_1.getSessionLifecycleEvents)(this.database, range);
    }
    // ============================================================================
    // Aggregations (delegated)
    // ============================================================================
    getAggregatedStats(range) {
        return (0, aggregations_1.getAggregatedStats)(this.database, range);
    }
    /**
     * Interactive vs Auto Run turn counts and REAL summed durations. The Cue
     * half of the delegation split lives in the Cue DB; the IPC handler merges
     * them.
     */
    getQuerySourceTotals(range = 'all') {
        return (0, delegation_1.getQuerySourceTotals)(this.database, range);
    }
    /** The same split, bucketed by local-time day. */
    getQuerySourceByDay(range = 'all') {
        return (0, delegation_1.getQuerySourceByDay)(this.database, range);
    }
    // ============================================================================
    // Image Annotations (delegated)
    // ============================================================================
    insertImageAnnotation(createdAt) {
        return (0, image_annotations_1.insertImageAnnotation)(this.database, createdAt);
    }
    countImageAnnotations(range) {
        return (0, image_annotations_1.countImageAnnotations)(this.database, range);
    }
    // ============================================================================
    // Shortcut Usage (delegated)
    // ============================================================================
    incrementShortcutUsage(firedAt, shortcutId) {
        return (0, shortcut_usage_1.incrementShortcutUsage)(this.database, firedAt, shortcutId);
    }
    getShortcutUsageByDay(range) {
        return (0, shortcut_usage_1.getShortcutUsageByDay)(this.database, range);
    }
    getShortcutUsageTotal(range) {
        return (0, shortcut_usage_1.getShortcutUsageTotal)(this.database, range);
    }
    getShortcutUsageByShortcut(range) {
        return (0, shortcut_usage_1.getShortcutUsageByShortcut)(this.database, range);
    }
    // ============================================================================
    // Token speed timed off the live stream (delegated)
    // ============================================================================
    recordTokenSpeedSample(agentType, sample) {
        (0, token_speed_1.recordTokenSpeedSample)(this.database, agentType, sample);
    }
    getTokenSpeedSources(sinceMs) {
        return (0, token_speed_1.getTokenSpeedSources)(this.database, sinceMs);
    }
    // ============================================================================
    // Multi-Window Usage (delegated)
    // ============================================================================
    recordWindowOpened(openedAt, concurrentWindowCount) {
        return (0, multi_window_usage_1.recordWindowOpened)(this.database, openedAt, concurrentWindowCount);
    }
    getMultiWindowUsage(range) {
        return (0, multi_window_usage_1.getMultiWindowUsage)(this.database, range);
    }
    // ============================================================================
    // Initialization Result
    // ============================================================================
    /**
     * What the last `initialize()` had to do to a damaged database, for the
     * one-shot warning toast. Null when the database opened cleanly (or the
     * notice was already shown and cleared).
     */
    getInitializationResult() {
        return this.initializationResult;
    }
    /** Forget the initialization result once the user has been told. */
    clearInitializationResult() {
        this.initializationResult = null;
    }
}
exports.StatsDB = StatsDB;
