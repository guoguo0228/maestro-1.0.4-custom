"use strict";
/**
 * Cross-host history collection for Director's Notes.
 *
 * Director's Notes aggregates the LOCAL history store (`userData/history/`),
 * which holds one file per agent this Maestro instance drives - including
 * agents whose process runs over SSH, because the run is still recorded here.
 *
 * What it never saw is the other half: work performed by a DIFFERENT Maestro
 * instance against the same project. That instance mirrors its entries into
 * `<project>/.maestro/history/history-<hostname>.jsonl` (see
 * `shared-history-manager.ts`), and the per-agent History panel already merges
 * those files. Without this module, the same runs the History panel shows are
 * invisible to every Director's Notes surface: the unified list, the graph,
 * Rich Mode stats, and the AI synopsis.
 *
 * This module walks every stored agent, resolves the DISTINCT set of shared
 * history locations they imply (an SSH remote's project dir, or a local project
 * dir), and reads foreign-host entries from each one exactly once. Many agents
 * usually share a project, so scope de-duplication is what keeps this to a
 * couple of SSH round trips rather than one per agent.
 *
 * Entries authored by THIS host are excluded at the file level by
 * `shared-history-manager` (it skips `history-<local hostname>.jsonl`), so a
 * mirrored copy of a local run can never be double counted.
 *
 * SSH scopes are read on a time budget. Every Director's Notes surface (list,
 * graph, Rich Mode stats, offset lookup) calls in here, several of them at once
 * when the modal opens, and an offline remote costs the 10s ConnectTimeout times
 * remote-fs's retries. Unbudgeted, one powered-off machine held every one of
 * those reads for 10-40s. Now a scope gets {@link SSH_SCOPE_BUDGET_MS}; past
 * that the caller takes the scope's last good read (or nothing) and the real
 * read finishes in the background for the next caller.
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
exports.SSH_SCOPE_FRESH_MS = exports.SSH_SCOPE_BUDGET_MS = void 0;
exports.resetSharedHistoryScopeCache = resetSharedHistoryScopeCache;
exports.sharedEntryAgentKey = sharedEntryAgentKey;
exports.sharedEntryAgentName = sharedEntryAgentName;
exports.hasSharedHistorySources = hasSharedHistorySources;
exports.collectSharedHistoryEntries = collectSharedHistoryEntries;
exports.materializeSharedHistoryFile = materializeSharedHistoryFile;
exports.prepareSharedHistoryForSynopsis = prepareSharedHistoryForSynopsis;
const path = __importStar(require("path"));
const fs = __importStar(require("fs/promises"));
const electron_1 = require("electron");
const logger_1 = require("./logger");
const sentry_1 = require("./sentry");
const stores_1 = require("../stores");
const getters_1 = require("../stores/getters");
const shared_history_manager_1 = require("../shared-history-manager");
const history_1 = require("../../shared/history");
const LOG_CONTEXT = '[DirectorNotes:SharedHistory]';
/** Filename of the merged foreign-host corpus handed to the synopsis agent. */
const SHARED_MANIFEST_FILENAME = 'director-notes-shared-history.json';
const EMPTY_COLLECTION = { entries: [], hosts: [], scopeCount: 0 };
/** How long one SSH scope may hold up a Director's Notes read. */
exports.SSH_SCOPE_BUDGET_MS = 3000;
/** How long a finished SSH read is reused before the remote is asked again. */
exports.SSH_SCOPE_FRESH_MS = 60000;
const sshScopeStates = new Map();
/** Drop every cached SSH scope read. Tests only. */
function resetSharedHistoryScopeCache() {
    sshScopeStates.clear();
}
/**
 * Read one SSH scope, but never wait longer than the budget for it.
 *
 * A fresh result is reused outright. Otherwise one read starts (or joins the
 * read already running) and races the budget; losing the race returns the
 * previous result, which is the "known degraded" answer: slightly stale counts
 * beat a dashboard frozen on a spinner.
 */
