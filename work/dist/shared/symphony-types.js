"use strict";
/**
 * Maestro Symphony Type Definitions
 *
 * Types for the Symphony feature that connects Maestro users
 * with open source projects seeking contributions.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SymphonyError = void 0;
class SymphonyError extends Error {
    constructor(message, type, cause) {
        super(message);
        this.type = type;
        this.cause = cause;
        this.name = 'SymphonyError';
    }
}
exports.SymphonyError = SymphonyError;
