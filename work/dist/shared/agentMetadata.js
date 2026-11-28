"use strict";
/**
 * Agent Metadata - Shared display names and classification sets.
 *
 * This module provides UI-facing metadata that is safe to import from both
 * the main process and the renderer (via shared/).  All agent display names
 * live here so that adding a new agent requires exactly one update.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.AGENT_AUTOSELECT_ORDER = exports.PICKABLE_AGENT_IDS = exports.AGENT_PICKER_META = exports.BETA_AGENTS = exports.AGENT_DISPLAY_NAMES = void 0;
exports.getAgentDisplayName = getAgentDisplayName;
exports.getReadOnlyModeLabel = getReadOnlyModeLabel;
exports.getReadOnlyModeTooltip = getReadOnlyModeTooltip;
exports.getPermissionModeLabel = getPermissionModeLabel;
exports.getPermissionModeTooltip = getPermissionModeTooltip;
exports.resolveTabPermissionMode = resolveTabPermissionMode;
exports.isBetaAgent = isBetaAgent;
exports.getAgentPickerMeta = getAgentPickerMeta;
exports.getAgentLoginCommand = getAgentLoginCommand;
exports.formatAgentLoginCommand = formatAgentLoginCommand;
exports.exitWithCommandStatus = exitWithCommandStatus;
exports.loginShellSyntaxFor = loginShellSyntaxFor;
/**
 * Human-readable display names for every agent.
 * Keyed by AgentId so TypeScript enforces completeness when a new ID is added.
 *
 * @internal Use getAgentDisplayName() instead of importing directly.
 */
exports.AGENT_DISPLAY_NAMES = {
    terminal: 'Terminal',
    'claude-code': 'Claude Code',
    codex: 'Codex',
    'gemini-cli': 'Gemini CLI',
    antigravity: 'Antigravity CLI',
    'deepseek-harness': 'DeepSeek Harness',
    'qwen3-coder': 'Qwen3 Coder',
    opencode: 'OpenCode',
    'factory-droid': 'Factory Droid',
    hermes: 'Hermes',
    pi: 'Pi',
    'copilot-cli': 'Copilot-CLI',
    omp: 'Oh My Pi',
    grok: 'Grok CLI',
};
/**
 * Get the human-readable display name for an agent.
 * Returns the raw id string as fallback for unknown agents.
 */
function getAgentDisplayName(agentId) {
    if (Object.prototype.hasOwnProperty.call(exports.AGENT_DISPLAY_NAMES, agentId)) {
        return exports.AGENT_DISPLAY_NAMES[agentId];
    }
    return agentId;
}
/**
 * Agents that use "plan mode" rather than true read-only mode.
 * Claude Code uses --permission-mode plan, OpenCode uses --agent plan.
 * These agents can still read files but the CLI calls it "plan mode".
 * Other agents (Codex, Factory Droid) have true read-only enforcement.
 */
const PLAN_MODE_AGENTS = new Set(['claude-code', 'opencode']);
/**
 * Get the UI label for the read-only mode pill based on the agent.
 * Returns "Plan Mode" for agents that use plan mode (Claude Code, OpenCode),
 * "Read-Only" for agents with true read-only enforcement.
 */
function getReadOnlyModeLabel(agentId) {
    return PLAN_MODE_AGENTS.has(agentId) ? '规划模式' : '只读';
}
/**
 * Get the tooltip text for the read-only mode toggle based on the agent.
 */
function getReadOnlyModeTooltip(agentId) {
    return PLAN_MODE_AGENTS.has(agentId)
        ? '切换规划模式。智能体会制定计划，不会修改文件。'
        : "切换只读模式。智能体不会修改文件。";
}
/**
 * Get the UI label for a permission mode pill.
 * For readonly mode, delegates to getReadOnlyModeLabel() when an agentId is
 * given so agents that use plan-mode terminology (e.g. Claude Code's
 * "Plan-Mode") keep it instead of the generic "Read Only" label.
 */
