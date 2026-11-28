"use strict";
/**
 * Surface Gloss
 *
 * One vocabulary for how much light the app chrome catches, shared by the
 * renderer (which publishes the level onto `<html data-gloss>`), the Settings
 * slider, and `maestro-cli gloss`. A click and a CLI call cannot disagree about
 * what the levels are or what order they sit in, because there is only one
 * list.
 *
 * The levels are a LADDER, ordered least to most. That ordering is what makes
 * the Settings control a slider rather than four unrelated buttons, so index
 * and value convert both ways and the control stays a plain numeric range
 * input.
 *
 * Two traps, both of which have bitten this codebase before in other guises:
 *
 * 1. `'off'` is a truthy string. Never test a gloss value for truthiness.
 *    Compare against the literals or call `isGlossOff()`.
 * 2. Anything arriving from disk, the CLI, or the web bridge goes through
 *    `asGlossLevel()` rather than a cast. An unrecognized value written
 *    straight onto `<html>` matches no rule, so the user sees the setting
 *    silently do nothing rather than get a rejected command.
 *
 * The CSS that consumes this lives in `src/renderer/index.css` under the
 * "SURFACE GLOSS" banner; every level named here must have rules there, or the
 * slider offers a stop that renders identically to the one before it.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GLOSS_LEVEL_META = exports.DEFAULT_GLOSS_LEVEL = exports.GLOSS_LEVELS = void 0;
exports.isGlossOff = isGlossOff;
exports.asGlossLevel = asGlossLevel;
exports.glossLevelIndex = glossLevelIndex;
exports.glossLevelAtIndex = glossLevelAtIndex;
/** Every gloss level, ordered least to most intense. The order is the ladder. */
exports.GLOSS_LEVELS = ['off', 'sheen', 'strong', 'max'];
/** Shipped default. Gloss is opt-in: an install that never opens Settings looks exactly as it always has. */
exports.DEFAULT_GLOSS_LEVEL = 'off';
/**
 * Labels and descriptions for each level. Shared so the Settings slider and
 * `maestro-cli gloss --list` describe the same thing in the same words.
 */
exports.GLOSS_LEVEL_META = {
    off: {
        label: 'Off',
        description: 'Flat surfaces, exactly as Maestro has always rendered.',
    },
    sheen: {
        label: 'Sheen',
        description: 'A hairline highlight along the top of each bar and a short wash below it.',
    },
    strong: {
        label: 'Strong',
        description: 'A brighter highlight, a deeper wash, and a drop edge under every bar.',
    },
    max: {
        label: 'Max',
        description: 'Everything in Strong, plus an accent ring and glow around the active tab.',
    },
};
/** True when the level is the shipped, unlit rendering. Use this instead of `!level`, which is always false. */
function isGlossOff(level) {
    return level === 'off';
}
/**
 * Narrow an untrusted value to a gloss level, falling back to the default.
 *
 * Use at every boundary: the settings hydration, the CLI, and the web bridge.
 */
function asGlossLevel(value) {
    return typeof value === 'string' && exports.GLOSS_LEVELS.includes(value)
        ? value
        : exports.DEFAULT_GLOSS_LEVEL;
}
/** Position of a level on the ladder, for a slider's numeric value. */
function glossLevelIndex(level) {
    const index = exports.GLOSS_LEVELS.indexOf(level);
    return index === -1 ? exports.GLOSS_LEVELS.indexOf(exports.DEFAULT_GLOSS_LEVEL) : index;
}
/** The level at a ladder position, clamped. A range input cannot produce an out-of-range value, but a CLI or a test can. */
function glossLevelAtIndex(index) {
    if (!Number.isFinite(index))
        return exports.DEFAULT_GLOSS_LEVEL;
    const clamped = Math.min(exports.GLOSS_LEVELS.length - 1, Math.max(0, Math.round(index)));
    return exports.GLOSS_LEVELS[clamped];
}
