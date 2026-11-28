"use strict";
/**
 * Global error handlers for uncaught exceptions and unhandled rejections.
 * Sets up process-level error handling to prevent crashes and log errors.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.setupGlobalErrorHandlers = setupGlobalErrorHandlers;
const logger_1 = require("../utils/logger");
/**
 * Sets up global error handlers for the Node.js process.
 * Should be called early in application startup.
 *
 * - Catches uncaught exceptions and logs them without crashing
 * - Catches unhandled promise rejections and logs them
 */
function setupGlobalErrorHandlers() {
    process.on('uncaughtException', (error) => {
        logger_1.logger.error(`Uncaught Exception: ${error.message}`, 'UncaughtException', {
            stack: error.stack,
            name: error.name,
        });
        // Don't exit the process - let it continue running
    });
    process.on('unhandledRejection', (reason, promise) => {
        const reasonMessage = reason instanceof Error ? reason.message : String(reason);
        const reasonStack = reason instanceof Error ? reason.stack : undefined;
        logger_1.logger.error(`Unhandled Promise Rejection: ${reasonMessage}`, 'UnhandledRejection', {
            reason: reason,
            stack: reasonStack,
            promise: String(promise),
        });
    });
}
