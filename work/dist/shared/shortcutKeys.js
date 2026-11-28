"use strict";
/**
 * Process-agnostic keyboard-shortcut display formatting.
 *
 * The renderer's `shortcutFormatter.ts` used to own both the key maps and the
 * platform lookup, which made it unusable outside the renderer (it reads
 * `window.maestro`). The CLI needs the same strings when it tells a user how
 * to reach a surface by hand ("Alt+Q", "⌥ Q"), so the maps and the pure
 * formatting live here and every caller supplies its own `isMac` answer:
 *
 *   - renderer: `isMacOSPlatform()` (preload bridge)
 *   - CLI / main: `isMacOS()` from `shared/platformDetection`
 *
 * Do NOT hard-code `⌘` / `Cmd+` / `Ctrl+` in UI copy - call through here (or
 * the renderer wrapper) so the other platform reads correctly.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.RESERVED_SHORTCUT_COMBOS = exports.OTHER_KEY_MAP = exports.MAC_KEY_MAP = void 0;
exports.formatKeyFor = formatKeyFor;
exports.formatShortcutKeysFor = formatShortcutKeysFor;
exports.normalizeShortcutKeys = normalizeShortcutKeys;
exports.shortcutKeysEqual = shortcutKeysEqual;
exports.findReservedShortcutCombo = findReservedShortcutCombo;
/** macOS key symbols. */
exports.MAC_KEY_MAP = {
    Meta: '⌘',
    Alt: '⌥',
    Shift: '⇧',
    Control: '⌃',
    Ctrl: '⌃',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Backspace: '⌫',
    Delete: '⌦',
    Enter: '↩',
    Return: '↩',
    Escape: '⎋',
    Tab: '⇥',
    Space: '␣',
};
/** Windows / Linux key names (more readable as text). */
exports.OTHER_KEY_MAP = {
    Meta: 'Ctrl',
    Alt: 'Alt',
    Shift: 'Shift',
    Control: 'Ctrl',
    Ctrl: 'Ctrl',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Backspace: 'Backspace',
    Delete: 'Delete',
    Enter: 'Enter',
    Return: 'Enter',
    Escape: 'Esc',
    Tab: 'Tab',
    Space: 'Space',
};
/** Format a single key name for display on the given platform. */
function formatKeyFor(key, isMac) {
    const keyMap = isMac ? exports.MAC_KEY_MAP : exports.OTHER_KEY_MAP;
    if (keyMap[key])
        return keyMap[key];
    // Single characters read better uppercased; F-keys and the like pass through.
    if (key.length === 1)
        return key.toUpperCase();
    return key;
}
/**
 * Format a key array for display. macOS joins with a space (`⌘ ⇧ K`);
 * every other platform joins with `+` (`Ctrl+Shift+K`).
 */
function formatShortcutKeysFor(keys, isMac, separator) {
    const sep = separator ?? (isMac ? ' ' : '+');
    return keys.map((key) => formatKeyFor(key, isMac)).join(sep);
}
/**
 * A key combination reduced to a canonical, order-independent string.
 *
 * `['Meta', 'Shift', 'k']` and `['Shift', 'Meta', 'k']` are the SAME chord -
 * the user held three keys down, and the order the recorder happened to read
 * them in is an implementation detail. Sorting is what makes them compare
 * equal.
 *
 * Case is preserved deliberately: the maps store `'k'`, and a shortcut is
 * matched against `event.key`, where `'k'` and `'K'` mean different things
 * (the second implies Shift).
 */
function normalizeShortcutKeys(keys) {
    return [...keys].sort().join('+');
}
/**
 * Whether two key combinations are the same chord, regardless of order.
 *
 * This is the ONLY correct comparison for "is this combination already taken".
 * An ordered compare (`a.every((k, i) => k === b[i])`) reports no conflict for
 * a reordered duplicate, so a collision check built on one passes while looking
 * validated - worse than having no check at all, because the user then trusts
 * it.
 */
function shortcutKeysEqual(a, b) {
    return a.length === b.length && normalizeShortcutKeys(a) === normalizeShortcutKeys(b);
}
/**
 * Chords the OS owns inside a text field, which Maestro must never bind.
 *
 * `Cmd/Ctrl+Shift+Arrow` extends a text selection to the top or bottom of the
 * field (and to the start or end of the line horizontally). A Maestro binding
 * on one of these wins over the native behavior everywhere, including in the
 * composer, so the user loses select-to-end in every input in the app and gets
 * an agent-navigation jump instead. There is no way to tell that apart from a
 * broken text box.
 *
 * `Meta` here covers `Ctrl` too - `eventMatchesShortcutKeys` treats them as one
 * modifier, so a single entry reserves the chord on every platform.
 */
exports.RESERVED_SHORTCUT_COMBOS = [
    { keys: ['Meta', 'Shift', 'ArrowUp'], reason: 'extends the text selection to the top' },
    { keys: ['Meta', 'Shift', 'ArrowDown'], reason: 'extends the text selection to the bottom' },
    {
        keys: ['Meta', 'Shift', 'ArrowLeft'],
        reason: 'extends the text selection to the start of the line',
    },
    {
        keys: ['Meta', 'Shift', 'ArrowRight'],
        reason: 'extends the text selection to the end of the line',
    },
];
/**
 * A chord reduced for reserved-combo comparison: Meta and Ctrl collapse to one
 * modifier, matching how `eventMatchesShortcutKeys` reads a real event. Without
 * the collapse, the Windows recording (`Ctrl+Shift+Down`) would slip past a
 * table written in terms of `Meta`.
 */
function canonicalReservedKeys(keys) {
    return [...keys]
        .map((k) => {
        const lower = k.toLowerCase();
        return lower === 'ctrl' || lower === 'control' || lower === 'command' ? 'meta' : lower;
    })
        .sort()
        .join('+');
}
/**
 * The reserved combo `keys` collides with, or null when the chord is free.
 *
 * Checked at BOTH ends: the recorder refuses a fresh binding, and the settings
 * migration strips one that is already persisted. The migration is the half
 * that is easy to skip and the half that matters to anyone who already bound
 * the chord - a recorder-only guard leaves their input boxes broken forever.
 */
function findReservedShortcutCombo(keys) {
    if (!keys?.length)
        return null;
    const canonical = canonicalReservedKeys(keys);
    return exports.RESERVED_SHORTCUT_COMBOS.find((c) => canonicalReservedKeys(c.keys) === canonical) ?? null;
}
