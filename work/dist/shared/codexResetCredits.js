"use strict";
/**
 * Codex rate-limit reset credits: the shape of the thing, and the rules for
 * spending one.
 *
 * ChatGPT grants Codex accounts a small number of "Full reset" credits. Redeem
 * one and the account's 5-hour and weekly usage windows reopen immediately
 * instead of at their scheduled `resetsAt`. Until now the only way to spend one
 * was the Codex TUI, so a Maestro user who hit a wall had to leave the app,
 * start the CLI, and find the menu - exactly the trip the wrapped login flow
 * exists to avoid.
 *
 * Two primitives back the whole feature, both in
 * `src/main/agents/codex-reset-credits.ts`:
 *
 *   READ   GET  /backend-api/wham/rate-limit-reset-credits
 *   WRITE  POST /backend-api/wham/rate-limit-reset-credits/consume
 *
 * This module is pure and import-free so both processes can share the types and
 * the spend rules. The auth-bearing HTTP lives in main and never crosses IPC.
 *
 * THE ONE TRAP, and the reason `describeCreditSpend()` exists rather than each
 * surface deciding for itself: a credit resets the windows that are currently
 * consumed, and it is GONE afterwards whether or not anything needed resetting.
 * Spending one at 4% usage buys nothing and cannot be undone. That is why the
 * usage payload reports TWO counts - `available_count` (what the account owns)
 * and `applicable_available_count` (what would actually do something right
 * now) - and why every surface has to combine them rather than rendering
 * `available_count` beside an unconditional button.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.isSpendableCredit = isSpendableCredit;
exports.spendableCredits = spendableCredits;
exports.nextCreditToSpend = nextCreditToSpend;
exports.describeCreditSpend = describeCreditSpend;
exports.shouldAutoSpendCredit = shouldAutoSpendCredit;
exports.asResetCreditStatus = asResetCreditStatus;
exports.describeCreditExpiry = describeCreditExpiry;
/**
 * Whether a credit can be spent at all.
 *
 * A credit mid-redemption (`redeeming`) is deliberately excluded: a second
 * consume for the same id while the first is in flight is the one way to lose
 * two credits for one reset.
 */
function isSpendableCredit(credit) {
    return credit.status === 'available' && credit.supportedByPlan;
}
/** Spendable credits, soonest-to-expire first so the perishable one goes first. */
function spendableCredits(credits) {
    return credits.filter(isSpendableCredit).sort(compareByExpiry);
}
/**
 * Which credit to spend when the user (or the automation) did not name one.
 *
 * Soonest expiry wins. Credits expire roughly a month after being granted and
 * nothing carries over, so burning the longest-lived one first is how an
 * account ends up letting a credit lapse while still holding others.
 */
function nextCreditToSpend(credits) {
    return spendableCredits(credits)[0];
}
/** Undated credits sort last: an expiry we know about is more urgent than one we do not. */
function compareByExpiry(a, b) {
    const aMs = parseIsoMs(a.expiresAt);
    const bMs = parseIsoMs(b.expiresAt);
    if (aMs === null && bMs === null)
        return 0;
    if (aMs === null)
        return 1;
    if (bMs === null)
        return -1;
    return aMs - bMs;
}
function parseIsoMs(iso) {
    if (!iso)
        return null;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : null;
}
/**
 * The single place the spend rules are decided, so the dashboard button, its
 * confirmation dialog, and the automatic trigger cannot disagree about whether
 * a credit is worth spending.
 *
 * `wasteful` still reports `canSpend: true`: it is the user's credit and they
 * may have a reason (about to start a long run, say). What the verdict buys is
 * an honest confirmation instead of a silent waste. The AUTOMATIC path is the
 * one that must refuse a `wasteful` or `unknown` verdict outright - see
 * `shouldAutoSpendCredit`.
 */
function describeCreditSpend(counts, credits) {
    const spendable = spendableCredits(credits);
    // Trust the list when we have one; fall back to the count when the detail
    // read failed but the usage sample still reported inventory.
    const have = credits.length > 0 ? spendable.length > 0 : counts.available > 0;
    if (!have) {
        return {
            verdict: 'no-credits',
            canSpend: false,
            reason: 'No reset credits available on this account.',
        };
    }
    if (counts.applicable === undefined) {
        return {
            verdict: 'unknown',
            canSpend: true,
            reason: 'Cannot tell whether a reset would take effect right now.',
        };
    }
    if (counts.applicable <= 0) {
        return {
            verdict: 'wasteful',
            canSpend: true,
            reason: 'No usage window is consumed enough for a reset to change anything. The credit would be spent for nothing.',
        };
    }
    return {
        verdict: 'effective',
        canSpend: true,
        reason: 'Redeeming resets this account’s usage windows immediately.',
    };
}
/**
 * Whether the AUTOMATIC trigger may spend a credit without being asked.
 *
 * Strictly narrower than `describeCreditSpend().canSpend`, and deliberately so.
 * A credit is finite, expires, and cannot be refunded, so unattended spending
 * happens only when the API has just confirmed the reset would take effect.
 * `unknown` refuses: a stale or partial sample is not consent.
 */
function shouldAutoSpendCredit(counts, credits) {
    return describeCreditSpend(counts, credits).verdict === 'effective';
}
/** Narrow an arbitrary status string from the API. */
function asResetCreditStatus(value) {
    switch (value) {
        case 'available':
        case 'redeeming':
        case 'redeemed':
        case 'expired':
            return value;
        default:
            return 'unknown';
    }
}
/**
 * `"in 12 days"` / `"tomorrow"` / `"never"`, for the expiry line under a credit.
 *
 * Day-resolution on purpose: these live for about a month, so an hours-and-
 * minutes countdown is noise, and a credit expiring today is the only case
 * worth naming precisely.
 */
function describeCreditExpiry(credit, nowMs) {
    const expiresMs = parseIsoMs(credit.expiresAt);
    if (expiresMs === null)
        return 'Does not expire';
    const remaining = expiresMs - nowMs;
    if (remaining <= 0)
        return 'Expired';
    const days = Math.floor(remaining / 86400000);
    if (days === 0)
        return 'Expires today';
    if (days === 1)
        return 'Expires tomorrow';
    return `Expires in ${days} days`;
}
