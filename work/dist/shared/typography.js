"use strict";
/**
 * Typography surfaces - the single registry of "what can carry its own font".
 *
 * Every consumer reads this rather than re-listing the six surfaces: the
 * Settings pickers, the CSS custom properties the renderer publishes, the
 * presets, the CLI verbs, and the web client. Adding another surface means
 * adding one entry here, not touching eight files that each know four of them.
 *
 * Two settings back each surface:
 *   - `fontKey`  - the family. Empty string means "inherit the interface font",
 *                  so a surface keeps following the UI until the user picks for
 *                  it specifically.
 *   - `sizeKey`  - the size in px. `0` means "inherit the interface size", for
 *                  the same reason. The interface surface itself is the base
 *                  and cannot inherit, so its size is always a real number.
 *
 * Sizes are stored WITHOUT the zoom applied. `fontZoom` is a separate
 * multiplier that Cmd+= / Cmd+- moves, so zooming scales every surface by the
 * same ratio, preserving whatever proportions the user set, and Cmd+Shift+0
 * restores them exactly instead of flattening them back to one size.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.BASE_FONT_SIZE_DEFAULT = exports.SURFACE_FONT_SIZE_MAX = exports.SURFACE_FONT_SIZE_MIN = exports.FONT_ZOOM_STEP = exports.FONT_ZOOM_DEFAULT = exports.FONT_ZOOM_MAX = exports.FONT_ZOOM_MIN = exports.MONO_ACCENT_VAR = exports.TYPOGRAPHY_SURFACE_LIST = exports.TYPOGRAPHY_SURFACE_SPECS = exports.INHERIT_INTERFACE = exports.INHERIT_TERMINAL = exports.TYPOGRAPHY_ROOTS = exports.TYPOGRAPHY_SURFACES = void 0;
exports.clampFontZoom = clampFontZoom;
exports.clampSurfaceFontSize = clampSurfaceFontSize;
exports.resolveSurfaceFontSize = resolveSurfaceFontSize;
exports.canInherit = canInherit;
exports.isTerminalInherit = isTerminalInherit;
exports.isInterfaceInherit = isInterfaceInherit;
exports.resolveInheritRoot = resolveInheritRoot;
exports.resolveInheritedFont = resolveInheritedFont;
exports.inheritValueForRoot = inheritValueForRoot;
exports.inheritOptionsForSurface = inheritOptionsForSurface;
exports.resolveTypographySurface = resolveTypographySurface;
/** Ordered so the Settings tab and the CLI list surfaces the same way. */
exports.TYPOGRAPHY_SURFACES = [
    'interface',
    'terminal',
    'chat',
    'filePreview',
    'fileEditor',
    'documentGraph',
];
/**
 * The two surfaces another surface may follow.
 *
 * They are the two typographic jobs the app actually has: `interface` is the
 * proportional reading face, `terminal` is the fixed-width working face. Every
 * other surface is one or the other, so pointing it at a root means the user
 * picks a face once and it propagates - rather than setting the same monospace
 * font in three places and keeping them in sync by hand.
 */
exports.TYPOGRAPHY_ROOTS = ['interface', 'terminal'];
/**
 * Sentinel stored in a surface's font setting to mean "follow the terminal".
 *
 * Deliberately NOT a bare empty string, which already means "follow the
 * interface" and must keep meaning that - every existing install stores `''`
 * on surfaces it has never customized, so re-pointing that value would silently
 * move them all onto the terminal font. Prefixed with `@` because a CSS
 * font-family can never begin with one, so this cannot collide with a real
 * font name a user types into the custom-font box.
 */
