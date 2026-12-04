"use strict";
// src/main/process-manager/spawners/ChildProcessSpawner.ts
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
exports.ChildProcessSpawner = void 0;
exports.stopOwned = stopOwned;
const child_process_1 = require("child_process");
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const logger_1 = require("../../utils/logger");
const processTree_1 = require("../../utils/processTree");
const deepseek_harness_models_1 = require("../../agents/deepseek-harness-models");
const constants_1 = require("../../constants");
const parsers_1 = require("../../parsers");
const agents_1 = require("../../agents");
const definitions_1 = require("../../agents/definitions");
const StdoutHandler_1 = require("../handlers/StdoutHandler");
const StderrHandler_1 = require("../handlers/StderrHandler");
const ExitHandler_1 = require("../handlers/ExitHandler");
const envBuilder_1 = require("../utils/envBuilder");
const querySource_1 = require("../../../shared/querySource");
const claudeCostTracker_1 = require("../../../shared/claudeCostTracker");
const imageUtils_1 = require("../utils/imageUtils");
const streamJsonBuilder_1 = require("../utils/streamJsonBuilder");
const argvNulBytes_1 = require("../utils/argvNulBytes");
const promptArgvLimit_1 = require("../utils/promptArgvLimit");
const shellEscape_1 = require("../utils/shellEscape");
const stdioCloseWatchdog_1 = require("../utils/stdioCloseWatchdog");
const ssh_remote_signal_1 = require("../../utils/ssh-remote-signal");
const platformDetection_1 = require("../../../shared/platformDetection");
const sentry_1 = require("../../utils/sentry");
const generation_1 = require("../generation");
const stoppedOwnedChildren = new WeakSet();
/**
 * Synchronously terminate an owned child process tree (parent + all descendants).
 * Idempotent and safe against already-exited processes or null/invalid handles.
 */
function stopOwned(child, reason, context = {}) {
    try {
        if (!child || typeof child !== 'object') {
            return false;
        }
        const pid = child.pid;
        if (!Number.isInteger(pid) || pid <= 0) {
            return false;
        }
        if (stoppedOwnedChildren.has(child)) {
            return true;
        }
        stoppedOwnedChildren.add(child);
        (0, processTree_1.killProcessTreeNow)(pid, {
            sessionId: context.sessionId || 'headless',
            label: reason || 'stopOwned',
        });
        return true;
    }
    catch {
        return false;
    }
}

/**
 * Handles spawning of child processes (non-PTY).
 * Used for AI agents in batch mode and interactive mode.
 */
