"use strict";
/**
 * Web Login policy - is a login required, and who is this request?
 *
 * Every enforcement point (the served index, the REST routes, the media and
 * image routes, the WebSocket upgrade) asks these two questions and nothing
 * else, so they cannot drift on what "logged in" means.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.isWebLoginEnabled = isWebLoginEnabled;
exports.parseCookies = parseCookies;
exports.readSessionCookie = readSessionCookie;
exports.isCliRequest = isCliRequest;
exports.resolveWebRequestAuth = resolveWebRequestAuth;
exports.isWebRequestAuthorized = isWebRequestAuthorized;
const encoreFeatureDefaults_1 = require("../../../shared/encoreFeatureDefaults");
const webLogin_1 = require("../../../shared/webLogin");
const getters_1 = require("../../stores/getters");
const cli_secret_1 = require("./cli-secret");
const web_user_store_1 = require("./web-user-store");
/** The `webLogin` Encore flag, read live so a toggle takes effect on the next request. */
function isWebLoginEnabled() {
    try {
        return (0, encoreFeatureDefaults_1.resolveEncoreFeatures)((0, getters_1.getSettingsStore)().get('encoreFeatures')).webLogin === true;
    }
    catch {
        // Stores not initialized (tests, very early boot): no gate.
        return false;
    }
}
/** Minimal cookie header parse - the request carries at most a handful of cookies. */
function parseCookies(header) {
    const out = {};
    if (!header)
        return out;
    for (const part of header.split(';')) {
        const eq = part.indexOf('=');
        if (eq <= 0)
            continue;
        const name = part.slice(0, eq).trim();
        const value = part.slice(eq + 1).trim();
        if (!name)
            continue;
        try {
            out[name] = decodeURIComponent(value);
        }
        catch {
            out[name] = value;
        }
    }
    return out;
}
function readSessionCookie(request) {
    const header = request.headers.cookie;
    return parseCookies(Array.isArray(header) ? header.join('; ') : header)[webLogin_1.WEB_LOGIN_COOKIE];
}
/**
 * `maestro-cli` is admitted by the per-boot secret it reads from
 * `cli-server.json` and presents as a header, never by its peer address: the
 * Cloudflare tunnel and any local reverse proxy hand every remote request to
 * this server over a loopback connection, so "is it 127.0.0.1?" would admit
 * exactly the callers the gate exists to stop. See `cli-secret.ts`.
 */
function isCliRequest(request) {
    return (0, cli_secret_1.isCliSecret)(request.headers[webLogin_1.CLI_SECRET_HEADER]);
}
/**
 * One answer per request. `user` is set whenever a valid session cookie is
 * present, even when login is not required, so attribution keeps working for
 * a browser that signed in before the gate was switched off. A request is
 * AUTHORIZED when `!required || cli || user`.
 */
function resolveWebRequestAuth(request) {
    const sessionId = readSessionCookie(request);
    const user = (0, web_user_store_1.getWebUserStore)().resolveSession(sessionId);
    return {
        required: isWebLoginEnabled(),
        user,
        sessionId: user ? sessionId : undefined,
        cli: isCliRequest(request),
    };
}
function isWebRequestAuthorized(auth) {
    return !auth.required || auth.cli || auth.user !== undefined;
}
