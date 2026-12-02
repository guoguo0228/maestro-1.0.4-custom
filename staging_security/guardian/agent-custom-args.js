'use strict';

// Input is only the user-supplied portion of the command. The host appends its
// own MCP, permission relay, directory, resume and prompt arguments separately.
const switches = new Set([
    '--dangerously-bypass-approvals-and-sandbox', '--dangerously-skip-permissions',
    '--allow-dangerously-skip-permissions', '--dangerously-bypass-hook-trust',
    '--approve-for-me', '--full-auto', '--yolo', '--no-sandbox', '--no-approval',
    '--trust', '--ignore-user-config', '--ignore-rules', '--worktree',
    '--strict-mcp-config', '--no-tools', '--remote-agent', '--remote-control',
]);
const optionsWithValue = new Set([
    '--ask-for-approval', '--approval-mode', '--approval-policy', '--approvals-reviewer',
    '--permission-mode', '--permission-prompt-tool', '--mode', '--cwd', '--cd',
    '--settings', '--setting-sources', '--profile', '--remote', '--remote-auth-token-env',
    '--enable', '--disable', '--project', '--agent', '--agents',
    '--conversation', '--session-id', '--resume', '--log-file', '--input-format', '--output-format',
]);
const optionsWithList = new Set([
    '--add-dir', '--include-directories', '--tools', '--allowedtools', '--allowed-tools',
    '--disallowedtools', '--disallowed-tools', '--mcp-config', '--plugin-dir',
    '--channels', '--dangerously-load-development-channels',
]);
const claudeOwnedSwitches = new Set([
    '-c', '--continue', '--fork-session', '--enable-auto-mode', '--bare', '--safe-mode',
    '--init', '--init-only', '--maintenance', '--bg', '--background', '--rc',
    '--chrome', '--desktop', '--ide',
]);
const claudeOwnedValues = new Set([
    '-r', '-w', '--worktree', '--permission-prompts', '--exec', '--cloud', '--environment',
    '--from-pr', '--teleport', '--plugin-url', '--debug-file', '--system-prompt-file',
    '--append-system-prompt-file', '--append-subagent-system-prompt-file',
]);
// Only these options may own a separate positional operand. Without a known
// arity a word such as "resume" could select a subcommand or replace stdin.
const valuesByAgent = {
    codex: new Set(['-m', '--model', '--color', '--local-provider', '--thread-source']),
    'deepseek-harness': new Set(),
    antigravity: new Set(['--model', '--effort', '--json-schema']),
    'claude-code': new Set(['-n', '--name', '--model', '--effort', '--advisor', '--fallback-model',
        '--max-turns', '--max-budget-usd', '--json-schema', '--metadata', '--correlation-id', '--autocompact',
        '--append-system-prompt', '--system-prompt', '--append-subagent-system-prompt']),
};
// Codex -c is a general TOML override, including hooks, permissions and MCP
// definitions. Pass model/UI preferences supported by Maestro as raw tokens.
const { parseTierValue } = require('./codex-service-tier');
const modelConfig = new Set([
    'model', 'model_reasoning_effort', 'model_reasoning_summary', 'model_verbosity',
    'model_context_window', 'model_auto_compact_token_limit', 'model_supports_reasoning_summaries',
]);

function tokenize(customArgs) {
    if (customArgs == null || customArgs === '') return [];
    if (Array.isArray(customArgs)) {
        if (customArgs.some(arg => typeof arg !== 'string' || arg.includes('\0'))) {
            throw new TypeError('customArgs must contain string argv tokens');
        }
        return [...customArgs];
    }
    if (typeof customArgs !== 'string' || customArgs.includes('\0')) throw new TypeError('Invalid customArgs');
    // Same tokenization and outer-quote rule as Maestro's agent-args.js and
    // standalone maestro-cli.js. No shell evaluation, expansion or re-quoting.
    return (customArgs.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || []).map(arg =>
        (arg.startsWith('"') && arg.endsWith('"')) || (arg.startsWith("'") && arg.endsWith("'"))
            ? arg.slice(1, -1) : arg);
}

function configAllowed(assignment) {
    if (!assignment || /[\r\n]/.test(assignment)) return false;
    const separator = assignment.indexOf('=');
    if (separator <= 0) return false;
    const key = assignment.slice(0, separator).trim();
    return key === 'service_tier' ? Boolean(parseTierValue(assignment.slice(separator + 1))) : modelConfig.has(key);
}

