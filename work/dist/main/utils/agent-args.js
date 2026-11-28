"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildAgentArgs = buildAgentArgs;
exports.buildAdditionalDirArgs = buildAdditionalDirArgs;
exports.applyAgentConfigOverrides = applyAgentConfigOverrides;
exports.getContextWindowValue = getContextWindowValue;
const logger_1 = require("./logger");
const LOG_CONTEXT = '[AgentArgs]';
/** Parse a space-separated custom args string into an array, respecting quoted segments. */
function parseCustomArgs(customArgs) {
    if (!customArgs || typeof customArgs !== 'string') {
        return [];
    }
    const customArgsArray = customArgs.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || [];
    return customArgsArray.map((arg) => {
        if ((arg.startsWith('"') && arg.endsWith('"')) || (arg.startsWith("'") && arg.endsWith("'"))) {
            return arg.slice(1, -1);
        }
        return arg;
    });
}
/**
 * Split an agent's `readOnlyArgs` into the flag names it pins and, separately,
 * which of those flags actually take a value within that array (e.g.
 * `--sandbox` in `['--sandbox', 'read-only']`) versus boolean switches with
 * nothing after them there (e.g. `--skip-git-repo-check` at the end, or
 * immediately followed by another flag). `stripFlags` needs this distinction:
 * treating every pinned flag as value-taking makes it eat whatever unrelated
 * argument happens to follow a boolean switch in the user's own custom args.
 */
function classifyReadOnlyFlags(readOnlyArgs) {
    const flags = new Set();
    const valueTakingFlags = new Set();
    for (let i = 0; i < readOnlyArgs.length; i++) {
        const arg = readOnlyArgs[i];
        if (!arg.startsWith('-'))
            continue;
        flags.add(arg);
        const next = readOnlyArgs[i + 1];
        if (next !== undefined && !next.startsWith('-')) {
            valueTakingFlags.add(arg);
        }
    }
    return { flags, valueTakingFlags };
}
/**
 * Drop every occurrence of `flags` (and, for flags in `valueTakingFlags`, the
 * value each one consumes) from an argument list. Handles both `--flag value`
 * and `--flag=value` spellings for value-taking flags. Used to keep read-only
 * args from being overridden by a later duplicate.
 */
