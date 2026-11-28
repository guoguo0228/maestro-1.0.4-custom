"use strict";
/**
 * Pianola - shared contracts.
 *
 * Pianola is Maestro's autonomous manager agent (Encore-gated, flag `pianola`).
 * It watches agent tabs, detects when an agent is awaiting the user, classifies
 * the ask and its risk, then either auto-answers low-risk prompts from the user's
 * rules or escalates. These contracts are shared across main, renderer, and CLI.
 *
 * The classifier and policy engine that consume these types are pure functions
 * (see src/shared/pianola/pianola-classifier.ts and pianola-policy.ts).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.RULE_SCOPES = exports.SIGNAL_KINDS = exports.ACTION_KINDS = exports.RISKS = void 0;
/** Risk of acting on a detected prompt, ordered low < medium < high. */
exports.RISKS = ['low', 'medium', 'high'];
/** What Pianola decides to do about a detected prompt. */
exports.ACTION_KINDS = ['auto_answer', 'escalate', 'ignore'];
/** What the classifier detected in the transcript tail. */
exports.SIGNAL_KINDS = ['question', 'blocked', 'none'];
/** Scope a rule applies to. */
exports.RULE_SCOPES = ['global', 'project', 'tab'];
