"use strict";
/**
 * Resolve the provider a Director's Notes synopsis run should spawn.
 *
 * Every synopsis surface (desktop IPC, web server callback, CLI through the web
 * server) funnels its `provider` value through here so "auto" means the same
 * thing everywhere and the availability error reads the same way.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveSynopsisProvider = resolveSynopsisProvider;
const directorNotesProvider_1 = require("../../shared/directorNotesProvider");
/**
 * Turn a requested provider (or the `'auto'` sentinel) into a concrete agent.
 *
 * Returns an `error` string instead of throwing because both callers hand it
 * straight back to the user as `SynopsisResult.error`.
 */
async function resolveSynopsisProvider(requested, agentDetector) {
    if ((0, directorNotesProvider_1.isAutoSynopsisProvider)(requested)) {
        const detected = await agentDetector.detectAgents();
        const availableIds = detected.filter((a) => a.available).map((a) => a.id);
        const picked = (0, directorNotesProvider_1.pickFirstAvailableProvider)(availableIds);
        if (!picked) {
            return {
                error: "No supported AI provider is installed for Director's Notes. Install one of: " +
                    `${directorNotesProvider_1.SYNOPSIS_PROVIDER_PREFERENCE.join(', ')}.`,
            };
        }
        return { provider: picked, auto: true };
    }
    const agent = await agentDetector.getAgent(requested);
    if (!agent || !agent.available) {
        return {
            error: `Agent "${requested}" is not available. Please install it or select a different provider in Settings > Director's Notes.`,
        };
    }
    return { provider: requested, auto: false };
}
