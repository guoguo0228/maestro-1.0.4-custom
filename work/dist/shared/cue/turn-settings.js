"use strict";
/**
 * A Cue subscription's model and effort, resolved for the agent that runs it.
 *
 * A subscription may set `tier` OR an exact `model`, plus `effort`. Tier and
 * effort speak Maestro's one `low | medium | high` vocabulary and resolve
 * through {@link resolveTurnSettings}, the same join Auto Run uses, so a
 * `tier: high` in cue.yaml and a `tier="high"` marker in a playbook land on the
 * same model. A pinned `model` is handed to the agent verbatim: it exists for
 * providers with no tier table (Codex, OpenCode) and for a model a tier cannot
 * name.
 *
 * Precedence, highest first: the subscription, the agent's own configured
 * value, the provider default. A tier or effort the provider cannot honor falls
 * back to the agent's value and lands in `warnings`, so the run still happens
 * and the activity log says why it ran on a different model than asked.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.cueTurnSettingsOf = cueTurnSettingsOf;
exports.resolveCueTurnSettings = resolveCueTurnSettings;
exports.sameCueTurnSettings = sameCueTurnSettings;
exports.formatCueTurnSettings = formatCueTurnSettings;
exports.hasCueTurnSettingsPatch = hasCueTurnSettingsPatch;
exports.applyCueTurnSettingsPatch = applyCueTurnSettingsPatch;
exports.parseCueTurnSettingsInput = parseCueTurnSettingsInput;
const autorunTurnSettings_1 = require("../autorunTurnSettings");
const modelTiers_1 = require("../modelTiers");
const { normalizeCodexServiceTier } = require("../../main/security/guardian/codex-service-tier");
/**
 * Lift the model fields off a subscription. `undefined` when none is set, so an
 * ordinary subscription threads nothing through the queue.
 */
function cueTurnSettingsOf(sub) {
    const settings = {};
    if (sub.tier)
        settings.tier = sub.tier;
    const model = sub.model?.trim();
    if (model)
        settings.model = model;
    if (sub.effort)
        settings.effort = sub.effort;
    const serviceTier = normalizeCodexServiceTier(sub.serviceTier);
    if (serviceTier)
        settings.serviceTier = serviceTier;
    return Object.keys(settings).length > 0 ? settings : undefined;
}
/**
 * Resolve a subscription's settings against the agent that runs it.
 * `agentModel` / `agentEffort` are the agent's own configured values.
 */
function resolveCueTurnSettings(toolType, settings, agentModel, agentEffort, agentServiceTier, catalogScope) {
    const pinnedModel = settings?.model?.trim();
    // A pinned model replaces the tier outright. The validator refuses both on
    // one subscription; dropping the tier here keeps a hand-built value from
    // reporting a tier note for a model it did not choose.
    const tier = pinnedModel ? undefined : settings?.tier;
    const effort = settings?.effort;
    const serviceTier = normalizeCodexServiceTier(settings?.serviceTier);
    let model = pinnedModel || agentModel, baselineEffort = agentEffort;
    if (pinnedModel && toolType === 'antigravity') {
        const selection = require('../../main/security/guardian/antigravity-model-selection').resolveLaunchSelection({
            roomModelSettings: {customModel: pinnedModel}, sessionCustomModel: agentModel, sessionCustomEffort: agentEffort,
            antigravityRemoteId: catalogScope, isSshEnabled: catalogScope === false
        });
        model = selection.model;
        baselineEffort = selection.effort;
    }
    const resolved = (0, autorunTurnSettings_1.resolveTurnSettings)(toolType, tier || effort || serviceTier
        ? { tier, effort, serviceTier, line: 0, scopes: { tier: 'subscription', effort: 'subscription', serviceTier: 'subscription' } }
        : null, model, baselineEffort, agentServiceTier, catalogScope);
    if (pinnedModel) {
        resolved.notes.unshift(`model="${pinnedModel}" (subscription)`);
    }
    return resolved;
}
/** Whether two holders carry the same model choice. Absent matches absent. */
function sameCueTurnSettings(a, b) {
    const x = cueTurnSettingsOf(a) ?? {};
    const y = cueTurnSettingsOf(b) ?? {};
    return x.tier === y.tier && x.model === y.model && x.effort === y.effort && x.serviceTier === y.serviceTier;
}
/**
 * Compact label for a model choice as written in YAML (`tier high, effort low`,
 * `model gpt-5.5-codex`). Empty when none is set. For listings, not for the
 * resolved per-provider value, which only exists at spawn time.
 */
