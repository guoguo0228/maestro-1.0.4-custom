"use strict";
/**
 * @file group-chat-types.ts
 * @description Shared type definitions and utilities for Group Chat feature.
 * Used by both main process and renderer.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.GROUP_CHAT_USER_NAME = void 0;
exports.normalizeMentionName = normalizeMentionName;
exports.normalizeLegacyMentionName = normalizeLegacyMentionName;
exports.stripUnmatchedTrailingClosers = stripUnmatchedTrailingClosers;
exports.cleanMentionName = cleanMentionName;
exports.getMentionMatchPriority = getMentionMatchPriority;
exports.mentionMatches = mentionMatches;
exports.findUniqueMentionMatch = findUniqueMentionMatch;
exports.getMentionNameForContext = getMentionNameForContext;
exports.formatGroupMentionExpansion = formatGroupMentionExpansion;
exports.stripMarkdownFormatting = stripMarkdownFormatting;
exports.extractAllMentions = extractAllMentions;
exports.findUnmatchedMentions = findUnmatchedMentions;
exports.splitAutoRunTarget = splitAutoRunTarget;
exports.isAgentGuid = isAgentGuid;
exports.findAgentByGuidMention = findAgentByGuidMention;
exports.findAgentForParticipantName = findAgentForParticipantName;
exports.findParticipantSourceAgent = findParticipantSourceAgent;
exports.requiresIdleParticipants = requiresIdleParticipants;
// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================
/**
 * Normalize a name for use in @mentions.
 * Replaces spaces with hyphens and drops bracket punctuation so names can be
 * referenced without quotes.
 *
 * @param name - Original name (may contain spaces)
 * @returns Normalized mention-safe name
 */
function normalizeMentionName(name) {
    return name
        .normalize('NFKC')
        .replace(/[()[\]{}]/g, '')
        .replace(/\s+/g, '-');
}
/**
 * Legacy group-chat aliases only replaced whitespace. Keep accepting them so
 * saved moderator prompts and older chat history can still target agents whose
 * names contain parentheses.
 */
function normalizeLegacyMentionName(name) {
    return name.normalize('NFKC').replace(/\s+/g, '-');
}
const CLOSING_BRACKET_PAIRS = {
    ')': '(',
    ']': '[',
    '}': '{',
};
const OPENING_BRACKET_PAIRS = {
    '(': ')',
    '[': ']',
    '{': '}',
};
function stripUnmatchedTrailingClosers(name) {
    // Determine which brackets are matched by scanning left-to-right with a
    // per-type opener stack, then drop only trailing closers that have no
    // matching opener. A positional scan (not global counts) is required so an
    // unmatched closer earlier in the string can't make a balanced trailing
    // group look unmatched, e.g. "foo)-bar(1))" must yield "foo)-bar(1)".
    const matched = new Array(name.length).fill(false);
    const openStacks = { ')': [], ']': [], '}': [] };
    for (let i = 0; i < name.length; i++) {
        const char = name[i];
        const expectedCloser = OPENING_BRACKET_PAIRS[char];
        if (expectedCloser) {
            openStacks[expectedCloser].push(i);
            continue;
        }
        const stack = openStacks[char];
        if (stack && stack.length > 0) {
            const openIndex = stack.pop();
            matched[openIndex] = true;
            matched[i] = true;
        }
    }
    let end = name.length;
    while (end > 0 && CLOSING_BRACKET_PAIRS[name[end - 1]] && !matched[end - 1]) {
        end--;
    }
    return name.slice(0, end);
}
/**
 * Drops a trailing Markdown link tail so a mention used as link text resolves.
 * `[@Client](https://example.com)` is captured as `Client](https` by the mention
 * scanner (brackets and `(` are allowed for legacy bracketed names); everything
 * from the `](` link syntax onward can never be part of a real name, so cut it.
 */
