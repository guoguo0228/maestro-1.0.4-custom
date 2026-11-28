"use strict";
/**
 * Marketplace Types
 *
 * Type definitions for the Playbook Exchange feature.
 * These types define the structure of marketplace data fetched from GitHub
 * and the local cache.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MarketplaceImportError = exports.MarketplaceCacheError = exports.MarketplaceFetchError = void 0;
/**
 * Network/GitHub fetch errors.
 */
class MarketplaceFetchError extends Error {
    constructor(message, cause) {
        super(message);
        this.cause = cause;
        this.type = 'network';
        this.name = 'MarketplaceFetchError';
    }
}
exports.MarketplaceFetchError = MarketplaceFetchError;
/**
 * Cache read/write errors.
 */
class MarketplaceCacheError extends Error {
    constructor(message, cause) {
        super(message);
        this.cause = cause;
        this.type = 'cache';
        this.name = 'MarketplaceCacheError';
    }
}
exports.MarketplaceCacheError = MarketplaceCacheError;
/**
 * Import operation errors.
 */
class MarketplaceImportError extends Error {
    constructor(message, cause) {
        super(message);
        this.cause = cause;
        this.type = 'import';
        this.name = 'MarketplaceImportError';
    }
}
exports.MarketplaceImportError = MarketplaceImportError;
