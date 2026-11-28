"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.validatePipelineEntry = validatePipelineEntry;
exports.findPipeline = findPipeline;
exports.upsertPipeline = upsertPipeline;
exports.removePipelineFromLayout = removePipelineFromLayout;
exports.listPipelinesFromDisk = listPipelinesFromDisk;
exports.getPipelineFromDisk = getPipelineFromDisk;
exports.setPipelineOnDisk = setPipelineOnDisk;
exports.removePipelineOnDisk = removePipelineOnDisk;
const pipeline_layout_store_1 = require("./pipeline-layout-store");
/**
 * Lower-level helpers - exported so tests can drive them with an in-memory
 * layout instead of the on-disk file.
 */
const SUPPORTED_VERSIONS = new Set([2, undefined]);
/**
 * Validates that a value is a plausibly well-formed CuePipeline entry. The
 * editor performs richer validation (orphan nodes, dangling edges, prompt
 * presence). We only enforce the structural invariants that would corrupt
 * the layout file or crash the loader on next read.
 */
function validatePipelineEntry(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return { ok: false, message: 'pipeline entry must be a JSON object' };
    }
    const v = value;
    if (typeof v.id !== 'string' || v.id.length === 0) {
        return { ok: false, message: 'pipeline.id must be a non-empty string' };
    }
    if (typeof v.name !== 'string' || v.name.length === 0) {
        return { ok: false, message: 'pipeline.name must be a non-empty string' };
    }
    if (typeof v.color !== 'string' || v.color.length === 0) {
        return { ok: false, message: 'pipeline.color must be a non-empty string' };
    }
    if (!Array.isArray(v.nodes)) {
        return { ok: false, message: 'pipeline.nodes must be an array' };
    }
    if (!Array.isArray(v.edges)) {
        return { ok: false, message: 'pipeline.edges must be an array' };
    }
    for (let i = 0; i < v.nodes.length; i++) {
        const n = v.nodes[i];
        if (!n || typeof n !== 'object') {
            return { ok: false, message: `nodes[${i}] must be an object` };
        }
        if (typeof n.id !== 'string' || n.id.length === 0) {
            return { ok: false, message: `nodes[${i}].id must be a non-empty string` };
        }
        if (typeof n.type !== 'string') {
            return { ok: false, message: `nodes[${i}].type must be a string` };
        }
        if (typeof n.position !== 'object' || n.position === null) {
            return { ok: false, message: `nodes[${i}].position must be an object` };
        }
        if (typeof n.data !== 'object' || n.data === null) {
            return { ok: false, message: `nodes[${i}].data must be an object` };
        }
    }
    for (let i = 0; i < v.edges.length; i++) {
        const e = v.edges[i];
        if (!e || typeof e !== 'object') {
            return { ok: false, message: `edges[${i}] must be an object` };
        }
        if (typeof e.id !== 'string' || typeof e.source !== 'string' || typeof e.target !== 'string') {
            return { ok: false, message: `edges[${i}] requires string id/source/target` };
        }
    }
    return { ok: true, pipeline: value };
}
/**
 * Find a pipeline within a layout by `name` (preferred - what the user types)
 * or by `id` (so tooling that already has the canonical id can use it). Names
 * are unique within the editor's UI, but a defensive `===` test on either
 * field lets the CLI accept whichever the user has at hand.
 */
function findPipeline(layout, identifier) {
    const found = layout.pipelines.find((p) => p.name === identifier || p.id === identifier);
    return found ? { found: true, pipeline: found } : { found: false };
}
/**
 * Apply an `add` or `replace` to a layout in memory. The two operations
 * differ only in conflict policy - `add` rejects when a pipeline with the
 * same name/id already exists, `replace` requires it. Returns a new layout
 * object so callers don't mutate the caller's reference.
 */
function upsertPipeline(layout, pipeline, policy) {
    const existing = layout.pipelines.find((p) => p.id === pipeline.id || p.name === pipeline.name);
    if (policy === 'add' && existing) {
        return {
            ok: false,
            code: 'already_exists',
            message: `pipeline "${pipeline.name}" already exists (use replace, or remove first)`,
        };
    }
    if (policy === 'replace' && !existing) {
        return {
            ok: false,
            code: 'not_found',
            message: `pipeline "${pipeline.name}" does not exist (use add)`,
        };
    }
    const next = {
        ...layout,
        pipelines: existing
            ? layout.pipelines.map((p) => (p === existing ? pipeline : p))
            : [...layout.pipelines, pipeline],
    };
    return { ok: true, layout: next };
}
/**
 * Remove a pipeline by name/id. Returns the new layout when found, or a
 * `not_found` result when the identifier doesn't match any entry.
 */