function stripMarkdownLinkTail(name) {
    const linkSyntaxIndex = name.indexOf('](');
    return linkSyntaxIndex === -1 ? name : name.slice(0, linkSyntaxIndex);
}
function cleanMentionName(name) {
    const withoutMarkdown = name.normalize('NFKC').replace(/^[*_`~]+|[*_`~.,;:!?]+$/g, '');
    return stripUnmatchedTrailingClosers(stripMarkdownLinkTail(withoutMarkdown));
}
function foldMentionName(name) {
    return name.toLowerCase();
}
function getMentionMatchPriority(mentionedName, actualName) {
    const cleanedMention = cleanMentionName(mentionedName);
    const foldedMention = foldMentionName(cleanedMention);
    const foldedActual = foldMentionName(actualName.normalize('NFKC'));
    const foldedLegacyActual = foldMentionName(normalizeLegacyMentionName(actualName));
    const foldedSafeActual = foldMentionName(normalizeMentionName(actualName));
    const foldedSafeMention = foldMentionName(normalizeMentionName(cleanedMention));
    if (foldedMention === foldedActual)
        return 4;
    if (foldedMention === foldedLegacyActual)
        return 3;
    if (foldedMention === foldedSafeActual)
        return 2;
    if (foldedSafeMention === foldedSafeActual)
        return 1;
    return 0;
}
/**
 * Check if a name matches a mention target (handles normalized names).
 *
 * @param mentionedName - The name from the @mention (may be hyphenated)
 * @param actualName - The actual session/participant name (may have spaces)
 * @returns True if they match
 */
function mentionMatches(mentionedName, actualName) {
    return getMentionMatchPriority(mentionedName, actualName) > 0;
}
function findUniqueMentionMatch(mentionedName, items, getName) {
    let bestPriority = 0;
    let bestMatches = [];
    for (const item of items) {
        const priority = getMentionMatchPriority(mentionedName, getName(item));
        if (priority === 0)
            continue;
        if (priority > bestPriority) {
            bestPriority = priority;
            bestMatches = [item];
            continue;
        }
        if (priority === bestPriority) {
            bestMatches.push(item);
        }
    }
    return bestMatches.length === 1 ? bestMatches[0] : undefined;
}
/**
 * Pick the highest-fidelity @mention alias that resolves *uniquely back to this
 * exact name* among the given peers. Normalized collisions (e.g. "Review Bot
 * [Linux]" vs "Review Bot (Linux)", which both safe-normalize to
 * "Review-Bot-Linux") would otherwise advertise an ambiguous alias that
 * findUniqueMentionMatch refuses to route. Falls back to the safe name when no
 * single-token alias disambiguates, so the mention safely no-ops instead of
 * targeting the wrong peer.
 */
function getMentionNameForContext(name, peerNames) {
    const candidates = [normalizeMentionName(name), normalizeLegacyMentionName(name)];
    for (const candidate of candidates) {
        if (!candidate)
            continue;
        if (findUniqueMentionMatch(candidate, peerNames, (peer) => peer) === name) {
            return candidate;
        }
    }
    return normalizeMentionName(name);
}
/**
 * The literal a group row inserts when it is accepted in an `@` picker: every
 * member's own `@name` token, space-separated, with a trailing space.
 *
 * A group is shorthand for the agents inside it, never a message target of its
 * own, so accepting one EXPANDS it instead of leaving a `@group` token in the
 * composer. That is what keeps "is this a group or an agent?" from ever
 * mattering downstream - the sent text only ever names agents. Group Chat, the
 * Prompt Composer, and the standard AI chat picker all insert through here so
 * the three cannot drift on the expansion.
 *
 * @param memberNames - Names of the group's mentionable members.
 * @param peerNames - Every mentionable name in the same context, so each member
 *   gets the alias that resolves uniquely back to it.
 */
