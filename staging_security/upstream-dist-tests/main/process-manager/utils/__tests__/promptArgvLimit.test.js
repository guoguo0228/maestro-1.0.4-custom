"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const promptArgvLimit_1 = require("../promptArgvLimit");
(0, vitest_1.describe)('promptExceedsPosixArgvLimit', () => {
    (0, vitest_1.it)('allows a prompt at the limit and refuses one byte past it', () => {
        (0, vitest_1.expect)((0, promptArgvLimit_1.promptExceedsPosixArgvLimit)('x'.repeat(promptArgvLimit_1.POSIX_PROMPT_ARGV_MAX_BYTES))).toBe(false);
        (0, vitest_1.expect)((0, promptArgvLimit_1.promptExceedsPosixArgvLimit)('x'.repeat(promptArgvLimit_1.POSIX_PROMPT_ARGV_MAX_BYTES + 1))).toBe(true);
    });
    (0, vitest_1.it)('counts UTF-8 bytes, not characters', () => {
        // 40,000 three-byte characters are 120,000 bytes: under the limit by
        // length, over it by bytes.
        const cjk = '漢'.repeat(40000);
        (0, vitest_1.expect)(cjk.length).toBeLessThan(promptArgvLimit_1.POSIX_PROMPT_ARGV_MAX_BYTES);
        (0, vitest_1.expect)((0, promptArgvLimit_1.promptExceedsPosixArgvLimit)(cjk)).toBe(true);
    });
    (0, vitest_1.it)('allows an ordinary prompt', () => {
        (0, vitest_1.expect)((0, promptArgvLimit_1.promptExceedsPosixArgvLimit)('Summarize the last turn.')).toBe(false);
        (0, vitest_1.expect)((0, promptArgvLimit_1.promptExceedsPosixArgvLimit)('')).toBe(false);
    });
});