function formatCueTurnSettings(sub) {
    const settings = cueTurnSettingsOf(sub);
    if (!settings)
        return '';
    return [
        settings.model ? `model ${settings.model}` : settings.tier ? `tier ${settings.tier}` : '',
        settings.effort ? `effort ${settings.effort}` : '',
        settings.serviceTier ? `serviceTier ${settings.serviceTier}` : '',
    ]
        .filter(Boolean)
        .join(', ');
}
/** Whether a patch asks for any change at all. */
function hasCueTurnSettingsPatch(patch) {
    return (!!patch && (patch.tier !== undefined || patch.model !== undefined || patch.effort !== undefined || patch.serviceTier !== undefined));
}
/**
 * Apply a model-choice patch to a raw subscription record, in place.
 *
 * Tier and exact model are one choice with two spellings, so setting either
 * removes the other: a caller that says `tier: high` on a subscription pinned
 * to a model gets the tier, never a record the validator rejects for carrying
 * both. Returns the reason the patch was refused, or `null` when applied.
 */
function applyCueTurnSettingsPatch(target, patch) {
    const model = typeof patch.model === 'string' ? patch.model.trim() : patch.model;
    if (patch.tier && model)
        return 'set a model tier or an exact model, not both';
    if (patch.tier !== undefined && patch.tier !== null && !(0, modelTiers_1.asTierLevel)(patch.tier)) {
        return `tier must be one of: ${modelTiers_1.TIER_LEVELS.join(', ')}`;
    }
    if (patch.effort !== undefined && patch.effort !== null && !(0, modelTiers_1.asTierLevel)(patch.effort)) {
        return `effort must be one of: ${modelTiers_1.TIER_LEVELS.join(', ')}`;
    }
    if (model === '')
        return 'model needs a model id';
    const serviceTier = normalizeCodexServiceTier(patch.serviceTier);
    const setsAny = !!patch.tier || !!model || !!patch.effort || !!serviceTier;
    if (setsAny && (target.action === 'command' || target.action === 'notify')) {
        return `model, tier, effort, and serviceTier apply to agent runs and cannot be set on an action "${String(target.action)}" subscription`;
    }
    if (patch.tier !== undefined) {
        if (patch.tier === null)
            delete target.tier;
        else {
            target.tier = patch.tier;
            delete target.model;
        }
    }
    if (model !== undefined) {
        if (model === null)
            delete target.model;
        else {
            target.model = model;
            delete target.tier;
        }
    }
    if (patch.effort !== undefined) {
        if (patch.effort === null)
            delete target.effort;
        else
            target.effort = patch.effort;
    }
    if (patch.serviceTier === null || patch.serviceTier === '')
        delete target.serviceTier;
    else if (serviceTier)
        target.serviceTier = serviceTier;
    return null;
}
/**
 * Validate the raw strings a caller typed for tier / model / effort. Shared by
 * every CLI verb that accepts the three flags, so they refuse the same typos
 * with the same words.
 */
function parseCueTurnSettingsInput(input) {
    const levels = modelTiers_1.TIER_LEVELS.join(', ');
    const tier = input.tier !== undefined ? (0, modelTiers_1.asTierLevel)(input.tier.trim().toLowerCase()) : undefined;
    if (input.tier !== undefined && !tier) {
        return { ok: false, error: `--tier must be one of: ${levels}`, code: 'BAD_TIER' };
    }
    const effort = input.effort !== undefined ? (0, modelTiers_1.asTierLevel)(input.effort.trim().toLowerCase()) : undefined;
    if (input.effort !== undefined && !effort) {
        return { ok: false, error: `--effort must be one of: ${levels}`, code: 'BAD_EFFORT' };
    }
    const model = input.model?.trim() || undefined;
    if (input.model !== undefined && !model) {
        return { ok: false, error: '--model needs a model id', code: 'BAD_MODEL' };
    }
    if (tier && model) {
        return { ok: false, error: 'pass --tier or --model, not both', code: 'TIER_AND_MODEL' };
    }
    return { ok: true, settings: cueTurnSettingsOf({ tier, model, effort, serviceTier: input.serviceTier }) ?? {} };
}
