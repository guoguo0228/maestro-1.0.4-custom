"use strict";
/**
 * Font-detection result types, shared by the main-process probe and the
 * renderer that consumes it.
 *
 * The `source` field is the important part. Detection has three tiers and only
 * the first two actually enumerate the machine; the third is a hard-coded guess
 * used when nothing else worked. A caller that cannot tell them apart will
 * cheerfully annotate Arial "(Not Found)" on a Mac that has Arial, because the
 * fallback list happens not to mention it - which reads to the user as a broken
 * feature rather than as failed detection.
 *
 * So: a result whose source is `fallback` means "we do not know what is
 * installed", NOT "these seven fonts are what is installed". The UI must
 * suppress availability annotations entirely in that case.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.FALLBACK_SYSTEM_FONTS = void 0;
exports.fallbackFontResult = fallbackFontResult;
exports.describeFontDetection = describeFontDetection;
/**
 * Last-resort list. Deliberately NOT presented as "what is installed" - see the
 * module comment. These are the faces most likely to exist somewhere, used only
 * so the picker has something to show.
 */
exports.FALLBACK_SYSTEM_FONTS = [
    'Monaco',
    'Menlo',
    'Courier New',
    'Consolas',
    'Roboto Mono',
    'Fira Code',
    'JetBrains Mono',
];
function fallbackFontResult(reason) {
    return {
        fonts: exports.FALLBACK_SYSTEM_FONTS,
        source: 'fallback',
        reliable: false,
        reason,
    };
}
/** Human sentence for the Settings hint under a font picker. */
function describeFontDetection(result) {
    switch (result.source) {
        case 'local-font-access':
            return `${result.fonts.length} installed fonts detected.`;
        case 'fc-list':
            return `${result.fonts.length} installed fonts detected via fontconfig.`;
        case 'fallback':
            return "Couldn't read the installed font list, so fonts aren't marked available or missing. Bundled fonts always work.";
    }
}