async function readSshScopeWithinBudget(scope, sshRemote, maxEntriesPerFile) {
    const key = `${scope.key}:${maxEntriesPerFile}`;
    let state = sshScopeStates.get(key);
    if (!state) {
        state = { entries: [], fetchedAt: 0, inFlight: null };
        sshScopeStates.set(key, state);
    }
    if (!state.inFlight && state.fetchedAt > 0 && Date.now() - state.fetchedAt < exports.SSH_SCOPE_FRESH_MS) {
        return state.entries;
    }
    let read = state.inFlight;
    if (!read) {
        const owner = state;
        read = owner.inFlight = (0, shared_history_manager_1.readRemoteEntriesSsh)(scope.dir, sshRemote, maxEntriesPerFile)
            .then((entries) => {
            owner.entries = entries;
            return entries;
        })
            .catch((error) => {
            void (0, sentry_1.captureException)(error, { operation: 'directorNotes:collectSharedHistory' });
            logger_1.logger.warn(`Failed to read shared history from ${scope.key}: ${error}`, LOG_CONTEXT);
            return owner.entries;
        })
            .finally(() => {
            owner.fetchedAt = Date.now();
            owner.inFlight = null;
        });
    }
    const fallback = state.entries;
    let timer;
    const budget = new Promise((resolve) => {
        timer = setTimeout(() => {
            logger_1.logger.debug(`Shared history from ${scope.key} is past its ${exports.SSH_SCOPE_BUDGET_MS}ms budget; using the last read`, LOG_CONTEXT);
            resolve(fallback);
        }, exports.SSH_SCOPE_BUDGET_MS);
    });
    try {
        return await Promise.race([read, budget]);
    }
    finally {
        clearTimeout(timer);
    }
}
/**
 * Namespaced agent key for a foreign entry.
 *
 * The remote Maestro's session ids live in a different namespace than ours, so
 * they are prefixed with the host. Without the prefix a foreign id could
 * collide with a local agent and silently fold two different agents' work into
 * one row.
 */
function sharedEntryAgentKey(entry) {
    const host = entry.hostname || 'unknown-host';
    return `shared:${host}:${entry.sessionId || 'unknown-agent'}`;
}
/** Display label for a foreign agent: its own name, qualified by the host. */
function sharedEntryAgentName(entry) {
    const host = entry.hostname || 'unknown host';
    const base = entry.sessionName || entry.sessionId?.substring(0, 8) || 'Agent';
    return `${base} (${host})`;
}
/**
 * Resolve the distinct shared-history locations implied by the stored agents.
 *
 * SSH agents contribute their remote project dir, but only when the user opted
 * into `syncHistory` - the same gate `buildSharedHistoryContext()` applies in
 * the renderer, so Director's Notes never reaches over a network the History
 * panel would not have reached over either.
 *
 * Local agents contribute their own project dir, which is where a peer that
 * SSH'd INTO this machine writes its mirror.
 */
function collectScopes() {
    const storedSessions = (0, stores_1.getSessionsStore)().get('sessions', []);
    const scopes = new Map();
    for (const session of storedSessions) {
        const ssh = session.sessionSshRemoteConfig;
        if (ssh?.enabled && ssh.remoteId && ssh.syncHistory) {
            const dir = session.cwd;
            if (!dir)
                continue;
            const key = `ssh:${ssh.remoteId}:${dir}`;
            if (!scopes.has(key))
                scopes.set(key, { key, sshRemoteId: ssh.remoteId, dir });
            continue;
        }
        const dir = session.projectRoot || session.cwd;
        if (!dir)
            continue;
        const key = `local:${dir}`;
        if (!scopes.has(key))
            scopes.set(key, { key, dir });
    }
    return Array.from(scopes.values());
}
/**
 * Cheap, network-free probe: could there be foreign-host history at all?
 *
 * An SSH scope counts as "could be" without contacting the host, because
 * answering properly means a round trip - which is exactly what the callers
 * use this probe to avoid on the common all-local setup. The local scopes are
 * a directory listing.
 *
 * Used to decide whether a cached aggregate (fingerprinted over LOCAL history
 * files only, so blind to shared entries) is still safe to serve.
 */