function formatGroupMentionExpansion(memberNames, peerNames) {
    if (memberNames.length === 0)
        return '';
    return memberNames.map((name) => `@${getMentionNameForContext(name, peerNames)}`).join(' ') + ' ';
}
/**
 * Strips leading/trailing markdown formatting characters from a mention name.
 * AI moderators often wrap mentions in bold/italic/code/strikethrough markdown
 * (e.g. `**@name**`, `_@name_`, `` `@name` ``), which leaves formatting chars
 * attached to the extracted name and breaks participant matching.
 */
function stripMarkdownFormatting(name) {
    return cleanMentionName(name);
}
/**
 * Every way to read a raw `@token` that holds colons, longest first: the whole
 * token, then the token cut at each colon from the right. A colon is both a
 * legal name character (`CyberForce: Isabelle Quinn` normalizes to
 * `CyberForce:-Isabelle-Quinn`) and a separator (`@Agent:plan.md`, `@Agent: hi`),
 * so only a known name can say which reading is meant.
 */
function colonReadings(rawToken) {
    const readings = [];
    let end = rawToken.length;
    while (end > 0) {
        const name = stripMarkdownFormatting(rawToken.slice(0, end));
        if (name && !readings.some((r) => r.name === name))
            readings.push({ name, end });
        end = rawToken.lastIndexOf(':', end - 1);
    }
    return readings;
}
/**
 * Resolve one raw `@token` to the mention it stands for.
 *
 * With `knownNames`, the longest colon reading that matches a known name wins.
 * Without them, or when nothing matches, the token is cut at its first colon,
 * which is how mentions were read before colon names were supported.
 * `fullWhenUnmatched` returns the whole token instead in the no-match case, so
 * a warning can name what the user actually typed.
 */
function resolveMentionToken(rawToken, knownNames, fullWhenUnmatched = false) {
    const readings = colonReadings(rawToken);
    if (readings.length === 0)
        return undefined;
    if (knownNames && knownNames.length > 0) {
        const matched = readings.find((reading) => knownNames.some((known) => mentionMatches(reading.name, known)));
        if (matched)
            return matched;
        if (fullWhenUnmatched)
            return readings[0];
    }
    return readings[readings.length - 1];
}
/**
 * The raw `@token`s in a text. The pattern captures characters after @
 * excluding whitespace, @, and the punctuation that typically follows a mention
 * (,;!?'"<>). Colons are kept and resolved later (see `colonReadings`).
 */
function scanMentionTokens(text) {
    const tokens = [];
    const mentionPattern = /@([^\s@,;!?'"<>]+)/g;
    let match;
    while ((match = mentionPattern.exec(text)) !== null) {
        tokens.push({ raw: match[1], index: match.index });
    }
    return tokens;
}
/**
 * Extracts ALL @mentions from text (regardless of whether they're participants).
 * Handles markdown-formatted mentions (e.g. **@name**, _@name_).
 *
 * Names with emojis, Unicode, dots, hyphens, underscores, colons, and the
 * bracket punctuation of legacy normalized display names survive:
 * @RunMaestro.ai, @my-agent, @CIA-Agent-(Super-Cool), @日本語,
 * @Tome:-RSSidian.
 *
 * Pass `knownNames` (participant and agent names) so a colon inside a name is
 * kept only when it produces a real name. Without them a mention ends at its
 * first colon, so `@Agent:plan.md` and `@Agent: hi` both read as `Agent`.
 *
 * @param text - The text to search for mentions
 * @param knownNames - Names a mention may resolve to
 * @returns Array of unique names that were mentioned (without @ prefix)
 */
function extractAllMentions(text, knownNames) {
    const mentions = [];
    for (const { raw } of scanMentionTokens(text)) {
        const name = resolveMentionToken(raw, knownNames)?.name;
        if (name && !mentions.includes(name))
            mentions.push(name);
    }
    return mentions;
}
/**
 * The @mentions in a text that match none of `knownNames`, as the user typed
 * them, so the chat can say so instead of dropping them silently.
 *
 * Only standalone mentions count. A token glued to a preceding letter, digit,
 * dot or underscore is an email address (`me@example.com`), and a token with a
 * slash is a package scope or path (`@types/node`); neither is meant as a
 * mention.
 */
function findUnmatchedMentions(text, knownNames) {
    const unmatched = [];
    for (const { raw, index } of scanMentionTokens(text)) {
        if (index > 0 && /[\p{L}\p{N}_.]/u.test(text[index - 1]))
            continue;
        if (raw.includes('/'))
            continue;
        const name = resolveMentionToken(raw, knownNames, true)?.name;
        if (!name)
            continue;
        if (knownNames.some((known) => mentionMatches(name, known)))
            continue;
        if (!unmatched.includes(name))
            unmatched.push(name);
    }
    return unmatched;
}
/**
 * Split the `@Agent` or `@Agent:file.md` target of an `!autorun` directive.
 *
 * With `knownNames`, the longest colon reading that is a known name is the
 * agent and the rest is the file, so `@Tome:-RSSidian:plan.md` targets
 * `Tome:-RSSidian`. Without them, or when nothing matches, the first colon
 * splits name from file.
 */
function splitAutoRunTarget(rawTarget, knownNames) {
    const reading = resolveMentionToken(rawTarget, knownNames);
    if (!reading)
        return undefined;
    const rest = rawTarget[reading.end] === ':' ? rawTarget.slice(reading.end + 1) : '';
    const filename = stripUnmatchedTrailingClosers(rest) || undefined;
    return { name: reading.name, filename };
}
/** True when `text` is a full agent GUID, e.g. `8dac9050-cc32-4bfa-a0e3-33bd62d8a503`. */
function isAgentGuid(text) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text);
}
/**
 * The agent a mention names when the mention is that agent's full GUID
 * (`@8dac9050-...`), so a script can address an agent that has since been
 * renamed. Only a full GUID counts: a prefix in prose could be any word.
 */
