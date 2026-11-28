"use strict";
/**
 * Settings Store Migrations
 *
 * One-shot startup migrations that run after the settings store is
 * initialized. Each migration is responsible for its own idempotency marker -
 * `runSettingsMigrations()` is invoked unconditionally on every boot.
 *
 * Register new migrations by importing and calling them here. Order matters
 * when one migration's output is the next migration's input: the API-mode reset
 * runs AFTER the adaptive-mode backfill so it has the final say on Claude Code
 * token sources.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.runSettingsMigrations = runSettingsMigrations;
const logger_1 = require("../../utils/logger");
const adaptive_mode_default_1 = require("./adaptive-mode-default");
const api_mode_default_1 = require("./api-mode-default");
const playbooks_folder_1 = require("./playbooks-folder");
/**
 * Run all registered settings-store migrations once. Safe to call on every
 * boot - individual migrations short-circuit when their marker is set.
 *
 * Any migration that throws is logged at error and swallowed so a buggy
 * migration cannot block startup.
 */
function runSettingsMigrations(store) {
    try {
        (0, adaptive_mode_default_1.migrateAdaptiveModeDefault)(store);
    }
    catch (error) {
        logger_1.logger.error('Adaptive Mode default migration failed', 'Migration', error);
    }
    // Runs AFTER the adaptive-mode backfill so it overrides it: Anthropic's
    // billing change means we no longer default anyone onto maestro-p. This
    // resets all Claude Code agents back to the API token source.
    try {
        (0, api_mode_default_1.migrateApiModeDefault)(store);
    }
    catch (error) {
        logger_1.logger.error('API Mode default migration failed', 'Migration', error);
    }
    try {
        (0, playbooks_folder_1.migratePlaybooksFolder)(store);
    }
    catch (error) {
        logger_1.logger.error('Playbooks folder migration failed', 'Migration', error);
    }
}
