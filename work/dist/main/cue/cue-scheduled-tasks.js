"use strict";
/**
 * Filesystem layer for Scheduled Tasks (the clock-driven Cue subscriptions).
 *
 * Every surface that lists, creates, edits, or cancels a scheduled task goes
 * through this module: the `maestro-cli cue schedule` command, the Cue modal's
 * Scheduled Tasks tab (via `cue:*ScheduledTask*` IPC), and anything added
 * later. Writes go straight to `<projectRoot>/.maestro/cue.yaml`, so the CLI
 * keeps working with the desktop app closed; the engine's YAML watcher picks
 * up the change on its own and callers must NOT force a reload.
 *
 * The shapes exchanged with callers live in `shared/cue/scheduled-tasks.ts` so
 * the renderer can type against them without importing anything from `main`.
 */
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
exports.formatOnceTaskName = formatOnceTaskName;
exports.formatRecurringTaskName = formatRecurringTaskName;
exports.appendSubscriptionsToYaml = appendSubscriptionsToYaml;
exports.collectScheduledTasks = collectScheduledTasks;
exports.buildScheduledTaskSubscriptions = buildScheduledTaskSubscriptions;
exports.createScheduledTask = createScheduledTask;
exports.cancelScheduledTask = cancelScheduledTask;
exports.updateScheduledTask = updateScheduledTask;
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const yaml = __importStar(require("js-yaml"));
const uuid_1 = require("../../shared/uuid");
const maestro_paths_1 = require("../../shared/maestro-paths");
const scheduled_tasks_1 = require("../../shared/cue/scheduled-tasks");
const turn_settings_1 = require("../../shared/cue/turn-settings");
const cue_subscription_edit_1 = require("./cue-subscription-edit");
const cue_yaml_loader_1 = require("./cue-yaml-loader");
const cue_yaml_write_1 = require("./cue-yaml-write");
const cue_self_destruct_1 = require("./cue-self-destruct");
const cue_schedule_utils_1 = require("./triggers/cue-schedule-utils");
const SHORT_UUID_LENGTH = 8;
function shortUuid() {
    return (0, uuid_1.generateUUID)().replace(/-/g, '').slice(0, SHORT_UUID_LENGTH);
}
function agentDisplayName(agent) {
    return agent.name || agent.fallbackName || agent.id.slice(0, SHORT_UUID_LENGTH);
}
/** Auto-generated subscription name for a one-shot: `task-YYYY-MM-DD-HHmm-<id>`. */
function formatOnceTaskName(fireAt) {
    const yyyy = String(fireAt.getFullYear());
    const mm = String(fireAt.getMonth() + 1).padStart(2, '0');
    const dd = String(fireAt.getDate()).padStart(2, '0');
    const hh = String(fireAt.getHours()).padStart(2, '0');
    const mi = String(fireAt.getMinutes()).padStart(2, '0');
    return `task-${yyyy}-${mm}-${dd}-${hh}${mi}-${shortUuid()}`;
}
/** Auto-generated name for a recurring task: `task-daily-0900-<id>` / `task-every-30m-<id>`. */
function formatRecurringTaskName(input) {
    if (input.kind === 'daily') {
        const first = (input.scheduleTimes ?? [])[0] ?? '0000';
        return `task-daily-${first.replace(':', '')}-${shortUuid()}`;
    }
    return `task-every-${input.intervalMinutes ?? 0}m-${shortUuid()}`;
}
/** Path of the cue.yaml that already exists for a project, canonical first. */
function existingCueConfigPath(projectRoot) {
    const canonical = path.join(projectRoot, maestro_paths_1.CUE_CONFIG_PATH);
    if (fs.existsSync(canonical))
        return canonical;
    const legacy = path.join(projectRoot, maestro_paths_1.LEGACY_CUE_CONFIG_PATH);
    if (fs.existsSync(legacy))
        return legacy;
    return null;
}
/**
 * Append `newSubs` to `<projectRoot>/.maestro/cue.yaml`, creating the file and
 * `.maestro/` directory when either is missing. A legacy `maestro-cue.yaml` is
 * migrated to the canonical path on the same write, mirroring what the engine's
 * own writers do.
 *
 * Names that already exist in the file are rejected: `removeSubscriptionFromYaml`
 * (used by cancel and by self-destruct) keys solely on name, so two subs sharing
 * one would both be deleted by a single later cancel.
 */