exports.INHERIT_TERMINAL = '@terminal';
/** Stored value meaning "follow the interface font". The historical default. */
exports.INHERIT_INTERFACE = '';
exports.TYPOGRAPHY_SURFACE_SPECS = {
    interface: {
        id: 'interface',
        label: 'Interface',
        fontKey: 'fontFamily',
        sizeKey: 'fontSize',
        fontVar: '--maestro-font-interface',
        sizeVar: '--maestro-size-interface',
        inheritsFrom: [],
        aliases: ['ui', 'app'],
        description: 'The whole app, and the proportional face other surfaces can follow.',
    },
    chat: {
        id: 'chat',
        label: 'AI Chat',
        fontKey: 'chatFontFamily',
        sizeKey: 'chatFontSize',
        fontVar: '--maestro-font-chat',
        sizeVar: '--maestro-size-chat',
        inheritsFrom: ['interface', 'terminal'],
        aliases: ['ai', 'transcript'],
        description: 'The AI transcript, in the main panel and in tiled panes.',
    },
    terminal: {
        id: 'terminal',
        label: 'Terminal',
        fontKey: 'terminalFontFamily',
        sizeKey: 'terminalFontSize',
        fontVar: '--maestro-font-terminal',
        sizeVar: '--maestro-size-terminal',
        // Only the interface. Terminal is itself a root, so letting it follow
        // another surface is what would open the door to a cycle.
        inheritsFrom: ['interface'],
        aliases: ['shell', 'command'],
        description: 'The command terminal, and the fixed-width face other surfaces can follow. A Nerd Font here gets shell prompt glyphs.',
    },
    filePreview: {
        id: 'filePreview',
        label: 'File Preview',
        fontKey: 'filePreviewFontFamily',
        sizeKey: 'filePreviewFontSize',
        fontVar: '--maestro-font-file-preview',
        sizeVar: '--maestro-size-file-preview',
        inheritsFrom: ['interface', 'terminal'],
        aliases: ['preview', 'reader'],
        description: 'A file being read.',
    },
    documentGraph: {
        id: 'documentGraph',
        label: 'Document Graph',
        fontKey: 'documentGraphFontFamily',
        sizeKey: 'documentGraphFontSize',
        fontVar: '--maestro-font-document-graph',
        sizeVar: '--maestro-size-document-graph',
        inheritsFrom: ['interface', 'terminal'],
        aliases: ['graph', 'mindmap', 'docgraph'],
        description: 'Node titles and previews in the document graph.',
    },
    fileEditor: {
        id: 'fileEditor',
        label: 'File Editor',
        fontKey: 'fileEditorFontFamily',
        sizeKey: 'fileEditorFontSize',
        fontVar: '--maestro-font-file-editor',
        sizeVar: '--maestro-size-file-editor',
        inheritsFrom: ['interface', 'terminal'],
        aliases: ['editor', 'edit'],
        description: 'A file being edited. Monospace keeps the gutter aligned with the text.',
    },
};
exports.TYPOGRAPHY_SURFACE_LIST = exports.TYPOGRAPHY_SURFACES.map((id) => exports.TYPOGRAPHY_SURFACE_SPECS[id]);
/**
 * CSS custom property carrying the font Tailwind's `font-mono` utility resolves
 * to. Distinct from any single surface: `font-mono` marks the ~200 places that
 * want a CODE face regardless of which surface they sit on - shortcut chips,
 * hashes, paths, inline code. Pinning it to a hard-coded stack meant none of
 * them followed the user's chosen monospace font.
 */
exports.MONO_ACCENT_VAR = '--maestro-font-mono';
/** Zoom multiplier bounds. Matches the old FONT_SIZE_MIN/MAX range at 14px base. */
exports.FONT_ZOOM_MIN = 0.6;
exports.FONT_ZOOM_MAX = 2.4;
exports.FONT_ZOOM_DEFAULT = 1;
exports.FONT_ZOOM_STEP = 0.1;
/** Per-surface size bounds, before zoom. */
exports.SURFACE_FONT_SIZE_MIN = 8;
exports.SURFACE_FONT_SIZE_MAX = 32;
/** The interface size a fresh install starts at, and what Reset restores. */
exports.BASE_FONT_SIZE_DEFAULT = 14;
/** Clamp a zoom multiplier and round it to one decimal so it stays legible. */
function clampFontZoom(zoom) {
    if (!Number.isFinite(zoom))
        return exports.FONT_ZOOM_DEFAULT;
    const clamped = Math.min(exports.FONT_ZOOM_MAX, Math.max(exports.FONT_ZOOM_MIN, zoom));
    return Math.round(clamped * 100) / 100;
}
/** Clamp a stored per-surface size. `0` passes through, meaning "inherit". */
function clampSurfaceFontSize(size) {
    if (!Number.isFinite(size) || size <= 0)
        return 0;
    return Math.min(exports.SURFACE_FONT_SIZE_MAX, Math.max(exports.SURFACE_FONT_SIZE_MIN, Math.round(size)));
}
/**
 * The size a surface renders at: its own size or the interface size when unset,
 * times the zoom.
 *
 * Rounded to one decimal rather than a whole pixel. Whole-pixel rounding makes
 * consecutive zoom steps collapse onto the same rendered size at small sizes
 * (11px at 1.0 and at 1.05 both round to 11), so a keypress appears to do
 * nothing; browsers accept fractional px and hint it themselves.
 */
