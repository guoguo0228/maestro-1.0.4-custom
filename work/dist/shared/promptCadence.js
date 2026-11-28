"use strict";
/**
 * Prompt cadence - how often the user prompts an agent through Maestro.
 *
 * A PROMPT is an interactive turn: a `query_events` row whose source is not
 * `'auto'` (the same split `delegation.ts` draws). Auto Run tasks are excluded
 * because nobody typed them, and Cue runs never land in `query_events` at all.
 * That is the difference from the dashboard's "Queries", which counts every
 * agent turn including Auto Run.
 *
 * The per-day figures are CALENDAR-true: the window is the dashboard's
 * calendar-aligned range (`getTimeRangeStart`), so "Last 7 days" is the last
 * seven local days including today, zero days included, and an average per day
 * really divides by days rather than by days that happened to have activity. Today is still in progress, so it counts toward the total,
 * the active-day count and the streaks, but is left out of every per-day
 * distribution (average, median, min, weekday averages); otherwise each
 * morning would drag the average down and report today as the quietest day.
 *
 * Computed in the main process from raw prompt timestamps so the dashboard and
 * `maestro-cli stats` report the same numbers. Pure and import-free apart from
 * its siblings, so the CLI bundle and tests can use it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROMPT_STRETCH_BREAK_MS = void 0;
exports.promptWindowStart = promptWindowStart;
exports.localDayStartMs = localDayStartMs;
exports.emptyPromptCadence = emptyPromptCadence;
exports.computePromptCadence = computePromptCadence;
const percentiles_1 = require("./percentiles");
const localDay_1 = require("./localDay");
const statsTimeRange_1 = require("./statsTimeRange");
/**
 * Two prompts further apart than this belong to different working stretches.
 * The gap between them is a break, not prompting cadence, so it is left out of
 * the time-between-prompts distribution.
 */
exports.PROMPT_STRETCH_BREAK_MS = 30 * 60 * 1000;
/**
 * The local day the window opens on: the dashboard range's first day
 * (`getTimeRangeStart`, so every tab reads the same calendar window), or the
 * first prompt ever for 'all'. Never earlier than the first prompt ever, so a
 * week-old install does not average a month over three weeks in which Maestro
 * did not exist.
 */
