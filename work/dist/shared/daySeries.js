"use strict";
/**
 * Gap-filled per-day series.
 *
 * The stats database returns per-day rows only for days that saw activity. A
 * chart that plots those rows by index silently drops idle days, which makes a
 * quiet week look continuous. Every per-day chart fills its series over the
 * aggregation's `window` with these helpers before drawing.
 *
 * Pure and import-light so the main process, the renderer, and the CLI share it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.localDaysBetween = localDaysBetween;
exports.fillDaySeries = fillDaySeries;
const localDay_1 = require("./localDay");
/** Every local `YYYY-MM-DD` from `startYmd` to `endYmd` inclusive. */
function localDaysBetween(startYmd, endYmd) {
    const days = [];
    for (let day = startYmd; day <= endYmd; day = (0, localDay_1.addLocalDays)(day, 1)) {
        days.push(day);
        // addLocalDays returns its input on a malformed key; stop instead of looping.
        if ((0, localDay_1.addLocalDays)(day, 1) === day)
            break;
    }
    return days;
}
/**
 * One row per day from `startYmd` to `endYmd`: the matching row from `rows`,
 * or `empty(date)` where there is none. Rows outside the window are dropped.
 */
function fillDaySeries(rows, startYmd, endYmd, empty) {
    const byDate = new Map();
    for (const row of rows)
        byDate.set(row.date, row);
    return localDaysBetween(startYmd, endYmd).map((date) => byDate.get(date) ?? empty(date));
}
