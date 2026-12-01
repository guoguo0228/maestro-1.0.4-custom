"use strict";
/**
 * Tests for the envBuilder module with global environment variable support.
 *
 * This test suite verifies:
 * - Environment variable precedence (session > global > process)
 * - Global env vars properly merge with process environment
 * - Session-level vars override global vars
 * - Special Electron variables are stripped
 * - Tilde paths (~/) are expanded correctly
 * - Empty and undefined inputs don't break functionality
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
const vitest_1 = require("vitest");
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const envBuilder_1 = require("../envBuilder");
(0, vitest_1.describe)('envBuilder - Global Environment Variables', () => {
    let originalProcessEnv;
    let originalHomedir;
    (0, vitest_1.beforeEach)(() => {
        // Save original environment
        originalProcessEnv = { ...process.env };
        originalHomedir = os.homedir();
        // Setup test environment
        process.env.TEST_INHERIT_VAR = 'inherited';
        process.env.CUSTOM_API_KEY = 'process-value';
        process.env.ELECTRON_RUN_AS_NODE = '1'; // This should be stripped
        process.env.NODE_ENV = 'test'; // This should be stripped
        process.env.PATH = '/usr/bin:/usr/local/bin';
    });
    (0, vitest_1.afterEach)(() => {
        // Restore original environment
        process.env = originalProcessEnv;
    });
    (0, vitest_1.describe)('Test 2.1: Global Env Vars Override Process Environment', () => {
        (0, vitest_1.it)('should override process environment variables with global vars', () => {
            const globalVars = {
                CUSTOM_API_KEY: 'global-value',
                NEW_GLOBAL_VAR: 'global-new',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            (0, vitest_1.expect)(env.CUSTOM_API_KEY).toBe('global-value');
            (0, vitest_1.expect)(env.NEW_GLOBAL_VAR).toBe('global-new');
        });
        (0, vitest_1.it)('should preserve process vars not in global vars', () => {
            const globalVars = {
                CUSTOM_API_KEY: 'global-value',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            (0, vitest_1.expect)(env.TEST_INHERIT_VAR).toBe('inherited');
            (0, vitest_1.expect)(env.CUSTOM_API_KEY).toBe('global-value');
        });
        (0, vitest_1.it)('should strip Electron variables even when inherited', () => {
            const globalVars = {
                SAFE_VAR: 'safe-value',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            (0, vitest_1.expect)(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
            (0, vitest_1.expect)(env.NODE_ENV).toBeUndefined();
            (0, vitest_1.expect)(env.SAFE_VAR).toBe('safe-value');
        });
    });
    (0, vitest_1.describe)('Test 2.2: Session-Level Vars Override Global Vars', () => {
        (0, vitest_1.it)('should give session vars higher priority than global vars', () => {
            const globalVars = {
                API_KEY: 'global',
                DEBUG_MODE: 'off',
            };
            const sessionVars = {
                API_KEY: 'session',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(sessionVars, false, globalVars);
            (0, vitest_1.expect)(env.API_KEY).toBe('session');
            (0, vitest_1.expect)(env.DEBUG_MODE).toBe('off');
        });
        (0, vitest_1.it)('should allow session vars to completely override global vars', () => {
            const globalVars = {
                MULTIPLE_VARS: 'global-value-1',
            };
            const sessionVars = {
                MULTIPLE_VARS: 'session-value-2',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(sessionVars, false, globalVars);
            (0, vitest_1.expect)(env.MULTIPLE_VARS).toBe('session-value-2');
        });
        (0, vitest_1.it)('should preserve global vars when not overridden by session vars', () => {
            const globalVars = {
                GLOBAL_ONLY: 'global',
                BOTH: 'global-both',
            };
            const sessionVars = {
                SESSION_ONLY: 'session',
                BOTH: 'session-both',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(sessionVars, false, globalVars);
            (0, vitest_1.expect)(env.GLOBAL_ONLY).toBe('global');
            (0, vitest_1.expect)(env.SESSION_ONLY).toBe('session');
            (0, vitest_1.expect)(env.BOTH).toBe('session-both');
        });
    });
    (0, vitest_1.describe)("Test 2.3: Agent Config Defaults Don't Break Global Vars", () => {
        (0, vitest_1.it)('should apply both agent defaults and global vars together', () => {
            // Simulate agent config having a default NODE_ENV that gets stripped
            process.env.NODE_ENV = 'development'; // This will be stripped
            process.env.AGENT_CONFIG_VAR = 'agent-default';
            const globalVars = {
                API_KEY: 'global',
                ANOTHER_VAR: 'another-value',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            (0, vitest_1.expect)(env.API_KEY).toBe('global');
            (0, vitest_1.expect)(env.ANOTHER_VAR).toBe('another-value');
            (0, vitest_1.expect)(env.NODE_ENV).toBeUndefined(); // Stripped by design
            (0, vitest_1.expect)(env.AGENT_CONFIG_VAR).toBe('agent-default'); // Inherited if not stripped
        });
        (0, vitest_1.it)('should work with mixed inherited, global, and session vars', () => {
            // Process env has INHERITED_VAR
            process.env.INHERITED_VAR = 'from-process';
            const globalVars = {
                GLOBAL_VAR: 'global',
            };
            const sessionVars = {
                SESSION_VAR: 'session',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(sessionVars, false, globalVars);
            (0, vitest_1.expect)(env.INHERITED_VAR).toBe('from-process');
            (0, vitest_1.expect)(env.GLOBAL_VAR).toBe('global');
            (0, vitest_1.expect)(env.SESSION_VAR).toBe('session');
        });
    });
    (0, vitest_1.describe)("Test 2.4: Empty Global Vars Don't Break Functionality", () => {
        (0, vitest_1.it)('should handle undefined global vars', () => {
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, undefined);
            (0, vitest_1.expect)(env).toBeDefined();
            (0, vitest_1.expect)(env.TEST_INHERIT_VAR).toBe('inherited');
        });
        (0, vitest_1.it)('should handle empty object global vars', () => {
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, {});
            (0, vitest_1.expect)(env).toBeDefined();
            (0, vitest_1.expect)(env.TEST_INHERIT_VAR).toBe('inherited');
        });
        (0, vitest_1.it)('should work with undefined session vars and empty global vars', () => {
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, {});
            (0, vitest_1.expect)(env.TEST_INHERIT_VAR).toBe('inherited');
        });
        (0, vitest_1.it)('should handle all params as undefined', () => {
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, undefined, undefined);
            (0, vitest_1.expect)(env).toBeDefined();
            (0, vitest_1.expect)(env.TEST_INHERIT_VAR).toBe('inherited');
        });
    });
    (0, vitest_1.describe)('Test 2.5: Special Electron Variables Are Preserved or Stripped', () => {
        (0, vitest_1.it)('should strip all Electron-related variables', () => {
            process.env.ELECTRON_RUN_AS_NODE = '1';
            process.env.ELECTRON_NO_ASAR = '1';
            process.env.ELECTRON_EXTRA_LAUNCH_ARGS = '--enable-features=something';
            process.env.CLAUDECODE = 'true';
            process.env.CLAUDE_CODE_ENTRYPOINT = '/path/to/entrypoint';
            process.env.CLAUDE_AGENT_SDK_VERSION = '1.0.0';
            process.env.CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING = 'true';
            // Claude session-identity markers: leaking these into a spawned
            // claude-code turn (or the maestro-p TUI it drives) makes the child
            // claude run as a nested session that never writes its own JSONL
            // transcript, breaking maestro-p capture (empty synopsis -> no
            // History entry).
            process.env.CLAUDE_CODE_SESSION_ID = 'parent-session-uuid';
            process.env.CLAUDE_CODE_CHILD_SESSION = '1';
            const env = (0, envBuilder_1.buildChildProcessEnv)();
            (0, vitest_1.expect)(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
            (0, vitest_1.expect)(env.ELECTRON_NO_ASAR).toBeUndefined();
            (0, vitest_1.expect)(env.ELECTRON_EXTRA_LAUNCH_ARGS).toBeUndefined();
            (0, vitest_1.expect)(env.CLAUDECODE).toBeUndefined();
            (0, vitest_1.expect)(env.CLAUDE_CODE_ENTRYPOINT).toBeUndefined();
            (0, vitest_1.expect)(env.CLAUDE_AGENT_SDK_VERSION).toBeUndefined();
            (0, vitest_1.expect)(env.CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING).toBeUndefined();
            (0, vitest_1.expect)(env.CLAUDE_CODE_SESSION_ID).toBeUndefined();
            (0, vitest_1.expect)(env.CLAUDE_CODE_CHILD_SESSION).toBeUndefined();
        });
        (0, vitest_1.it)('should preserve non-Electron variables from process env', () => {
            process.env.PATH = '/usr/bin:/usr/local/bin';
            process.env.HOME = '/home/testuser';
            process.env.SHELL = '/bin/bash';
            const env = (0, envBuilder_1.buildChildProcessEnv)();
            (0, vitest_1.expect)(env.PATH).toBeDefined();
            (0, vitest_1.expect)(env.HOME).toBe('/home/testuser');
            (0, vitest_1.expect)(env.SHELL).toBe('/bin/bash');
        });
        (0, vitest_1.it)('should allow global vars to override even though Electron vars are stripped', () => {
            process.env.ELECTRON_RUN_AS_NODE = '1';
            const globalVars = {
                API_KEY: 'global-key',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            (0, vitest_1.expect)(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
            (0, vitest_1.expect)(env.API_KEY).toBe('global-key');
        });
    });
    (0, vitest_1.describe)('Test 2.5a: Tilde Path Expansion in Global Vars', () => {
        (0, vitest_1.it)('should expand ~ in global var paths', () => {
            const globalVars = {
                CONFIG_PATH: '~/config/app.json',
                NORMAL_VAR: 'normal-value',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            (0, vitest_1.expect)(env.CONFIG_PATH).toBe(path.join(originalHomedir, 'config/app.json'));
            (0, vitest_1.expect)(env.NORMAL_VAR).toBe('normal-value');
        });
        (0, vitest_1.it)('should expand ~ in session var paths', () => {
            const sessionVars = {
                LOG_PATH: '~/logs/app.log',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(sessionVars, false, undefined);
            (0, vitest_1.expect)(env.LOG_PATH).toBe(path.join(originalHomedir, 'logs/app.log'));
        });
        (0, vitest_1.it)('should not expand ~ in the middle of paths', () => {
            const globalVars = {
                MIDDLE_TILDE: 'path/~middle/file.txt',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            // Should not be expanded since ~ is not at start
            (0, vitest_1.expect)(env.MIDDLE_TILDE).toBe('path/~middle/file.txt');
        });
    });
    (0, vitest_1.describe)('Test 2.5b: MAESTRO_SESSION_RESUMED Flag', () => {
        (0, vitest_1.it)('should set MAESTRO_SESSION_RESUMED when isResuming is true', () => {
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, true);
            (0, vitest_1.expect)(env.MAESTRO_SESSION_RESUMED).toBe('1');
        });
        (0, vitest_1.it)('should not set MAESTRO_SESSION_RESUMED when isResuming is false', () => {
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false);
            (0, vitest_1.expect)(env.MAESTRO_SESSION_RESUMED).toBeUndefined();
        });
        (0, vitest_1.it)('should not set MAESTRO_SESSION_RESUMED when isResuming is undefined', () => {
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, undefined);
            (0, vitest_1.expect)(env.MAESTRO_SESSION_RESUMED).toBeUndefined();
        });
    });
    (0, vitest_1.describe)('Test 2.5b-browser: BROWSER neutering (no browser-tab hijack)', () => {
        (0, vitest_1.it)('forces BROWSER to a no-op so a self-healing claude cannot open a tab', () => {
            const env = (0, envBuilder_1.buildChildProcessEnv)();
            (0, vitest_1.expect)(env.BROWSER).toBe('/usr/bin/true');
        });
        (0, vitest_1.it)('neuters an inherited BROWSER from the parent process', () => {
            const prev = process.env.BROWSER;
            process.env.BROWSER = '/Applications/Google Chrome.app';
            try {
                const env = (0, envBuilder_1.buildChildProcessEnv)();
                (0, vitest_1.expect)(env.BROWSER).toBe('/usr/bin/true');
            }
            finally {
                if (prev === undefined)
                    delete process.env.BROWSER;
                else
                    process.env.BROWSER = prev;
            }
        });
        (0, vitest_1.it)('lets an explicit global BROWSER override win', () => {
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, { BROWSER: '/usr/bin/open' });
            (0, vitest_1.expect)(env.BROWSER).toBe('/usr/bin/open');
        });
        (0, vitest_1.it)('lets an explicit session-level BROWSER override win over global', () => {
            const env = (0, envBuilder_1.buildChildProcessEnv)({ BROWSER: '/usr/bin/firefox' }, false, {
                BROWSER: '/usr/bin/open',
            });
            (0, vitest_1.expect)(env.BROWSER).toBe('/usr/bin/firefox');
        });
    });
    (0, vitest_1.describe)('Test 2.5b2: MAESTRO_QUERY_SOURCE Marker', () => {
        (0, vitest_1.it)('defaults to user when no caller claims the turn', () => {
            (0, vitest_1.expect)((0, envBuilder_1.buildChildProcessEnv)().MAESTRO_QUERY_SOURCE).toBe('user');
        });
        (0, vitest_1.it)('carries the claimed origin for Auto Run and Cue turns', () => {
            (0, vitest_1.expect)((0, envBuilder_1.buildChildProcessEnv)(undefined, false, undefined, undefined, 'auto').MAESTRO_QUERY_SOURCE).toBe('auto');
            (0, vitest_1.expect)((0, envBuilder_1.buildChildProcessEnv)(undefined, false, undefined, undefined, 'cue').MAESTRO_QUERY_SOURCE).toBe('cue');
        });
        (0, vitest_1.it)('is not overridable by global or session env vars', () => {
            // A stray var of the same name in Settings would otherwise relabel every
            // turn on the machine, which is worse than the var not existing at all.
            const env = (0, envBuilder_1.buildChildProcessEnv)({ MAESTRO_QUERY_SOURCE: 'user' }, false, { MAESTRO_QUERY_SOURCE: 'user' }, undefined, 'cue');
            (0, vitest_1.expect)(env.MAESTRO_QUERY_SOURCE).toBe('cue');
        });
        (0, vitest_1.it)('is absent from terminal PTY env - a shell is not an agent turn', () => {
            (0, vitest_1.expect)((0, envBuilder_1.buildPtyTerminalEnv)().MAESTRO_QUERY_SOURCE).toBeUndefined();
        });
        (0, vitest_1.it)('is dropped even when the marker is already in the parent env', () => {
            // Maestro launched from an agent shell inherits the marker, which is the
            // normal case in development. The PTY env spreads process.env, so
            // without an explicit delete every Command Terminal would announce
            // itself as an agent turn. The Windows branch is the sharper edge: it
            // inherits process.env wholesale and strips nothing else.
            process.env.MAESTRO_QUERY_SOURCE = 'user';
            (0, vitest_1.expect)((0, envBuilder_1.buildPtyTerminalEnv)().MAESTRO_QUERY_SOURCE).toBeUndefined();
        });
    });
    (0, vitest_1.describe)('Test 2.5c: PATH Handling', () => {
        (0, vitest_1.it)('should set PATH to expanded path', () => {
            const env = (0, envBuilder_1.buildChildProcessEnv)();
            // PATH should be set and not be the original process PATH
            (0, vitest_1.expect)(env.PATH).toBeDefined();
            (0, vitest_1.expect)(typeof env.PATH).toBe('string');
            // The actual value depends on the system, but it should exist
            (0, vitest_1.expect)(env.PATH.length).toBeGreaterThan(0);
        });
        (0, vitest_1.it)('should prepend extraPathDirs ahead of the expanded PATH', () => {
            const originalPlatform = process.platform;
            Object.defineProperty(process, 'platform', { value: 'darwin' });
            try {
                const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, undefined, ['/Users/me/opt/node/bin']);
                const parts = env.PATH.split(path.delimiter);
                // extraPathDirs entry must come first
                (0, vitest_1.expect)(parts[0]).toBe('/Users/me/opt/node/bin');
                // hardcoded expanded paths still present after
                (0, vitest_1.expect)(parts).toContain('/opt/homebrew/bin');
            }
            finally {
                Object.defineProperty(process, 'platform', { value: originalPlatform });
            }
        });
        (0, vitest_1.it)('should include detected Node version manager bins in PATH', () => {
            const originalPlatform = process.platform;
            Object.defineProperty(process, 'platform', { value: 'darwin' });
            const originalNvmDir = process.env.NVM_DIR;
            const tempNvmDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-nvm-'));
            process.env.NVM_DIR = tempNvmDir;
            fs.mkdirSync(path.join(tempNvmDir, 'current', 'bin'), { recursive: true });
            fs.mkdirSync(path.join(tempNvmDir, 'versions', 'node', 'v22.10.0', 'bin'), {
                recursive: true,
            });
            try {
                const env = (0, envBuilder_1.buildChildProcessEnv)();
                const pathParts = env.PATH?.split(path.delimiter) || [];
                const currentBin = path.join(tempNvmDir, 'current', 'bin');
                const versionedBin = path.join(tempNvmDir, 'versions', 'node', 'v22.10.0', 'bin');
                (0, vitest_1.expect)(pathParts[0]).toBe(currentBin);
                (0, vitest_1.expect)(pathParts).toContain(versionedBin);
                (0, vitest_1.expect)(pathParts.indexOf(currentBin)).toBeLessThan(pathParts.indexOf(versionedBin));
            }
            finally {
                Object.defineProperty(process, 'platform', { value: originalPlatform });
                if (originalNvmDir === undefined) {
                    delete process.env.NVM_DIR;
                }
                else {
                    process.env.NVM_DIR = originalNvmDir;
                }
                fs.rmSync(tempNvmDir, { recursive: true, force: true });
            }
        });
    });
    (0, vitest_1.describe)('Test 2.6: Complex Precedence Chain', () => {
        (0, vitest_1.it)('should handle all three levels of env vars with correct precedence', () => {
            // Inherited from process
            process.env.LEVEL1 = 'inherited';
            process.env.LEVEL_BOTH = 'inherited-value';
            process.env.LEVEL_ALL_THREE = 'inherited-value';
            const globalVars = {
                LEVEL2: 'global',
                LEVEL_BOTH: 'global-value',
                LEVEL_ALL_THREE: 'global-value',
            };
            const sessionVars = {
                LEVEL3: 'session',
                LEVEL_ALL_THREE: 'session-value',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(sessionVars, false, globalVars);
            (0, vitest_1.expect)(env.LEVEL1).toBe('inherited');
            (0, vitest_1.expect)(env.LEVEL2).toBe('global');
            (0, vitest_1.expect)(env.LEVEL3).toBe('session');
            (0, vitest_1.expect)(env.LEVEL_BOTH).toBe('global-value');
            (0, vitest_1.expect)(env.LEVEL_ALL_THREE).toBe('session-value');
        });
    });
    (0, vitest_1.describe)('Test 2.7: Real-World Scenarios', () => {
        (0, vitest_1.it)('should handle API key scenario', () => {
            const globalVars = {
                ANTHROPIC_API_KEY: 'sk-global-key',
                OPENAI_API_KEY: 'sk-openai-global',
            };
            const sessionVars = {
                ANTHROPIC_API_KEY: 'sk-session-key', // Override for this session
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(sessionVars, false, globalVars);
            (0, vitest_1.expect)(env.ANTHROPIC_API_KEY).toBe('sk-session-key');
            (0, vitest_1.expect)(env.OPENAI_API_KEY).toBe('sk-openai-global');
        });
        (0, vitest_1.it)('should handle proxy settings', () => {
            const globalVars = {
                HTTP_PROXY: 'http://proxy.example.com:8080',
                HTTPS_PROXY: 'https://proxy.example.com:8080',
                NO_PROXY: 'localhost,127.0.0.1',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            (0, vitest_1.expect)(env.HTTP_PROXY).toBe('http://proxy.example.com:8080');
            (0, vitest_1.expect)(env.HTTPS_PROXY).toBe('https://proxy.example.com:8080');
            (0, vitest_1.expect)(env.NO_PROXY).toBe('localhost,127.0.0.1');
        });
        (0, vitest_1.it)('should handle config paths with tilde expansion', () => {
            const globalVars = {
                JEST_CONFIG_PATH: '~/.maestro/jest.config.js',
                APP_CONFIG_DIR: '~/app-configs',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            (0, vitest_1.expect)(env.JEST_CONFIG_PATH).toBe(path.join(originalHomedir, '.maestro/jest.config.js'));
            (0, vitest_1.expect)(env.APP_CONFIG_DIR).toBe(path.join(originalHomedir, 'app-configs'));
        });
    });
    (0, vitest_1.describe)('Test 2.8: PTY Terminal Env Builder', () => {
        (0, vitest_1.it)('should apply global shell vars to PTY environment', () => {
            const shellVars = {
                SHELL_VAR: 'shell-value',
            };
            const env = (0, envBuilder_1.buildPtyTerminalEnv)(shellVars);
            (0, vitest_1.expect)(env.SHELL_VAR).toBe('shell-value');
        });
        (0, vitest_1.it)('should preserve terminal-specific vars like TERM', () => {
            const shellVars = {
                CUSTOM: 'value',
            };
            const env = (0, envBuilder_1.buildPtyTerminalEnv)(shellVars);
            (0, vitest_1.expect)(env.TERM).toBe('xterm-256color');
        });
        (0, vitest_1.it)('should handle empty shell vars', () => {
            const env = (0, envBuilder_1.buildPtyTerminalEnv)({});
            (0, vitest_1.expect)(env.TERM).toBe('xterm-256color');
        });
        (0, vitest_1.it)('should set a default VIMINIT for terminal sessions', () => {
            delete process.env.VIMINIT;
            const env = (0, envBuilder_1.buildPtyTerminalEnv)({});
            (0, vitest_1.expect)(env.VIMINIT).toBe('set nocompatible | set esckeys');
        });
        (0, vitest_1.it)('should respect explicit VIMINIT from shell env vars', () => {
            const env = (0, envBuilder_1.buildPtyTerminalEnv)({
                VIMINIT: 'set compatible',
            });
            (0, vitest_1.expect)(env.VIMINIT).toBe('set compatible');
        });
        (0, vitest_1.it)('should preserve VIMINIT from process env when present', () => {
            process.env.VIMINIT = 'set compatible';
            const env = (0, envBuilder_1.buildPtyTerminalEnv)({});
            (0, vitest_1.expect)(env.VIMINIT).toBe('set compatible');
        });
        (0, vitest_1.it)('should inherit parent process environment on Unix', () => {
            const originalPlatform = process.platform;
            Object.defineProperty(process, 'platform', { value: 'linux' });
            try {
                process.env.ZSH_CUSTOM_VAR = 'zsh-value';
                process.env.XDG_CONFIG_HOME = '/home/test/.config';
                const env = (0, envBuilder_1.buildPtyTerminalEnv)({});
                (0, vitest_1.expect)(env.ZSH_CUSTOM_VAR).toBe('zsh-value');
                (0, vitest_1.expect)(env.XDG_CONFIG_HOME).toBe('/home/test/.config');
            }
            finally {
                Object.defineProperty(process, 'platform', { value: originalPlatform });
                delete process.env.ZSH_CUSTOM_VAR;
                delete process.env.XDG_CONFIG_HOME;
            }
        });
        (0, vitest_1.it)('should include common user install locations in PATH on Unix', () => {
            const originalPlatform = process.platform;
            Object.defineProperty(process, 'platform', { value: 'linux' });
            try {
                process.env.PATH = '/usr/bin:/bin';
                const env = (0, envBuilder_1.buildPtyTerminalEnv)({});
                const pathParts = env.PATH.split(path.delimiter);
                const home = os.homedir();
                // These directories must be in PATH so tools installed by the user
                // (claude, codex, opencode installers) are reachable without relying
                // on the shell sourcing an rc file to extend PATH. Regression test
                // for zsh-without-.zshrc yielding `command not found`.
                (0, vitest_1.expect)(pathParts).toContain(`${home}/.local/bin`);
                (0, vitest_1.expect)(pathParts).toContain(`${home}/.opencode/bin`);
                (0, vitest_1.expect)(pathParts).toContain(`${home}/.claude/local`);
            }
            finally {
                Object.defineProperty(process, 'platform', { value: originalPlatform });
            }
        });
        (0, vitest_1.it)('should strip Electron/IDE variables from PTY environment on Unix', () => {
            const originalPlatform = process.platform;
            Object.defineProperty(process, 'platform', { value: 'linux' });
            try {
                process.env.ELECTRON_RUN_AS_NODE = '1';
                process.env.ELECTRON_NO_ASAR = '1';
                process.env.ELECTRON_EXTRA_LAUNCH_ARGS = '--enable-features=something';
                process.env.CLAUDECODE = 'true';
                process.env.CLAUDE_CODE_ENTRYPOINT = '/path/to/entrypoint';
                process.env.CLAUDE_AGENT_SDK_VERSION = '1.0.0';
                process.env.CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING = 'true';
                process.env.NODE_ENV = 'test';
                const env = (0, envBuilder_1.buildPtyTerminalEnv)({});
                (0, vitest_1.expect)(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
                (0, vitest_1.expect)(env.ELECTRON_NO_ASAR).toBeUndefined();
                (0, vitest_1.expect)(env.ELECTRON_EXTRA_LAUNCH_ARGS).toBeUndefined();
                (0, vitest_1.expect)(env.CLAUDECODE).toBeUndefined();
                (0, vitest_1.expect)(env.CLAUDE_CODE_ENTRYPOINT).toBeUndefined();
                (0, vitest_1.expect)(env.CLAUDE_AGENT_SDK_VERSION).toBeUndefined();
                (0, vitest_1.expect)(env.CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING).toBeUndefined();
                (0, vitest_1.expect)(env.NODE_ENV).toBeUndefined();
            }
            finally {
                Object.defineProperty(process, 'platform', { value: originalPlatform });
            }
        });
    });
    (0, vitest_1.describe)('Test 2.9: Edge Cases and Special Values', () => {
        (0, vitest_1.it)('should treat a blank value as "unset", not as an empty export', () => {
            // A blank field in the env editor is an absence, not a value. Exporting
            // FOO='' hands the agent a set-but-empty variable, which is how a blank
            // CLAUDE_CONFIG_DIR made Claude Code call mkdir('') and die before it
            // ever reached the provider.
            const globalVars = {
                EMPTY_VAR: '',
                WHITESPACE_VAR: '   ',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            (0, vitest_1.expect)('EMPTY_VAR' in env).toBe(false);
            (0, vitest_1.expect)('WHITESPACE_VAR' in env).toBe(false);
        });
        (0, vitest_1.it)('should let a blank session value cancel a global value', () => {
            // "Blank means unset" only holds if the unset actually wins - dropping the
            // blank before the merge would leave the global value in place.
            const env = (0, envBuilder_1.buildChildProcessEnv)({ CLAUDE_CONFIG_DIR: '' }, false, {
                CLAUDE_CONFIG_DIR: '/global/config',
            });
            (0, vitest_1.expect)('CLAUDE_CONFIG_DIR' in env).toBe(false);
        });
        (0, vitest_1.it)('should let a blank value remove an inherited process.env value', () => {
            process.env.INHERITED_TO_CLEAR = '/inherited';
            try {
                const env = (0, envBuilder_1.buildChildProcessEnv)({ INHERITED_TO_CLEAR: '' }, false, undefined);
                (0, vitest_1.expect)('INHERITED_TO_CLEAR' in env).toBe(false);
            }
            finally {
                delete process.env.INHERITED_TO_CLEAR;
            }
        });
        (0, vitest_1.it)('should handle very long values', () => {
            const longValue = 'x'.repeat(10000);
            const globalVars = {
                LONG_VAR: longValue,
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            (0, vitest_1.expect)(env.LONG_VAR).toBe(longValue);
        });
        (0, vitest_1.it)('should handle special characters in values', () => {
            const globalVars = {
                SPECIAL_CHARS: 'value!@#$%^&*()',
                SPACES: 'value with spaces',
                NEWLINES: 'line1\nline2\nline3',
                QUOTES: 'value with "quotes" and \'apostrophes\'',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            (0, vitest_1.expect)(env.SPECIAL_CHARS).toBe('value!@#$%^&*()');
            (0, vitest_1.expect)(env.SPACES).toBe('value with spaces');
            (0, vitest_1.expect)(env.NEWLINES).toBe('line1\nline2\nline3');
            (0, vitest_1.expect)(env.QUOTES).toBe('value with "quotes" and \'apostrophes\'');
        });
        (0, vitest_1.it)('should handle keys with special characters', () => {
            const globalVars = {
                VAR_WITH_UNDERSCORE: 'value1',
                'VAR-WITH-DASH': 'value2', // This is unusual but possible
                VAR123: 'value3',
            };
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            (0, vitest_1.expect)(env.VAR_WITH_UNDERSCORE).toBe('value1');
            (0, vitest_1.expect)(env['VAR-WITH-DASH']).toBe('value2');
            (0, vitest_1.expect)(env.VAR123).toBe('value3');
        });
        (0, vitest_1.it)('should handle null and undefined gracefully', () => {
            // These should not crash
            (0, vitest_1.expect)(() => (0, envBuilder_1.buildChildProcessEnv)(undefined, undefined, undefined)).not.toThrow();
            (0, vitest_1.expect)(() => (0, envBuilder_1.buildChildProcessEnv)({}, false, {})).not.toThrow();
        });
        (0, vitest_1.it)('should handle very large number of variables', () => {
            const globalVars = {};
            for (let i = 0; i < 100; i++) {
                globalVars[`VAR_${i}`] = `value_${i}`;
            }
            const env = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            for (let i = 0; i < 100; i++) {
                (0, vitest_1.expect)(env[`VAR_${i}`]).toBe(`value_${i}`);
            }
        });
    });
    (0, vitest_1.describe)('Test 2.10: Isolation Between Calls', () => {
        (0, vitest_1.it)('should not mutate input objects', () => {
            const globalVars = {
                VAR: 'value',
            };
            const globalVarsCopy = { ...globalVars };
            (0, envBuilder_1.buildChildProcessEnv)(undefined, false, globalVars);
            (0, vitest_1.expect)(globalVars).toEqual(globalVarsCopy);
        });
        (0, vitest_1.it)('should not share state between calls', () => {
            const env1 = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, { VAR1: 'value1' });
            const env2 = (0, envBuilder_1.buildChildProcessEnv)(undefined, false, { VAR2: 'value2' });
            (0, vitest_1.expect)(env1.VAR1).toBe('value1');
            (0, vitest_1.expect)(env1.VAR2).toBeUndefined();
            (0, vitest_1.expect)(env2.VAR2).toBe('value2');
            (0, vitest_1.expect)(env2.VAR1).toBeUndefined();
        });
    });
    (0, vitest_1.describe)('collectMaestroEnvVars', () => {
        (0, vitest_1.it)('returns an empty object when no inputs are provided', () => {
            (0, vitest_1.expect)((0, envBuilder_1.collectMaestroEnvVars)()).toEqual({});
        });
        (0, vitest_1.it)('merges global and custom env vars with custom taking precedence', () => {
            const result = (0, envBuilder_1.collectMaestroEnvVars)({ DEBUG: 'global', PROXY: 'http://global' }, { DEBUG: 'session' });
            (0, vitest_1.expect)(result).toEqual({ DEBUG: 'session', PROXY: 'http://global' });
        });
        (0, vitest_1.it)('expands ~/ paths in both global and custom values', () => {
            const result = (0, envBuilder_1.collectMaestroEnvVars)({ WORKSPACE: '~/work' }, { CACHE_DIR: '~/cache' });
            (0, vitest_1.expect)(result.WORKSPACE).toBe(path.join(os.homedir(), 'work'));
            (0, vitest_1.expect)(result.CACHE_DIR).toBe(path.join(os.homedir(), 'cache'));
        });
        (0, vitest_1.it)('reports MAESTRO_QUERY_SOURCE only when the caller resolved one', () => {
            // The list mirrors what the process actually received, so terminal PTYs
            // (which never get the marker) must not advertise it.
            (0, vitest_1.expect)((0, envBuilder_1.collectMaestroEnvVars)(undefined, undefined, false).MAESTRO_QUERY_SOURCE).toBe(undefined);
            (0, vitest_1.expect)((0, envBuilder_1.collectMaestroEnvVars)(undefined, undefined, false, 'cue').MAESTRO_QUERY_SOURCE).toBe('cue');
        });
        (0, vitest_1.it)('includes MAESTRO_SESSION_RESUMED only when isResuming is true', () => {
            (0, vitest_1.expect)((0, envBuilder_1.collectMaestroEnvVars)(undefined, undefined, false).MAESTRO_SESSION_RESUMED).toBeUndefined();
            (0, vitest_1.expect)((0, envBuilder_1.collectMaestroEnvVars)(undefined, undefined, true).MAESTRO_SESSION_RESUMED).toBe('1');
        });
        (0, vitest_1.it)('does not include inherited process env', () => {
            process.env.SOMETHING_INHERITED = 'inherited';
            const result = (0, envBuilder_1.collectMaestroEnvVars)({ ONLY_GLOBAL: 'g' });
            (0, vitest_1.expect)(result).toEqual({ ONLY_GLOBAL: 'g' });
        });
        (0, vitest_1.it)('omits blank values, because the process never received them', () => {
            // This list is what the Process Details modal shows. A blank is dropped at
            // spawn time, so reporting it here would describe a variable the running
            // process does not actually have.
            const result = (0, envBuilder_1.collectMaestroEnvVars)({ BLANK: '', PADDED: '  ', KEPT: 'v' });
            (0, vitest_1.expect)(result).toEqual({ KEPT: 'v' });
        });
        (0, vitest_1.it)('lets a blank session value cancel a global one', () => {
            // Same merge-then-strip ordering as buildChildProcessEnv: strip before the
            // merge and the global value would survive a session-level blank.
            const result = (0, envBuilder_1.collectMaestroEnvVars)({ DEBUG: 'global' }, { DEBUG: '' });
            (0, vitest_1.expect)(result).toEqual({});
        });
    });
});
