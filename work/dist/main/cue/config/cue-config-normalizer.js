"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseCueConfigDocument = parseCueConfigDocument;
exports.materializeCueConfig = materializeCueConfig;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const yaml = __importStar(require("js-yaml"));
const cue_1 = require("../../../shared/cue");
const modelTiers_1 = require("../../../shared/modelTiers");
const { normalizeCodexServiceTier } = require("../../security/guardian/codex-service-tier");
function readPromptFile(projectRoot, promptFile) {
    // Defense-in-depth path containment: the YAML that specifies `prompt_file`
    // is project-owned, but a typo or hand-edit of `../../etc/passwd` should not
    // cause an arbitrary host file to be slurped and later substituted into an
    // agent prompt. Mirror the write-side guard in `cue-config-repository.ts`.
    const normalizedRoot = path.resolve(projectRoot);
    const absPath = path.isAbsolute(promptFile)
        ? path.resolve(promptFile)
        : path.resolve(normalizedRoot, promptFile);
    // Canonicalize both paths via realpath before the containment check. This
    // asks the OS for the true path and handles, in one shot: case-insensitive
    // filesystems (macOS APFS/HFS+, Windows NTFS), Unicode normalization
    // differences (NFC vs NFD), and symlinks that could otherwise escape the
    // root without tripping a lowercase `startsWith` guard. `path.relative`
    // returns '' when the paths are equal (treated as inside - reading the
    // root directory as a file will simply fail downstream), a `..`-prefixed
    // path for POSIX escapes, and an absolute path on Windows when `realPath`
    // lives on a different drive or UNC share (no common base) - so we reject
    // any absolute rel too.
    //
    // The project's own `.maestro` directory is a second trusted root. Two
    // agents can share one Cue config by symlinking `.maestro` to another
    // checkout; the YAML is read through that link, so its prompt files must be
    // too. Without this, every prompt_file resolved outside the root, the
    // subscriptions loaded with empty prompts, and the pipeline editor refused
    // to save ("agent X is missing a prompt").
    let canonicalPath;
    try {
        const realPath = fs.realpathSync.native(absPath);
        const trustedRoots = [normalizedRoot, path.join(normalizedRoot, '.maestro')];
        const contained = trustedRoots.some((root) => {
            let realRoot;
            try {
                realRoot = fs.realpathSync.native(root);
            }
            catch {
                return false;
            }
            const rel = path.relative(realRoot, realPath);
            return rel === '' || (!path.isAbsolute(rel) && rel.split(path.sep)[0] !== '..');
        });
        if (!contained)
            return undefined;
        canonicalPath = realPath;
    }
    catch {
        return undefined;
    }
    try {
        // Read the canonicalized path, not absPath. If `promptFile` was a symlink
        // that pointed inside the root at check time, reading `absPath` would
        // re-follow the symlink at read time - letting an attacker swap the
        // symlink's target between the check and the read. Reading `realPath`
        // pins us to the file we actually validated.
        return fs.readFileSync(canonicalPath, 'utf-8');
    }
    catch {
        return undefined;
    }
}
/**
 * Pad single-digit hours to `HH:MM`. The validator accepts `H:MM` for user
 * convenience, but the scheduled trigger source compares times as zero-padded
 * strings, so unpadded values would silently never match the wall clock.
 * Leaves anything that doesn't look like `H:MM` / `HH:MM` untouched (the
 * validator handles those).
 */
function padScheduleTime(time) {
    const match = time.match(/^(\d{1,2}):(\d{2})$/);
    if (!match)
        return time;
    return `${match[1].padStart(2, '0')}:${match[2]}`;
}
/**
 * Normalize `gh_labels` into a trimmed, de-duplicated string array. A bare
 * string is accepted as a one-element list so hand-written YAML can say
 * `gh_labels: needs-review` without the sequence syntax. Returns undefined for
 * anything that yields no usable labels, which the poller reads as "any label".
 */
function normalizeGhLabels(value) {
    const raw = typeof value === 'string'
        ? [value]
        : Array.isArray(value)
            ? value.filter((entry) => typeof entry === 'string')
            : [];
    const labels = Array.from(new Set(raw.map((entry) => entry.trim()).filter(Boolean)));
    return labels.length > 0 ? labels : undefined;
}
function normalizeFilter(filterValue) {
    if (!filterValue || typeof filterValue !== 'object' || Array.isArray(filterValue)) {
        return undefined;
    }
    const filterObj = {};
    for (const [key, value] of Object.entries(filterValue)) {
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            filterObj[key] = value;
            continue;
        }
        return undefined;
    }
    return filterObj;
}
/**
 * Read the `webhook` block off a raw YAML subscription.
 *
 * Every field is optional at this layer - the validator is what rejects a
 * `webhook.received` subscription with no secret. Returning a partially
 * populated object keeps the two concerns separate: the normalizer only
 * guarantees the shape, never the semantics.
 */
