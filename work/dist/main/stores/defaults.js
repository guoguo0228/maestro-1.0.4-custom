"use strict";
/**
 * Store Default Values
 *
 * Centralized default values for all stores.
 * Separated for easy modification and testing.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AGENT_SESSION_ORIGINS_DEFAULTS = exports.CLAUDE_SESSION_ORIGINS_DEFAULTS = exports.WINDOW_STATE_DEFAULTS = exports.AGENT_CAPABILITIES_DEFAULTS = exports.AGENT_CONFIGS_DEFAULTS = exports.GROUPS_DEFAULTS = exports.SESSIONS_DEFAULTS = exports.SETTINGS_DEFAULTS = void 0;
exports.getDefaultShell = getDefaultShell;
exports.resolveConfiguredShell = resolveConfiguredShell;
const path_1 = __importDefault(require("path"));
const platformDetection_1 = require("../../shared/platformDetection");
const fontStack_1 = require("../../shared/fontStack");
const encoreFeatureDefaults_1 = require("../../shared/encoreFeatureDefaults");
const retention_1 = require("../../shared/cue/retention");
// ============================================================================
// Utility Functions for Defaults
// ============================================================================
/**
 * Get the default shell based on the current platform.
 */
function getDefaultShell() {
    // Windows: $SHELL doesn't exist; default to PowerShell
    if ((0, platformDetection_1.isWindows)()) {
        return 'powershell';
    }
    // Unix: Respect user's configured login shell from $SHELL
    const shellPath = process.env.SHELL;
    if (shellPath) {
        const shellName = path_1.default.basename(shellPath);
        // Valid Unix shell IDs from shellDetector.ts
        if (['bash', 'zsh', 'fish', 'sh', 'tcsh'].includes(shellName)) {
            return shellName;
        }
    }
    // Fallback to the platform's default shell
    return process.platform === 'darwin' ? 'zsh' : 'bash';
}
/**
 * The shell a one-off command actually runs in: the user's explicit custom
 * shell path when they set one, otherwise their selected shell, otherwise the
 * platform default.
 *
 * Shared because `process:runCommand` and AI command mode must agree. The
 * suggestion prompt names this shell to the model, so if the two ever resolved
 * differently the model would be told `zsh` while the command ran under
 * PowerShell - and the answer would be syntactically wrong through no fault of
 * the model.
 */
function resolveConfiguredShell(store) {
    const customShellPath = store.get('customShellPath', '');
    if (customShellPath && customShellPath.trim())
        return customShellPath.trim();
    return store.get('defaultShell', getDefaultShell());
}
// ============================================================================
// Store Defaults
// ============================================================================
exports.SETTINGS_DEFAULTS = {
    activeThemeId: 'dracula',
    shortcuts: {},
    fontSize: 14,
    fontFamily: fontStack_1.MAESTRO_FONT_STACK,
    terminalFontFamily: '',
    chatFontFamily: '',
    filePreviewFontFamily: '',
    fileEditorFontFamily: '',
    documentGraphFontFamily: '',
    chatFontSize: 0,
    terminalFontSize: 0,
    filePreviewFontSize: 0,
    fileEditorFontSize: 0,
    documentGraphFontSize: 0,
    fontZoom: 1,
    // The user's own saved fonts and sizes, so the Factory Reset presets are
    // safe to try. Null until they save one. See shared/typographySnapshot.ts.
    typographySnapshot: null,
    typographyPromptSeen: false,
    themePromptSeen: false,
    updatesPromptSeen: false,
    agentPowersPromptSeen: false,
    hasPriorInstallation: false,
    customFonts: [],
    mediaPlaybackRate: 1,
    mediaPlayerFloatRect: null,
    mediaPlayerQueue: null,
    feedbackAccountKey: null,
    logLevel: 'info',
    defaultShell: getDefaultShell(),
    webAuthEnabled: false,
    webAuthToken: null,
    persistentWebLink: false,
    webInterfaceAutoStart: false,
    webInterfaceUseCustomPort: false,
    webInterfaceCustomPort: 8080,
    sshRemotes: [],
    defaultSshRemoteId: null,
    sshRemoteIgnorePatterns: ['.git', '.*cache*'],
    sshRemoteHonorGitignore: false,
    installationId: null,
    wakatimeEnabled: false,
    wakatimeApiKey: '',
    wakatimeDetailedTracking: false,
    totalActiveTimeMs: 0,
    delegationMilestone: 0,
    lastSelectedPromptId: null,
    modalSizes: {},
    concertoStageFloating: false,
    concertoStagePosition: null,
    spellCheck: false,
    usageRefreshIntervals: {},
    annotatorPenColor: '#9146FF',
    annotatorPenSize: 10,
    annotatorThinning: 0.5,
    annotatorSmoothing: 0.5,
    annotatorStreamline: 0.5,
    annotatorTaperStart: 0,
    annotatorTaperEnd: 0,
    annotatorTextColor: '#9146FF',
    annotatorTextSize: 24,
    annotatorTextFont: 'sans-serif',
    annotatorTextBgColor: '',
    globalShowHotkey: [],
    // Utility agent for auxiliary tasks (tab naming, context grooming); null = use session agent
    utilityAgentId: null,
    utilityModelId: null,
    // Coworking: agent ids allowed to use browser interaction tools (empty = all off)
    coworkingBrowserInteraction: [],
    // Coworking: per-agent browser-interaction per-call confirm policy (off|dangerous|all; default dangerous)
    coworkingBrowserInteractionConfirm: {},
    // Coworking: opt-in background webview host for cross-session browser access + LRU cap
    coworkingBackgroundBrowsers: false,
    coworkingBackgroundBrowsersLimit: 2,
    // Auto-resume agents that paused on a token/API/credit limit
    autoResumeOnLimit: true,
    autoResumeCheckIntervalHours: 2,
    autoResumeGiveUpDays: 7,
    // Main-side gates (Cue engine boot start, stats recording) read this raw, so
    // it must match the renderer's defaults. See shared/encoreFeatureDefaults.ts.
    encoreFeatures: { ...encoreFeatureDefaults_1.ENCORE_FEATURE_DEFAULTS },
    cueHistoryRetentionDays: retention_1.DEFAULT_CUE_HISTORY_RETENTION_DAYS,
    groupCueEntries: true,
};
exports.SESSIONS_DEFAULTS = {
    sessions: [],
};
exports.GROUPS_DEFAULTS = {
    groups: [],
};
exports.AGENT_CONFIGS_DEFAULTS = {
    configs: {},
};
exports.AGENT_CAPABILITIES_DEFAULTS = {
    snapshots: {},
};
exports.WINDOW_STATE_DEFAULTS = {
    width: 1400,
    height: 900,
    isMaximized: false,
    isFullScreen: false,
};
exports.CLAUDE_SESSION_ORIGINS_DEFAULTS = {
    origins: {},
};
exports.AGENT_SESSION_ORIGINS_DEFAULTS = {
    origins: {},
};
