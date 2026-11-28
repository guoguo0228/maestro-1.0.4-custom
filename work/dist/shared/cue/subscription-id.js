"use strict";
/**
 * Stable composite identity for a Cue subscription as exposed to remote
 * callers (the CLI, the web/mobile UI). The Cue YAML itself doesn't carry a
 * per-subscription primary key - subscription `name` is unique only *within*
 * a pipeline, and a single session can host multiple pipelines that each
 * legitimately define a sub with the same name. Composing
 * `${sessionId}::${pipeline}::${name}` gives a stable, parseable id that
 * survives that collision without needing to introduce a persisted uuid
 * onto every YAML row.
 *
 * Used by the web-server factory's `setGetCueSubscriptionsCallback` and the
 * follow-up `setSubscriptionEnabled` engine method so both sides agree on
 * the same identity contract.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CUE_SUBSCRIPTION_ID_SEP = void 0;
exports.pipelineKeyForSubscription = pipelineKeyForSubscription;
exports.composeCueSubscriptionId = composeCueSubscriptionId;
exports.parseCueSubscriptionId = parseCueSubscriptionId;
/** Field separator inside a composite id. Chosen to be visually distinctive
 *  while still URL-safe and unambiguous against typical pipeline / sub names
 *  (which never legitimately contain `::`). */
exports.CUE_SUBSCRIPTION_ID_SEP = '::';
/**
 * Derive the pipeline discriminator for a subscription. Prefers the
 * authoritative `pipeline_name` field when present and non-empty; otherwise
 * falls back to the legacy convention of stripping `-chain-N`, `-fanin`,
 * `-cmd-<id>`, and `-cli-out` suffixes off the subscription name. Mirrors
 * `getBasePipelineName` in `yamlToPipeline.ts` so both sides classify the
 * same YAML into the same group.
 */
function pipelineKeyForSubscription(sub) {
    if (typeof sub.pipeline_name === 'string' && sub.pipeline_name.length > 0) {
        return sub.pipeline_name;
    }
    return sub.name
        .replace(/-chain-\d+$/, '')
        .replace(/-fanin$/, '')
        .replace(/-cmd-[a-z0-9]+$/i, '')
        .replace(/-cli-out$/, '');
}
/**
 * Compose the remote-exposed subscription id. Always
 * `${sessionId}::${pipeline}::${name}`. Names containing `::` would break
 * round-trip parsing - Cue validator rejects names with these characters, so
 * this should never fire in practice, but we throw in dev to surface a hand-
 * edited YAML mistake instead of silently producing a degenerate id.
 */
function composeCueSubscriptionId(sessionId, sub) {
    const pipeline = pipelineKeyForSubscription(sub);
    if (sessionId.includes(exports.CUE_SUBSCRIPTION_ID_SEP) ||
        pipeline.includes(exports.CUE_SUBSCRIPTION_ID_SEP) ||
        sub.name.includes(exports.CUE_SUBSCRIPTION_ID_SEP)) {
        // Falling through silently would let a malformed component produce
        // an unparseable id that the toggle path would then reject as
        // "no such subscription" - worse than the YAML error this catches.
        throw new Error(`Cue subscription id components must not contain "${exports.CUE_SUBSCRIPTION_ID_SEP}" (session=${sessionId}, pipeline=${pipeline}, name=${sub.name})`);
    }
    return `${sessionId}${exports.CUE_SUBSCRIPTION_ID_SEP}${pipeline}${exports.CUE_SUBSCRIPTION_ID_SEP}${sub.name}`;
}
/**
 * Inverse of {@link composeCueSubscriptionId}. Returns `null` when the input
 * doesn't carry exactly three non-empty `::`-separated components - callers
 * must treat `null` as "no matching subscription" rather than falling back
 * to a partial match.
 */
function parseCueSubscriptionId(id) {
    const parts = id.split(exports.CUE_SUBSCRIPTION_ID_SEP);
    if (parts.length !== 3)
        return null;
    const [sessionId, pipeline, name] = parts;
    if (!sessionId || !pipeline || !name)
        return null;
    return { sessionId, pipeline, name };
}
