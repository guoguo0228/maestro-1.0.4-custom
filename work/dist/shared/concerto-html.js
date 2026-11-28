"use strict";
/** Shared URL contract for isolated Concerto HTML documents. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CONCERTO_DESIGNER_CHANNEL = exports.CONCERTO_HTML_SCHEME = void 0;
exports.isConcertoHtmlSurface = isConcertoHtmlSurface;
exports.buildConcertoHtmlUrl = buildConcertoHtmlUrl;
exports.buildConcertoHtmlHttpPath = buildConcertoHtmlHttpPath;
exports.parseConcertoHtmlUrl = parseConcertoHtmlUrl;
exports.isConcertoHtmlUrl = isConcertoHtmlUrl;
exports.CONCERTO_HTML_SCHEME = 'maestro-concerto';
exports.CONCERTO_DESIGNER_CHANNEL = 'maestro-concerto-designer-v1';
const CONCERTO_HTML_SURFACES = new Set([
    'movement',
    'cadenza',
    'visualization',
]);
function isConcertoHtmlSurface(value) {
    return typeof value === 'string' && CONCERTO_HTML_SURFACES.has(value);
}
function buildConcertoHtmlUrl(surface, id, revision) {
    const params = new URLSearchParams({ surface, id, revision: String(revision) });
    return `${exports.CONCERTO_HTML_SCHEME}://render/?${params.toString()}`;
}
/**
 * Path the embedded web server serves the same document from, for clients that
 * have no custom-scheme handler (the web-desktop browser bundle).
 *
 * `concertoToken` is a per-server secret that is deliberately NOT the web
 * server's master security token: the document is sandboxed but a sandboxed
 * frame may still navigate ITSELF, so an agent-authored mockup can read its own
 * URL and carry whatever is in it off the machine. Leaking a read-only key to
 * Concerto documents is survivable; leaking the token that grants full remote
 * control of Maestro is not.
 */
function buildConcertoHtmlHttpPath(concertoToken, surface, id, revision) {
    const params = new URLSearchParams({ surface, id, revision: String(revision) });
    return `/${concertoToken}/concerto/render?${params.toString()}`;
}
function parseConcertoHtmlUrl(value) {
    try {
        const url = new URL(value);
        if (url.protocol !== `${exports.CONCERTO_HTML_SCHEME}:` || url.hostname !== 'render')
            return null;
        const surface = url.searchParams.get('surface');
        const id = url.searchParams.get('id');
        if (!isConcertoHtmlSurface(surface) || !id)
            return null;
        return { surface, id };
    }
    catch {
        return null;
    }
}
function isConcertoHtmlUrl(value) {
    return !!value && value.startsWith(`${exports.CONCERTO_HTML_SCHEME}://`);
}
