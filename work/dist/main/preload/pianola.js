"use strict";
/**
 * Preload API for Pianola (autonomous manager agent).
 *
 * Provides the window.maestro.pianola namespace for managing auto-answer rules
 * and reading the decision audit log. All channels are gated in the main
 * process on the `pianola` Encore flag; when it is off they reject with
 * 'PianolaDisabled', which callers treat as "feature off".
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createPianolaApi = createPianolaApi;
const electron_1 = require("electron");
/**
 * Creates the Pianola API object for contextBridge exposure.
 */
function createPianolaApi() {
    return {
        /**
         * Read auto-answer rules. Returns { rules, malformed }: `malformed` is true
         * when the rules file exists but is unparseable, so the UI can warn instead
         * of silently showing "no rules" (and risking an overwrite).
         */
        getRules: () => electron_1.ipcRenderer.invoke('pianola:get-rules'),
        /** Persist the full rules list. Returns the validated, saved rules. */
        saveRules: (rules) => electron_1.ipcRenderer.invoke('pianola:save-rules', rules),
        /**
         * Read recent decision audit records (most recent last). Pass a limit to
         * tail the log; omit it for the full history.
         */
        getDecisions: (limit) => electron_1.ipcRenderer.invoke('pianola:get-decisions', limit),
        /** Read the staged learning suggestions (rule proposals + profile draft). */
        getSuggestions: () => electron_1.ipcRenderer.invoke('pianola:get-suggestions'),
        /** Approve a suggestion: persist a rule and/or a profile draft. Returns updated rules. */
        applySuggestion: (payload) => electron_1.ipcRenderer.invoke('pianola:apply-suggestion', payload),
        /**
         * Control the desktop supervised daemon (the watchers and orchestrations the
         * app keeps alive across crashes and restarts). Every channel returns a fresh
         * snapshot of persisted targets plus their live health.
         */
        supervisor: {
            /** List persisted supervised targets and their current health. */
            list: () => electron_1.ipcRenderer.invoke('pianola:supervisor-list'),
            /** Register a supervised target (id/createdAt filled in when omitted). */
            add: (target) => electron_1.ipcRenderer.invoke('pianola:supervisor-add', target),
            /** Enable or disable a target by id; the daemon reconciles immediately. */
            setEnabled: (id, enabled) => electron_1.ipcRenderer.invoke('pianola:supervisor-set-enabled', id, enabled),
            /** Remove a target by id; the daemon stops its child if running. */
            remove: (id) => electron_1.ipcRenderer.invoke('pianola:supervisor-remove', id),
        },
    };
}
