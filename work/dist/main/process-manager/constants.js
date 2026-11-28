"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.COMMON_SHELL_PATHS = exports.STANDARD_UNIX_PATHS = exports.DATA_BUFFER_SIZE_THRESHOLD = exports.DATA_BUFFER_FLUSH_INTERVAL = exports.MAX_BUFFER_SIZE = void 0;
/**
 * Maximum buffer size for stdout/stderr error detection buffers.
 * Prevents memory exhaustion during extended process execution.
 */
exports.MAX_BUFFER_SIZE = 100 * 1024; // 100KB
/**
 * Data buffer flush interval in milliseconds
 */
exports.DATA_BUFFER_FLUSH_INTERVAL = 50;
/**
 * Data buffer size threshold for immediate flush
 */
exports.DATA_BUFFER_SIZE_THRESHOLD = 8192; // 8KB
/**
 * Standard Unix paths for PATH environment variable
 */
exports.STANDARD_UNIX_PATHS = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
/**
 * Common shell binary locations for path resolution
 */
exports.COMMON_SHELL_PATHS = ['/bin/', '/usr/bin/', '/usr/local/bin/', '/opt/homebrew/bin/'];