class ChildProcessSpawner {
    constructor(processes, emitter, bufferManager) {
        this.processes = processes;
        this.emitter = emitter;
        this.bufferManager = bufferManager;
        this.stdoutHandler = new StdoutHandler_1.StdoutHandler({
            processes: this.processes,
            emitter: this.emitter,
            bufferManager: this.bufferManager,
        });
        this.stderrHandler = new StderrHandler_1.StderrHandler({
            processes: this.processes,
            emitter: this.emitter,
        });
        this.exitHandler = new ExitHandler_1.ExitHandler({
            processes: this.processes,
            emitter: this.emitter,
            bufferManager: this.bufferManager,
        });
    }
    /**
     * Prepare resolved argv, prompt/stdin delivery flags, temp images, and env
     * cleanly before OS spawn (shared between `spawn` and `spawnHeadless`).
     */
    _prepareSpawnInputs(config) {
        const { sessionId, toolType, cwd, command, args: sourceArgs, prompt, images, imageArgs, imagePromptBuilder, promptArgs, contextWindow, ompModelCatalogKey, customEnvVars, shellEnvVars, noPromptSeparator, sendPromptViaStdin, } = config;
        let args = sourceArgs;
        if (toolType === 'deepseek-harness' &&
            !config.sshRemoteId &&
            !config.sshRemoteCommand &&
            !config.sshStdinScript) {
            const patches = [];
            const model = customEnvVars?.MAESTRO_DSH_MODEL;
            if (model || customEnvVars?.MAESTRO_DSH_EFFORT || args.includes('--session-id')) {
                patches.push('--patch', (0, deepseek_harness_models_1.dshPatch)('run', model?.startsWith('openai/'), customEnvVars?.DSH_HOME));
            }
            if (constants_1.REGEX_MODERATOR_SESSION.test(sessionId)) {
                patches.push('--patch', (0, deepseek_harness_models_1.dshPatch)('moderator'));
            }
            args = [...patches, ...args];
        }
        const hasImages = images && images.length > 0;
        const capabilities = (0, agents_1.getAgentCapabilities)(toolType);
        const argsHaveInputStreamJson = args.some((arg, i) => arg === 'stream-json' && i > 0 && args[i - 1] === '--input-format');
        const promptTooLongForArgv = !!prompt &&
            !hasImages &&
            !(0, platformDetection_1.isWindows)() &&
            !sendPromptViaStdin &&
            !argsHaveInputStreamJson &&
            !config.sendPromptViaStdinRaw &&
            !config.promptAlreadyInArgs &&
            !config.sshStdinScript &&
            !config.sshRemoteCommand &&
            !config.sshRemoteId &&
            capabilities.supportsPromptViaStdin &&
            (0, promptArgvLimit_1.promptExceedsPosixArgvLimit)(prompt);
        const sendPromptViaStdinRaw = !!config.sendPromptViaStdinRaw || promptTooLongForArgv;
        if (promptTooLongForArgv) {
            logger_1.logger.info('[ProcessManager] Prompt too long for argv, sending via stdin', 'ProcessManager', {
                sessionId,
                toolType,
                promptLength: prompt?.length,
            });
        }
        const promptViaStdin = sendPromptViaStdin || sendPromptViaStdinRaw || argsHaveInputStreamJson;
        let finalArgs;
        let tempImageFiles = [];
        let effectivePrompt = prompt;
        let promptAddedToArgs = !!config.promptAlreadyInArgs;
        if (hasImages && prompt && capabilities.supportsStreamJsonInput) {
            const needsInputFormat = !args.includes('--input-format')
                ? ['--input-format', 'stream-json']
                : [];
            finalArgs = [...args, ...needsInputFormat];
        }
        else if (hasImages && prompt && (imageArgs || imagePromptBuilder)) {
            finalArgs = [...args];
            tempImageFiles = [];
            for (let i = 0; i < images.length; i++) {
                const tempPath = (0, imageUtils_1.saveImageToTempFile)(images[i], i);
                if (tempPath) {
                    tempImageFiles.push(tempPath);
                }
            }
            const isResumeWithPromptEmbed = capabilities.imageResumeMode === 'prompt-embed' && args.some((a) => a === 'resume');
            const shouldEmbedImagesInPrompt = !!imagePromptBuilder || isResumeWithPromptEmbed;
            if (shouldEmbedImagesInPrompt) {
                const imagePrefix = imagePromptBuilder
                    ? imagePromptBuilder(tempImageFiles)
                    : (0, imageUtils_1.buildImagePromptPrefix)(tempImageFiles);
                effectivePrompt = imagePrefix + prompt;
                if (!promptViaStdin) {
                    if (promptArgs) {
                        finalArgs = [...finalArgs, ...promptArgs(effectivePrompt)];
                    }
                    else if (noPromptSeparator) {
                        finalArgs = [...finalArgs, effectivePrompt];
                    }
                    else {
                        finalArgs = [...finalArgs, '--', effectivePrompt];
                    }
                    promptAddedToArgs = true;
                }
                logger_1.logger.debug('[ProcessManager] Embedded image paths in prompt', 'ProcessManager', {
                    sessionId,
                    imageCount: images.length,
                    tempFiles: tempImageFiles,
                    embedMode: imagePromptBuilder ? 'prompt-builder' : 'resume-prompt-embed',
                    promptViaStdin,
                });
            }
            else {
                for (const tempPath of tempImageFiles) {
                    if (!imageArgs) {
                        continue;
                    }
                    finalArgs = [...finalArgs, ...imageArgs(tempPath)];
                }
                if (!promptViaStdin) {
                    if (promptArgs) {
                        finalArgs = [...finalArgs, ...promptArgs(prompt)];
                    }
                    else if (noPromptSeparator) {
                        finalArgs = [...finalArgs, prompt];
                    }
                    else {
                        finalArgs = [...finalArgs, '--', prompt];
                    }
                    promptAddedToArgs = true;
                }
                logger_1.logger.debug('[ProcessManager] Using file-based image args', 'ProcessManager', {
                    sessionId,
                    imageCount: images.length,
                    tempFiles: tempImageFiles,
                    promptViaStdin,
                });
            }
        }
        else if (prompt && !promptViaStdin && !promptAddedToArgs) {
            if (promptArgs) {
                finalArgs = [...args, ...promptArgs(prompt)];
            }
            else if (noPromptSeparator) {
                finalArgs = [...args, prompt];
            }
            else {
                finalArgs = [...args, '--', prompt];
            }
            promptAddedToArgs = true;
        }
        else {
            finalArgs = args;
        }
        if (sendPromptViaStdinRaw &&
            effectivePrompt &&
            !config.sshStdinScript &&
            !config.promptAlreadyInArgs) {
            const stdinPromptArgs = (0, definitions_1.getAgentDefinition)(toolType)?.stdinPromptArgs;
            if (stdinPromptArgs)
                finalArgs = [...finalArgs, ...stdinPromptArgs];
        }
        const nulSafe = (0, argvNulBytes_1.stripNulBytesFromArgs)(finalArgs);
        if (nulSafe.stripped > 0) {
            finalArgs = nulSafe.args;
            logger_1.logger.warn('[ProcessManager] Dropped NUL bytes from agent arguments', 'ProcessManager', {
                sessionId,
                toolType,
                strippedCount: nulSafe.stripped,
            });
        }
        const isResuming = args.some((arg) => arg === '--resume' || arg.startsWith('--resume=')) ||
            args.includes('--session');
        const env = (0, envBuilder_1.buildChildProcessEnv)(customEnvVars, isResuming, shellEnvVars, config.extraPathDirs, config.querySource);
        return {
            sessionId,
            toolType,
            cwd,
            command,
            args,
            finalArgs,
            effectivePrompt,
            tempImageFiles,
            promptAddedToArgs,
            sendPromptViaStdinRaw,
            promptViaStdin,
            argsHaveInputStreamJson,
            isResuming,
            env,
            hasImages,
            images,
            imageArgs,
            contextWindow,
            ompModelCatalogKey,
            customEnvVars,
            shellEnvVars,
        };
    }

