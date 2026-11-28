"use strict";
/**
 * Web Login routes.
 *
 * The second factor on the web interface. The path token is the first: it is
 * what makes the URL unguessable, and it is also what a user pastes into a
 * group chat by accident. Login adds something the URL does not carry, and it
 * is what attributes a turn sent from a phone to a person rather than to "the
 * web".
 *
 * Routes (all under `/<token>/`, all left reachable by `web-login-hook.ts`):
 * - GET  /login       - the served form. Redirects home when there is no gate
 *                       or the browser already holds a session.
 * - POST /auth/login  - `{ username, password }` -> sets the session cookie.
 * - POST /auth/logout - revokes the session and clears the cookie.
 * - GET  /auth/me     - `{ required, user }` for the calling browser.
 *
 * The cookie header is hand-rolled rather than pulling in `@fastify/cookie`:
 * this is one `Set-Cookie` with fixed attributes, and the plugin's parsing half
 * would duplicate `readSessionCookie` in `web-login-policy.ts`.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthRoutes = exports.LOGIN_RATE_LIMIT = void 0;
exports.isSecureRequest = isSecureRequest;
exports.buildSessionCookie = buildSessionCookie;
exports.buildClearedSessionCookie = buildClearedSessionCookie;
const logger_1 = require("../../utils/logger");
const themes_1 = require("../../themes");
const getters_1 = require("../../stores/getters");
const webLogin_1 = require("../../../shared/webLogin");
const web_user_store_1 = require("../auth/web-user-store");
const web_login_policy_1 = require("../auth/web-login-policy");
const login_page_1 = require("../auth/login-page");
const LOG_CONTEXT = 'WebServer:Auth';
const FALLBACK_THEME_ID = 'dracula';
/**
 * A login attempt is the one route on the server worth guessing at, so it gets
 * a budget far tighter than the API default rather than inheriting it.
 */
exports.LOGIN_RATE_LIMIT = {
    max: 10,
    timeWindow: 60000,
};
/**
 * `Secure` is set ONLY for a request that arrived over https.
 *
 * The local server speaks plain HTTP on the LAN, and a `Secure` cookie is
 * simply dropped there - the browser would accept the login and then arrive at
 * the next request with no cookie, which reads as the password being wrong.
 * The cloudflared tunnel terminates TLS in front of us and says so with
 * `x-forwarded-proto`, which is the only case where the flag both applies and
 * can be honored.
 */
function isSecureRequest(request) {
    const forwarded = request.headers['x-forwarded-proto'];
    const proto = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    if (typeof proto === 'string' && proto.split(',')[0]?.trim().toLowerCase() === 'https') {
        return true;
    }
    return request.protocol === 'https';
}
/**
 * Build the `Set-Cookie` value for a session.
 *
 * `Path=/<token>` scopes the cookie to this server's token, so a second
 * Maestro reached through the same host and port (a tunnel, a reverse proxy)
 * cannot see it. `HttpOnly` keeps it away from any script the page runs, and
 * `SameSite=Strict` means a third-party page cannot drive the interface with
 * the user's own session. Pass `maxAgeSeconds: 0` to clear it.
 */
function buildSessionCookie(options) {
    const maxAge = options.maxAgeSeconds ?? Math.floor(web_user_store_1.WEB_SESSION_TTL_MS / 1000);
    const parts = [
        `${webLogin_1.WEB_LOGIN_COOKIE}=${encodeURIComponent(options.sessionId)}`,
        `Path=/${options.token}`,
        'HttpOnly',
        'SameSite=Strict',
        `Max-Age=${maxAge}`,
    ];
    if (options.secure)
        parts.push('Secure');
    return parts.join('; ');
}
/** The header that ends a session in the browser. */
function buildClearedSessionCookie(token, secure) {
    return buildSessionCookie({ token, sessionId: '', secure, maxAgeSeconds: 0 });
}
/** The user's active theme, or the bundled default when nothing resolves. */
function resolveActiveTheme() {
    let themeId = FALLBACK_THEME_ID;
    try {
        themeId = (0, getters_1.getSettingsStore)().get('activeThemeId', FALLBACK_THEME_ID);
    }
    catch {
        // Stores not initialized (tests, very early boot): the default is fine.
    }
    return (0, themes_1.getThemeById)(themeId) ?? (0, themes_1.getThemeById)(FALLBACK_THEME_ID);
}
class AuthRoutes {
    constructor(securityToken, rateLimit = exports.LOGIN_RATE_LIMIT) {
        this.securityToken = securityToken;
        this.rateLimit = rateLimit;
    }
    registerRoutes(server) {
        const token = this.securityToken;
        // The form. A browser that does not need it, or already holds a session,
        // is sent home rather than shown a box it cannot usefully fill in.
        server.get(`/${token}/${webLogin_1.WEB_LOGIN_PATHS.page}`, async (request, reply) => {
            const auth = (0, web_login_policy_1.resolveWebRequestAuth)(request);
            if (!auth.required || (0, web_login_policy_1.isWebRequestAuthorized)(auth)) {
                return reply.redirect(`/${token}/`, 302);
            }
            const nextParam = request.query?.next;
            return reply
                .type('text/html')
                .header('cache-control', 'no-store')
                .send((0, login_page_1.renderLoginPage)({
                token,
                theme: resolveActiveTheme(),
                hasUsers: (0, web_user_store_1.getWebUserStore)().hasUsers(),
                ...(typeof nextParam === 'string' ? { next: nextParam } : {}),
            }));
        });
        server.post(`/${token}/${webLogin_1.WEB_LOGIN_PATHS.login}`, { config: { rateLimit: { max: this.rateLimit.max, timeWindow: this.rateLimit.timeWindow } } }, async (request, reply) => {
            const body = (request.body ?? {});
            const username = typeof body.username === 'string' ? body.username : '';
            const password = typeof body.password === 'string' ? body.password : '';
            const result = await (0, web_user_store_1.getWebUserStore)().login(username, password);
            if (!result.ok) {
                logger_1.logger.warn(`Login refused (${result.reason})`, LOG_CONTEXT);
                return reply.code(401).send({ ok: false, reason: result.reason });
            }
            logger_1.logger.info(`Login accepted for "${result.user.username}"`, LOG_CONTEXT);
            return reply
                .header('set-cookie', buildSessionCookie({
                token,
                sessionId: result.sessionId,
                secure: isSecureRequest(request),
            }))
                .send({ ok: true, user: result.user });
        });
        server.post(`/${token}/${webLogin_1.WEB_LOGIN_PATHS.logout}`, async (request, reply) => {
            await (0, web_user_store_1.getWebUserStore)().logout((0, web_login_policy_1.readSessionCookie)(request));
            return reply
                .header('set-cookie', buildClearedSessionCookie(token, isSecureRequest(request)))
                .send({ ok: true });
        });
        // What the renderer asks when it wants to draw who is signed in. Answers
        // for maestro-cli too, where `user` is simply absent - it is admitted by
        // its secret, not signed in as somebody.
        server.get(`/${token}/${webLogin_1.WEB_LOGIN_PATHS.me}`, async (request, reply) => {
            const auth = (0, web_login_policy_1.resolveWebRequestAuth)(request);
            return reply
                .header('cache-control', 'no-store')
                .send({ required: auth.required, user: auth.user ?? null });
        });
        logger_1.logger.debug('Auth routes registered', LOG_CONTEXT);
    }
}
exports.AuthRoutes = AuthRoutes;