function appendSubscriptionsToYaml(projectRoot, newSubs) {
    const canonicalPath = path.join(projectRoot, maestro_paths_1.CUE_CONFIG_PATH);
    const existing = existingCueConfigPath(projectRoot);
    let parsed = { subscriptions: [] };
    let header = '';
    if (existing) {
        const raw = fs.readFileSync(existing, 'utf-8');
        header = (0, cue_yaml_write_1.extractLeadingCommentBlock)(raw);
        const loaded = yaml.load(raw);
        if (loaded && typeof loaded === 'object' && !Array.isArray(loaded)) {
            parsed = loaded;
        }
    }
    const existingSubs = Array.isArray(parsed.subscriptions)
        ? parsed.subscriptions
        : [];
    const existingNames = new Set(existingSubs.flatMap((entry) => entry && typeof entry === 'object' && typeof entry.name === 'string'
        ? [entry.name]
        : []));
    for (const newSub of newSubs) {
        if (typeof newSub.name === 'string' && existingNames.has(newSub.name)) {
            throw new Error(`subscription "${newSub.name}" already exists in ${canonicalPath}`);
        }
    }
    parsed.subscriptions = [...existingSubs, ...newSubs];
    const dumped = yaml.dump(parsed, { lineWidth: -1, noRefs: true, sortKeys: false });
    const output = header + dumped;
    const maestroDir = path.join(projectRoot, maestro_paths_1.MAESTRO_DIR);
    if (!fs.existsSync(maestroDir)) {
        fs.mkdirSync(maestroDir, { recursive: true });
    }
    (0, cue_yaml_write_1.writeCueYamlAtomicSync)(canonicalPath, output);
    // Migrate off the legacy path on the same write so two competing config
    // files can't linger. The canonical file already wins on read, so a failed
    // cleanup is non-fatal - surface it rather than swallowing it.
    if (existing && existing !== canonicalPath) {
        try {
            fs.unlinkSync(existing);
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            throw new Error(`wrote ${canonicalPath} but failed to remove legacy ${existing}: ${message}`);
        }
    }
    return { filePath: canonicalPath, created: !existing };
}
/**
 * Project the next fire time for a task, in epoch ms. `null` when it cannot be
 * known: an `interval` task's phase lives in engine run state, not in YAML.
 */
function projectNextFire(sub) {
    if (sub.event === 'time.once') {
        if (!sub.fire_at)
            return null;
        const ms = Date.parse(sub.fire_at);
        return Number.isFinite(ms) ? ms : null;
    }
    if (sub.event === 'time.scheduled') {
        return (0, cue_schedule_utils_1.calculateNextScheduledTime)(sub.schedule_times ?? [], sub.schedule_days);
    }
    return null;
}
/**
 * The tab-delivery half of a task scheduled into an existing tab: an
 * `action: command` cli dispatch that names a `tab`. Such a task keeps its
 * prompt in `command.cli.message` (one copy, so an edit cannot leave two
 * disagreeing), which is why readers and the updater go through this.
 */