function findAgentByGuidMention(mentionedName, agents) {
    const cleaned = cleanMentionName(mentionedName);
    if (!isAgentGuid(cleaned))
        return undefined;
    const lower = cleaned.toLowerCase();
    return agents.find((agent) => agent.id.toLowerCase() === lower);
}
/**
 * Conservative name match from a persisted participant name to the agent it
 * came from: exact (4), legacy (3) or safe-normalized (2) matches only, and no
 * pick on a tie. Priority-1 ("safe folded") matches collapse bracket styles
 * ("Review Bot [Linux]" vs "Review Bot (Linux)") and could borrow the wrong
 * agent's cwd, SSH config or settings.
 */
function findAgentForParticipantName(participantName, agents) {
    let bestPriority = 0;
    let bestMatches = [];
    for (const agent of agents) {
        const priority = getMentionMatchPriority(participantName, agent.name);
        if (priority < 2)
            continue;
        if (priority > bestPriority) {
            bestPriority = priority;
            bestMatches = [agent];
        }
        else if (priority === bestPriority) {
            bestMatches.push(agent);
        }
    }
    return bestMatches.length === 1 ? bestMatches[0] : undefined;
}
/**
 * The Maestro agent a participant was added from. By `sourceSessionId` when
 * the participant has one, so a renamed agent stays linked and a deleted one
 * resolves to nothing (never to a newer agent that took its name). Chats
 * saved before the field existed fall back to a conservative name match.
 */
function findParticipantSourceAgent(participant, agents) {
    if (participant.sourceSessionId) {
        return agents.find((agent) => agent.id === participant.sourceSessionId);
    }
    return findAgentForParticipantName(participant.name, agents);
}
/**
 * Whether a group chat may only engage agents that are currently free.
 *
 * The default is ON and lives here rather than at each read site: the router,
 * the create/edit modal, and the info overlay all have to agree, and a missing
 * field must never read as "opted out".
 */
function requiresIdleParticipants(chat) {
    return chat?.requireIdleParticipants !== false;
}
/**
 * Name stamped on the conductor's own history entries. Shared so the main
 * process writes exactly what the renderer colors and filters on.
 */
exports.GROUP_CHAT_USER_NAME = 'You';