function getPermissionModeLabel(mode, agentId) {
    switch (mode) {
        case 'full':
            return '完全访问';
        case 'standard':
            return '标准';
        case 'readonly':
            return agentId ? getReadOnlyModeLabel(agentId) : '只读';
    }
}
/**
 * Get the tooltip text for a permission mode button.
 * For readonly mode, delegates to getReadOnlyModeTooltip() when an agentId is
 * given so agents that use plan-mode terminology (e.g. Claude Code) keep their
 * plan-mode-specific tooltip.
 */
function getPermissionModeTooltip(mode, agentId) {
    switch (mode) {
        case 'full':
            return '完全访问：智能体可以直接读取和写入文件、执行命令，无需确认。此模式会跳过所有权限提示，也不会显示智能体通过 AskUserQuestion 发起的提问。';
        case 'standard':
            return '标准：使用智能体的默认权限。工具审批和智能体通过 AskUserQuestion 发起的提问会显示在应用内。未经预先批准的文件修改或命令可能被拒绝，且不会另行提示。';
        case 'readonly':
            return agentId
                ? getReadOnlyModeTooltip(agentId)
                : '只读：智能体仅能规划和探索，不能写入文件或执行命令。';
    }
}
/**
 * Resolve a tab's effective permission mode from its stored fields.
 *
 * A tab whose `permissionMode` was never explicitly set is treated as full
 * access (falling back to `readonly` only when the legacy `readOnlyMode` boolean
 * is set). This is the SINGLE source of truth for "what does an unset
 * permissionMode mean" - both the toolbar pill (display) and the spawn path
 * (which flags get passed) must call this so they can never drift apart. When
 * they did drift, an unset tab rendered "Full Access" yet spawned in standard
 * mode, so the agent's tool calls were silently denied.
 */
function resolveTabPermissionMode(tab) {
    return tab?.permissionMode ?? (tab?.readOnlyMode ? 'readonly' : 'full');
}
/**
 * Agents currently in beta/experimental status.
 * Used to render "(Beta)" badges throughout the UI.
 *
 * @internal Use isBetaAgent() instead of importing directly.
 */
exports.BETA_AGENTS = new Set([
    'opencode',
    'factory-droid',
    'hermes',
    'pi',
    'copilot-cli',
    'qwen3-coder',
    'omp',
    'grok',
    'antigravity',
    'deepseek-harness',
]);
/**
 * Check whether an agent is in beta status.
 */
function isBetaAgent(agentId) {
    return exports.BETA_AGENTS.has(agentId);
}
/**
 * Which providers a user may pick, in the order every picker renders them.
 *
 * This is the SINGLE source of truth behind all three provider pickers: the New
 * Agent modal's list, the New Agent Wizard's tile strip, and the Group Chat
 * moderator dropdown. They used to keep their own hand-written arrays, which is
 * how Grok and Qwen3 Coder shipped selectable in the New Agent modal yet absent
 * from the wizard and un-pickable as a moderator for months.
 *
 * `null` means the agent is never offered to the user: `terminal` is internal
 * plumbing, and `gemini-cli` is retained only for type and back-compat reasons
 * (superseded by Antigravity).
 *
 * The record is keyed by AgentId, so adding an id to AGENT_IDS does not compile
 * until a decision is made here. Key order is NOT picker order - PICKABLE_AGENT_IDS
 * sorts by display name, so a new entry can go anywhere in this record and still
 * land in the right place in every picker.
 */