function hasSharedHistorySources() {
    for (const scope of collectScopes()) {
        if (scope.sshRemoteId)
            return true;
        if ((0, shared_history_manager_1.hasLocalSharedHistory)(scope.dir))
            return true;
    }
    return false;
}
/**
 * Read foreign-host history entries from every location the stored agents
 * imply, de-duplicated by entry id.
 *
 * Never throws: a shared-history read failing (remote down, dir missing, SSH
 * key rotated) must degrade Director's Notes to local-only, not break it.
 *
 * @param maxEntriesPerFile - Defaults to the user's `maxLogBuffer`, the same
 *   cap the History panel reads these files with.
 */
async function collectSharedHistoryEntries(maxEntriesPerFile = (0, history_1.resolveHistoryEntryLimit)((0, stores_1.getSettingsStore)().get('maxLogBuffer'))) {
    const scopes = collectScopes();
    if (scopes.length === 0)
        return EMPTY_COLLECTION;
    const perScope = await Promise.all(scopes.map(async (scope) => {
        try {
            if (scope.sshRemoteId) {
                const sshRemote = (0, getters_1.getSshRemoteById)(scope.sshRemoteId);
                if (!sshRemote)
                    return [];
                return await readSshScopeWithinBudget(scope, sshRemote, maxEntriesPerFile);
            }
            return (0, shared_history_manager_1.readRemoteEntriesLocal)(scope.dir, maxEntriesPerFile);
        }
        catch (error) {
            void (0, sentry_1.captureException)(error, { operation: 'directorNotes:collectSharedHistory' });
            logger_1.logger.warn(`Failed to read shared history from ${scope.key}: ${error}`, LOG_CONTEXT);
            return [];
        }
    }));
    const seenIds = new Set();
    const entries = [];
    const hosts = new Set();
    for (const scopeEntries of perScope) {
        for (const entry of scopeEntries) {
            if (!entry.id || seenIds.has(entry.id))
                continue;
            seenIds.add(entry.id);
            entries.push(entry);
            if (entry.hostname)
                hosts.add(entry.hostname);
        }
    }
    if (entries.length > 0) {
        logger_1.logger.debug(`Collected ${entries.length} shared entries from ${hosts.size} host(s) across ${scopes.length} scope(s)`, LOG_CONTEXT);
    }
    return { entries, hosts: Array.from(hosts).sort(), scopeCount: scopes.length };
}
/**
 * Write the in-window foreign-host entries to a local JSON file so the synopsis
 * agent can read them the same way it reads the per-agent history files.
 *
 * The synopsis prompt is a manifest of file PATHS, and the agent runs on this
 * machine - it cannot open a path on the remote host. Materializing the merged
 * entries locally keeps the prompt's one contract (here are files, go read
 * them) instead of inlining a second, differently-shaped data channel.
 *
 * Returns null when there is nothing in window, so callers can skip the
 * manifest section entirely.
 */
async function materializeSharedHistoryFile(entries, cutoffTime, hosts) {
    const inWindow = cutoffTime > 0 ? entries.filter((e) => e.timestamp >= cutoffTime) : entries;
    if (inWindow.length === 0)
        return null;
    const filePath = path.join(electron_1.app.getPath('userData'), SHARED_MANIFEST_FILENAME);
    // Newest first, matching the per-agent history files the agent also reads.
    const sorted = [...inWindow].sort((a, b) => b.timestamp - a.timestamp);
    try {
        await fs.writeFile(filePath, JSON.stringify({ entries: sorted }, null, 2), 'utf-8');
    }
    catch (error) {
        void (0, sentry_1.captureException)(error, { operation: 'directorNotes:materializeSharedHistory' });
        logger_1.logger.warn(`Failed to write shared history manifest file: ${error}`, LOG_CONTEXT);
        return null;
    }
    const hostsInWindow = hosts.length
        ? hosts
        : Array.from(new Set(sorted.map((e) => e.hostname).filter((h) => !!h))).sort();
    return { filePath, hosts: hostsInWindow, entryCount: sorted.length };
}
/**
 * Collect and materialize in one call - what both synopsis callers (desktop IPC
 * and the web/CLI callback) need.
 */
async function prepareSharedHistoryForSynopsis(cutoffTime) {
    const collection = await collectSharedHistoryEntries();
    if (collection.entries.length === 0)
        return null;
    return materializeSharedHistoryFile(collection.entries, cutoffTime, collection.hosts);
}
