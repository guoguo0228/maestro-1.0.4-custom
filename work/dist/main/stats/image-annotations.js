"use strict";
/**
 * Image Annotation Stats Operations
 *
 * Records each time the user saves an image from the Image Annotator and
 * counts annotations within a time range for the Usage Dashboard.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.insertImageAnnotation = insertImageAnnotation;
exports.countImageAnnotations = countImageAnnotations;
exports.countImageAnnotationsSince = countImageAnnotationsSince;
exports.clearImageAnnotationCache = clearImageAnnotationCache;
const utils_1 = require("./utils");
const logger_1 = require("../utils/logger");
const stmtCache = new utils_1.StatementCache();
const INSERT_SQL = `
  INSERT INTO image_annotations (id, created_at)
  VALUES (?, ?)
`;
const COUNT_SQL = `
  SELECT COUNT(*) as count
  FROM image_annotations
  WHERE created_at >= ?
`;
/**
 * Record an image annotation save event. Returns the generated id.
 */
function insertImageAnnotation(db, createdAt) {
    const id = (0, utils_1.generateId)();
    const stmt = stmtCache.get(db, INSERT_SQL);
    stmt.run(id, createdAt);
    logger_1.logger.debug(`Inserted image annotation ${id}`, utils_1.LOG_CONTEXT);
    return id;
}
/**
 * Count image annotations recorded inside a time range.
 */
function countImageAnnotations(db, range) {
    const startTime = (0, utils_1.getTimeRangeStart)(range);
    const stmt = stmtCache.get(db, COUNT_SQL);
    const row = stmt.get(startTime);
    return row?.count ?? 0;
}
/**
 * Count image annotations recorded at or after a given timestamp. Used by the
 * aggregation orchestrator, which already resolved its own start time.
 */
function countImageAnnotationsSince(db, startTime) {
    const stmt = stmtCache.get(db, COUNT_SQL);
    const row = stmt.get(startTime);
    return row?.count ?? 0;
}
/**
 * Clear the statement cache (call when database is closed).
 */
function clearImageAnnotationCache() {
    stmtCache.clear();
}
