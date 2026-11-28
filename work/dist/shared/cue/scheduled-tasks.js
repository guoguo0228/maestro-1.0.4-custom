"use strict";
/**
 * Scheduled Tasks - the time-driven slice of Maestro Cue.
 *
 * A "scheduled task" is any Cue subscription whose trigger is a clock:
 *
 *   - `time.once`      one-shot, fires at `fire_at`, then self-destructs
 *   - `time.scheduled` recurring, fires at `schedule_times` on `schedule_days`
 *   - `time.heartbeat` recurring, fires every `interval_minutes`
 *
 * The Cue modal's Scheduled Tasks tab, the `maestro-cli cue schedule` command,
 * and the IPC layer between them all speak the shapes in this file, so a task
 * created from the CLI and a task created from the UI are the same object on
 * disk. Everything here is pure and renderer-safe - filesystem work lives in
 * `src/main/cue/cue-scheduled-tasks.ts`.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SCHEDULE_DAY_ABBR = exports.MAX_SCHEDULE_MINUTES = exports.DEFAULT_GRACE_MINUTES = exports.SCHEDULED_TASK_LABEL_MAX = exports.DEFAULT_SCHEDULED_TASK_PIPELINE = exports.SCHEDULED_TASK_EVENTS = void 0;
exports.kindForEvent = kindForEvent;
exports.eventForKind = eventForKind;
exports.isScheduledTaskEvent = isScheduledTaskEvent;
exports.parseScheduleDuration = parseScheduleDuration;
exports.parseScheduleTimestamp = parseScheduleTimestamp;
exports.normalizeScheduleTime = normalizeScheduleTime;
exports.parseScheduleDays = parseScheduleDays;
exports.truncateTaskLabel = truncateTaskLabel;
exports.describeScheduleDays = describeScheduleDays;
exports.describeIntervalMinutes = describeIntervalMinutes;
exports.describeFireAt = describeFireAt;
exports.describeSchedule = describeSchedule;
const contracts_1 = require("./contracts");
/** Cue events that make a subscription a scheduled task. */
exports.SCHEDULED_TASK_EVENTS = ['time.once', 'time.scheduled', 'time.heartbeat'];
/** Pipeline a CLI/UI-authored task lands in when the caller names none. */
exports.DEFAULT_SCHEDULED_TASK_PIPELINE = 'Tasks';
/** Maximum label length before truncation. */
exports.SCHEDULED_TASK_LABEL_MAX = 60;
/** Default grace window (minutes) for a missed `time.once` fire. */
exports.DEFAULT_GRACE_MINUTES = 360;
/** Upper bound the Cue validator enforces on both grace and interval minutes. */
exports.MAX_SCHEDULE_MINUTES = 10080;
/** Map a scheduled-task event to its recurrence kind. */
function kindForEvent(event) {
    if (event === 'time.once')
        return 'once';
    if (event === 'time.scheduled')
        return 'daily';
    return 'interval';
}
/** Map a recurrence kind back to the Cue event that implements it. */
function eventForKind(kind) {
    if (kind === 'once')
        return 'time.once';
    if (kind === 'daily')
        return 'time.scheduled';
    return 'time.heartbeat';
}
/** True when `event` is one of the three clock-driven events. */
function isScheduledTaskEvent(event) {
    return exports.SCHEDULED_TASK_EVENTS.includes(event);
}
/**
 * Parse a duration string like `30s`, `20m`, `2h`, `1d` into milliseconds.
 * Returns `null` when the input is not a bare integer plus one unit letter.
 */
function parseScheduleDuration(input) {
    const match = /^(\d+)([smhd])$/.exec(input.trim());
    if (!match)
        return null;
    const n = parseInt(match[1], 10);
    if (!Number.isFinite(n) || n < 0)
        return null;
    const unit = match[2];
    const multiplier = unit === 's' ? 1000 : unit === 'm' ? 60000 : unit === 'h' ? 3600000 : 86400000;
    return n * multiplier;
}
/**
 * Parse a `--at` style timestamp. Accepts ISO-8601 with an explicit timezone
 * OR the naive local form `YYYY-MM-DD HH:MM[:SS]`, which is interpreted in the
 * system's local zone. Returns `null` when unparseable.
 */
function parseScheduleTimestamp(input) {
    const trimmed = input.trim();
    const local = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
    if (local) {
        const date = new Date(parseInt(local[1], 10), parseInt(local[2], 10) - 1, parseInt(local[3], 10), parseInt(local[4], 10), parseInt(local[5], 10), local[6] ? parseInt(local[6], 10) : 0);
        return Number.isFinite(date.getTime()) ? date : null;
    }
    const ms = Date.parse(trimmed);
    if (!Number.isFinite(ms))
        return null;
    return new Date(ms);
}
/** Normalize `9:5` to `09:05`; returns `null` when the input is not `H:MM`. */
function normalizeScheduleTime(input) {
    const match = /^(\d{1,2}):(\d{1,2})$/.exec(input.trim());
    if (!match)
        return null;
    const hour = parseInt(match[1], 10);
    const minute = parseInt(match[2], 10);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59)
        return null;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}