function stripFlags(args, flags, valueTakingFlags) {
    if (flags.size === 0) {
        return args;
    }
    const kept = [];
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        const equalsIndex = arg.indexOf('=');
        const flagName = equalsIndex > 0 ? arg.slice(0, equalsIndex) : arg;
        if (!flags.has(flagName)) {
            kept.push(arg);
            continue;
        }
        // `--flag=value` carries its value inline. `--flag value` only eats the
        // next token when this specific flag is known to take one - a boolean
        // switch must never consume an unrelated following argument.
        if (equalsIndex === -1 &&
            valueTakingFlags.has(flagName) &&
            i + 1 < args.length &&
            !args[i + 1].startsWith('-')) {
            i++;
        }
    }
    return kept;
}
/** Check whether jsonOutputArgs (exact sequence or flag key) are already present in the args list. */
function hasJsonOutputFlag(haystack, jsonOutputArgs) {
    if (jsonOutputArgs.length === 0)
        return true;
    // Check if the exact arg sequence is already present
    for (let i = 0; i <= haystack.length - jsonOutputArgs.length; i++) {
        let match = true;
        for (let j = 0; j < jsonOutputArgs.length; j++) {
            if (haystack[i + j] !== jsonOutputArgs[j]) {
                match = false;
                break;
            }
        }
        if (match)
            return true;
    }
    // Also check if the flag key (e.g., --format, --output-format) is already
    // present with a different value - avoid appending a conflicting duplicate
    // that the dedup step would mangle.
    const flagKey = jsonOutputArgs[0];
    if (flagKey?.startsWith('-') && jsonOutputArgs.length > 1) {
        return haystack.includes(flagKey);
    }
    return false;
}
/** Build the final CLI arguments for an agent process based on mode, config, and user options. */
function buildAgentArgs(agent, options) {
    let finalArgs = [...options.baseArgs];
    if (!agent) {
        return finalArgs;
    }
    // Resolve effective permission level. permissionMode takes precedence over the
    // legacy readOnlyMode/yoloMode booleans when set explicitly.
    const isFullAccess = options.permissionMode === 'full' ||
        (options.permissionMode === undefined && options.yoloMode === true);
    const isReadOnly = options.permissionMode === 'readonly' ||
        (options.permissionMode === undefined && options.readOnlyMode === true);
    // Batch-mode gate: normally we infer "batch mode" from the presence of a
    // truthy prompt, so a bare interactive launch (no prompt) doesn't get batch
    // args it never asked for. Callers that never launch interactive mode pass
    // `forceBatchMode: true` so this path still fires when the prompt is an
    // empty string (e.g. a Cue template variable that resolved to nothing).
    const inBatchMode = Boolean(options.prompt) || options.forceBatchMode === true;
    if (agent.batchModePrefix && inBatchMode) {
        finalArgs = [...agent.batchModePrefix, ...finalArgs];
    }
    if (agent.batchModeArgs && inBatchMode) {
        // Skip batch mode args (e.g. -y, --dangerously-bypass-approvals-and-sandbox)
        // when in read-only mode. Batch mode args grant write/approval permissions
        // that conflict with read-only intent, regardless of whether the agent has
        // CLI-enforced read-only mode or prompt-only enforcement.
        if (!isReadOnly) {
            finalArgs = [...finalArgs, ...agent.batchModeArgs];
        }
    }
    // Only inject JSON output args when a prompt is provided (batch/non-interactive mode).
    // Interactive sessions must not receive these flags (e.g., Copilot rejects --output-format json
    // in interactive mode). Agents that need JSON output in interactive mode should include
    // the relevant flags in their base `args` or `batchModeArgs` instead.
    if (agent.jsonOutputArgs && inBatchMode && !hasJsonOutputFlag(finalArgs, agent.jsonOutputArgs)) {
        finalArgs = [...finalArgs, ...agent.jsonOutputArgs];
    }
    if (agent.workingDirArgs && options.cwd) {
        // Prepend so the directory flag lands before any subcommand (e.g. Codex
        // `exec`). Codex treats `-C` as a root-level global flag - placing it
        // after the subcommand makes it silently ignored (#959).
        finalArgs = [...agent.workingDirArgs(options.cwd), ...finalArgs];
    }
    if (isFullAccess) {
        // Prefer fullAccessArgs over the legacy yoloModeArgs alias.
        const fullArgs = agent.fullAccessArgs ?? agent.yoloModeArgs;
        if (fullArgs) {
            finalArgs = [...finalArgs, ...fullArgs];
        }
    }
    else if (isReadOnly) {
        if (agent.readOnlyArgs) {
            finalArgs = [...finalArgs, ...agent.readOnlyArgs];
        }
        if (agent.readOnlyCliEnforced === false) {
            logger_1.logger.warn(`Agent ${agent.name}: read-only mode requested but no CLI-level enforcement available`, LOG_CONTEXT, { agentId: agent.id });
        }
    }
    else if (agent.standardArgs) {
        finalArgs.push(...agent.standardArgs);
    }
    if (options.modelId && agent.modelArgs) {
        finalArgs = [...finalArgs, ...agent.modelArgs(options.modelId)];
    }
    // Deduplicate repeated flag-style arguments while preserving order.
    // Positional arguments (non-flags) are intentionally left untouched.
    const seenFlags = new Set();
    const dedupe = (args) => args.filter((arg) => {
        if (!arg.startsWith('-'))
            return true;
        if (seenFlags.has(arg))
            return false;
        seenFlags.add(arg);
        return true;
    });
    const dedupedArgs = dedupe(finalArgs);
    const resumeArgs = options.agentSessionId && agent.resumeArgs
        ? dedupe(agent.resumeArgs(options.agentSessionId))
        : [];
    // Additional Directories skip the dedupe on purpose. Every provider expresses
    // a multi-directory grant by repeating its flag (`--add-dir a --add-dir b`),
    // and the dedupe above drops repeated flag tokens - it would keep the first
    // `--add-dir`, delete the second, and leave the orphaned path behind as a
    // stray positional that the CLI would read as the prompt.
    //
    // They go BEFORE the resume selector, never after it. Codex resumes with a
    // SUBCOMMAND (`exec ... resume <id>`), and a flag placed after a subcommand
    // belongs to that subcommand: `codex exec resume` has no `--add-dir`, so it
    // answered `unexpected argument '--add-dir' found` and exited 2 before doing
    // anything. A tab's first turn worked and every follow-up died in ~150ms.
    // The selector stays last so it is still ahead of the prompt, which callers
    // append after this function returns.
    return [
        ...dedupedArgs,
        ...buildAdditionalDirArgs(agent, options.additionalDirectories),
        ...resumeArgs,
    ];
}
/**
 * Translate the session's directory grants into provider-native CLI args.
 *
 * Returns [] for providers that have no native mechanism - they still receive
 * the grants through the `{{ADDITIONAL_DIRECTORIES}}` system-prompt block, which
 * is built independently of this path. Exported so the CLI spawner
 * (`src/cli/services/agent-spawner.ts`), which assembles args itself rather than
 * calling `buildAgentArgs`, produces byte-identical flags.
 */
