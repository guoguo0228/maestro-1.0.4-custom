"use strict";
/**
 * Turn the document's hint into the model and effort a spawn actually uses.
 *
 * This is the join between {@link findActiveModelHint} (what the document
 * asked for) and {@link resolveTierModel} (what this provider can deliver), and
 * it is shared so the desktop and CLI Auto Run engines cannot disagree. It also
 * produces the human-readable line each engine reports, because the whole point
 * of the design is that an unresolvable hint is LOUD rather than silent.
 *
 * Precedence, highest first:
 *   1. The document's hint, if the provider can act on it.
 *   2. The agent's own configured model / effort.
 *   3. The provider's default.
 *
 * A hint the provider cannot act on falls to (2) and sets `warning`. That is
 * the case worth caring about: the author wrote `tier="high"` expecting the top
 * model, and on OpenCode there is nothing to switch to. Running the task anyway
 * is right (the work still needs doing), but doing it without saying so is how
 * someone concludes the feature is broken three tasks later.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveTurnSettings = resolveTurnSettings;
exports.describeTurnSettings = describeTurnSettings;
const effortRejection_1 = require("./effortRejection");
const modelTiers_1 = require("./modelTiers");
const { normalizeCodexServiceTier } = require("../main/security/guardian/codex-service-tier");
/**
 * Resolve one task's model and effort.
 *
 * `agentModel` / `agentEffort` are the agent's own configured values, used
 * whenever the document is silent or the provider cannot act on the hint.
 */
function resolveTurnSettings(toolType, hint, agentModel, agentEffort, agentServiceTier, catalogScope) {
    const notes = [];
    const warnings = [];
    let model = agentModel;
    let effort = agentEffort;
    for (const invalid of hint?.invalid ?? []) {
        warnings.push(`Ignored ${invalid.attribute}="${invalid.value}" on line ${(hint?.line ?? 0) + 1}: expected low, medium, high, or default.`);
    }
    // `'default'` reaches here as an explicit "use the agent's value", which is
    // what `model` already holds - so it is skipped exactly like an absent axis.
    // The two only differ when scopes merge, upstream of this.
    if (hint?.tier && hint.tier !== 'default') {
        const tierModel = (0, modelTiers_1.resolveTierModel)(toolType, hint.tier);
        if (tierModel) {
            model = tierModel;
            notes.push(`tier="${hint.tier}" (${hint.scopes?.tier ?? 'document'}) -> model ${tierModel}`);
        }
        else {
            warnings.push((0, modelTiers_1.supportsTierSelection)(toolType)
                ? `No "${hint.tier}" tier model is mapped for ${toolType}; using the agent's configured model.`
                : `${toolType} has no model tier mapping, so tier="${hint.tier}" was ignored; using the agent's configured model.`);
        }
    }
    if (hint?.effort && hint.effort !== 'default') {
        const effortValue = (0, modelTiers_1.resolveEffortLevel)(toolType, hint.effort);
        if (effortValue) {
            const target = toolType === 'antigravity'
                ? require('../main/security/guardian/antigravity-model-selection').applyTurnEffort(model, effortValue, catalogScope)
                : { model, effort: effortValue };
            model = target.model;
            effort = target.effort;
            if (target.warning) warnings.push(target.warning);
            else notes.push(`effort="${hint.effort}" (${hint.scopes?.effort ?? 'document'}) -> ${effort ?? model}`);
        }
        else {
            // A level the provider refused earlier in this process is a different
            // story from one Maestro never mapped: say which, so the author knows
            // the document is fine and the provider's catalogue moved.
            const rejection = (0, modelTiers_1.rejectedEffortForLevel)(toolType, hint.effort);
            warnings.push(rejection
                ? `${(0, effortRejection_1.describeEffortRejection)(toolType, rejection)} effort="${hint.effort}" was ignored; using the agent's configured effort.`
                : (0, modelTiers_1.supportsEffortSelection)(toolType)
                    ? `No "${hint.effort}" effort level is mapped for ${toolType}; using the agent's configured effort.`
                    : `${toolType} has no effort setting, so effort="${hint.effort}" was ignored.`);
        }
    }
    const resolved = { model, effort, notes, warnings };
    if (toolType === 'codex') {
        const requested = normalizeCodexServiceTier(hint?.serviceTier);
        const speed = requested ?? normalizeCodexServiceTier(agentServiceTier);
        if (speed)
            resolved.serviceTier = speed;
        if (requested)
            notes.push(`serviceTier="${requested}" (${hint.scopes?.serviceTier ?? 'document'})`);
    }
    return resolved;
}
/**
 * One-line summary of a resolution, for a log line or a History entry.
 * `null` when the document set no hint, so callers can skip the line entirely
 * rather than printing "no change" on every task of every ordinary playbook.
 */
function describeTurnSettings(resolved) {
    const parts = [...resolved.notes, ...resolved.warnings];
    return parts.length > 0 ? parts.join(' ') : null;
}