    /**
     * Register a spawned ChildProcess in `this.processes`, attach stdio/exit handlers,
     * and deliver stdin/stream-json prompts (shared between `spawn` and `spawnHeadless`).
     */
    _attachAndRegisterProcess(config, ctx, childProcess, spawnCommand, extraManagedFields = {}) {
        const {
            sessionId,
            toolType,
            cwd,
            command,
            args,
            finalArgs,
            effectivePrompt,
            tempImageFiles,
            promptAddedToArgs,
            sendPromptViaStdinRaw,
            argsHaveInputStreamJson,
            isResuming,
            env,
            hasImages,
            images,
            contextWindow,
            ompModelCatalogKey,
            customEnvVars,
            shellEnvVars,
        } = ctx;

        logger_1.logger.debug('[ProcessManager] Child process spawned', 'ProcessManager', {
            sessionId,
            pid: childProcess.pid,
            hasStdout: !!childProcess.stdout,
            hasStderr: !!childProcess.stderr,
            hasStdin: !!childProcess.stdin,
            killed: childProcess.killed,
            exitCode: childProcess.exitCode,
        });
        const isBatchMode = !!config.prompt;
        const cliArgs = promptAddedToArgs ? args : finalArgs;
        const argsContain = (pattern) => cliArgs.some((arg) => arg.includes(pattern));
        const argsHaveFlagValue = (flag, value) => cliArgs.some((arg, index) => arg === `${flag}=${value}` || (arg === flag && cliArgs[index + 1] === value));
        const outputParser = (0, parsers_1.createOutputParser)(toolType) || undefined;
        const resumeSessionId = config.agentSessionId ?? resumeIdFromArgs(args);
        if (toolType === 'claude-code' && resumeSessionId && outputParser?.primeResumedSession) {
            outputParser.primeResumedSession(resumeSessionId, (0, claudeCostTracker_1.readClaudeTurnBaseline)({
                resumeSessionId,
                cwd,
                env,
                homeDir: os.homedir(),
                remote: !!config.sshRemoteId,
            }));
        }
        const isStreamJsonMode = argsContain('stream-json') ||
            argsContain('--json') ||
            argsHaveFlagValue('--format', 'json') ||
            argsHaveFlagValue('--output-format', 'json') ||
            (hasImages && !!config.prompt) ||
            !!config.sendPromptViaStdin ||
            !!config.sshStdinScript ||
            !!outputParser;
        logger_1.logger.debug('[ProcessManager] Output parser lookup', 'ProcessManager', {
            sessionId,
            toolType,
            hasParser: !!outputParser,
            parserId: outputParser?.agentId,
            isStreamJsonMode,
            isBatchMode,
            hasSshStdinScript: !!config.sshStdinScript,
            command: config.command,
            argsCount: finalArgs.length,
        });
        const sshRemotePidFile = config.sshStdinScript && (0, ssh_remote_signal_1.sshConnectionArgs)(finalArgs) ? (0, ssh_remote_signal_1.newRemotePidFilePath)() : undefined;
        const managedProcess = {
            sessionId,
            toolType,
            childProcess,
            cwd,
            pid: childProcess.pid || -1,
            isTerminal: false,
            isBatchMode,
            isStreamJsonMode,
            jsonBuffer: isBatchMode ? '' : undefined,
            startTime: Date.now(),
            outputParser,
            stderrBuffer: '',
            stdoutBuffer: '',
            contextWindow,
            ompModelCatalogKey,
            tempImageFiles: tempImageFiles.length > 0 ? tempImageFiles : undefined,
            command,
            args: finalArgs,
            querySource: config.querySource,
            tabId: config.tabId,
            projectPath: config.projectPath,
            sshRemoteId: config.sshRemoteId,
            sshRemoteHost: config.sshRemoteHost,
            sshRemoteCommand: config.sshRemoteCommand,
            sshRemotePidFile,
            agentSessionId: config.agentSessionId,
            maestroEnvVars: (0, envBuilder_1.collectMaestroEnvVars)(shellEnvVars, customEnvVars, isResuming, config.querySource ?? querySource_1.DEFAULT_QUERY_SOURCE),
            ...extraManagedFields,
        };
        managedProcess.spawnGeneration = (0, generation_1.nextSpawnGeneration)(sessionId);
        this.processes.set(sessionId, managedProcess);
        const isSuperseded = () => (0, generation_1.isSupersededGeneration)(sessionId, managedProcess.spawnGeneration);
        logger_1.logger.debug('[ProcessManager] Setting up stdout/stderr/exit handlers', 'ProcessManager', {
            sessionId,
            hasStdout: childProcess.stdout ? 'exists' : 'null',
            hasStderr: childProcess.stderr ? 'exists' : 'null',
        });
        if (childProcess.stdin) {
            childProcess.stdin.on('error', (err) => {
                const errorCode = err.code;
                if (errorCode === 'EPIPE') {
                    logger_1.logger.debug('[ProcessManager] stdin EPIPE - process closed before write completed', 'ProcessManager', { sessionId });
                }
                else {
                    logger_1.logger.error('[ProcessManager] stdin error', 'ProcessManager', {
                        sessionId,
                        error: String(err),
                        code: errorCode,
                    });
                }
            });
        }
        if (childProcess.stdout) {
            logger_1.logger.debug('[ProcessManager] Attaching stdout data listener', 'ProcessManager', {
                sessionId,
            });
            childProcess.stdout.setEncoding('utf8');
            childProcess.stdout.on('error', (err) => {
                logger_1.logger.error('[ProcessManager] stdout error', 'ProcessManager', {
                    sessionId,
                    error: String(err),
                });
            });
            childProcess.stdout.on('data', (data) => {
                if (isSuperseded())
                    return;
                const output = data.toString();
                try {
                    this.emitter.emit('raw-stdout', sessionId, output);
                }
                catch (err) {
                    void (0, sentry_1.captureException)(err);
                    logger_1.logger.error('[ProcessManager] raw-stdout listener error', 'ProcessManager', {
                        sessionId,
                        error: String(err),
                    });
                }
                this.stdoutHandler.handleData(sessionId, output);
            });
        }
        else {
            logger_1.logger.warn('[ProcessManager] childProcess.stdout is null', 'ProcessManager', {
                sessionId,
            });
        }
        if (childProcess.stderr) {
            logger_1.logger.debug('[ProcessManager] Attaching stderr data listener', 'ProcessManager', {
                sessionId,
            });
            childProcess.stderr.setEncoding('utf8');
            childProcess.stderr.on('error', (err) => {
                logger_1.logger.error('[ProcessManager] stderr error', 'ProcessManager', {
                    sessionId,
                    error: String(err),
                });
            });
            childProcess.stderr.on('data', (data) => {
                if (isSuperseded())
                    return;
                const stderrData = data.toString();
                this.stderrHandler.handleData(sessionId, stderrData);
            });
        }
        childProcess.on('close', (code, signal) => {
            const exitCode = code !== null ? code : (signal ? null : 0);
            if (isSuperseded()) {
                logger_1.logger.warn('[ProcessManager] Ignoring exit from superseded process', 'ProcessManager', {
                    sessionId,
                    pid: childProcess.pid,
                    exitCode,
                    signal: signal || null,
                });
                return;
            }
            void this.exitHandler.handleExit(sessionId, exitCode, managedProcess, signal).catch((err) => {
                void (0, sentry_1.captureException)(err);
                logger_1.logger.error('[ProcessManager] handleExit threw', 'ProcessManager', {
                    sessionId,
                    error: String(err),
                });
                if (this.processes.get(sessionId) === managedProcess) {
                    this.processes.delete(sessionId);
                    this.emitter.emit('exit', sessionId, exitCode, signal);
                }
            });
        });
        (0, stdioCloseWatchdog_1.armStdioCloseWatchdog)(childProcess, {
            onForceClose: () => {
                logger_1.logger.warn('[ProcessManager] stdio still open after exit, forcing close', 'ProcessManager', { sessionId, pid: childProcess.pid });
                if (sshRemotePidFile) {
                    (0, ssh_remote_signal_1.signalRemoteAgent)({ sshCommand: command, sshArgs: finalArgs, pidFile: sshRemotePidFile, sessionId }, 'terminate');
                }
            },
        });
        childProcess.on('error', (error) => {
            if (isSuperseded()) {
                logger_1.logger.warn('[ProcessManager] Ignoring error from superseded process', 'ProcessManager', {
                    sessionId,
                    pid: childProcess.pid,
                    error: String(error),
                });
                return;
            }
            this.exitHandler.handleError(sessionId, error);
        });
        if (config.sshStdinScript && childProcess.stdin) {
            logger_1.logger.debug('[ProcessManager] Sending SSH stdin script', 'ProcessManager', {
                sessionId,
                scriptLength: config.sshStdinScript.length,
            });
            childProcess.stdin.write(sshRemotePidFile
                ? (0, ssh_remote_signal_1.withRemotePidRecord)(config.sshStdinScript, sshRemotePidFile)
                : config.sshStdinScript);
            childProcess.stdin.end();
        }
        else if (sendPromptViaStdinRaw && effectivePrompt && childProcess.stdin) {
            logger_1.logger.debug('[ProcessManager] Sending raw prompt via stdin', 'ProcessManager', {
                sessionId,
                promptLength: effectivePrompt.length,
            });
            childProcess.stdin.write(effectivePrompt);
            childProcess.stdin.end();
        }
        else if (isStreamJsonMode && effectivePrompt && !promptAddedToArgs && childProcess.stdin) {
            const streamJsonMessage = toolType === 'antigravity' && argsHaveInputStreamJson
                ? JSON.stringify({ event: 'user', message: { content: effectivePrompt } })
                : (0, streamJsonBuilder_1.buildStreamJsonMessage)(effectivePrompt, images || []);
            logger_1.logger.debug('[ProcessManager] Sending stream-json message via stdin', 'ProcessManager', {
                sessionId,
                messageLength: streamJsonMessage.length,
                imageCount: (images || []).length,
                hasImages: !!(images && images.length > 0),
            });
            childProcess.stdin.write(streamJsonMessage + '\n');
            childProcess.stdin.end();
        }
        else if (isBatchMode) {
            logger_1.logger.debug('[ProcessManager] Closing stdin for batch mode', 'ProcessManager', {
                sessionId,
            });
            childProcess.stdin?.end();
        }
        return { pid: childProcess.pid || -1, success: true };
    }

