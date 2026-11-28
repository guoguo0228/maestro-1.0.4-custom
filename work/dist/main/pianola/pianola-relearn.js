"use strict";
/**
 * Pianola scheduled re-learn job (PURE composition).
 *
 * Runs the learn -> synthesize -> stage pipeline behind injected deps so it is
 * unit-testable with fakes - there is no fs/electron/child_process here. Two
 * invariants this file guarantees:
 *
 *   1. Encore-gated: it re-reads `isEnabled()` and self-disables when off.
 *   2. Proposal-only: it writes ONLY to the suggestions staging file. It never
 *      overwrites the user's live decision profile or rules. The user approves
 *      individual staged items elsewhere.
 *
 * It also asks the supervisor to relaunch any stale supervised target, so a
 * background watcher that died is brought back on the same cadence.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.runRelearnJob = runRelearnJob;
const pianola_synthesis_1 = require("../../shared/pianola/pianola-synthesis");
/**
 * One re-learn pass. Encore-gated and proposal-only. Mining, synthesis, staging,
 * and the relaunch are wrapped so any failure logs and returns `wrote: false`
 * rather than throwing out of the job - a failed run must never crash the
 * scheduler loop, and a failed mine leaves the previously staged suggestions
 * untouched instead of clobbering them with an empty set.
 */
async function runRelearnJob(deps) {
    if (!deps.isEnabled()) {
        return {
            skipped: 'pianola disabled',
            wrote: false,
            proposalCount: 0,
            pairCount: 0,
            relaunched: 0,
        };
    }
    try {
        const pairs = await deps.mine();
        const { rules, profile } = deps.readExisting();
        const { proposals, profileDiff } = (0, pianola_synthesis_1.synthesizeSuggestions)({
            pairs,
            existingRules: rules,
            existingProfile: profile,
            now: deps.now(),
        });
        deps.writeSuggestions({
            generatedAt: deps.now(),
            pairCount: pairs.length,
            proposals,
            proposedProfile: profileDiff.after,
            previousProfile: profileDiff.before,
        });
        const relaunched = deps.relaunchStale();
        deps.log(`staged ${proposals.length} proposal(s) from ${pairs.length} pair(s); relaunched ${relaunched} stale target(s)`);
        return {
            wrote: true,
            proposalCount: proposals.length,
            pairCount: pairs.length,
            relaunched,
        };
    }
    catch (err) {
        deps.log(`re-learn job failed: ${err instanceof Error ? err.message : String(err)}`);
        return { skipped: 'error', wrote: false, proposalCount: 0, pairCount: 0, relaunched: 0 };
    }
}