function stripConflictingSecurityCustomArgs(agentId, permissionMode, customArgs) {
    const args = tokenize(customArgs);
    if (permissionMode === 'full') return args;
    const codex = agentId === 'codex';
    const agy = agentId === 'antigravity';
    const claude = agentId === 'claude-code';
    const dsh = agentId === 'deepseek-harness';
    const knownValues = valuesByAgent[agentId];
    if (!knownValues) throw new Error('No custom argument policy for this managed agent');
    const kept = [];
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (!arg.startsWith('-') || arg === '--' || arg === '-') {
            throw new Error('Unbound custom argument could replace the host command or prompt. Use --option=value for an unrecognized value option');
        }
        const equals = arg.indexOf('=');
        let name = (equals < 0 ? arg : arg.slice(0, equals)).toLowerCase();
        // Go flag accepts both -long and --long, even though agy advertises --long.
        if (agy && /^-[^-].+/.test(name)) name = '-' + name;
        const nextIsValue = i + 1 < args.length && !args[i + 1].startsWith('-');

        // Do not silently remove a user's additional restriction and restore
        // tools they explicitly disabled. The trusted relay is added separately.
        if (claude && ['--disallowedtools','--disallowed-tools'].includes(name)) {
            kept.push(arg);
            while (i + 1 < args.length && !args[i + 1].startsWith('-')) kept.push(args[++i]);
            continue;
        }
        if (claude && name === '--tools') {
            const value = equals < 0 ? args[i + 1] : arg.slice(equals + 1);
            if (value !== '') throw new Error('Set the tool list through the host when using managed permissions');
            kept.push(arg);
            if (equals < 0) kept.push(args[++i]);
            continue;
        }
        if ((claude && name === '--strict-mcp-config' || agy && name === '--disable-slash-commands' ||
            name === '--no-tools') && (equals < 0 || arg.slice(equals + 1) === 'true')) {
            kept.push(arg);
            continue;
        }

        if (codex && (name === '--config' || arg.startsWith('-c') && !arg.startsWith('--'))) {
            const separate = arg === '-c' || arg === '--config';
            const value = separate ? (nextIsValue ? args[++i] : undefined)
                : arg.startsWith('--') ? arg.slice(equals + 1) : arg.slice(2).replace(/^=/, '');
            if (configAllowed(value)) {
                kept.push(arg);
                if (separate) kept.push(value);
            }
            continue;
        }

        // Codex also accepts attached short option values, e.g. -sVALUE.
        const pinnedShort = codex && /^-[saCpio]/.test(arg);
        if (pinnedShort || optionsWithValue.has(name) ||
            codex && ['--sandbox', '--image', '--output-schema', '--output-last-message'].includes(name) ||
            dsh && ['--patch', '--from-default-profile'].includes(name) ||
            claude && claudeOwnedValues.has(name) ||
            agy && ['-p', '-r', '--print', '--prompt', '--prompt-interactive', '--print-timeout'].includes(name)) {
            if (equals < 0 && (!pinnedShort || arg.length === 2) && nextIsValue) i++;
            continue;
        }
        if (optionsWithList.has(name)) {
            // Only Claude's option grammar accepts several operands for one of
            // these flags. Other CLIs consume one path per flag occurrence.
            if (claude) {
                while (i + 1 < args.length && !args[i + 1].startsWith('-')) i++;
            } else if (equals < 0 && nextIsValue) i++;
            continue;
        }
        if (switches.has(name) || name === '--sandbox' || claude && claudeOwnedSwitches.has(name) ||
            agy && ['-c', '-i', '--continue', '--new-project', '--disable-slash-commands'].includes(name)) continue;

        if (knownValues.has(name) && equals < 0) {
            if (!nextIsValue) throw new Error('A custom option is missing its value: ' + name);
            kept.push(arg, args[++i]);
            continue;
        }
        // A grouped short option can hide a pinned flag. -mVALUE on Codex and
        // -nVALUE on Claude consume the whole suffix as a model or session name.
        if (/^-[^-].+/.test(arg) && ((codex && !arg.startsWith('-m')) || (claude && !arg.startsWith('-n')))) {
            throw new Error('Use separate custom short options for a managed launch');
        }
        kept.push(arg);
    }
    return kept;
}

// For providers that select a model on argv, compare every selector before adding
// any resume ID or prompt. Conflicting handwritten selectors cannot change the
// model named in the host's confirmation.
function matchesModelArgs(id, args, expected, allowAbsent = false) {
    let found = false;
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        let value;
        if (arg === '--model' || (id === 'codex' && arg === '-m') || (id === 'antigravity' && arg === '-model')) {
            value = args[++i];
        } else if (arg.startsWith('--model=') || (id === 'antigravity' && arg.startsWith('-model='))) {
            value = arg.slice(arg.indexOf('=') + 1);
        } else if (id === 'codex' && arg.startsWith('-m') && arg.length > 2) {
            value = arg.slice(2).replace(/^=/, '');
        } else if (id === 'codex' && (arg === '--config' || arg.startsWith('--config=') || arg.startsWith('-c'))) {
            const assignment = arg === '-c' || arg === '--config' ? args[++i] : arg.replace(/^(?:--config=|-c=?)/, '');
            const match = /^(?:model|"model"|'model')\s*=\s*(.*)$/.exec(assignment?.trim() || '');
            if (!match) continue;
            value = match[1].trim().replace(/^(["'])([^"'\\]*)\1$/, '$2');
        } else continue;
        if (typeof value !== 'string' || value !== expected) return false;
        found = true;
    }
    return found || expected === null || allowAbsent;
}

// A custom model flag can override the model whose catalog entry allowed ultrafast.
function filterUnverifiedUltrafast(args, overrides) {
    const assignment = 'service_tier="ultrafast"';
    if (!args.includes(assignment)) return args;
    const model = overrides.roomModelSettings?.customModel || overrides.sessionCustomModel || overrides.agentConfigValues?.model;
    if (model && matchesModelArgs('codex', args, model, true)) return args;
    return args.filter((arg, i) =>
        !(arg === '-c' && args[i + 1] === assignment) &&
        !(arg === assignment && args[i - 1] === '-c'));
}

module.exports = {stripConflictingSecurityCustomArgs, matchesModelArgs, filterUnverifiedUltrafast};