function normalizeWebhook(webhookValue) {
    if (!webhookValue || typeof webhookValue !== 'object' || Array.isArray(webhookValue)) {
        return undefined;
    }
    const raw = webhookValue;
    const readString = (key) => {
        const value = raw[key];
        return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
    };
    return {
        path: readString('path'),
        secret: readString('secret'),
        secret_env: readString('secret_env'),
        signature_header: readString('signature_header'),
    };
}
/**
 * Read a `command` field from a raw YAML subscription. Returns the parsed
 * CueCommand or undefined if the field is missing or shaped incorrectly (the
 * validator will flag invalid shapes; we just don't surface garbage).
 */
function normalizeCommand(rawCommand) {
    if (!rawCommand || typeof rawCommand !== 'object' || Array.isArray(rawCommand)) {
        return undefined;
    }
    const cmd = rawCommand;
    if (cmd.mode === 'shell' && typeof cmd.shell === 'string' && cmd.shell.trim().length > 0) {
        // Reject empty/whitespace-only shell strings here to match the
        // validator. Without this, a normalized `{ mode: 'shell', shell: '' }`
        // could reach the executor and fail with a generic "no shell command"
        // error after validation has already passed.
        return { mode: 'shell', shell: cmd.shell };
    }
    if (cmd.mode === 'cli' && cmd.cli && typeof cmd.cli === 'object' && !Array.isArray(cmd.cli)) {
        const cli = cmd.cli;
        if (cli.command === 'send' && typeof cli.target === 'string') {
            return {
                mode: 'cli',
                cli: {
                    command: 'send',
                    target: cli.target,
                    message: typeof cli.message === 'string' ? cli.message : undefined,
                    ...(typeof cli.tab === 'string' && cli.tab.trim().length > 0 ? { tab: cli.tab } : {}),
                },
            };
        }
    }
    return undefined;
}
function normalizeNotify(rawNotify) {
    if (!rawNotify || typeof rawNotify !== 'object' || Array.isArray(rawNotify)) {
        return undefined;
    }
    const raw = rawNotify;
    const result = {};
    if (typeof raw.message === 'string') {
        result.message = raw.message;
    }
    if (typeof raw.sticky === 'boolean') {
        result.sticky = raw.sticky;
    }
    return result;
}
function normalizeSubscription(sub, projectRoot) {
    const promptSpec = {
        inline: typeof sub.prompt === 'string' ? sub.prompt : undefined,
        file: typeof sub.prompt_file === 'string' ? sub.prompt_file : undefined,
    };
    const outputPromptSpec = typeof sub.output_prompt === 'string' || typeof sub.output_prompt_file === 'string'
        ? {
            inline: typeof sub.output_prompt === 'string' ? sub.output_prompt : undefined,
            file: typeof sub.output_prompt_file === 'string' ? sub.output_prompt_file : undefined,
        }
        : undefined;
    const action = sub.action === 'command' || sub.action === 'prompt' || sub.action === 'notify'
        ? sub.action
        : undefined;
    const command = normalizeCommand(sub.command);
    const notify = normalizeNotify(sub.notify);
    const resolvedPrompt = promptSpec.inline ??
        (promptSpec.file ? (readPromptFile(projectRoot, promptSpec.file) ?? '') : '');
    // For command actions, the dispatcher uses `prompt` only as a sentinel that
    // the subscription has work to do. Back-fill from the command spec so the
    // subscription isn't silently dropped by the "no prompt → skip" gate.
    const commandSentinel = command
        ? command.mode === 'shell'
            ? command.shell
            : command.cli.target
        : '';
    const prompt = action === 'command' && !resolvedPrompt ? commandSentinel : resolvedPrompt;
    const outputPrompt = outputPromptSpec?.inline ??
        (outputPromptSpec?.file ? readPromptFile(projectRoot, outputPromptSpec.file) : undefined);
    // Resolve per-agent fan-out prompts. `fan_out_prompt_files` takes
    // precedence over inline `fan_out_prompts` - each slot is expanded from
    // its `.md` file so the runtime dispatch path keeps reading one
    // authoritative field (`fan_out_prompts[i]`). Falls back to the inline
    // array for legacy YAML written before Commit 7. When neither field is
    // present (e.g. a shared-prompt fan-out), `fan_out_prompts` stays
    // undefined and dispatch uses the shared `prompt`.
    const fanOutPromptFiles = Array.isArray(sub.fan_out_prompt_files) &&
        sub.fan_out_prompt_files.every((value) => typeof value === 'string')
        ? sub.fan_out_prompt_files
        : undefined;
    const inlineFanOutPrompts = Array.isArray(sub.fan_out_prompts) &&
        sub.fan_out_prompts.every((value) => typeof value === 'string')
        ? sub.fan_out_prompts
        : undefined;
    const resolvedFanOutPrompts = fanOutPromptFiles
        ? fanOutPromptFiles.map((filePath, i) => {
            const fromFile = readPromptFile(projectRoot, filePath);
            if (typeof fromFile === 'string')
                return fromFile;
            // File missing/unreadable - fall back to the inline array at
            // the same index (if a caller dual-wrote both) or an empty
            // string. Dispatch still has `prompt` as a final fallback.
            return inlineFanOutPrompts?.[i] ?? '';
        })
        : inlineFanOutPrompts;
    return {
        name: String(sub.name ?? ''),
        event: String(sub.event ?? ''),
        enabled: sub.enabled !== false,
        promptSpec,
        outputPromptSpec,
        prompt,
        output_prompt: outputPrompt,
        action,
        command,
        interval_minutes: typeof sub.interval_minutes === 'number' ? sub.interval_minutes : undefined,
        schedule_times: Array.isArray(sub.schedule_times) &&
            sub.schedule_times.every((value) => typeof value === 'string')
            ? sub.schedule_times.map(padScheduleTime)
            : undefined,
        schedule_days: Array.isArray(sub.schedule_days) &&
            sub.schedule_days.every((value) => typeof value === 'string' && cue_1.CUE_SCHEDULE_DAYS.includes(value))
            ? sub.schedule_days
            : undefined,
        watch: typeof sub.watch === 'string' ? sub.watch : undefined,
        source_session: typeof sub.source_session === 'string' || Array.isArray(sub.source_session)
            ? sub.source_session
            : undefined,
        source_session_ids: typeof sub.source_session_ids === 'string' ||
            (Array.isArray(sub.source_session_ids) &&
                sub.source_session_ids.every((value) => typeof value === 'string'))
            ? sub.source_session_ids
            : undefined,
        source_sub: typeof sub.source_sub === 'string' ||
            (Array.isArray(sub.source_sub) &&
                sub.source_sub.every((value) => typeof value === 'string'))
            ? sub.source_sub
            : undefined,
        fan_out: Array.isArray(sub.fan_out) && sub.fan_out.every((value) => typeof value === 'string')
            ? sub.fan_out
            : undefined,
        fan_out_ids: Array.isArray(sub.fan_out_ids) &&
            sub.fan_out_ids.every((value) => typeof value === 'string')
            ? sub.fan_out_ids
            : undefined,
        fan_out_prompts: resolvedFanOutPrompts,
        fan_out_prompt_files: fanOutPromptFiles,
        filter: normalizeFilter(sub.filter),
        repo: typeof sub.repo === 'string' ? sub.repo : undefined,
        poll_minutes: typeof sub.poll_minutes === 'number' ? sub.poll_minutes : undefined,
        gh_state: typeof sub.gh_state === 'string' && cue_1.CUE_GITHUB_STATES.includes(sub.gh_state)
            ? sub.gh_state
            : undefined,
        webhook: normalizeWebhook(sub.webhook),
        gh_label_target: typeof sub.gh_label_target === 'string' &&
            cue_1.CUE_GITHUB_LABEL_TARGETS.includes(sub.gh_label_target)
            ? sub.gh_label_target
            : undefined,
        gh_labels: normalizeGhLabels(sub.gh_labels),
        // The GitHub trigger source reads both off the normalized subscription.
        // Leaving them out here silently turned every YAML re-trigger sub into
        // fire-once-per-item, so follow-up comments never reached the agent.
        retrigger_on_comments: typeof sub.retrigger_on_comments === 'boolean' ? sub.retrigger_on_comments : undefined,
        max_notifications: typeof sub.max_notifications === 'number' &&
            Number.isInteger(sub.max_notifications) &&
            sub.max_notifications >= 0
            ? sub.max_notifications
            : undefined,
        agent_id: typeof sub.agent_id === 'string' && sub.agent_id.trim().length > 0
            ? sub.agent_id.trim()
            : undefined,
        label: typeof sub.label === 'string' ? sub.label : undefined,
        fire_at: typeof sub.fire_at === 'string' ? sub.fire_at : undefined,
        grace_minutes: typeof sub.grace_minutes === 'number' &&
            Number.isFinite(sub.grace_minutes) &&
            Number.isInteger(sub.grace_minutes) &&
            sub.grace_minutes >= 0
            ? sub.grace_minutes
            : undefined,
        self_destruct_on_failure: typeof sub.self_destruct_on_failure === 'boolean' ? sub.self_destruct_on_failure : undefined,
        notify,
        // Defensive bounds: `loadCueConfig` skips validation, and a `0` here
        // expires every fan-in instantly. Non-positive / non-integer values
        // fall back to undefined → tracker uses settings.timeout_minutes default.
        fan_in_timeout_minutes: typeof sub.fan_in_timeout_minutes === 'number' &&
            Number.isFinite(sub.fan_in_timeout_minutes) &&
            Number.isInteger(sub.fan_in_timeout_minutes) &&
            sub.fan_in_timeout_minutes >= 1
            ? sub.fan_in_timeout_minutes
            : undefined,
        fan_in_timeout_on_fail: sub.fan_in_timeout_on_fail === 'break' || sub.fan_in_timeout_on_fail === 'continue'
            ? sub.fan_in_timeout_on_fail
            : undefined,
        include_output_from: Array.isArray(sub.include_output_from) &&
            sub.include_output_from.every((value) => typeof value === 'string')
            ? sub.include_output_from
            : undefined,
        forward_output_from: Array.isArray(sub.forward_output_from) &&
            sub.forward_output_from.every((value) => typeof value === 'string')
            ? sub.forward_output_from
            : undefined,
        // The run's model choice. Dropping these here would silently run every
        // subscription on the agent's default model while the YAML says otherwise.
        tier: (0, modelTiers_1.asTierLevel)(sub.tier),
        model: typeof sub.model === 'string' && sub.model.trim() ? sub.model.trim() : undefined,
        effort: (0, modelTiers_1.asTierLevel)(sub.effort),
        serviceTier: normalizeCodexServiceTier(sub.serviceTier),
        cli_output: typeof sub.cli_output === 'object' &&
            sub.cli_output !== null &&
            typeof sub.cli_output.target === 'string' &&
            sub.cli_output.target.trim() !== ''
            ? { target: String(sub.cli_output.target).trim() }
            : undefined,
        // Passthrough the per-pipeline color so the renderer can round-trip
        // it through `cue:getGraphData`. Only hex strings of the form
        // `#RRGGBB` are accepted; malformed values are dropped here rather
        // than rendering a bad color on load.
        pipeline_color: typeof sub.pipeline_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(sub.pipeline_color)
            ? sub.pipeline_color
            : undefined,
        // Passthrough the per-pipeline name so the renderer groups
        // subscriptions by the explicit field rather than the brittle
        // suffix convention.
        pipeline_name: typeof sub.pipeline_name === 'string' && sub.pipeline_name.length > 0
            ? sub.pipeline_name
            : undefined,
        // Passthrough the visual-node identifiers so the renderer can
        // distinguish "two visual nodes pointing at the same agent" from
        // "one shared node with multiple inputs" on round-trip. Without
        // this passthrough the normalizer silently strips them and the
        // loader falls back to dedup-by-sessionName, re-merging visually
        // distinct nodes into one - the exact bug `target_node_key` was
        // added to fix.
        target_node_key: typeof sub.target_node_key === 'string' && sub.target_node_key.length > 0
            ? sub.target_node_key
            : undefined,
        fan_out_node_keys: Array.isArray(sub.fan_out_node_keys) &&
            sub.fan_out_node_keys.every((value) => typeof value === 'string')
            ? sub.fan_out_node_keys
            : undefined,
    };
}
function normalizeSettings(rawSettings) {
    return {
        // Reject non-positive / non-finite / non-integer values defensively. The
        // validator rejects them too, but `loadCueConfig` (the legacy entry point)
        // skips validation, and a `0` here cascades into a `0 ms` run timeout
        // that aborts every dispatch immediately.
        timeout_minutes: typeof rawSettings?.timeout_minutes === 'number' &&
            Number.isFinite(rawSettings.timeout_minutes) &&
            Number.isInteger(rawSettings.timeout_minutes) &&
            rawSettings.timeout_minutes >= 1
            ? rawSettings.timeout_minutes
            : cue_1.DEFAULT_CUE_SETTINGS.timeout_minutes,
        timeout_on_fail: rawSettings?.timeout_on_fail === 'break' || rawSettings?.timeout_on_fail === 'continue'
            ? rawSettings.timeout_on_fail
            : cue_1.DEFAULT_CUE_SETTINGS.timeout_on_fail,
        max_concurrent: typeof rawSettings?.max_concurrent === 'number'
            ? rawSettings.max_concurrent
            : cue_1.DEFAULT_CUE_SETTINGS.max_concurrent,
        queue_size: typeof rawSettings?.queue_size === 'number'
            ? rawSettings.queue_size
            : cue_1.DEFAULT_CUE_SETTINGS.queue_size,
        // Pin which agent owns this cue.yaml when multiple agents share the
        // same projectRoot. Without this passthrough, the validator and
        // contract both accept `owner_agent_id` but `computeOwnershipWarning`
        // always sees `undefined` and silently falls through to the "first
        // agent wins" branch - the exact symptom reported in #912.
        owner_agent_id: typeof rawSettings?.owner_agent_id === 'string' && rawSettings.owner_agent_id.trim() !== ''
            ? rawSettings.owner_agent_id.trim()
            : undefined,
        susfactor_enabled: typeof rawSettings?.susfactor_enabled === 'boolean'
            ? rawSettings.susfactor_enabled
            : cue_1.DEFAULT_CUE_SETTINGS.susfactor_enabled,
        // Clamp defensively: `loadCueConfig` skips validation, and a threshold of
        // 0 would block every item while 2 would block none. Out-of-range falls
        // back to the default rather than to a silently useless check.
        susfactor_threshold: typeof rawSettings?.susfactor_threshold === 'number' &&
            Number.isFinite(rawSettings.susfactor_threshold) &&
            rawSettings.susfactor_threshold > 0 &&
            rawSettings.susfactor_threshold <= 1
            ? rawSettings.susfactor_threshold
            : cue_1.DEFAULT_CUE_SETTINGS.susfactor_threshold,
    };
}
function parseCueConfigDocument(raw, projectRoot) {
    const parsed = yaml.load(raw);
    if (!parsed || typeof parsed !== 'object') {
        return null;
    }
    const subscriptions = [];
    const rawSubscriptions = parsed.subscriptions;
    if (Array.isArray(rawSubscriptions)) {
        for (const sub of rawSubscriptions) {
            if (sub && typeof sub === 'object') {
                subscriptions.push(normalizeSubscription(sub, projectRoot));
            }
        }
    }
    return {
        subscriptions,
        settings: normalizeSettings(parsed.settings),
        no_ancestor_fallback: typeof parsed.no_ancestor_fallback === 'boolean' ? parsed.no_ancestor_fallback : undefined,
    };
}
function materializeCueConfig(document) {
    const warnings = [];
    const subscriptions = document.subscriptions.map((sub) => {
        // Surface unresolved prompt_file references as warnings - the file existed
        // in the YAML but readPromptFile() returned undefined / empty.
        if (sub.promptSpec.file && !sub.promptSpec.inline && !sub.prompt) {
            warnings.push(`"${sub.name}" has prompt_file "${sub.promptSpec.file}" but the file was not found or resolved to empty/unreadable content - subscription will fail on trigger`);
        }
        if (sub.outputPromptSpec?.file && !sub.outputPromptSpec.inline && sub.output_prompt == null) {
            warnings.push(`"${sub.name}" has output_prompt_file "${sub.outputPromptSpec.file}" but the file was not found or resolved to empty/unreadable content`);
        }
        const { promptSpec: _promptSpec, outputPromptSpec: _outputPromptSpec, ...subscription } = sub;
        return subscription;
    });
    return {
        config: {
            subscriptions,
            settings: document.settings,
            ...(document.no_ancestor_fallback !== undefined
                ? { no_ancestor_fallback: document.no_ancestor_fallback }
                : {}),
        },
        warnings,
    };
}