exports.AGENT_PICKER_META = {
    'deepseek-harness': { description: '使用本机 DeepSeek Harness 处理编程任务', brandColor: '#4D6BFE' },
    antigravity: { description: "Google 的代理编码 CLI", brandColor: '#4285F4' },
    'claude-code': { description: "Anthropic的AI编程助手", brandColor: '#D97757' },
    codex: { description: "OpenAI的AI编程助手", brandColor: '#10A37F' },
    'copilot-cli': { description: "GitHub的AI编程助手", brandColor: '#24292F' },
    'factory-droid': { description: "工厂的人工智能编程助手", brandColor: '#3B82F6' },
    grok: { description: "xAI的人工智能编码助手", brandColor: '#B4B8C0' },
    hermes: { description: "Nous Research的AI编程助手", brandColor: '#2323FF' },
    omp: { description: "多模型编码智能体", brandColor: '#9B4DFF' },
    opencode: { description: "开源AI编程助手", brandColor: '#F97316' },
    pi: { description: "你自己的智能体工具", brandColor: '#E4E4E7' },
    'qwen3-coder': { description: "阿里巴巴的人工智能编程助手", brandColor: '#615CED' },
    terminal: null,
    'gemini-cli': null,
};
/**
 * Every agent a user may pick as a provider, in picker order: alphabetical by
 * display name, so the user scans one predictable list everywhere. Derived from
 * AGENT_PICKER_META so the two can never disagree.
 *
 * Sorting is done here rather than trusted to the record's key order, which is
 * easy to get wrong when a provider is added and impossible to notice in review.
 */
exports.PICKABLE_AGENT_IDS = Object.keys(exports.AGENT_PICKER_META)
    .filter((id) => exports.AGENT_PICKER_META[id] !== null)
    .sort((a, b) => getAgentDisplayName(a).localeCompare(getAgentDisplayName(b)));
/**
 * Which provider a picker should land on when it has to choose for the user.
 *
 * Display order is alphabetical, but "first in the list" is a bad default: it
 * would hand a fresh Group Chat to whichever beta provider happens to sort
 * first. This is the preference order instead - the first entry the user
 * actually has installed wins, and anything absent here falls back to the
 * alphabetical order.
 */
exports.AGENT_AUTOSELECT_ORDER = [
    'claude-code',
    'codex',
    'antigravity',
    'opencode',
    'factory-droid',
    'copilot-cli',
];
/**
 * Picker metadata for an agent, or null when it is never offered (unknown ids
 * included, so a stale persisted toolType can't crash a picker).
 */
function getAgentPickerMeta(agentId) {
    if (!Object.prototype.hasOwnProperty.call(exports.AGENT_PICKER_META, agentId))
        return null;
    return exports.AGENT_PICKER_META[agentId];
}
/**
 * Re-authentication command per agent. `null` means the agent has no login flow
 * of its own (the Terminal agent is a plain shell).
 *
 * Keyed by AgentId so adding a new agent forces a decision here.
 */
const AGENT_LOGIN_COMMANDS = {
    terminal: null,
    'claude-code': { binary: 'claude', args: '/login' },
    codex: { binary: 'codex', args: 'login', remoteArgs: 'login --device-auth' },
    'gemini-cli': { binary: 'gemini', args: '', followUp: '/auth' },
    'qwen3-coder': { binary: 'qwen', args: '', followUp: '/auth' },
    opencode: { binary: 'opencode', args: 'auth login' },
    'factory-droid': { binary: 'droid', args: '', followUp: '/login' },
    'copilot-cli': { binary: 'copilot', args: 'login' },
    // Antigravity has no login subcommand: headless runs reuse the credentials
    // cached by one interactive sign-in, so the bare TUI is the whole flow.
    antigravity: { binary: 'agy', args: '' },
    grok: { binary: 'grok', args: 'login' },
    'deepseek-harness': null, // Sign in through the installed Harness app.
    hermes: null,
    pi: null,
    omp: null,
};
/**
 * Get the re-authentication command for an agent, or null when the agent has
 * none (unknown ids included - we never guess a command to run in a shell).
 *
 * @param agentId - The agent to authenticate.
 * @param customPath - The agent's configured binary path, when the user set one.
 *   Substituted for the default binary name so a non-PATH install still works.
 * @param opts.remote - The login runs on an SSH remote. Swaps in `remoteArgs`
 *   when the provider has a flow that does not need a local browser callback.
 */