function tabDispatchOf(sub) {
    if (sub.action !== 'command' || sub.command?.mode !== 'cli')
        return null;
    const { tab, message } = sub.command.cli;
    return tab ? { tab, message: message ?? '' } : null;
}
/** Convert one validated subscription into a `ScheduledTask` row. */
function toScheduledTask(sub, agent) {
    const event = sub.event;
    const action = sub.action ?? 'prompt';
    const tabDispatch = tabDispatchOf(sub);
    return {
        name: sub.name,
        kind: (0, scheduled_tasks_1.kindForEvent)(event),
        event,
        enabled: sub.enabled !== false,
        agentId: agent.id,
        agentName: agentDisplayName(agent),
        projectRoot: agent.projectRoot,
        action,
        label: sub.label ?? '',
        // A command sub's `prompt` is a normalizer sentinel (the cli target), not
        // what the task says; the dispatched message is.
        prompt: tabDispatch ? tabDispatch.message : (sub.prompt ?? ''),
        ...(tabDispatch ? { tabId: tabDispatch.tab } : {}),
        pipelineName: sub.pipeline_name ?? scheduled_tasks_1.DEFAULT_SCHEDULED_TASK_PIPELINE,
        fireAt: sub.fire_at,
        scheduleTimes: sub.schedule_times,
        scheduleDays: sub.schedule_days,
        intervalMinutes: sub.interval_minutes,
        graceMinutes: sub.grace_minutes,
        notifyMessage: sub.notify?.message,
        notifySticky: sub.notify?.sticky,
        ...(0, turn_settings_1.cueTurnSettingsOf)(sub),
        nextFireAtMs: projectNextFire(sub),
    };
}
/**
 * Collect every scheduled task across the given agents, sorted by next fire
 * (soonest first; tasks with no projection sink to the bottom, then by name).
 *
 * Agents with no cue.yaml are skipped silently - that is the normal "nothing
 * scheduled" state. Parse and schema errors become `warnings` so one bad file
 * can't hide every other agent's tasks.
 */
function collectScheduledTasks(agents) {
    const tasks = [];
    const warnings = [];
    for (const agent of agents) {
        const result = (0, cue_yaml_loader_1.loadCueConfigDetailed)(agent.projectRoot);
        if (!result.ok) {
            if (result.reason === 'missing')
                continue;
            const detail = result.reason === 'parse-error' ? result.message : result.errors.join('; ');
            warnings.push(`failed to load cue.yaml for agent ${agentDisplayName(agent)} (${agent.id.slice(0, SHORT_UUID_LENGTH)}): ${detail}`);
            continue;
        }
        for (const sub of result.config.subscriptions) {
            if (!(0, scheduled_tasks_1.isScheduledTaskEvent)(sub.event))
                continue;
            tasks.push(toScheduledTask(sub, agent));
        }
    }
    tasks.sort((a, b) => {
        const aNext = a.nextFireAtMs;
        const bNext = b.nextFireAtMs;
        if (aNext !== null && bNext !== null)
            return aNext - bNext || a.name.localeCompare(b.name);
        if (aNext !== null)
            return -1;
        if (bNext !== null)
            return 1;
        return a.name.localeCompare(b.name);
    });
    return { tasks, warnings };
}
/** Validate `input` and build the subscription object(s) it describes.
 *  A task with both a prompt and a notify becomes two subscriptions that share
 *  a fire time, named `<base>-prompt` and `<base>-notify`. */
