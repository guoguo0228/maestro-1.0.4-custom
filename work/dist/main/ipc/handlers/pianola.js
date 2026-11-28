"use strict";
/**
 * Pianola IPC Handlers
 *
 * Exposes the Pianola rules CRUD and the decision audit log to the renderer.
 * Thin transport that delegates to the main-process store
 * (src/main/pianola/pianola-store-main.ts), which reads/writes the same files
 * the CLI watcher uses.
 *
 * Gated at the handler on `encoreFeatures.pianola`. Pianola can auto-send
 * messages to agents, so when the Encore flag is off every channel throws
 * `'PianolaDisabled'` rather than returning empty data - the renderer needs to
 * distinguish "feature off" from "no rules / no decisions yet". The gate runs
 * OUTSIDE withIpcErrorLogging so the sentinel is not logged as an unexpected
 * IPC failure.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerPianolaHandlers = registerPianolaHandlers;
const electron_1 = require("electron");
const ipcHandler_1 = require("../../utils/ipcHandler");
const pianola_store_main_1 = require("../../pianola/pianola-store-main");
const storage_1 = require("../../../shared/pianola/storage");
const uuid_1 = require("../../../shared/uuid");
const LOG_CONTEXT = '[Pianola]';
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
const handlerOpts = (operation) => ({
    context: LOG_CONTEXT,
    operation,
});
/**
 * Returns true only when `encoreFeatures.pianola` is explicitly enabled. Read on
 * every call so a toggle change takes effect without an app restart.
 */
function isPianolaEnabled(settingsStore) {
    const ef = (settingsStore.get('encoreFeatures') ?? {});
    return ef.pianola === true;
}
/**
 * Register the Pianola IPC handlers.
 */
