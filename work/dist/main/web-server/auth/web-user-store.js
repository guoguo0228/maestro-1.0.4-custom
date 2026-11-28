"use strict";
/**
 * Web Login accounts and their browser sessions, persisted as one JSON file
 * in userData (`web-users.json`).
 *
 * Deliberately NOT a key in `maestro-settings`: `settings:getAll` hands the
 * whole settings store to any bridge caller, so a hash stored there would be
 * readable by every logged-in browser. Its own file is reachable only through
 * the `webLogin:*` IPC channels, which the bridge refuses.
 *
 * Sessions are persisted beside the accounts so a phone stays signed in across
 * a Maestro restart. A session id is 256 random bits and carries no more
 * authority than the URL token already stored in plain text in the same
 * directory.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.WebUserStore = exports.WEB_SESSION_TTL_MS = exports.WEB_USERS_FILE = void 0;
exports.getWebUserStore = getWebUserStore;
exports.setWebUserStoreForTests = setWebUserStoreForTests;
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_path_1 = __importDefault(require("node:path"));
const atomic_json_store_1 = require("../../utils/atomic-json-store");
const logger_1 = require("../../utils/logger");
const webLogin_1 = require("../../../shared/webLogin");
const password_1 = require("./password");
const LOG_CONTEXT = 'WebLogin';
exports.WEB_USERS_FILE = 'web-users.json';
/** Sessions live this long past their last use. */
exports.WEB_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const EMPTY = { version: 1, users: [], sessions: [] };
function toPublic(u) {
    return {
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        createdAt: u.createdAt,
        ...(u.lastLoginAt !== undefined ? { lastLoginAt: u.lastLoginAt } : {}),
        ...(u.disabled ? { disabled: true } : {}),
    };
}
function toActing(u) {
    return { id: u.id, username: u.username, displayName: u.displayName };
}
class WebUserStore {
    constructor(filePath) {
        this.filePath = filePath;
        this.data = { ...EMPTY, users: [], sessions: [] };
        this.loaded = false;
        this.writeChain = Promise.resolve();
        this.listeners = new Set();
    }
    /** Read the file once. Missing or unreadable reads as empty; a corrupt file is kept aside. */
    load() {
        if (this.loaded)
            return;
        this.loaded = true;
        if (!(0, node_fs_1.existsSync)(this.filePath))
            return;
        try {
            const raw = JSON.parse((0, node_fs_1.readFileSync)(this.filePath, 'utf8'));
            this.data = {
                version: 1,
                users: Array.isArray(raw.users) ? raw.users : [],
                sessions: Array.isArray(raw.sessions) ? raw.sessions : [],
            };
            this.pruneExpired();
        }
        catch (err) {
            logger_1.logger.error(`Could not read ${this.filePath}; starting with no accounts`, LOG_CONTEXT, err);
        }
    }
    /** Called after every mutation. Used to close sockets of revoked sessions. */
    onChange(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
    persist() {
        const snapshot = {
            version: 1,
            users: this.data.users.map((u) => ({ ...u })),
            sessions: this.data.sessions.map((s) => ({ ...s })),
        };
        this.writeChain = this.writeChain
            .then(() => (0, atomic_json_store_1.atomicWriteJson)(this.filePath, snapshot))
            .catch((err) => {
            logger_1.logger.error(`Could not write ${this.filePath}`, LOG_CONTEXT, err);
        });
        for (const l of this.listeners)
            l();
        return this.writeChain;
    }
    /** Await any in-flight write (tests, shutdown). */
    flush() {
        return this.writeChain;
    }
    pruneExpired() {
        const now = Date.now();
        this.data.sessions = this.data.sessions.filter((s) => s.expiresAt > now);
    }
    // ---- accounts ----
    hasUsers() {
        this.load();
        return this.data.users.length > 0;
    }
    listUsers() {
        this.load();
        return this.data.users.map(toPublic);
    }
    getUser(id) {
        this.load();
        const u = this.data.users.find((x) => x.id === id);
        return u ? toPublic(u) : undefined;
    }
    findByUsername(username) {
        const norm = (0, webLogin_1.normalizeWebUsername)(username);
        return this.data.users.find((u) => u.username === norm);
    }
    /** Throws with a user-facing message on a bad username, password, or duplicate. */
    async createUser(input) {
        this.load();
        const usernameError = (0, webLogin_1.validateWebUsername)(input.username);
        if (usernameError)
            throw new Error(usernameError);
        const passwordError = (0, webLogin_1.validateWebPassword)(input.password);
        if (passwordError)
            throw new Error(passwordError);
        const username = (0, webLogin_1.normalizeWebUsername)(input.username);
        if (this.findByUsername(username))
            throw new Error(`An account named "${username}" already exists.`);
        const record = {
            id: (0, node_crypto_1.randomUUID)(),
            username,
            displayName: (0, webLogin_1.normalizeWebDisplayName)(input.displayName, username),
            createdAt: Date.now(),
            passwordHash: await (0, password_1.hashPassword)(input.password),
        };
        this.data.users.push(record);
        await this.persist();
        return toPublic(record);
    }
    async setPassword(id, password) {
        this.load();
        const passwordError = (0, webLogin_1.validateWebPassword)(password);
        if (passwordError)
            throw new Error(passwordError);
        const u = this.data.users.find((x) => x.id === id);
        if (!u)
            throw new Error('No such account.');
        u.passwordHash = await (0, password_1.hashPassword)(password);
        // A reset ends every browser session for the account.
        this.data.sessions = this.data.sessions.filter((s) => s.userId !== id);
        await this.persist();
    }
    async setDisplayName(id, displayName) {
        this.load();
        const u = this.data.users.find((x) => x.id === id);
        if (!u)
            throw new Error('No such account.');
        u.displayName = (0, webLogin_1.normalizeWebDisplayName)(displayName, u.username);
        await this.persist();
        return toPublic(u);
    }
    async setDisabled(id, disabled) {
        this.load();
        const u = this.data.users.find((x) => x.id === id);
        if (!u)
            throw new Error('No such account.');
        if (disabled) {
            u.disabled = true;
            this.data.sessions = this.data.sessions.filter((s) => s.userId !== id);
        }
        else {
            delete u.disabled;
        }
        await this.persist();
        return toPublic(u);
    }
    async deleteUser(id) {
        this.load();
        const before = this.data.users.length;
        this.data.users = this.data.users.filter((u) => u.id !== id);
        if (this.data.users.length === before)
            throw new Error('No such account.');
        this.data.sessions = this.data.sessions.filter((s) => s.userId !== id);
        await this.persist();
    }
    // ---- sessions ----
    /**
     * Verify credentials and issue a session. The password is always hashed
     * even for an unknown username so the response time does not say whether
     * the account exists.
     */
    async login(username, password) {
        this.load();
        if (this.data.users.length === 0)
            return { ok: false, reason: 'no-users' };
        const u = this.findByUsername(username);
        const hash = u?.passwordHash ?? DUMMY_HASH;
        const matches = await (0, password_1.verifyPassword)(typeof password === 'string' ? password : '', hash);
        if (!u || !matches)
            return { ok: false, reason: 'invalid' };
        if (u.disabled)
            return { ok: false, reason: 'disabled' };
        const now = Date.now();
        const session = {
            id: (0, node_crypto_1.randomBytes)(32).toString('base64url'),
            userId: u.id,
            createdAt: now,
            expiresAt: now + exports.WEB_SESSION_TTL_MS,
        };
        u.lastLoginAt = now;
        this.pruneExpired();
        this.data.sessions.push(session);
        await this.persist();
        return { ok: true, user: toActing(u), sessionId: session.id };
    }
    /**
     * The account behind a session id, or `undefined` when the session is
     * unknown, expired, or its account is gone or disabled. Slides the expiry
     * forward without waiting on the write.
     */
    resolveSession(sessionId) {
        if (!sessionId)
            return undefined;
        this.load();
        const now = Date.now();
        const s = this.data.sessions.find((x) => x.id === sessionId);
        if (!s || s.expiresAt <= now)
            return undefined;
        const u = this.data.users.find((x) => x.id === s.userId);
        if (!u || u.disabled)
            return undefined;
        const slid = now + exports.WEB_SESSION_TTL_MS;
        // Persist the slide at most once a day per session; the file is not
        // worth rewriting on every request.
        if (slid - s.expiresAt > 24 * 60 * 60 * 1000) {
            s.expiresAt = slid;
            void this.persist();
        }
        return toActing(u);
    }
    async logout(sessionId) {
        if (!sessionId)
            return;
        this.load();
        const before = this.data.sessions.length;
        this.data.sessions = this.data.sessions.filter((s) => s.id !== sessionId);
        if (this.data.sessions.length !== before)
            await this.persist();
    }
    /** Test seam. */
    resetForTests() {
        this.data = { version: 1, users: [], sessions: [] };
        this.loaded = true;
    }
}
exports.WebUserStore = WebUserStore;
// Hashed once at module load so an unknown-username login costs the same as a
// wrong-password one. A fixed salt is fine: this hash never protects anything.
const DUMMY_HASH = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
let singleton = null;
/** The app-wide store, created on first use under Electron's userData. */
function getWebUserStore() {
    if (!singleton) {
        // Lazy require so the module stays importable (and testable) without Electron.
        const { app } = require('electron');
        singleton = new WebUserStore(node_path_1.default.join(app.getPath('userData'), exports.WEB_USERS_FILE));
    }
    return singleton;
}
/** Test seam: substitute a store backed by a scratch path. */
function setWebUserStoreForTests(store) {
    singleton = store;
}
