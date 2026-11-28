"use strict";
/**
 * Local-calendar day keys (`YYYY-MM-DD`).
 *
 * Every per-day stat in Maestro buckets by the user's LOCAL calendar day, the
 * same boundary SQLite's `date(..., 'localtime')` draws. Never derive a key from
 * `toISOString()`: that is UTC, so everything west of Greenwich files an evening
 * under tomorrow. Never parse one with `new Date('2026-07-10')` either: that is
 * read as UTC midnight and lands on the previous day.
 *
 * Pure and import-free so the main process, the renderer, and the CLI share it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.toLocalYmd = toLocalYmd;
exports.startOfLocalDay = startOfLocalDay;
exports.parseLocalYmd = parseLocalYmd;
exports.addLocalDays = addLocalDays;
/** Local `YYYY-MM-DD` for a timestamp (ms) or Date. */
function toLocalYmd(value) {
    const d = typeof value === 'number' ? new Date(value) : value;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** Local midnight (ms) of the calendar day a timestamp (ms) or Date falls on. */
function startOfLocalDay(value) {
    const d = new Date(value);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
}
/** Parse a local `YYYY-MM-DD` into a local-midnight Date, or null if malformed. */
function parseLocalYmd(value) {
    const parts = value.split('-').map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n)))
        return null;
    return new Date(parts[0], parts[1] - 1, parts[2]);
}
/**
 * Shift a local `YYYY-MM-DD` by whole calendar days. Goes through `setDate`
 * rather than adding 86400000ms, which drifts an hour across a DST change.
 */
function addLocalDays(ymd, days) {
    const date = parseLocalYmd(ymd);
    if (!date)
        return ymd;
    date.setDate(date.getDate() + days);
    return toLocalYmd(date);
}