function buildAdditionalDirArgs(agent, dirs) {
    if (!agent?.additionalDirArgs || !dirs?.length) {
        return [];
    }
    return agent.additionalDirArgs(dirs);
}
/** Apply agent configuration overrides (custom args, env vars, model selection) to base args. */
function applyAgentConfigOverrides(agent, baseArgs, overrides) {
    const room = overrides.roomModelSettings;
    const model = room?.customModel || overrides.sessionCustomModel;
    const effort = room?.customEffort || overrides.sessionCustomEffort;
    let finalArgs = [...baseArgs];
    const agentConfigValues = overrides.agentConfigValues ?? {};
    let modelSource = 'default';
    // Flags that read-only mode pins (e.g. OpenCode's `--agent plan`). Config
    // options and custom args repeating one of these are dropped below so the
    // user's plan-mode intent isn't overridden later on the command line.
    const { flags: readOnlyPinnedFlags, valueTakingFlags: readOnlyValueTakingFlags } = overrides.readOnlyMode
        ? classifyReadOnlyFlags(agent?.readOnlyArgs ?? [])
        : { flags: new Set(), valueTakingFlags: new Set() };
    if (agent && agent.configOptions) {
        for (const option of agent.configOptions) {
            if (!option.argBuilder) {
                continue;
            }
            let value;
            if (option.key === 'model') {
                if (model) {
                    value = model;
                    modelSource = 'session';
                }
                else if (agentConfigValues[option.key] !== undefined) {
                    value = agentConfigValues[option.key];
                    modelSource = 'agent';
                }
                else {
                    value = option.default;
                    modelSource = 'default';
                }
            }
            else if ((option.key === 'effort' || option.key === 'reasoningEffort') &&
                effort) {
                // Empty means "cleared" and falls through to the agent-level config, the
                // same rule `model` uses above - and the same order the effort pill shows
                // (tab > agent override > agent config).
                value = effort;
            }
            else {
                value =
                    agentConfigValues[option.key] !== undefined
                        ? agentConfigValues[option.key]
                        : option.default;
            }
            // Type assertion needed because AgentConfigOption is a discriminated union
            // and we're handling all types generically here
            const argBuilderFn = option.argBuilder;
            const builtArgs = argBuilderFn(value);
            const optionArgs = stripFlags(builtArgs, readOnlyPinnedFlags, readOnlyValueTakingFlags);
            if (optionArgs.length !== builtArgs.length) {
                logger_1.logger.debug(`Dropped config option "${option.key}" args that conflict with read-only mode`, LOG_CONTEXT);
            }
            finalArgs = [...finalArgs, ...optionArgs];
        }
    }
    const effectiveCustomArgs = overrides.sessionCustomArgs ?? agentConfigValues.customArgs;
    let customArgsSource = overrides.sessionCustomArgs
        ? 'session'
        : agentConfigValues.customArgs
            ? 'agent'
            : 'none';
    let parsedCustomArgs = stripFlags(parseCustomArgs(effectiveCustomArgs), readOnlyPinnedFlags, readOnlyValueTakingFlags);
    // A saved dropdown choice supersedes an older handwritten flag for that
    // setting. Keep other custom flags and preserve legacy args when inheriting.
    if (agent?.id === 'antigravity') {
        const selectedFlags = new Set();
        if (model)
            selectedFlags.add('--model');
        if (effort)
            selectedFlags.add('--effort');
        parsedCustomArgs = stripFlags(parsedCustomArgs, selectedFlags, selectedFlags);
    }
    if (agent?.id === 'codex' && (room?.customModel || room?.customEffort)) {
        if (room.customModel) {
            const flags = new Set(['-m', '--model']);
            parsedCustomArgs = stripFlags(parsedCustomArgs, flags, flags);
        }
        const kept = [];
        for (let i = 0; i < parsedCustomArgs.length; i++) {
            const arg = parsedCustomArgs[i];
            const separate = arg === '-c' || arg === '--config';
            const assignment = separate ? parsedCustomArgs[i + 1] : arg.match(/^(?:--config=|-c=?)(.+)$/)?.[1];
            const key = assignment?.split('=', 1)[0].trim();
            if ((room.customModel && key === 'model') || (room.customEffort && key === 'model_reasoning_effort')) {
                if (separate)
                    i++;
            }
            else {
                kept.push(arg);
            }
        }
        parsedCustomArgs = kept;
    }
    if (parsedCustomArgs.length > 0) {
        finalArgs = [...finalArgs, ...parsedCustomArgs];
    }
    else {
        customArgsSource = 'none';
    }
    // Env vars: agent defaults (lowest), then ONE user-configured set on top. The
    // session's own vars REPLACE the provider-level set rather than layering over
    // it, so an agent that sets any var of its own receives none of the provider's.
    // Usage attribution follows the same rule (`effectiveAgentCustomEnvVars`).
    const userEnvVars = overrides.sessionCustomEnvVars ??
        agentConfigValues.customEnvVars;
    const agentDefaultEnvVars = agent?.defaultEnvVars;
    // Start with agent defaults, then layer on user config
    let effectiveCustomEnvVars;
    if (agentDefaultEnvVars || userEnvVars) {
        effectiveCustomEnvVars = {
            ...(agentDefaultEnvVars || {}),
            ...(userEnvVars || {}),
        };
    }
    if (agent?.id === 'deepseek-harness') {
        const selectedModel = model || agentConfigValues.model;
        const selectedEffort = effort || agentConfigValues.effort;
        effectiveCustomEnvVars = { ...effectiveCustomEnvVars,
            MAESTRO_DSH_MODEL: typeof selectedModel === 'string' ? selectedModel : '',
            MAESTRO_DSH_EFFORT: typeof selectedEffort === 'string' ? selectedEffort : '',
        };
        if (selectedModel)
            modelSource = model ? 'session' : 'agent';
    }
    const hasEnvVars = effectiveCustomEnvVars && Object.keys(effectiveCustomEnvVars).length > 0;
    const customEnvSource = overrides.sessionCustomEnvVars
        ? 'session'
        : agentConfigValues.customEnvVars
            ? 'agent'
            : 'none';
    return {
        args: finalArgs,
        effectiveCustomEnvVars: hasEnvVars ? effectiveCustomEnvVars : undefined,
        customArgsSource,
        customEnvSource: hasEnvVars ? customEnvSource : 'none',
        modelSource,
    };
}
/** Resolve the effective context window size from session, agent config, or defaults. */
function getContextWindowValue(agent, agentConfigValues, sessionCustomContextWindow) {
    // Session-level override takes priority
    if (typeof sessionCustomContextWindow === 'number' && sessionCustomContextWindow > 0) {
        return sessionCustomContextWindow;
    }
    // Fall back to agent-level config
    const contextWindowOption = agent?.configOptions?.find((option) => option.key === 'contextWindow' && option.type === 'number');
    // Extract default value, ensuring it's a number (contextWindow should always be a number config)
    const defaultValue = contextWindowOption?.default;
    const contextWindowDefault = typeof defaultValue === 'number' ? defaultValue : 0;
    return typeof agentConfigValues.contextWindow === 'number'
        ? agentConfigValues.contextWindow
        : contextWindowDefault;
}
