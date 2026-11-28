"use strict";
/**
 * Trigger source for `webhook.received` subscriptions.
 *
 * Owns nothing of its own: it claims a path on the shared local webhook
 * listener (`cue-webhook-server`) and converts each authenticated delivery
 * into a `CueEvent`. The listener handles binding, routing, and auth; this
 * file only handles secret resolution, payload shaping, and the filter check.
 *
 * There is no `nextTriggerAt()` - like file watchers, a webhook fires on
 * demand and has no schedule to report.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createCueWebhookTriggerSource = createCueWebhookTriggerSource;
const cue_1 = require("../../../shared/cue");
const cue_types_1 = require("../cue-types");
const cue_webhook_server_1 = require("../cue-webhook-server");
const cue_trigger_filter_1 = require("./cue-trigger-filter");
/**
 * Resolve the subscription's shared secret. `secret_env` wins over a literal
 * `secret` so a project can commit the variable name and keep the value out of
 * git. Returns null when neither yields a non-empty value, which leaves the
 * subscription unregistered rather than listening without authentication.
 */
function resolveSecret(webhook) {
    if (webhook.secret_env) {
        const fromEnv = process.env[webhook.secret_env];
        if (fromEnv && fromEnv.length > 0)
            return fromEnv;
        return null;
    }
    if (webhook.secret && webhook.secret.length > 0)
        return webhook.secret;
    return null;
}
/**
 * Flatten a delivery into the event payload.
 *
 * Everything a filter might want lives at a stable key, and `matchesFilter`
 * resolves dot-notation, so `filter: { "body.action": opened }` and
 * `filter: { webhook_event: pull_request }` both work without the payload
 * needing per-vendor shaping.
 */
function buildPayload(delivery) {
    return {
        path: delivery.path,
        webhook_event: delivery.event,
        delivery_id: delivery.deliveryId,
        received_at: delivery.receivedAt,
        headers: delivery.headers,
        body: delivery.body,
        raw_body: delivery.rawBody,
    };
}
function createCueWebhookTriggerSource(ctx) {
    const webhook = ctx.subscription.webhook;
    if (!webhook)
        return null;
    // Falling back to the subscription name keeps the common case config-free:
    // `event: webhook.received` plus a secret is enough to get a working URL.
    const path = (0, cue_1.normalizeWebhookPath)(webhook.path || ctx.subscription.name);
    if (!path)
        return null;
    const secret = resolveSecret(webhook);
    if (!secret) {
        ctx.onLog('error', `[CUE] "${ctx.subscription.name}" webhook not started: no secret resolved` +
            (webhook.secret_env ? ` (env var "${webhook.secret_env}" is unset or empty)` : ''));
        return null;
    }
    const signatureHeader = webhook.signature_header;
    let unregister = null;
    function handleDelivery(delivery) {
        // The listener has no view of the engine's enabled flag, so gate here -
        // a delivery that lands while Cue is off must not dispatch a run.
        if (!ctx.enabled())
            return;
        const event = (0, cue_types_1.createCueEvent)('webhook.received', ctx.subscription.name, buildPayload(delivery));
        if (!(0, cue_trigger_filter_1.passesFilter)(ctx.subscription, event, ctx.onLog))
            return;
        const label = delivery.event ? `webhook.received: ${delivery.event}` : 'webhook.received';
        ctx.onLog('cue', `[CUE] "${ctx.subscription.name}" triggered (${label})`);
        ctx.emit(event);
    }
    return {
        start() {
            if (unregister)
                return; // idempotent
            unregister = (0, cue_webhook_server_1.registerCueWebhook)({
                path,
                secret,
                signatureHeader,
                onDelivery: handleDelivery,
                onLog: ctx.onLog,
            });
            ctx.onLog('cue', `[CUE] "${ctx.subscription.name}" listening for webhooks at ${(0, cue_webhook_server_1.buildCueWebhookUrl)(path)}`);
        },
        stop() {
            if (unregister) {
                unregister();
                unregister = null;
            }
        },
        nextTriggerAt() {
            return null;
        },
    };
}
