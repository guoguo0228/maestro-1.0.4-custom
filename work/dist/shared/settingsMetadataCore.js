"use strict";
/**
 * Shell and Logging settings metadata.
 *
 * Part of the settingsMetadata.ts domain-file split, mirroring the
 * settingsStore.ts slice decomposition (see settingsAnnotatorSlice.ts
 * for that pattern).
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CORE_SETTINGS_METADATA = void 0;
const path_1 = __importDefault(require("path"));
const platformDetection_1 = require("./platformDetection");
const history_1 = require("./history");
function getDefaultShell() {
    if ((0, platformDetection_1.isWindows)()) {
        return 'powershell';
    }
    const shellPath = process.env.SHELL;
    if (shellPath) {
        const shellName = path_1.default.basename(shellPath);
        if (['bash', 'zsh', 'fish', 'sh', 'tcsh'].includes(shellName)) {
            return shellName;
        }
    }
    return 'bash';
}
exports.CORE_SETTINGS_METADATA = {
    // --- Utility Agent ---
    // Auxiliary work (tab naming, context grooming) does not need the session's
    // own agent. Both null keeps the previous behavior exactly.
    utilityAgentId: {
        description: 'Agent to use for auxiliary tasks (tab naming, context grooming). When null, uses the session agent.',
        type: 'string',
        default: null,
        category: 'advanced',
    },
    utilityModelId: {
        description: 'Model override for the utility agent. When null, uses the agent default model.',
        type: 'string',
        default: null,
        category: 'advanced',
    },
    allowConcurrentSend: {
        description: 'Allow `maestro-cli dispatch --force` to write into a tab that is itself mid-turn. Off by default because two answers interleave in one conversation. An idle tab of a busy agent needs no setting: it runs its own turn in parallel.',
        type: 'boolean',
        default: false,
        category: 'advanced',
    },
    // --- Shell ---
    defaultShell: {
        description: 'Default shell for terminal sessions. Auto-detected from $SHELL on Unix, PowerShell on Windows.',
        type: 'string',
        default: getDefaultShell(),
        category: 'shell',
    },
    customShellPath: {
        description: 'Custom path to shell binary. Overrides defaultShell when set.',
        type: 'string',
        default: '',
        category: 'shell',
    },
    shellArgs: {
        description: 'Additional arguments passed to the shell on startup.',
        type: 'string',
        default: '',
        category: 'shell',
    },
    shellEnvVars: {
        description: 'Extra environment variables injected into shell sessions. Object mapping names to values.',
        type: 'object',
        default: {},
        category: 'shell',
    },
    shellEnvVarsDisabled: {
        description: 'Parked environment variables the user switched off in Settings. Same shape as shellEnvVars, but never injected into any process - the editor keeps them here so a variable can be turned back on without retyping it.',
        type: 'object',
        default: {},
        category: 'shell',
    },
    ghPath: {
        description: 'Custom path to the GitHub CLI (gh) binary.',
        type: 'string',
        default: '',
        category: 'shell',
    },
    // --- Logging ---
    logLevel: {
        description: 'Minimum log level for the system log viewer. Values: debug, info, warn, error.',
        type: 'string',
        default: 'info',
        category: 'logging',
    },
    maxLogBuffer: {
        description: 'Maximum number of entries kept per agent in History, and in memory for the system log viewer. Values: 1000, 5000, 10000, 25000, 50000.',
        type: 'number',
        default: history_1.MAX_ENTRIES_PER_SESSION,
        category: 'logging',
    },
    maxOutputLines: {
        description: 'Maximum lines of agent output displayed per message before truncation.',
        type: 'number',
        default: Infinity,
        category: 'logging',
    },
    logViewerSelectedLevels: {
        description: 'Which log levels are visible in the log viewer filter.',
        type: 'array',
        default: ['debug', 'info', 'warn', 'error', 'toast'],
        category: 'logging',
    },
};