function getAgentLoginCommand(agentId, customPath, opts = {}) {
    if (!Object.prototype.hasOwnProperty.call(AGENT_LOGIN_COMMANDS, agentId))
        return null;
    const entry = AGENT_LOGIN_COMMANDS[agentId];
    if (!entry)
        return null;
    const binary = customPath?.trim() || entry.binary;
    const args = opts.remote && entry.remoteArgs !== undefined ? entry.remoteArgs : entry.args;
    return binary === entry.binary && args === entry.args ? entry : { ...entry, binary, args };
}
/**
 * Render an {@link AgentLoginCommand} as the single line typed into a shell.
 *
 * Quotes a binary path containing spaces - the common case on Windows, where
 * agents install under `C:\Program Files\...` - and, for PowerShell, prefixes
 * the call operator `&`. Without it PowerShell treats `"C:\...\claude.exe"` as
 * a string literal, prints it, and the user watches a login that never starts.
 *
 * @param syntax - Dialect of the target shell. Defaults to `posix`, which is
 *   correct for macOS, Linux, Git Bash, and WSL.
 */
function formatAgentLoginCommand(login, syntax = 'posix') {
    const needsQuoting = /[\s"']/.test(login.binary);
    const binary = needsQuoting ? `"${login.binary}"` : login.binary;
    // cmd.exe executes a quoted path directly, so only PowerShell needs help.
    const prefix = syntax === 'powershell' && needsQuoting ? '& ' : '';
    return login.args ? `${prefix}${binary} ${login.args}` : `${prefix}${binary}`;
}
/**
 * Make the shell exit with the status of the command line it was typed.
 *
 * A login typed into an interactive shell leaves the shell running when it
 * finishes, so nothing can tell a finished login from a pending one. Appending
 * this turns the end of the login into the end of the PTY, with the login's
 * own exit code, which is what lets a caller continue as soon as it succeeds.
 *
 * cmd.exe expands `%ERRORLEVEL%` when the line is parsed, before the command
 * runs, so it uses `&&` / `||` instead.
 *
 * PowerShell leaves `$LASTEXITCODE` unset (or stale) when a command is not found
 * or a cmdlet throws, so `exit $LASTEXITCODE` would exit 0 on failure. Checking
 * `$?` first preserves a native command's exit code while still exiting 1 when
 * the command itself could not run.
 *
 * fish rejects `$?` before running anything on the line, so it uses `$status`.
 */
function exitWithCommandStatus(line, syntax = 'posix') {
    switch (syntax) {
        case 'fish':
            return `${line}; exit $status`;
        case 'powershell':
            return `${line}; if ($?) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 }`;
        case 'cmd':
            return `${line} && exit 0 || exit 1`;
        default:
            return `${line}; exit $?`;
    }
}
/**
 * Map a Maestro shell id to the dialect its command line is written in.
 *
 * Shell ids come from `shellDetector`: on Windows `powershell`, `pwsh`, `cmd`,
 * `bash` (Git Bash), and `wsl`; elsewhere the usual Unix shells (`zsh`, `bash`,
 * `sh`, `fish`, `tcsh`). Fish gets its own dialect regardless of platform;
 * everything else off Windows is posix.
 */
function loginShellSyntaxFor(shellId, isWindows) {
    const shell = shellId.trim().toLowerCase();
    if (shell === 'fish')
        return 'fish';
    if (!isWindows)
        return 'posix';
    // Git Bash and WSL run a posix shell even though the host is Windows.
    if (shell === 'bash' || shell === 'sh' || shell === 'wsl')
        return 'posix';
    if (shell === 'cmd')
        return 'cmd';
    // Windows defaults to PowerShell, so an unset or unknown shell lands here.
    return 'powershell';
}
