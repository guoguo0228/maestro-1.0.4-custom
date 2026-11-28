"use strict";
/**
 * Concerto Routes for Web Server
 *
 * Serves agent-authored Concerto HTML documents (Movement panels and Cadenza
 * cards) over HTTP so the web-desktop browser bundle can render them.
 *
 * The Electron app reaches the same documents through the `maestro-concerto://`
 * protocol handler registered in `src/main/index.ts`. A browser has no such
 * handler, so without this route every HTML Movement renders as a blank iframe
 * in web-desktop (see issue #1442).
 *
 * Routes:
 * - GET /$CONCERTO_TOKEN/concerto/render?surface=&id=&revision= - one document
 *
 * The path carries a dedicated per-server token rather than the web server's
 * master security token. Documents are sandboxed, but a sandboxed frame can
 * still navigate itself, so an agent-authored mockup can exfiltrate anything in
 * its own URL. See `buildConcertoHtmlHttpPath` in shared/concerto-html.ts.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ConcertoRoutes = void 0;
const logger_1 = require("../../utils/logger");
const concerto_html_1 = require("../../concerto-html");
const concerto_html_2 = require("../../../shared/concerto-html");
const LOG_CONTEXT = 'WebServer:Concerto';
class ConcertoRoutes {
    constructor(concertoToken) {
        this.concertoToken = concertoToken;
    }
    registerRoutes(server) {
        server.get(`/${this.concertoToken}/concerto/render`, async (request, reply) => {
            const { surface, id } = request.query;
            if (!(0, concerto_html_2.isConcertoHtmlSurface)(surface) || !id) {
                return reply.code(400).type('text/plain').send('bad request');
            }
            const body = (0, concerto_html_1.getConcertoHtmlDocumentBody)(surface, id);
            if (body === null) {
                return reply.code(404).type('text/plain').send('not found');
            }
            return reply.headers((0, concerto_html_1.concertoHtmlResponseHeaders)(surface)).send(body);
        });
        logger_1.logger.debug('Concerto routes registered', LOG_CONTEXT);
    }
}
exports.ConcertoRoutes = ConcertoRoutes;
