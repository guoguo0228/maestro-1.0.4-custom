"use strict";
/**
 * Prompt Links - `maestro://run/<token>` URLs that open a new AI tab in one
 * agent and send one prompt there.
 *
 * A link that runs a prompt is a code-execution path: anyone who gets a user to
 * click a `maestro://` URL (an email, a web page, a calendar invite from a
 * stranger) reaches an agent that runs with the user's credentials. So the URL
 * carries ONLY an opaque, random token. The agent, the prompt, the use budget
 * and the expiry live in Maestro, keyed by a hash of that token:
 *
 *   - A forged link names no token Maestro knows, so it does nothing.
 *   - A leaked link can only run the prompt its owner wrote, never a new one.
 *   - Links are one-shot by default; `maxUses` widens that on purpose.
 *   - Any link can be revoked on its own, and expires if the owner asked.
 *
 * The feature is an Encore Feature, off by default. These are the pure rules
 * every process shares; the store lives in `src/main/prompt-links/`.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROMPT_LINK_EXPIRY_PRESETS = exports.PROMPT_LINK_OPEN_MODES = exports.PROMPT_LINK_MAX_USES = exports.PROMPT_LINK_MAX_LABEL_CHARS = exports.PROMPT_LINK_MAX_PROMPT_CHARS = exports.PROMPT_LINK_TOKEN_BYTES = void 0;
exports.promptLinkStatus = promptLinkStatus;
exports.promptLinkUsesLeft = promptLinkUsesLeft;
exports.describePromptLinkUses = describePromptLinkUses;
exports.describePromptLinkRefusal = describePromptLinkRefusal;
exports.validatePromptLinkInput = validatePromptLinkInput;
exports.parsePromptLinkUses = parsePromptLinkUses;
exports.parsePromptLinkExpiry = parsePromptLinkExpiry;
exports.resolvePromptLinkId = resolvePromptLinkId;
exports.parsePromptLinkCommandRequest = parsePromptLinkCommandRequest;
const scheduled_tasks_1 = require("./cue/scheduled-tasks");
/** Random bytes in a token: 256 bits, so guessing one is not a plan. */
exports.PROMPT_LINK_TOKEN_BYTES = 32;
/**
 * Longest prompt a link may carry. The prompt never travels in the URL, so
 * this is a sanity bound on the store, not a URL-length limit.
 */
exports.PROMPT_LINK_MAX_PROMPT_CHARS = 100000;
/** Longest label. */
exports.PROMPT_LINK_MAX_LABEL_CHARS = 120;
/** Highest finite use budget. Above this, ask for unlimited explicitly. */
exports.PROMPT_LINK_MAX_USES = 10000;
exports.PROMPT_LINK_OPEN_MODES = ['background', 'foreground'];
/** The link's state at `now`. Revoked wins over everything, then expiry, then use. */
function promptLinkStatus(link, now = Date.now()) {
    if (link.revokedAt !== undefined)
        return 'revoked';
    if (link.expiresAt !== undefined && now >= link.expiresAt)
        return 'expired';
    if (link.maxUses !== null && link.useCount >= link.maxUses)
        return 'spent';
    return 'active';
}
/** Uses left, or `null` when the link is unlimited. Never negative. */
function promptLinkUsesLeft(link) {
    if (link.maxUses === null)
        return null;
    return Math.max(0, link.maxUses - link.useCount);
}
/** "One-shot, unused", "2 of 5 used", "3 used, unlimited". */
function describePromptLinkUses(link) {
    if (link.maxUses === null) {
        return link.useCount === 0 ? 'Unlimited, unused' : `${link.useCount} used, unlimited`;
    }
    if (link.maxUses === 1)
        return link.useCount === 0 ? 'One-shot, unused' : 'One-shot, used';
    return `${link.useCount} of ${link.maxUses} used`;
}
/** The sentence a refusal shows. Written for a toast and for CLI output alike. */
function describePromptLinkRefusal(reason) {
    switch (reason) {
        case 'disabled':
            return 'Prompt Links is turned off. Turn it on in Settings > Encore Features to run prompt links.';
        case 'not-found':
            return 'This prompt link is not known to this Maestro. It may be mistyped, from another machine, or forged.';
        case 'revoked':
            return 'This prompt link was revoked.';
        case 'expired':
            return 'This prompt link has expired.';
        case 'spent':
            return 'This prompt link has already been used.';
        case 'in-flight':
            return 'This prompt link is already running. A second click was ignored.';
        case 'agent-missing':
            return 'The agent this prompt link targets no longer exists.';
        case 'not-ready':
            return 'Maestro was not ready to open a tab. The link was not used; click it again.';
    }
}
/**
 * Check a create request. Returns the problem as a sentence, or `null` when the
 * input is valid. `now` bounds the expiry so a link cannot be born expired.
 */