function buildScheduledTaskSubscriptions(agent, input) {
    const promptText = input.prompt ?? '';
    const hasPrompt = promptText.length > 0;
    const hasNotify = input.notify !== undefined && input.notify.message.length > 0;
    if (!hasPrompt && !hasNotify) {
        throw new Error('a scheduled task needs a prompt, a notification, or both');
    }
    const turnSettings = (0, turn_settings_1.cueTurnSettingsOf)(input);
    if (turnSettings?.tier && turnSettings.model) {
        throw new Error('set a model tier or an exact model, not both');
    }
    if (turnSettings && !hasPrompt) {
        throw new Error('a model tier, model, or effort needs a prompt to run');
    }
    const tabId = input.tabId?.trim() || undefined;
    if (tabId && !hasPrompt) {
        throw new Error('a target tab needs a prompt to deliver');
    }
    if (tabId && turnSettings) {
        throw new Error("a prompt delivered into an existing tab runs on that tab's model; drop the tier, model, or effort");
    }
    const timing = {};
    let baseName;
    if (input.kind === 'once') {
        if (!input.fireAt)
            throw new Error('a one-shot task needs a fire time');
        const fireMs = Date.parse(input.fireAt);
        if (!Number.isFinite(fireMs))
            throw new Error(`unparseable fire time "${input.fireAt}"`);
        // Re-emit as `…Z` so the validator's timezone requirement always holds,
        // no matter how the caller spelled the offset.
        timing.fire_at = new Date(fireMs).toISOString();
        if (input.graceMinutes !== undefined) {
            assertMinutes(input.graceMinutes, 'grace minutes', 0);
            timing.grace_minutes = input.graceMinutes;
        }
        if (input.keepOnFailure === true)
            timing.self_destruct_on_failure = false;
        baseName = input.name?.length ? input.name : formatOnceTaskName(new Date(fireMs));
    }
    else if (input.kind === 'daily') {
        const times = normalizeTimes(input.scheduleTimes);
        timing.schedule_times = times;
        if (input.scheduleDays?.length)
            timing.schedule_days = input.scheduleDays;
        baseName = input.name?.length
            ? input.name
            : formatRecurringTaskName({ ...input, scheduleTimes: times });
    }
    else {
        if (input.intervalMinutes === undefined) {
            throw new Error('a repeating task needs an interval in minutes');
        }
        assertMinutes(input.intervalMinutes, 'interval minutes', 1);
        timing.interval_minutes = input.intervalMinutes;
        baseName = input.name?.length ? input.name : formatRecurringTaskName(input);
    }
    const event = (0, scheduled_tasks_1.eventForKind)(input.kind);
    const pipelineName = input.pipelineName?.length
        ? input.pipelineName
        : scheduled_tasks_1.DEFAULT_SCHEDULED_TASK_PIPELINE;
    const labelSource = input.label ??
        (hasPrompt ? promptText : undefined) ??
        input.notify?.message ??
        `Task ${baseName}`;
    const label = (0, scheduled_tasks_1.truncateTaskLabel)(labelSource);
    const dual = hasPrompt && hasNotify;
    const subs = [];
    if (hasPrompt && tabId) {
        // Into an existing conversation: the same `dispatch --tab --queue` an agent
        // would run by hand, done by Cue itself so no agent turn is spent as a relay.
        subs.push({
            name: dual ? `${baseName}-prompt` : baseName,
            event,
            enabled: true,
            action: 'command',
            command: {
                mode: 'cli',
                cli: { command: 'send', target: agent.id, tab: tabId, message: promptText },
            },
            ...timing,
            agent_id: agent.id,
            pipeline_name: pipelineName,
            label,
        });
    }
    else if (hasPrompt) {
        subs.push({
            name: dual ? `${baseName}-prompt` : baseName,
            event,
            enabled: true,
            action: 'prompt',
            prompt: promptText,
            ...turnSettings,
            ...timing,
            agent_id: agent.id,
            pipeline_name: pipelineName,
            label,
        });
    }
    if (hasNotify) {
        const notifyConfig = { message: input.notify.message };
        if (input.notify.sticky === true)
            notifyConfig.sticky = true;
        subs.push({
            name: dual ? `${baseName}-notify` : baseName,
            event,
            enabled: true,
            action: 'notify',
            ...timing,
            agent_id: agent.id,
            pipeline_name: pipelineName,
            label,
            notify: notifyConfig,
        });
    }
    return subs;
}
/** Create a task on `agent`. Returns the subscription names that were written. */
function createScheduledTask(agent, input) {
    const subs = buildScheduledTaskSubscriptions(agent, input);
    const { filePath } = appendSubscriptionsToYaml(agent.projectRoot, subs);
    return { names: subs.map((sub) => sub.name), filePath };
}
/** Remove a task by name. Thin pass-through so callers import one module. */
async function cancelScheduledTask(projectRoot, name) {
    return (0, cue_self_destruct_1.removeSubscriptionFromYaml)(projectRoot, name);
}
/**
 * Patch an existing scheduled task in place.
 *
 * Rewrites only the named subscription's changed keys and leaves the rest of
 * the file (including its leading comment header and every other sub) byte-for
 * -byte alone apart from a YAML round-trip. Rejects a patch that carries timing
 * fields belonging to a different recurrence than the task actually uses -
 * changing WHEN a task fires is in scope, changing HOW it repeats is not, since
 * that would leave stale keys the validator rejects.
 */
