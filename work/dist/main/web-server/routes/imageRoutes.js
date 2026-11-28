"use strict";
/**
 * Image Routes for Web Server
 *
 * Serves session image store files (pasted conversation screenshots) over HTTP
 * so the web-desktop browser bundle can render them.
 *
 * The Electron app loads those images through the `maestro-image://` protocol
 * handler registered in `src/main/index.ts`. A browser has no handler for the
 * scheme, so without this route every persisted image in a transcript renders
 * as a broken-image glyph on the web interface. The renderer rewrites
 * `maestro-image://store/<name>` to this route via `displayImageSrc()`.
 *
 * Routes:
 * - GET /$TOKEN/api/images/:name - one store image by basename
 *
 * The basename is validated by the same grammar the store itself enforces
 * (`sessionImageRefBasename`): lowercase-hex sha256 plus a known image
 * extension. Anything else is a 400, so the route can never read outside the
 * store directory. Images are content-addressed, so a hit is cached as
 * immutable; `private` keeps a shared cache from holding a token-protected
 * asset.
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.ImageRoutes = void 0;
const path = __importStar(require("path"));
const fsPromises = __importStar(require("fs/promises"));
const logger_1 = require("../../utils/logger");
const gitUtils_1 = require("../../../shared/gitUtils");
const sessionImageRefs_1 = require("../../../shared/sessionImageRefs");
const session_image_store_1 = require("../../storage/session-image-store");
const LOG_CONTEXT = 'WebServer:Images';
class ImageRoutes {
    constructor(securityToken) {
        this.securityToken = securityToken;
    }
    registerRoutes(server) {
        server.get(`/${this.securityToken}/api/${sessionImageRefs_1.SESSION_IMAGE_HTTP_SEGMENT}/:name`, async (request, reply) => {
            const { name } = request.params;
            // resolveToFilePath applies the store's own basename guard, so a
            // traversal attempt or a stray extension never maps to a path.
            const filePath = name ? (0, session_image_store_1.resolveToFilePath)(`${sessionImageRefs_1.SESSION_IMAGE_REF_PREFIX}${name}`) : null;
            if (!filePath) {
                return reply.code(400).type('text/plain').send('bad request');
            }
            try {
                const data = await fsPromises.readFile(filePath);
                return reply
                    .headers({
                    'content-type': (0, gitUtils_1.getImageMimeType)(path.extname(filePath)),
                    'cache-control': 'private, max-age=31536000, immutable',
                    'x-content-type-options': 'nosniff',
                })
                    .send(data);
            }
            catch (err) {
                if (err?.code === 'ENOENT') {
                    return reply.code(404).type('text/plain').send('not found');
                }
                throw err;
            }
        });
        logger_1.logger.debug('Image routes registered', LOG_CONTEXT);
    }
}
exports.ImageRoutes = ImageRoutes;