function promptWindowStart(range, firstPromptAt, now = Date.now()) {
    if (firstPromptAt === null)
        return null;
    const first = (0, localDay_1.toLocalYmd)(firstPromptAt);
    if (range === 'all')
        return first;
    const rangeStart = (0, localDay_1.toLocalYmd)((0, statsTimeRange_1.getTimeRangeStart)(range, now));
    return rangeStart > first ? rangeStart : first;
}
/** Epoch ms of local midnight on a `YYYY-MM-DD`, the SQL lower bound for the window. */
function localDayStartMs(ymd) {
    return (0, localDay_1.parseLocalYmd)(ymd)?.getTime() ?? 0;
}
function emptyPromptCadence(now = Date.now()) {
    return {
        total: 0,
        windowStart: '',
        windowEnd: (0, localDay_1.toLocalYmd)(now),
        calendarDays: 0,
        activeDays: 0,
        sampleDays: 0,
        avgPerDay: 0,
        avgPerActiveDay: 0,
        perDay: (0, percentiles_1.emptyPercentiles)(),
        busiestDay: null,
        quietestActiveDay: null,
        currentStreak: 0,
        longestStreak: 0,
        byHour: new Array(24).fill(0),
        peakHour: null,
        busiestHour: null,
        avgByWeekday: new Array(7).fill(0),
        stretches: 0,
        gapMs: (0, percentiles_1.emptyPercentiles)(),
        days: [],
    };
}
function mean(values) {
    return values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : 0;
}
function computePromptCadence({ timestamps, windowStart, now = Date.now(), }) {
    const today = (0, localDay_1.toLocalYmd)(now);
    if (!windowStart || windowStart > today)
        return emptyPromptCadence(now);
    const startMs = localDayStartMs(windowStart);
    const sorted = timestamps.filter((t) => Number.isFinite(t) && t >= startMs).sort((a, b) => a - b);
    // Bucket by local day and hour in one pass.
    const perDate = new Map();
    const perClockHour = new Map();
    const byHour = new Array(24).fill(0);
    for (const t of sorted) {
        const d = new Date(t);
        const date = (0, localDay_1.toLocalYmd)(d);
        const hour = d.getHours();
        perDate.set(date, (perDate.get(date) ?? 0) + 1);
        byHour[hour] += 1;
        const key = `${date}|${hour}`;
        perClockHour.set(key, (perClockHour.get(key) ?? 0) + 1);
    }
    // Dense calendar, oldest first.
    const days = [];
    for (let date = windowStart; date <= today; date = (0, localDay_1.addLocalDays)(date, 1)) {
        days.push({ date, count: perDate.get(date) ?? 0 });
    }
    const complete = days.length > 1 ? days.slice(0, -1) : days;
    const completeCounts = complete.map((d) => d.count);
    const activeComplete = complete.filter((d) => d.count > 0);
    let busiestDay = null;
    for (const day of days) {
        if (day.count > 0 && (!busiestDay || day.count > busiestDay.count))
            busiestDay = day;
    }
    let quietestActiveDay = null;
    for (const day of activeComplete) {
        if (!quietestActiveDay || day.count < quietestActiveDay.count)
            quietestActiveDay = day;
    }
    let longestStreak = 0;
    let run = 0;
    for (const day of days) {
        run = day.count > 0 ? run + 1 : 0;
        longestStreak = Math.max(longestStreak, run);
    }
    // Today with no prompt yet does not break a streak - the day is not over.
    let currentStreak = 0;
    const tail = days.length > 0 && days[days.length - 1].count === 0 ? days.slice(0, -1) : days;
    for (let i = tail.length - 1; i >= 0 && tail[i].count > 0; i--)
        currentStreak++;
    let peakHour = null;
    byHour.forEach((count, hour) => {
        if (count > 0 && (peakHour === null || count > byHour[peakHour]))
            peakHour = hour;
    });
    let busiestHour = null;
    for (const [key, count] of perClockHour) {
        if (!busiestHour || count > busiestHour.count) {
            const [date, hour] = key.split('|');
            busiestHour = { date, hour: Number(hour), count };
        }
    }
    const weekdayTotals = new Array(7).fill(0);
    const weekdayDays = new Array(7).fill(0);
    for (const day of complete) {
        const weekday = (0, localDay_1.parseLocalYmd)(day.date)?.getDay() ?? 0;
        weekdayTotals[weekday] += day.count;
        weekdayDays[weekday] += 1;
    }
    const gaps = [];
    let stretches = sorted.length > 0 ? 1 : 0;
    for (let i = 1; i < sorted.length; i++) {
        const gap = sorted[i] - sorted[i - 1];
        if (gap > exports.PROMPT_STRETCH_BREAK_MS)
            stretches++;
        else
            gaps.push(gap);
    }
    gaps.sort((a, b) => a - b);
    return {
        total: sorted.length,
        windowStart,
        windowEnd: today,
        calendarDays: days.length,
        activeDays: days.filter((d) => d.count > 0).length,
        sampleDays: complete.length,
        avgPerDay: mean(completeCounts),
        avgPerActiveDay: mean(activeComplete.map((d) => d.count)),
        perDay: (0, percentiles_1.percentilesFromSorted)([...completeCounts].sort((a, b) => a - b)),
        busiestDay,
        quietestActiveDay,
        currentStreak,
        longestStreak,
        byHour,
        peakHour,
        busiestHour,
        avgByWeekday: weekdayTotals.map((total, i) => weekdayDays[i] > 0 ? total / weekdayDays[i] : 0),
        stretches,
        gapMs: (0, percentiles_1.percentilesFromSorted)(gaps),
        days,
    };
}
