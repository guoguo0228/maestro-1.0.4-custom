"use strict";
/**
 * Canonical project-relative paths for Maestro-managed files.
 *
 * All Maestro files live under `.maestro/` in the project root.
 * Legacy paths are retained for backwards compatibility (read-only fallback).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.LEGACY_CUE_CONFIG_PATH = exports.LEGACY_PLAYBOOKS_DIR = exports.STATUS_PATH = exports.DIAGRAMS_DIR = exports.CUE_PROMPTS_DIR = exports.CUE_CONFIG_PATH = exports.SHARED_HISTORY_DIR = exports.PLAYBOOKS_DIR = exports.MAESTRO_DIR = void 0;
exports.cuePromptFilePath = cuePromptFilePath;
// ── Current (canonical) paths ────────────────────────────────────────────────
/** Root directory for all Maestro project files */
exports.MAESTRO_DIR = '.maestro';
/** Playbook (Auto Run) documents folder */
exports.PLAYBOOKS_DIR = '.maestro/playbooks';
/** Shared history directory for cross-host history sync */
exports.SHARED_HISTORY_DIR = '.maestro/history';
/** Cue configuration file */
exports.CUE_CONFIG_PATH = '.maestro/cue.yaml';
/** Default directory for Cue prompt files */
exports.CUE_PROMPTS_DIR = '.maestro/prompts';
/**
 * Where rendered diagrams (agent-authored inline SVG, Mermaid charts) are saved.
 * Every "Save Image" surface writes here so diagrams land next to the project
 * that produced them instead of scattering into ~/Downloads.
 */
exports.DIAGRAMS_DIR = '.maestro/diagrams';
/**
 * Status file a running playbook / Auto Run can write to surface live progress
 * (feature, phase, tests, summary) into the Maestro Auto Run panel. The main
 * process watches this path; see the `PlaybookStatus` contract in shared/types.
 */
exports.STATUS_PATH = '.maestro/STATUS.json';
// ── Legacy paths (backwards compatibility, read-only fallback) ───────────────
/** @deprecated Use PLAYBOOKS_DIR */
exports.LEGACY_PLAYBOOKS_DIR = 'Auto Run Docs';
/** @deprecated Use CUE_CONFIG_PATH */
exports.LEGACY_CUE_CONFIG_PATH = 'maestro-cue.yaml';
// ── Helpers ──────────────────────────────────────────────────────────────────
/**
 * Generate a prompt file path for a Cue pipeline agent.
 * Convention: .maestro/prompts/{agentName}-{pipelineName}.md
 * Spaces are replaced with underscores.
 */
function cuePromptFilePath(agentName, pipelineName, suffix) {
    const sanitize = (s) => s.replace(/\s+/g, '_').toLowerCase();
    const base = `${sanitize(agentName)}-${sanitize(pipelineName)}`;
    const filename = suffix ? `${base}-${suffix}.md` : `${base}.md`;
    return `${exports.CUE_PROMPTS_DIR}/${filename}`;
}