    /**
     * Spawn a headless, shell-free child process supervised by a caller-supplied
     * watchdog (`startWithWatchdog({ spawnOwned, stopOwned })`). The watchdog attaches
     * stderr/timeout listeners synchronously before control returns, ensuring no early
     * `--mode auto` warnings or child processes escape supervision.
     */
    spawnHeadless(config, startWithWatchdog) {
        if (typeof startWithWatchdog !== 'function') {
            throw new TypeError('spawnHeadless requires a startWithWatchdog callback');
        }
        const ctx = this._prepareSpawnInputs({ ...config, runInShell: false });
        const { sessionId, toolType, cwd, command, args, finalArgs, env, hasImages, imageArgs, tempImageFiles } = ctx;
        const spawnConfigLogFn = (0, platformDetection_1.isWindows)() ? logger_1.logger.info.bind(logger_1.logger) : logger_1.logger.debug.bind(logger_1.logger);
        spawnConfigLogFn('[ProcessManager] spawnHeadless() config', 'ProcessManager', {
            sessionId,
            toolType,
            platform: process.platform,
            hasPrompt: !!config.prompt,
            promptLength: config.prompt?.length,
            hasImages,
            hasImageArgs: !!imageArgs,
            tempImageFilesCount: tempImageFiles.length,
            command,
            commandHasExtension: path.extname(command).length > 0,
            baseArgsCount: args.length,
            finalArgsCount: finalArgs.length,
        });

        let spawnedChild = null;
        let spawnedArgs = finalArgs;
        let stoppedReason = null;

        const isUserStopReason = (reason) => !reason || reason === 'cancelled' || reason === 'stopped';
        const stopOwnedFn = (targetChild, reason) => {
            const victim = targetChild || spawnedChild;
            stoppedReason = reason || stoppedReason || 'stopped';
            const userStop = isUserStopReason(stoppedReason);
            const proc = this.processes.get(sessionId);
            if (proc && (!victim || proc.childProcess === victim)) {
                if (userStop) {
                    proc.interrupted = true;
                }
                proc.stopReason = stoppedReason;
            }
            return stopOwned(victim, stoppedReason, { sessionId });
        };

        const spawnOwned = (ownedArgs, ownedOptions = {}) => {
            if (spawnedChild) {
                throw new Error('spawnHeadless: spawnOwned may only be called once per launch');
            }
            const rawOwned = Array.isArray(ownedArgs) ? [...ownedArgs] : [...finalArgs];
            const cleaned = (0, argvNulBytes_1.stripNulBytesFromArgs)(rawOwned).args;
            spawnedArgs = cleaned;
            const spawnCwd = ownedOptions.cwd || cwd;
            const spawnStdio = Array.isArray(ownedOptions.stdio) ? ownedOptions.stdio : ['pipe', 'pipe', 'pipe'];
            const spawnEnv = ownedOptions.env || env;
            const child = (0, child_process_1.spawn)(command, cleaned, {
                cwd: spawnCwd,
                env: spawnEnv,
                stdio: spawnStdio,
                shell: false,
                windowsHide: true,
            });
            spawnedChild = child;
            return child;
        };

        let returnedChild;
        try {
            returnedChild = startWithWatchdog({
                spawnOwned,
                stopOwned: stopOwnedFn,
            });
            if (!returnedChild || returnedChild !== spawnedChild) {
                if (spawnedChild) {
                    stopOwnedFn(spawnedChild, 'registrationFailed');
                }
                return { pid: -1, success: false };
            }
            return this._attachAndRegisterProcess(
                config,
                { ...ctx, finalArgs: spawnedArgs },
                returnedChild,
                command,
                stoppedReason
                    ? { ...(isUserStopReason(stoppedReason) ? { interrupted: true } : {}), stopReason: stoppedReason }
                    : {},
            );
        }
        catch (error) {
            if (spawnedChild) {
                stopOwnedFn(spawnedChild, 'registrationFailed');
            }
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('[ProcessManager] Failed in spawnHeadless', 'ProcessManager', {
                sessionId,
                error: String(error),
            });
            throw error;
        }
    }

