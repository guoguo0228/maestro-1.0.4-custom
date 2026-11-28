"use strict";
/**
 * Type definitions for the visual pipeline editor.
 *
 * Pipelines are named chains: trigger -> agent1 -> agent2 -> ...
 * with fan-out/fan-in support. Each pipeline has a unique color
 * for visual differentiation on the React Flow canvas.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PIPELINE_LAYOUT_DEFAULT_PROJECT_KEY = exports.PIPELINE_COLORS = exports.COMMAND_NODE_COLOR = exports.CUE_COLOR = void 0;
exports.commandNodeDataToCueCommand = commandNodeDataToCueCommand;
exports.cueCommandToCommandNodeFields = cueCommandToCommandNodeFields;
exports.sanitizeVarName = sanitizeVarName;
exports.getNextPipelineColor = getNextPipelineColor;
/** Cue brand color - single source of truth for all Cue UI */
exports.CUE_COLOR = '#06b6d4';
/**
 * Accent color used for command nodes in the pipeline canvas. Distinct from
 * the per-pipeline palette so commands read as "infrastructure" alongside
 * agents, which carry their pipeline color.
 */
exports.COMMAND_NODE_COLOR = '#64748b';
/** 12 visually distinct colors suitable for dark backgrounds */
exports.PIPELINE_COLORS = [
    '#06b6d4', // cyan
    '#8b5cf6', // violet
    '#f59e0b', // amber
    '#ef4444', // red
    '#22c55e', // green
    '#ec4899', // pink
    '#3b82f6', // blue
    '#f97316', // orange
    '#14b8a6', // teal
    '#a855f7', // purple
    '#eab308', // yellow
    '#6366f1', // indigo
];
/** Convert a CommandNodeData to the wire-format CueCommand object. */
function commandNodeDataToCueCommand(data) {
    if (data.mode === 'shell') {
        return data.shell ? { mode: 'shell', shell: data.shell } : undefined;
    }
    if (data.cliTarget) {
        return {
            mode: 'cli',
            cli: {
                command: 'send',
                target: data.cliTarget,
                message: data.cliMessage || undefined,
            },
        };
    }
    return undefined;
}
/** Build CommandNodeData from a wire-format CueCommand (for deserialization). */
function cueCommandToCommandNodeFields(cmd) {
    if (cmd.mode === 'shell') {
        return { mode: 'shell', shell: cmd.shell };
    }
    return {
        mode: 'cli',
        cliCommand: cmd.cli.command,
        cliTarget: cmd.cli.target,
        cliMessage: cmd.cli.message,
    };
}
/**
 * Sanitize an agent session name into a valid template-variable suffix.
 * Used by both the backend enricher and the pipeline editor UI to derive
 * consistent variable names like `CUE_OUTPUT_AGENT_A`.
 *
 * "Agent A" → "AGENT_A", "my-agent.1" → "MY_AGENT_1", "   " → "UNNAMED"
 */
function sanitizeVarName(name) {
    const sanitized = name
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
    return sanitized || 'UNNAMED';
}
/**
 * The `__default__` key is used when no active project root is available
 * (e.g. no sessions configured yet) so the editor still has somewhere to
 * persist viewport/selection before the user picks a project.
 */
exports.PIPELINE_LAYOUT_DEFAULT_PROJECT_KEY = '__default__';
/** Returns the first unused color from the palette, cycling if all used. */
function getNextPipelineColor(existingPipelines) {
    const usedColors = new Set(existingPipelines.map((p) => p.color));
    for (const color of exports.PIPELINE_COLORS) {
        if (!usedColors.has(color)) {
            return color;
        }
    }
    return exports.PIPELINE_COLORS[existingPipelines.length % exports.PIPELINE_COLORS.length];
}