function validatePromptLinkInput(input, now = Date.now()) {
    if (!input.agentId || typeof input.agentId !== 'string')
        return 'Choose the agent the link runs in.';
    if (typeof input.prompt !== 'string' || input.prompt.trim().length === 0) {
        return 'Write the prompt the link sends.';
    }
    if (input.prompt.length > exports.PROMPT_LINK_MAX_PROMPT_CHARS) {
        return `The prompt is longer than ${exports.PROMPT_LINK_MAX_PROMPT_CHARS.toLocaleString()} characters.`;
    }
    if (input.label !== undefined) {
        if (typeof input.label !== 'string')
            return 'The label must be text.';
        if (input.label.length > exports.PROMPT_LINK_MAX_LABEL_CHARS) {
            return `The label is longer than ${exports.PROMPT_LINK_MAX_LABEL_CHARS} characters.`;
        }
    }
    if (input.maxUses !== undefined && input.maxUses !== null) {
        if (!Number.isInteger(input.maxUses) ||
            input.maxUses < 1 ||
            input.maxUses > exports.PROMPT_LINK_MAX_USES) {
            return `Uses must be a whole number from 1 to ${exports.PROMPT_LINK_MAX_USES.toLocaleString()}, or unlimited.`;
        }
    }
    if (input.expiresAt !== undefined) {
        if (!Number.isFinite(input.expiresAt))
            return 'The expiry is not a valid time.';
        if (input.expiresAt <= now)
            return 'The expiry is already in the past.';
    }
    if (input.open !== undefined && !exports.PROMPT_LINK_OPEN_MODES.includes(input.open)) {
        return 'Open must be "background" or "foreground".';
    }
    return null;
}
/**
 * Parse a `--uses` value: a positive whole number, or `unlimited`. Returns
 * `undefined` when the text is neither, so the caller can say so.
 */
function parsePromptLinkUses(text) {
    const trimmed = text.trim().toLowerCase();
    if (trimmed === 'unlimited' || trimmed === 'inf' || trimmed === 'infinite')
        return null;
    if (!/^\d+$/.test(trimmed))
        return undefined;
    const n = Number(trimmed);
    return Number.isInteger(n) && n >= 1 && n <= exports.PROMPT_LINK_MAX_USES ? n : undefined;
}
/**
 * Parse an `--expires` value (`30d`, `12h`, `90m`) into an absolute epoch ms.
 * `never` means no expiry. Returns `undefined` when unparseable or zero.
 */
function parsePromptLinkExpiry(text, now = Date.now()) {
    const trimmed = text.trim().toLowerCase();
    if (trimmed === 'never')
        return null;
    const ms = (0, scheduled_tasks_1.parseScheduleDuration)(trimmed);
    if (ms === null || ms <= 0)
        return undefined;
    return now + ms;
}
/** Expiry choices the create form offers. `null` = never. */
exports.PROMPT_LINK_EXPIRY_PRESETS = [
    { id: 'never', label: 'Never', ms: null },
    { id: '1d', label: '1 day', ms: 86400000 },
    { id: '7d', label: '7 days', ms: 7 * 86400000 },
    { id: '30d', label: '30 days', ms: 30 * 86400000 },
    { id: '90d', label: '90 days', ms: 90 * 86400000 },
];
/**
 * Resolve a link by full id or unique id prefix, the way the CLI accepts it.
 * Returns the link, or the reason it could not be picked.
 */
function resolvePromptLinkId(links, idOrPrefix) {
    const needle = idOrPrefix.trim();
    if (!needle)
        return { error: 'Name the prompt link to act on.' };
    const exact = links.find((l) => l.id === needle);
    if (exact)
        return { link: exact };
    const matches = links.filter((l) => l.id.startsWith(needle));
    if (matches.length === 1)
        return { link: matches[0] };
    if (matches.length === 0)
        return { error: `No prompt link matches "${needle}".` };
    return { error: `"${needle}" matches ${matches.length} prompt links. Use more of the id.` };
}
/**
 * Validate the shape of a `prompt_link_command` message. Field-level rules
 * (prompt length, expiry in the future) are `validatePromptLinkInput`'s job and
 * run again in the store, so a hand-built message cannot skip them.
 */
function parsePromptLinkCommandRequest(raw) {
    const action = raw.action;
    if (action === 'list')
        return { ok: true, request: { action: 'list' } };
    if (action === 'revoke') {
        if (typeof raw.id !== 'string' || !raw.id.trim()) {
            return { ok: false, error: 'revoke needs the id of the prompt link' };
        }
        return { ok: true, request: { action: 'revoke', id: raw.id.trim() } };
    }
    if (action === 'create') {
        const input = raw.input;
        if (!input || typeof input !== 'object')
            return { ok: false, error: 'create needs an input' };
        const i = input;
        const maxUses = i.maxUses;
        if (maxUses !== undefined && maxUses !== null && typeof maxUses !== 'number') {
            return { ok: false, error: 'maxUses must be a number or null' };
        }
        if (i.expiresAt !== undefined && typeof i.expiresAt !== 'number') {
            return { ok: false, error: 'expiresAt must be a number' };
        }
        if (i.open !== undefined && i.open !== 'background' && i.open !== 'foreground') {
            return { ok: false, error: 'open must be "background" or "foreground"' };
        }
        return {
            ok: true,
            request: {
                action: 'create',
                input: {
                    agentId: typeof i.agentId === 'string' ? i.agentId : '',
                    prompt: typeof i.prompt === 'string' ? i.prompt : '',
                    ...(typeof i.label === 'string' && i.label.trim() ? { label: i.label.trim() } : {}),
                    ...(maxUses !== undefined ? { maxUses: maxUses } : {}),
                    ...(typeof i.expiresAt === 'number' ? { expiresAt: i.expiresAt } : {}),
                    ...(i.open === 'background' || i.open === 'foreground' ? { open: i.open } : {}),
                },
            },
        };
    }
    return { ok: false, error: `Unknown prompt-link action: ${String(action)}` };
}
