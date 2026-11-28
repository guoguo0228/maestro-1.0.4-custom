"use strict";
/**
 * Main-process reader for `dist/build-provenance.json`.
 *
 * See `src/shared/buildProvenance.ts` for why the Sentry DSN lives in a
 * build-time artifact instead of in source.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BUILD_PROVENANCE_RELATIVE_PATH = void 0;
exports.getBuildProvenance = getBuildProvenance;
exports.resetBuildProvenanceCache = resetBuildProvenanceCache;
const fs_1 = require("fs");
const path_1 = __importDefault(require("path"));
const electron_1 = require("electron");
const buildProvenance_1 = require("../../shared/buildProvenance");
/** Where `scripts/write-build-provenance.mjs` puts the file, relative to the app root. */
exports.BUILD_PROVENANCE_RELATIVE_PATH = path_1.default.join('dist', 'build-provenance.json');
let cached = null;
/**
 * Read this build's provenance, caching the result.
 *
 * A missing file is the normal case for a build from source (a fork, or a local
 * `npm run build` without `MAESTRO_SENTRY_DSN`), so it reads as unofficial with
 * no DSN and never logs an error.
 *
 * An override via `MAESTRO_SENTRY_DSN` in the runtime environment is honored and
 * marked unofficial: it lets a fork or a local debug session point crash reports
 * at their own project, while keeping `official` reserved for the release
 * pipeline's own builds so channel tags stay meaningful.
 */
function getBuildProvenance() {
    if (cached)
        return cached;
    const envDsn = process.env.MAESTRO_SENTRY_DSN?.trim();
    if (envDsn) {
        cached = { official: false, sentryDsn: envDsn };
        return cached;
    }
    let raw = null;
    try {
        raw = (0, fs_1.readFileSync)(path_1.default.join(electron_1.app.getAppPath(), exports.BUILD_PROVENANCE_RELATIVE_PATH), 'utf-8');
    }
    catch {
        // No provenance file. Expected for any build from source.
        cached = buildProvenance_1.UNOFFICIAL_BUILD;
        return cached;
    }
    cached = (0, buildProvenance_1.parseBuildProvenance)(raw);
    return cached;
}
/** Reset the cache. Test-only. */
function resetBuildProvenanceCache() {
    cached = null;
}
