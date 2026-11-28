"use strict";
/**
 * `{{INCLUDE:name}}` expansion for Maestro prompts.
 *
 * Both prompt loaders resolve includes: the desktop's prompt manager
 * (`src/main/prompt-manager.ts`) and the CLI's (`src/cli/services/prompt-loader.ts`).
 * They differ only in where a prompt's text comes from - an in-memory cache
 * versus files read on demand - so this module owns the expansion rules and
 * takes the loader as an argument. A loader that skipped an include would hand
 * a CLI-spawned agent the literal directive while the desktop agent got the
 * content, which is exactly how the two would drift.
 *
 * Pure: no fs, no logger. Callers report problems through the callbacks.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_PROMPT_INCLUDE_DEPTH = void 0;
exports.findPromptIncludeNames = findPromptIncludeNames;
exports.resolvePromptIncludes = resolvePromptIncludes;
/** Deepest include chain expanded; anything nested further is left verbatim. */
exports.MAX_PROMPT_INCLUDE_DEPTH = 3;
// A fresh /g regex per call: a shared one carries `lastIndex` between calls.
const includePattern = () => /\{\{INCLUDE:([a-zA-Z0-9_-]+)\}\}/g;
/** Every include name `content` references directly, in order, without duplicates. */
function findPromptIncludeNames(content) {
    if (!content.includes('{{INCLUDE:'))
        return [];
    return [...new Set(Array.from(content.matchAll(includePattern()), (m) => m[1]))];
}
/**
 * Inline every `{{INCLUDE:name}}` in `content`, recursively up to
 * {@link MAX_PROMPT_INCLUDE_DEPTH}. A missing or circular include leaves its
 * directive in place rather than an empty gap, so the problem stays visible.
 */
function resolvePromptIncludes(content, options) {
    const expand = (text, chain, depth) => {
        if (depth >= exports.MAX_PROMPT_INCLUDE_DEPTH || !text.includes('{{INCLUDE:'))
            return text;
        return text.replace(includePattern(), (match, name) => {
            if (chain.includes(name)) {
                options.onCycle?.(name, chain);
                return match;
            }
            const included = options.load(name);
            if (included === null) {
                options.onMissing?.(name);
                return match;
            }
            return expand(included, [...chain, name], depth + 1);
        });
    };
    return expand(content, options.rootId ? [options.rootId] : [], 0);
}