function resolveSurfaceFontSize(surfaceSize, baseSize, zoom) {
    const base = baseSize > 0 ? baseSize : exports.BASE_FONT_SIZE_DEFAULT;
    const own = surfaceSize && surfaceSize > 0 ? surfaceSize : base;
    return Math.round(own * clampFontZoom(zoom) * 10) / 10;
}
/** Whether a surface may follow another - false only for `interface`. */
function canInherit(spec) {
    return spec.inheritsFrom.length > 0;
}
/** Whether a stored font value is the "follow the terminal" sentinel. */
function isTerminalInherit(value) {
    return (value ?? '').trim() === exports.INHERIT_TERMINAL;
}
/** Whether a stored font value means "follow the interface" (the empty default). */
function isInterfaceInherit(value) {
    return (value ?? '').trim() === '';
}
/**
 * Which root a surface is currently following, or null when it carries a font
 * of its own. Drives the picker's selected option and the CLI's readout.
 */
function resolveInheritRoot(value) {
    if (isTerminalInherit(value))
        return 'terminal';
    if (isInterfaceInherit(value))
        return 'interface';
    return null;
}
/**
 * The raw font value a surface should use, following at most one hop of
 * inheritance.
 *
 * Returns the STORED value, not a CSS stack - `resolveSurfaceFont` in
 * fontStack.ts still owns appending the fallback chain. Split that way because
 * the CLI and the Settings picker want to know which font was chosen, while
 * only the renderer needs it turned into something CSS can use.
 *
 * One hop is all that is needed and all that is allowed: `terminal` may only
 * follow `interface`, so a surface pointing at the terminal resolves in two
 * steps at most and can never revisit a surface it has already passed through.
 */
function resolveInheritedFont(surfaceFont, roots) {
    const value = (surfaceFont ?? '').trim();
    if (value && !isTerminalInherit(value))
        return value;
    if (isTerminalInherit(value)) {
        const terminal = (roots.terminal ?? '').trim();
        // The terminal may itself be following the interface, which is the second
        // and final hop. Falling through to the interface here rather than
        // returning empty is what stops a surface from losing its font entirely
        // when the terminal has not been customized.
        if (terminal && !isTerminalInherit(terminal))
            return terminal;
    }
    return (roots.interface ?? '').trim();
}
/** The stored value that points a surface at a given root. */
function inheritValueForRoot(root) {
    return root === 'terminal' ? exports.INHERIT_TERMINAL : exports.INHERIT_INTERFACE;
}
/**
 * The "follow another surface" entries a surface's picker should offer, in
 * order. Built here rather than in the component so the Settings picker and
 * the CLI cannot disagree about which roots a surface may follow.
 */
function inheritOptionsForSurface(spec) {
    return spec.inheritsFrom.map((root) => ({
        value: inheritValueForRoot(root),
        label: `Same as ${exports.TYPOGRAPHY_SURFACE_SPECS[root].label.toLowerCase()} font`,
        root,
    }));
}
/** Resolve a CLI/user-supplied surface name, accepting ids and aliases. */
function resolveTypographySurface(name) {
    const needle = name
        .trim()
        .toLowerCase()
        .replace(/[\s_-]/g, '');
    for (const spec of exports.TYPOGRAPHY_SURFACE_LIST) {
        if (spec.id.toLowerCase() === needle)
            return spec;
        if (spec.aliases.some((alias) => alias.toLowerCase().replace(/[\s_-]/g, '') === needle)) {
            return spec;
        }
    }
    return null;
}
