"use strict";
/**
 * Tests for the shared main-process `debounce` helper. Uses fake timers so the
 * trailing-edge behaviour is asserted deterministically without real waits.
 */
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const debounce_1 = require("../debounce");
(0, vitest_1.describe)('debounce', () => {
    (0, vitest_1.beforeEach)(() => {
        vitest_1.vi.useFakeTimers();
    });
    (0, vitest_1.afterEach)(() => {
        vitest_1.vi.useRealTimers();
    });
    (0, vitest_1.it)('fires once on the trailing edge after the calls stop', () => {
        const fn = vitest_1.vi.fn();
        const debounced = (0, debounce_1.debounce)(fn, 400);
        debounced();
        debounced();
        debounced();
        (0, vitest_1.expect)(fn).not.toHaveBeenCalled();
        vitest_1.vi.advanceTimersByTime(399);
        (0, vitest_1.expect)(fn).not.toHaveBeenCalled();
        vitest_1.vi.advanceTimersByTime(1);
        (0, vitest_1.expect)(fn).toHaveBeenCalledTimes(1);
    });
    (0, vitest_1.it)('resets the timer on each call so a steady stream never fires mid-stream', () => {
        const fn = vitest_1.vi.fn();
        const debounced = (0, debounce_1.debounce)(fn, 400);
        debounced();
        vitest_1.vi.advanceTimersByTime(300);
        debounced(); // resets the 400ms window
        vitest_1.vi.advanceTimersByTime(300);
        (0, vitest_1.expect)(fn).not.toHaveBeenCalled();
        vitest_1.vi.advanceTimersByTime(100);
        (0, vitest_1.expect)(fn).toHaveBeenCalledTimes(1);
    });
    (0, vitest_1.it)('passes the most recent arguments to the wrapped function', () => {
        const fn = vitest_1.vi.fn();
        const debounced = (0, debounce_1.debounce)(fn, 400);
        debounced('first');
        debounced('second');
        debounced('third');
        vitest_1.vi.advanceTimersByTime(400);
        (0, vitest_1.expect)(fn).toHaveBeenCalledTimes(1);
        (0, vitest_1.expect)(fn).toHaveBeenCalledWith('third');
    });
    (0, vitest_1.it)('cancel() drops a pending invocation', () => {
        const fn = vitest_1.vi.fn();
        const debounced = (0, debounce_1.debounce)(fn, 400);
        debounced();
        debounced.cancel();
        vitest_1.vi.advanceTimersByTime(400);
        (0, vitest_1.expect)(fn).not.toHaveBeenCalled();
    });
    (0, vitest_1.it)('flush() runs a pending invocation immediately and clears the timer', () => {
        const fn = vitest_1.vi.fn();
        const debounced = (0, debounce_1.debounce)(fn, 400);
        debounced('payload');
        debounced.flush();
        (0, vitest_1.expect)(fn).toHaveBeenCalledTimes(1);
        (0, vitest_1.expect)(fn).toHaveBeenCalledWith('payload');
        // The pending timer was consumed, so advancing does not fire again.
        vitest_1.vi.advanceTimersByTime(400);
        (0, vitest_1.expect)(fn).toHaveBeenCalledTimes(1);
    });
    (0, vitest_1.it)('flush() with nothing pending is a no-op', () => {
        const fn = vitest_1.vi.fn();
        const debounced = (0, debounce_1.debounce)(fn, 400);
        debounced.flush();
        (0, vitest_1.expect)(fn).not.toHaveBeenCalled();
    });
});
