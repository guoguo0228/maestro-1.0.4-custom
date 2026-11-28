"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ENCORE_FEATURE_DEFAULTS = void 0;
exports.resolveEncoreFeatures = resolveEncoreFeatures;
/**
 * Default Encore Feature flags - the one copy.
 *
 * Read by the renderer settings store, the main-process electron-store
 * defaults, the settings metadata (CLI `settings get` / `settings reset`), and
 * the CLI `encore` command. Main has to carry it too: its gates (the Cue engine
 * start at boot, stats recording) read the raw store, so a default that lived
 * only in the renderer showed a feature as on while main treated it as off.
 *
 * electron-store merges defaults at the top level only, so this reaches an
 * install with no `encoreFeatures` key on disk. A user who already has the
 * object keeps their saved values.
 */
exports.ENCORE_FEATURE_DEFAULTS = {
    directorNotes: true,
    usageStats: true,
    symphony: true,
    maestroCue: true,
    pianola: false,
    plugins: false,
    coworking: false,
    opencodeServer: false,
    concerto: false,
    groupsPlus: false,
    webLogin: false,
    // Off by default on purpose: a link that runs a prompt is a code-execution
    // path, so nobody gets one without asking for it.
    promptLinks: false,
};
/**
 * Merge whatever is persisted onto the defaults.
 *
 * Only a real boolean overrides a default. A key the user never saw must fall
 * back to its default rather than to `undefined` -> false, which is exactly how
 * the main-process gates used to silently disable a feature the UI reported as
 * on: four processes read these flags (renderer store, settings metadata, main
 * gates, CLI `maestro-cli encore`) and the last two treated a missing key as
 * off, so on a fresh install - where nothing is persisted yet - the renderer
 * showed Cue ON while the boot gate read OFF and never started the engine.
 *
 * Keys are derived from `ENCORE_FEATURE_DEFAULTS`, never hand-listed, so a
 * newly graduated feature cannot be left out of the merge.
 */
function resolveEncoreFeatures(raw) {
    const stored = (raw ?? {});
    const resolved = { ...exports.ENCORE_FEATURE_DEFAULTS };
    for (const key of Object.keys(exports.ENCORE_FEATURE_DEFAULTS)) {
        if (typeof stored[key] === 'boolean') {
            resolved[key] = stored[key];
        }
    }
    return resolved;
}