    stopOwned(child, reason, context = {}) {
        const resolvedReason = reason || 'stopped';
        const userStop = !reason || resolvedReason === 'cancelled' || resolvedReason === 'stopped';
        if (child && typeof child === 'object') {
            for (const [sid, proc] of this.processes.entries()) {
                if (proc?.childProcess === child) {
                    if (userStop) {
                        proc.interrupted = true;
                    }
                    proc.stopReason = reason || proc.stopReason || 'stopped';
                    return stopOwned(child, reason, { sessionId: sid, ...context });
                }
            }
        }
        return stopOwned(child, reason, context);
    }

    /**
     * Spawn a child process for a session
     */
    spawn(config) {
        const ctx = this._prepareSpawnInputs(config);
        const { sessionId, toolType, cwd, command, args, finalArgs, env, hasImages, imageArgs, tempImageFiles } = ctx;
        const spawnConfigLogFn = (0, platformDetection_1.isWindows)() ? logger_1.logger.info.bind(logger_1.logger) : logger_1.logger.debug.bind(logger_1.logger);
        spawnConfigLogFn('[ProcessManager] spawn() config', 'ProcessManager', {
            sessionId,
            toolType,
            platform: process.platform,
            hasPrompt: !!config.prompt,
            promptLength: config.prompt?.length,
            hasImages,
            hasImageArgs: !!imageArgs,
            tempImageFilesCount: tempImageFiles.length,
            command,
            commandHasExtension: path.extname(command).length > 0,
            baseArgsCount: args.length,
            finalArgsCount: finalArgs.length,
        });
        try {
            if (ctx.shellEnvVars && Object.keys(ctx.shellEnvVars).length > 0) {
                const globalVarKeys = Object.keys(ctx.shellEnvVars);
                logger_1.logger.debug('[ProcessManager] Applying global environment variables', 'ProcessManager', {
                    sessionId: config.sessionId,
                    globalVarCount: globalVarKeys.length,
                    globalVarKeys: globalVarKeys.slice(0, 10),
                    hasCustomVars: !!(ctx.customEnvVars && Object.keys(ctx.customEnvVars).length > 0),
                    customVarCount: ctx.customEnvVars ? Object.keys(ctx.customEnvVars).length : 0,
                });
            }
            logger_1.logger.debug('[ProcessManager] About to spawn child process', 'ProcessManager', {
                command,
                argsCount: finalArgs.length,
                cwd,
                PATH: env.PATH?.substring(0, 150),
                hasStdio: 'default (pipe)',
            });
            let spawnCommand = command;
            let spawnArgs = finalArgs;
            let useShell = !!config.runInShell;
            const commandHasPath = /\\|\//.test(spawnCommand);
            const commandExt = path.extname(spawnCommand).toLowerCase();
            if ((0, platformDetection_1.isWindows)() && !useShell && !commandHasPath && commandExt === '.exe') {
                useShell = true;
                logger_1.logger.info('[ProcessManager] Auto-enabling shell for Windows to allow PATH resolution of basename exe', 'ProcessManager', { command: spawnCommand });
            }
            if ((0, platformDetection_1.isWindows)() && !useShell && (commandExt === '.cmd' || commandExt === '.bat')) {
                useShell = true;
                logger_1.logger.info('[ProcessManager] Auto-enabling shell for Windows to spawn batch-file command', 'ProcessManager', { command: spawnCommand });
            }
            if ((0, platformDetection_1.isWindows)() && !useShell && !commandExt && commandHasPath) {
                try {
                    const fileContent = fs.readFileSync(spawnCommand, 'utf8');
                    if (fileContent.startsWith('#!')) {
                        useShell = true;
                        logger_1.logger.info('[ProcessManager] Auto-enabling shell for Windows to execute shell script', 'ProcessManager', { command: spawnCommand, shebang: fileContent.split('\n')[0] });
                    }
                }
                catch {
                    // If we can't read the file, just continue without special handling
                }
            }
            if ((0, platformDetection_1.isWindows)() && useShell) {
                logger_1.logger.debug('[ProcessManager] Forcing shell=true for agent spawn on Windows (runInShell or auto)', 'ProcessManager', { command: spawnCommand });
                const shellPath = typeof config.shell === 'string' ? config.shell : undefined;
                spawnArgs = (0, shellEscape_1.escapeArgsForShell)(finalArgs, shellPath);
                const shellType = (0, shellEscape_1.isPowerShellShell)(shellPath) ? 'PowerShell' : 'cmd.exe';
                logger_1.logger.info(`[ProcessManager] Escaped args for ${shellType}`, 'ProcessManager', {
                    originalArgsCount: finalArgs.length,
                    escapedArgsCount: spawnArgs.length,
                    escapedPromptArgLength: spawnArgs[spawnArgs.length - 1]?.length,
                    argsModified: finalArgs.some((arg, i) => arg !== spawnArgs[i]),
                });
            }
            let spawnShell = !!useShell;
            if (useShell && typeof config.shell === 'string' && config.shell.trim()) {
                spawnShell = config.shell.trim();
            }
            if ((0, platformDetection_1.isWindows)() &&
                spawnShell === true &&
                /\s/.test(spawnCommand) &&
                !spawnCommand.startsWith('"')) {
                spawnCommand = `"${spawnCommand}"`;
            }
            const spawnLogFn = (0, platformDetection_1.isWindows)() ? logger_1.logger.info.bind(logger_1.logger) : logger_1.logger.debug.bind(logger_1.logger);
            spawnLogFn('[ProcessManager] About to spawn with shell option', 'ProcessManager', {
                sessionId,
                spawnCommand,
                spawnShell: typeof spawnShell === 'string' ? spawnShell : !!spawnShell,
                isWindows: (0, platformDetection_1.isWindows)(),
                argsCount: spawnArgs.length,
                promptArgLength: config.prompt ? spawnArgs[spawnArgs.length - 1]?.length : undefined,
            });
            const childProcess = (0, child_process_1.spawn)(spawnCommand, spawnArgs, {
                cwd,
                env,
                shell: spawnShell,
                stdio: ['pipe', 'pipe', 'pipe'],
            });
            return this._attachAndRegisterProcess(config, ctx, childProcess, spawnCommand);
        }
        catch (error) {
            void (0, sentry_1.captureException)(error);
            logger_1.logger.error('[ProcessManager] Failed to spawn process', 'ProcessManager', {
                error: String(error),
            });
            const code = error?.code;
            return { pid: -1, success: false, ...(typeof code === 'string' ? { errorCode: code } : {}) };
        }
    }
}
exports.ChildProcessSpawner = ChildProcessSpawner;
/** The session id a `--resume <id>` (or `--resume=<id>`) argument names, if any. */
function resumeIdFromArgs(args) {
    for (let i = 0; i < args.length; i += 1) {
        const arg = args[i];
        if (arg === '--resume')
            return args[i + 1] || undefined;
        if (arg.startsWith('--resume='))
            return arg.slice('--resume='.length) || undefined;
    }
    return undefined;
}