function registerPianolaHandlers(deps) {
    const { settingsStore, supervisor } = deps;
    /** Current persisted targets + live health, returned by every supervisor channel. */
    const snapshot = () => ({
        targets: (0, pianola_store_main_1.readSupervisorTargets)(),
        health: supervisor.getHealth(),
    });
    const wrappedGetRules = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getRules'), 
    // Returns { rules, malformed } so the UI can warn before overwriting a
    // corrupt hand-edited file rather than silently showing "no rules".
    async () => (0, pianola_store_main_1.readRulesResult)());
    const wrappedSaveRules = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('saveRules'), 
    // writeRules validates the untrusted payload at the persistence boundary.
    async (rules) => (0, pianola_store_main_1.writeRules)(rules));
    const wrappedGetDecisions = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getDecisions'), async (limit) => (0, pianola_store_main_1.readDecisions)(limit));
    const wrappedGetSuggestions = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('getSuggestions'), async () => (0, pianola_store_main_1.readSuggestions)());
    const wrappedApplySuggestion = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('applySuggestion'), 
    // Approving a suggestion only writes config: an approved rule is appended to
    // the rules file (still subject to decide() at runtime, so high-risk always
    // escalates), and an approved profile draft is persisted. Nothing here ever
    // auto-answers or bypasses the policy.
    async (raw) => {
        if (!isRecord(raw))
            throw new Error('InvalidSuggestionPayload');
        let rules = (0, pianola_store_main_1.readRulesResult)().rules;
        if (raw.rule !== undefined) {
            const rule = (0, storage_1.validatePianolaRule)(raw.rule);
            if (!rule)
                throw new Error('InvalidSuggestionRule');
            const idx = rules.findIndex((r) => r.id === rule.id);
            const next = idx >= 0 ? rules.map((r, i) => (i === idx ? rule : r)) : [...rules, rule];
            rules = (0, pianola_store_main_1.writeRules)(next);
            // Best-effort: drop the now-applied proposal from staging so a
            // refresh does not re-surface an already-approved suggestion. A
            // staging-prune failure must never fail the apply (the rule is
            // already persisted above).
            try {
                const staged = (0, pianola_store_main_1.readSuggestions)();
                (0, pianola_store_main_1.writeSuggestions)({
                    ...staged,
                    proposals: staged.proposals.filter((p) => p.id !== rule.id),
                });
            }
            catch {
                // Ignore: staging is advisory; the persisted rule is authoritative.
            }
        }
        if (isRecord(raw.profile) && typeof raw.profile.text === 'string') {
            const projectPath = typeof raw.profile.projectPath === 'string' ? raw.profile.projectPath : undefined;
            (0, pianola_store_main_1.setProfile)({ profile: raw.profile.text, updatedAt: Date.now() }, projectPath);
        }
        return { rules };
    });
    const wrappedSupervisorList = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('supervisorList'), async () => snapshot());
    const wrappedSupervisorAdd = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('supervisorAdd'), 
    // Validate the untrusted target at this boundary; fill id/createdAt/enabled
    // when the caller omits them, then upsert and reconcile so the new child
    // spawns without waiting for the file-watch debounce.
    async (raw) => {
        const candidate = isRecord(raw) ? { ...raw } : {};
        if (typeof candidate.id !== 'string' || candidate.id.length === 0) {
            candidate.id = (0, uuid_1.generateUUID)();
        }
        if (typeof candidate.createdAt !== 'number')
            candidate.createdAt = Date.now();
        if (candidate.enabled === undefined)
            candidate.enabled = true;
        const target = (0, storage_1.validatePianolaSupervisedTarget)(candidate);
        if (!target)
            throw new Error('InvalidSupervisedTarget');
        (0, pianola_store_main_1.upsertSupervisorTarget)(target);
        supervisor.reconcile();
        return snapshot();
    });
    const wrappedSupervisorSetEnabled = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('supervisorSetEnabled'), async (id, enabled) => {
        if (typeof id !== 'string' || id.length === 0)
            throw new Error('InvalidTargetId');
        if (typeof enabled !== 'boolean')
            throw new Error('InvalidEnabledFlag');
        const current = (0, pianola_store_main_1.readSupervisorTargets)().find((t) => t.id === id);
        if (!current)
            throw new Error('SupervisedTargetNotFound');
        (0, pianola_store_main_1.upsertSupervisorTarget)({ ...current, enabled });
        supervisor.reconcile();
        return snapshot();
    });
    const wrappedSupervisorRemove = (0, ipcHandler_1.withIpcErrorLogging)(handlerOpts('supervisorRemove'), async (id) => {
        if (typeof id !== 'string' || id.length === 0)
            throw new Error('InvalidTargetId');
        (0, pianola_store_main_1.removeSupervisorTarget)(id);
        supervisor.reconcile();
        return snapshot();
    });
    electron_1.ipcMain.handle('pianola:get-rules', async (event) => {
        if (!isPianolaEnabled(settingsStore))
            throw new Error('PianolaDisabled');
        return wrappedGetRules(event);
    });
    electron_1.ipcMain.handle('pianola:save-rules', async (event, rules) => {
        if (!isPianolaEnabled(settingsStore))
            throw new Error('PianolaDisabled');
        return wrappedSaveRules(event, rules);
    });
    electron_1.ipcMain.handle('pianola:get-decisions', async (event, limit) => {
        if (!isPianolaEnabled(settingsStore))
            throw new Error('PianolaDisabled');
        return wrappedGetDecisions(event, limit);
    });
    electron_1.ipcMain.handle('pianola:get-suggestions', async (event) => {
        if (!isPianolaEnabled(settingsStore))
            throw new Error('PianolaDisabled');
        return wrappedGetSuggestions(event);
    });
    electron_1.ipcMain.handle('pianola:apply-suggestion', async (event, payload) => {
        if (!isPianolaEnabled(settingsStore))
            throw new Error('PianolaDisabled');
        return wrappedApplySuggestion(event, payload);
    });
    electron_1.ipcMain.handle('pianola:supervisor-list', async (event) => {
        if (!isPianolaEnabled(settingsStore))
            throw new Error('PianolaDisabled');
        return wrappedSupervisorList(event);
    });
    electron_1.ipcMain.handle('pianola:supervisor-add', async (event, target) => {
        if (!isPianolaEnabled(settingsStore))
            throw new Error('PianolaDisabled');
        return wrappedSupervisorAdd(event, target);
    });
    electron_1.ipcMain.handle('pianola:supervisor-set-enabled', async (event, id, enabled) => {
        if (!isPianolaEnabled(settingsStore))
            throw new Error('PianolaDisabled');
        return wrappedSupervisorSetEnabled(event, id, enabled);
    });
    electron_1.ipcMain.handle('pianola:supervisor-remove', async (event, id) => {
        if (!isPianolaEnabled(settingsStore))
            throw new Error('PianolaDisabled');
        return wrappedSupervisorRemove(event, id);
    });
}
