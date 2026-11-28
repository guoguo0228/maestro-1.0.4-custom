"use strict";
/**
 * Toast position presets - which window corner the toast stack is pinned to.
 *
 * The stack always grows AWAY from its corner: a bottom corner stacks upward, a
 * top corner stacks downward, and the newest toast sits nearest the corner in
 * both cases. Kept in shared/ beside `toastWidth.ts` so the settings store, the
 * Settings panel, and the Toast component share one type, validator, and label
 * set without duplication.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.describeToastPosition = exports.TOAST_STACK_GAP = exports.TOAST_BOTTOM_OFFSET = exports.TOAST_TAB_STRIP_CLEARANCE = exports.TOAST_TOP_OFFSET = exports.toastSidePanel = exports.isLeftToastPosition = exports.isTopToastPosition = exports.TOAST_POSITION_LABELS = exports.isToastPosition = exports.DEFAULT_TOAST_POSITION = exports.TOAST_POSITIONS = void 0;
exports.TOAST_POSITIONS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
/** Maestro's historical placement, and the default for new installs. */
exports.DEFAULT_TOAST_POSITION = 'bottom-right';
const isToastPosition = (value) => typeof value === 'string' && exports.TOAST_POSITIONS.includes(value);
exports.isToastPosition = isToastPosition;
/**
 * Display name for each preset. Single source of truth so the Settings toggle
 * group and the preview toast fired when the setting changes never drift apart.
 */
exports.TOAST_POSITION_LABELS = {
    'top-left': 'Top Left',
    'top-right': 'Top Right',
    'bottom-left': 'Bottom Left',
    'bottom-right': 'Bottom Right',
};
const isTopToastPosition = (position) => position === 'top-left' || position === 'top-right';
exports.isTopToastPosition = isTopToastPosition;
const isLeftToastPosition = (position) => position === 'top-left' || position === 'bottom-left';
exports.isLeftToastPosition = isLeftToastPosition;
/**
 * The side bar a 'dynamic' width toast matches: the one on the toast's side.
 * A left-corner toast sized to the Right Bar would spill past the Left Bar
 * column it sits over, so each side tracks its own panel.
 */
const toastSidePanel = (position, widths) => (0, exports.isLeftToastPosition)(position)
    ? { width: widths.leftSidebarWidth, name: 'Left Bar' }
    : { width: widths.rightPanelWidth, name: 'Right Bar' };
exports.toastSidePanel = toastSidePanel;
/**
 * Distance (px) a top-anchored stack sits below the window top. The custom
 * title bar is `h-10` (40px) and holds the macOS traffic lights on the left, so
 * a toast pinned any higher would cover the window controls. The extra 8px
 * matches the gap between stacked toasts.
 */
exports.TOAST_TOP_OFFSET = 48;
/**
 * Band (px) at the top of the window the stack never paints over when it
 * would cover primary navigation: the 40px title bar, the Right Bar's 64px
 * Files / History / Auto Run tab strip (`h-16`), and an 8px gap. It applies
 * only to a right-side stack while the Right Bar is open: a bottom stack never
 * grows above it (overflow scrolls inside the stack), and a top stack starts
 * below it. Any other stack clears only the title bar (`TOAST_TOP_OFFSET`).
 */
exports.TOAST_TAB_STRIP_CLEARANCE = 112;
/**
 * Distance (px) a bottom-anchored stack sits above the window bottom when
 * nothing needs to be cleared. Matches the gap between stacked toasts.
 */
exports.TOAST_BOTTOM_OFFSET = 8;
/** Gap (px) between stacked toasts. */
exports.TOAST_STACK_GAP = 8;
/** One-line description for the preview toast fired when the position changes. */
const describeToastPosition = (position) => (0, exports.isTopToastPosition)(position)
    ? `Toasts now appear in the ${exports.TOAST_POSITION_LABELS[position].toLowerCase()} corner and stack downward.`
    : `Toasts now appear in the ${exports.TOAST_POSITION_LABELS[position].toLowerCase()} corner and stack upward.`;
exports.describeToastPosition = describeToastPosition;