async function updateScheduledTask(projectRoot, name, patch) {
    return (0, cue_subscription_edit_1.patchSubscriptionInYaml)(projectRoot, name, (target) => {
        const event = typeof target.event === 'string' ? target.event : '';
        if (!(0, scheduled_tasks_1.isScheduledTaskEvent)(event)) {
            return `"${name}" is not a scheduled task (event: ${event})`;
        }
        const kind = (0, scheduled_tasks_1.kindForEvent)(event);
        if (patch.fireAt !== undefined) {
            if (kind !== 'once')
                return 'only a one-shot task has a fire time';
            const ms = Date.parse(patch.fireAt);
            if (!Number.isFinite(ms))
                return `unparseable fire time`;
            target.fire_at = new Date(ms).toISOString();
        }
        if (patch.scheduleTimes !== undefined) {
            if (kind !== 'daily')
                return 'only a daily task has schedule times';
            try {
                target.schedule_times = normalizeTimes(patch.scheduleTimes);
            }
            catch (err) {
                return errText(err);
            }
        }
        if (patch.scheduleDays !== undefined) {
            if (kind !== 'daily')
                return 'only a daily task has schedule days';
            if (patch.scheduleDays.length > 0)
                target.schedule_days = patch.scheduleDays;
            else
                delete target.schedule_days;
        }
        if (patch.intervalMinutes !== undefined) {
            if (kind !== 'interval')
                return 'only a repeating task has an interval';
            try {
                assertMinutes(patch.intervalMinutes, 'interval minutes', 1);
            }
            catch (err) {
                return errText(err);
            }
            target.interval_minutes = patch.intervalMinutes;
        }
        if (patch.prompt !== undefined) {
            const tabDispatch = tabDispatchOf(target);
            if (tabDispatch) {
                // The raw YAML object: `tabDispatchOf` just proved this shape.
                target.command.cli.message = patch.prompt;
            }
            else {
                target.prompt = patch.prompt;
            }
        }
        if (patch.label !== undefined)
            target.label = (0, scheduled_tasks_1.truncateTaskLabel)(patch.label);
        if (patch.enabled !== undefined)
            target.enabled = patch.enabled;
        if (patch.notify !== undefined) {
            const notifyConfig = { message: patch.notify.message };
            if (patch.notify.sticky === true)
                notifyConfig.sticky = true;
            target.notify = notifyConfig;
        }
        if (patch.turnSettings !== undefined) {
            const refusal = (0, turn_settings_1.applyCueTurnSettingsPatch)(target, patch.turnSettings);
            if (refusal !== null)
                return refusal;
        }
        return null;
    });
}
function normalizeTimes(times) {
    if (!times || times.length === 0)
        throw new Error('a daily task needs at least one time');
    return times.map((time) => {
        const normalized = (0, scheduled_tasks_1.normalizeScheduleTime)(time);
        if (!normalized)
            throw new Error(`invalid time "${time}" (expected HH:MM)`);
        return normalized;
    });
}
function assertMinutes(value, label, min) {
    if (!Number.isInteger(value) || value < min || value > scheduled_tasks_1.MAX_SCHEDULE_MINUTES) {
        throw new Error(`${label} must be an integer in [${min}, ${scheduled_tasks_1.MAX_SCHEDULE_MINUTES}], got ${value}`);
    }
}
function errText(err) {
    return err instanceof Error ? err.message : String(err);
}