function removePipelineFromLayout(layout, identifier) {
    const idx = layout.pipelines.findIndex((p) => p.name === identifier || p.id === identifier);
    if (idx === -1) {
        return {
            ok: false,
            code: 'not_found',
            message: `pipeline "${identifier}" not found`,
        };
    }
    const removed = layout.pipelines[idx];
    const next = {
        ...layout,
        pipelines: layout.pipelines.filter((_, i) => i !== idx),
    };
    return { ok: true, layout: next, removed };
}
/**
 * Asserts the layout shape is one we know how to mutate. Layout files
 * written by a future Maestro version with a bumped `version` field should
 * not be silently re-saved by a CLI that doesn't understand the new shape.
 */
function assertSupportedVersion(layout) {
    if (!SUPPORTED_VERSIONS.has(layout.version)) {
        return {
            ok: false,
            code: 'unsupported_version',
            message: `pipeline layout version ${String(layout.version)} is not supported by this CLI`,
        };
    }
    return { ok: true };
}
// ─── Disk-bound operations ──────────────────────────────────────────────────
/** List all pipelines in the on-disk layout. */
function listPipelinesFromDisk() {
    const layout = (0, pipeline_layout_store_1.loadPipelineLayout)();
    return { pipelines: layout?.pipelines ?? [] };
}
/** Get one pipeline by name or id. Returns null when missing. */
function getPipelineFromDisk(identifier) {
    const layout = (0, pipeline_layout_store_1.loadPipelineLayout)();
    if (!layout)
        return null;
    const result = findPipeline(layout, identifier);
    return result.found ? result.pipeline : null;
}
/**
 * Add or replace a pipeline on disk. The optional `name` argument is the
 * identifier the user supplied on the CLI - when provided, we sanity-check
 * that it matches the pipeline JSON's own `name`/`id` so a typo doesn't
 * silently install a pipeline under the wrong handle.
 */
function setPipelineOnDisk(pipelineRaw, policy, expectedIdentifier) {
    const validated = validatePipelineEntry(pipelineRaw);
    if (!validated.ok) {
        return { ok: false, code: 'invalid_input', message: validated.message };
    }
    if (expectedIdentifier !== undefined &&
        validated.pipeline.name !== expectedIdentifier &&
        validated.pipeline.id !== expectedIdentifier) {
        return {
            ok: false,
            code: 'name_mismatch',
            message: `CLI identifier "${expectedIdentifier}" does not match pipeline.name="${validated.pipeline.name}" or pipeline.id="${validated.pipeline.id}"`,
        };
    }
    const layout = (0, pipeline_layout_store_1.loadPipelineLayout)();
    if (!layout) {
        // `add` against an empty layout is fine - bootstrap one. `replace`
        // against an empty layout is a user error (nothing to replace).
        if (policy === 'replace') {
            return {
                ok: false,
                code: 'no_layout',
                message: 'no saved pipeline layout exists yet (open the Pipeline Graph once or use add)',
            };
        }
        const fresh = {
            version: 2,
            pipelines: [validated.pipeline],
            selectedPipelineId: validated.pipeline.id,
            perProject: {},
        };
        (0, pipeline_layout_store_1.savePipelineLayout)(fresh);
        return { ok: true };
    }
    const versionCheck = assertSupportedVersion(layout);
    if (!versionCheck.ok)
        return versionCheck;
    const result = upsertPipeline(layout, validated.pipeline, policy);
    if (!result.ok)
        return { ok: false, code: result.code, message: result.message };
    (0, pipeline_layout_store_1.savePipelineLayout)(result.layout);
    return { ok: true };
}
/** Remove a pipeline from disk by name or id. */
function removePipelineOnDisk(identifier) {
    const layout = (0, pipeline_layout_store_1.loadPipelineLayout)();
    if (!layout) {
        return {
            ok: false,
            code: 'no_layout',
            message: 'no saved pipeline layout exists',
        };
    }
    const versionCheck = assertSupportedVersion(layout);
    if (!versionCheck.ok)
        return versionCheck;
    const result = removePipelineFromLayout(layout, identifier);
    if (!result.ok)
        return { ok: false, code: result.code, message: result.message };
    (0, pipeline_layout_store_1.savePipelineLayout)(result.layout);
    return { ok: true };
}