/** Parse a comma-separated day list (`mon,wed,fri`) into validated days. */
function parseScheduleDays(input) {
    const parts = input
        .split(',')
        .map((part) => part.trim().toLowerCase())
        .filter((part) => part.length > 0);
    if (parts.length === 0)
        return null;
    const days = [];
    for (const part of parts) {
        if (!contracts_1.CUE_SCHEDULE_DAYS.includes(part))
            return null;
        if (!days.includes(part))
            days.push(part);
    }
    // Keep canonical week order so two equivalent lists serialize identically.
    return contracts_1.CUE_SCHEDULE_DAYS.filter((day) => days.includes(day));
}
/** Collapse whitespace and truncate to the label budget. */
function truncateTaskLabel(text) {
    const collapsed = text.replace(/\s+/g, ' ').trim();
    if (collapsed.length <= exports.SCHEDULED_TASK_LABEL_MAX)
        return collapsed;
    return collapsed.slice(0, exports.SCHEDULED_TASK_LABEL_MAX - 1).trimEnd() + '…';
}
/**
 * Compact day abbreviations. `T` is Tuesday and `Th` is Thursday - the extra
 * letter is what disambiguates them, so neither may be shortened further.
 */
exports.SCHEDULE_DAY_ABBR = {
    mon: 'M',
    tue: 'T',
    wed: 'W',
    thu: 'Th',
    fri: 'F',
    sat: 'Sa',
    sun: 'Su',
};
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
const WEEKEND = ['sat', 'sun'];
/** Minimum run length worth collapsing. Two days read better spelled out
 *  (`M, T` is shorter than `M-T` is clear). */
const MIN_RUN_TO_COLLAPSE = 3;
/**
 * Render a day filter as compactly as it can be read.
 *
 * The full `mon, tue, wed, thu, fri, sat, sun` was 30 characters on almost
 * every row of the Scheduled Tasks table, wrapping each one onto two lines and
 * carrying almost no information (most schedules are simply "every day").
 * Named sets win over abbreviations, and abbreviations collapse into runs:
 *
 *   all seven / none  -> `Every day`
 *   mon-fri           -> `Weekdays`
 *   sat+sun           -> `Weekends`
 *   mon,tue,wed       -> `M-W`     (runs of 3+ collapse)
 *   mon,wed,fri       -> `M, W, F` (isolated days stay listed)
 */
function describeScheduleDays(days) {
    if (!days || days.length === 0 || days.length >= contracts_1.CUE_SCHEDULE_DAYS.length)
        return 'Every day';
    // Canonical week order regardless of how the YAML listed them.
    const ordered = contracts_1.CUE_SCHEDULE_DAYS.filter((day) => days.includes(day));
    const has = (set) => ordered.length === set.length && set.every((day) => ordered.includes(day));
    if (has(WEEKDAYS))
        return 'Weekdays';
    if (has(WEEKEND))
        return 'Weekends';
    const parts = [];
    let runStart = 0;
    for (let i = 0; i <= ordered.length; i++) {
        const index = i < ordered.length ? contracts_1.CUE_SCHEDULE_DAYS.indexOf(ordered[i]) : -1;
        const prevIndex = contracts_1.CUE_SCHEDULE_DAYS.indexOf(ordered[i - 1]);
        const continuesRun = i > 0 && index === prevIndex + 1;
        if (continuesRun)
            continue;
        if (i > 0) {
            const run = ordered.slice(runStart, i);
            if (run.length >= MIN_RUN_TO_COLLAPSE) {
                parts.push(`${exports.SCHEDULE_DAY_ABBR[run[0]]}-${exports.SCHEDULE_DAY_ABBR[run[run.length - 1]]}`);
            }
            else {
                parts.push(...run.map((day) => exports.SCHEDULE_DAY_ABBR[day]));
            }
        }
        runStart = i;
    }
    return parts.join(', ');
}
/** `90` -> `1h 30m`, `120` -> `2h`, `1440` -> `1d`. */
function describeIntervalMinutes(minutes) {
    if (minutes < 60)
        return `${minutes}m`;
    if (minutes % 1440 === 0)
        return `${minutes / 1440}d`;
    if (minutes % 60 === 0)
        return `${minutes / 60}h`;
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
/**
 * A one-shot's fire time in the reader's own locale and zone (`Aug 22, 4:00 PM`).
 * The raw ISO string is what's on disk and what JSON consumers get, but it is
 * unreadable in a table cell - and it is in UTC, so it silently disagrees with
 * the wall clock the user typed. Falls back to the raw value when unparseable.
 */
function describeFireAt(fireAt) {
    const ms = Date.parse(fireAt);
    if (!Number.isFinite(ms))
        return fireAt;
    return new Date(ms).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
    });
}
/**
 * One-line description of when a task fires, for a table cell or a CLI row.
 * Deliberately terse: the caller supplies its own "in 5m" relative column.
 */
function describeSchedule(task) {
    if (task.kind === 'once')
        return task.fireAt ? describeFireAt(task.fireAt) : 'unscheduled';
    if (task.kind === 'interval')
        return `Every ${describeIntervalMinutes(task.intervalMinutes ?? 0)}`;
    const times = (task.scheduleTimes ?? []).join(', ');
    return `${times} · ${describeScheduleDays(task.scheduleDays)}`;
}
