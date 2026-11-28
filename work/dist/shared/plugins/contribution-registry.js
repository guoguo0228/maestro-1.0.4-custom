"use strict";
/**
 * Generalized contribution-registry substrate (pure, bundle-safe).
 *
 * ONE merge contract for every plugin-extensible surface (themes, prompts,
 * commands, docked panels, sidebar items, ...), generalizing the two seams that
 * already work end-to-end: the ThemeContribution merge and createAgentRegistry's
 * collision rule. The contract:
 *  - ids are namespaced `<pluginId>/<localId>` for plugin entries, bare for built-ins;
 *  - BUILT-IN ALWAYS WINS a collision (a plugin can never shadow or impersonate a
 *    first-party surface), and an earlier plugin wins over a later duplicate;
 *  - a dropped entry is recorded as an error, never thrown - one bad item never
 *    breaks the surface;
 *  - every entry carries non-suppressible provenance so the UI can always show
 *    where a surface came from (anti-impersonation).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.mergeContributions = mergeContributions;
exports.mergedItems = mergedItems;
/**
 * Merge built-in entries with plugin-contributed entries under the shared
 * contract above. Pure and deterministic.
 */
function mergeContributions(builtins, pluginEntries) {
    const errors = [];
    const byId = new Map();
    for (const b of builtins) {
        byId.set(b.id, { item: b, provenance: { source: 'builtin' } });
    }
    for (const { pluginId, items } of pluginEntries) {
        for (const item of items) {
            const existing = byId.get(item.id);
            if (existing) {
                errors.push(existing.provenance.source === 'builtin'
                    ? `plugin "${pluginId}" entry "${item.id}" collides with a built-in and was dropped`
                    : `plugin "${pluginId}" entry "${item.id}" duplicates another contribution and was dropped`);
                continue;
            }
            byId.set(item.id, { item, provenance: { source: 'plugin', pluginId } });
        }
    }
    return { items: [...byId.values()], errors };
}
/** Convenience: just the merged items (built-ins win), dropping provenance. */
function mergedItems(builtins, pluginEntries) {
    return mergeContributions(builtins, pluginEntries).items.map((r) => r.item);
}
