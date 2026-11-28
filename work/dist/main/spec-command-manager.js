"use strict";
/**
 * Spec Command Manager (Shared Base)
 *
 * Shared implementation for managing bundled command prompts with support for:
 * - Loading bundled prompts from src/prompts/{specDir}/
 * - Checking user prompts directory first (downloaded updates), then bundled fallback
 * - User customization with ability to reset to defaults
 * - Refresh hook for fetching latest prompts from an upstream source
 *
 * Used by both the SpecKit and OpenSpec managers. Each wrapper provides its own
 * config (command list, file paths, source URL, refresh strategy) and this module
 * implements the common logic.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSpecCommandManager = createSpecCommandManager;
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const electron_1 = require("electron");
const logger_1 = require("./utils/logger");
/**
 * Factory that creates a spec command manager bound to the given config.
 */
function createSpecCommandManager(config) {
    const { logContext, filePrefix, bundledDirName, customizationsFileName, userPromptsDirName, commands, defaultMetadata, } = config;
    function getUserDataPath() {
        return path_1.default.join(electron_1.app.getPath('userData'), customizationsFileName);
    }
    async function loadUserCustomizations() {
        try {
            const content = await promises_1.default.readFile(getUserDataPath(), 'utf-8');
            return JSON.parse(content);
        }
        catch (error) {
            if (error.code !== 'ENOENT')
                throw error;
            return null;
        }
    }
    async function saveUserCustomizations(data) {
        await promises_1.default.writeFile(getUserDataPath(), JSON.stringify(data, null, 2), 'utf-8');
    }
    function getBundledPromptsPath() {
        if (electron_1.app.isPackaged) {
            return path_1.default.join(process.resourcesPath, 'prompts', bundledDirName);
        }
        return path_1.default.join(__dirname, '..', '..', 'src', 'prompts', bundledDirName);
    }
    function getUserPromptsPath() {
        return path_1.default.join(electron_1.app.getPath('userData'), userPromptsDirName);
    }
    async function getBundledPrompts() {
        const bundledPromptsDir = getBundledPromptsPath();
        const userPromptsDir = getUserPromptsPath();
        const result = {};
        for (const cmd of commands) {
            // For custom commands, always use bundled
            if (cmd.isCustom) {
                try {
                    const promptPath = path_1.default.join(bundledPromptsDir, `${filePrefix}.${cmd.id}.md`);
                    const prompt = await promises_1.default.readFile(promptPath, 'utf-8');
                    result[cmd.id] = {
                        prompt,
                        description: cmd.description,
                        isCustom: cmd.isCustom,
                    };
                }
                catch (error) {
                    logger_1.logger.warn(`Failed to load bundled prompt for ${cmd.id}: ${error}`, logContext);
                    result[cmd.id] = {
                        prompt: `# ${cmd.id}\n\nPrompt not available.`,
                        description: cmd.description,
                        isCustom: cmd.isCustom,
                    };
                }
                continue;
            }
            // For upstream commands, check user prompts directory first (downloaded updates)
            try {
                const userPromptPath = path_1.default.join(userPromptsDir, `${filePrefix}.${cmd.id}.md`);
                const prompt = await promises_1.default.readFile(userPromptPath, 'utf-8');
                result[cmd.id] = {
                    prompt,
                    description: cmd.description,
                    isCustom: cmd.isCustom,
                };
                continue;
            }
            catch (error) {
                if (error.code !== 'ENOENT')
                    throw error;
                // User prompt not found, try bundled
            }
            // Fall back to bundled prompts
            try {
                const promptPath = path_1.default.join(bundledPromptsDir, `${filePrefix}.${cmd.id}.md`);
                const prompt = await promises_1.default.readFile(promptPath, 'utf-8');
                result[cmd.id] = {
                    prompt,
                    description: cmd.description,
                    isCustom: cmd.isCustom,
                };
            }
            catch (error) {
                logger_1.logger.warn(`Failed to load bundled prompt for ${cmd.id}: ${error}`, logContext);
                result[cmd.id] = {
                    prompt: `# ${cmd.id}\n\nPrompt not available.`,
                    description: cmd.description,
                    isCustom: cmd.isCustom,
                };
            }
        }
        return result;
    }
    async function getBundledMetadata() {
        const bundledPromptsDir = getBundledPromptsPath();
        const userPromptsDir = getUserPromptsPath();
        // Check user prompts directory first (downloaded updates)
        try {
            const userMetadataPath = path_1.default.join(userPromptsDir, 'metadata.json');
            const content = await promises_1.default.readFile(userMetadataPath, 'utf-8');
            return JSON.parse(content);
        }
        catch (error) {
            if (error.code !== 'ENOENT')
                throw error;
            // User metadata not found, try bundled
        }
        // Fall back to bundled metadata
        try {
            const metadataPath = path_1.default.join(bundledPromptsDir, 'metadata.json');
            const content = await promises_1.default.readFile(metadataPath, 'utf-8');
            return JSON.parse(content);
        }
        catch (error) {
            if (error.code !== 'ENOENT')
                throw error;
            return { ...defaultMetadata };
        }
    }
    async function getMetadata() {
        const customizations = await loadUserCustomizations();
        if (customizations?.metadata) {
            return customizations.metadata;
        }
        return getBundledMetadata();
    }
    async function getPrompts() {
        const bundled = await getBundledPrompts();
        const customizations = await loadUserCustomizations();
        const result = [];
        for (const [id, data] of Object.entries(bundled)) {
            const customPrompt = customizations?.prompts?.[id];
            const isModified = customPrompt?.isModified ?? false;
            const prompt = isModified && customPrompt ? customPrompt.content : data.prompt;
            result.push({
                id,
                command: `/${filePrefix}.${id}`,
                description: data.description,
                prompt,
                isCustom: data.isCustom,
                isModified,
            });
        }
        return result;
    }
    async function savePrompt(id, content) {
        const customizations = (await loadUserCustomizations()) ?? {
            metadata: await getBundledMetadata(),
            prompts: {},
        };
        customizations.prompts[id] = {
            content,
            isModified: true,
            modifiedAt: new Date().toISOString(),
        };
        await saveUserCustomizations(customizations);
        logger_1.logger.info(`Saved customization for ${filePrefix}.${id}`, logContext);
    }
    async function resetPrompt(id) {
        const bundled = await getBundledPrompts();
        const defaultPrompt = bundled[id];
        if (!defaultPrompt) {
            throw new Error(`Unknown ${filePrefix} command: ${id}`);
        }
        const customizations = await loadUserCustomizations();
        if (customizations?.prompts?.[id]) {
            delete customizations.prompts[id];
            await saveUserCustomizations(customizations);
            logger_1.logger.info(`Reset ${filePrefix}.${id} to bundled default`, logContext);
        }
        return defaultPrompt.prompt;
    }
    async function getCommand(id) {
        const all = await getPrompts();
        return all.find((cmd) => cmd.id === id) ?? null;
    }
    async function getCommandBySlash(slashCommand) {
        const all = await getPrompts();
        return all.find((cmd) => cmd.command === slashCommand) ?? null;
    }
    return {
        getMetadata,
        getPrompts,
        savePrompt,
        resetPrompt,
        getCommand,
        getCommandBySlash,
        getUserPromptsPath,
        loadUserCustomizations,
        saveUserCustomizations,
        getBundledMetadata,
    };
}
