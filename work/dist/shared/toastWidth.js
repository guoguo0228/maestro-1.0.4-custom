"use strict";
/**
 * Toast width presets - controls how wide toast notifications render.
 *
 * 'small' preserves Maestro's original fixed sizing (320-400px). 'medium' and
 * 'large' scale the min/max pair up for users who want roomier notifications.
 * 'dynamic' has no fixed pixels: it matches the width of the side bar on the
 * toast's side (the Right Bar for a right corner, the Left Bar for a left one) so
 * the toast fills the same column and tracks the panel as the user resizes it.
 * Kept in shared/ so both the renderer settings store and the Toast component
 * can import the type, validator, and pixel dimensions without duplication.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.describeToastWidth = exports.getToastWidthDimensions = exports.TOAST_VIEWPORT_GUTTER = exports.TOAST_WIDTH_DIMENSIONS = exports.TOAST_WIDTH_LABELS = exports.isToastWidth = exports.TOAST_WIDTHS = void 0;
exports.TOAST_WIDTHS = ['small', 'medium', 'large', 'dynamic'];
const isToastWidth = (value) => typeof value === 'string' && exports.TOAST_WIDTHS.includes(value);
exports.isToastWidth = isToastWidth;
/**
 * Display name for each preset. Single source of truth so the Settings toggle
 * group and the preview toast fired when the setting changes never drift apart.
 */
exports.TOAST_WIDTH_LABELS = {
    small: 'Small',
    medium: 'Medium',
    large: 'Large',
    dynamic: 'Dynamic',
};
/**
 * Min/max width in px for each fixed preset. 'small' matches the legacy
 * hardcoded values so existing behavior is unchanged when the setting defaults
 * to small. 'dynamic' is intentionally absent - it derives its width from the
 * live Right Bar width via {@link getToastWidthDimensions}.
 */
exports.TOAST_WIDTH_DIMENSIONS = {
    small: { minWidth: 320, maxWidth: 400 },
    medium: { minWidth: 400, maxWidth: 560 },
    large: { minWidth: 480, maxWidth: 720 },
};
/**
 * Distance (px) the toast stack is inset from the window's right edge - it sits
 * at `right-4` (1rem). The Right Bar is flush to the window edge, so a 'dynamic'
 * toast needs this gutter mirrored on both sides: one to clear the window edge
 * on the right, one to leave a matching gap before the panel's left boundary.
 */
exports.TOAST_VIEWPORT_GUTTER = 16;
/**
 * Resolve the min/max width for a toast. Fixed presets return their static
 * dimensions; 'dynamic' pins both bounds to the side bar width less a
 * gutter on each side ({@link TOAST_VIEWPORT_GUTTER}) so the toast sits centered
 * in the column with even left/right padding instead of spilling past it. The
 * stored side bar width is its expanded size even while the panel is collapsed,
 * so the toast still matches what the column would be when opened, and it
 * re-resolves whenever the user drags the panel's resize handle.
 */
const getToastWidthDimensions = (width, sidePanelWidth) => {
    if (width === 'dynamic') {
        const dynamicWidth = Math.max(0, sidePanelWidth - 2 * exports.TOAST_VIEWPORT_GUTTER);
        return { minWidth: dynamicWidth, maxWidth: dynamicWidth };
    }
    return exports.TOAST_WIDTH_DIMENSIONS[width];
};
exports.getToastWidthDimensions = getToastWidthDimensions;
/**
 * One-line description of what a preset means in pixels, phrased for the
 * preview toast fired when the user picks a new width. Fixed presets quote
 * their min/max pair; 'dynamic' quotes the live side bar width it tracks.
 */
const describeToastWidth = (width, sidePanelWidth, sidePanelName = 'Right Bar') => {
    const { minWidth, maxWidth } = (0, exports.getToastWidthDimensions)(width, sidePanelWidth);
    if (width === 'dynamic') {
        return `Toasts now match the ${sidePanelName} width (${Math.round(minWidth)}px) and follow it as you resize the panel.`;
    }
    return `Toasts now render ${minWidth}-${maxWidth}px wide. This is what that looks like.`;
};
exports.describeToastWidth = describeToastWidth;
