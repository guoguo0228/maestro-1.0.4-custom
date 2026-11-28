"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AGENT_RUN_MERGE_STATUSES = exports.AGENT_RUN_CHECK_STATUSES = exports.AGENT_RUN_REVIEW_STATUSES = exports.AGENT_RUN_REVIEW_SEVERITIES = exports.KNOWN_AGENT_RUN_PROVIDERS = exports.AGENT_RUN_STATUSES = void 0;
exports.AGENT_RUN_STATUSES = [
    'queued',
    'running',
    'waiting',
    'needs_review',
    'fixing',
    'completed',
    'failed',
    'cancelled',
    'merged',
    'discarded',
];
exports.KNOWN_AGENT_RUN_PROVIDERS = [
    'claude-code',
    'codex',
    'opencode',
    'factory-droid',
    'copilot-cli',
    'qwen-coder',
    'omp',
    'cursor',
    'unknown',
];
exports.AGENT_RUN_REVIEW_SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'];
exports.AGENT_RUN_REVIEW_STATUSES = ['open', 'fixed', 'dismissed'];
exports.AGENT_RUN_CHECK_STATUSES = [
    'pending',
    'running',
    'passed',
    'failed',
    'skipped',
];
exports.AGENT_RUN_MERGE_STATUSES = [
    'not_attempted',
    'merged',
    'conflict',
    'failed',
    'skipped',
];
