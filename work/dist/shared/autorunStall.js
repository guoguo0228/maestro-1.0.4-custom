"use strict";
/**
 * Stall detection for Auto Run documents: deciding when an agent has stopped
 * making progress and the engine should give up on a document.
 *
 * Both Auto Run engines dispatch tasks in a loop whose only natural exit is the
 * unchecked-task count reaching zero. An agent that cannot finish a task leaves
 * it unchecked, so without a second exit the same task is dispatched forever.
 * That is what makes this shared rather than a renderer detail: the CLI engine
 * (`src/cli/services/batch-processor.ts`) cannot import from `src/renderer`,
 * and for a long time it simply had no stall guard at all. The observable cost
 * was not just wasted tokens - it pushed the halt marker into service as the
 * only way out of a stuck run, which is why halt kept turning up in playbooks
 * where nothing was actually wrong.
 *
 * The heuristic is deliberately TASK-based, not content-based. An agent that
 * cannot do the work will often write an explanation into the document instead,
 * so any comparison of document bytes sees "the file changed" and resets the
 * counter, hiding the stall indefinitely. Counting checkboxes ignores that
 * churn: real progress means a box got ticked, or the task list itself grew or
 * shrank.
 *
 * @see countMarkdownTasks for the counting the two engines share
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_CONSECUTIVE_NO_CHANGES = void 0;
exports.evaluateStall = evaluateStall;
exports.describeStall = describeStall;
/** How many consecutive no-progress runs a document gets before it is skipped. */
exports.MAX_CONSECUTIVE_NO_CHANGES = 3;
/**
 * Decide whether a document has stalled, given one iteration's task counts.
 *
 * Progress is any movement in the task set: a box ticked (checked went up), or
 * tasks added or removed (either count changed). Anything else - including a
 * document that grew by a thousand words of apology - is no progress.
 */
function evaluateStall({ before, after, consecutiveNoChangeCount, watchdogFailure = false, }) {
    const taskSetChanged = after.checked !== before.checked || after.unchecked !== before.unchecked;
    const tasksCompleted = after.checked - before.checked;
    let next;
    if (watchdogFailure) {
        next = exports.MAX_CONSECUTIVE_NO_CHANGES;
    }
    else if (tasksCompleted <= 0 && !taskSetChanged) {
        next = consecutiveNoChangeCount + 1;
    }
    else {
        next = 0;
    }
    const stalled = next >= exports.MAX_CONSECUTIVE_NO_CHANGES;
    return {
        consecutiveNoChangeCount: next,
        stalled,
        taskSetChanged,
        reason: stalled ? describeStall(next, watchdogFailure) : undefined,
    };
}
/** The sentence shown in history entries, toasts, and CLI output. */
function describeStall(count, watchdogFailure = false) {
    return watchdogFailure
        ? 'agent hung or exceeded its time budget'
        : `${count} consecutive runs with no progress`;
}
