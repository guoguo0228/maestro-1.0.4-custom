"use strict";
/**
 * Which account dir one agent's processes run under: where its provider reads
 * and writes that agent's transcripts (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, ...).
 *
 * A session browser must read the agent's OWN account. The provider resumes a
 * session only from the config dir it was started with, so listing another
 * account's pool offers sessions the agent cannot open.
 *
 * Pure and store-free, so the main process and the CLI resolve it the same way;
 * each caller reads its own stores and passes the layers in. Uses Node's `path`,
 * so it is for main and CLI only, never the renderer.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveAgentAccountDir = resolveAgentAccountDir;
const path_1 = __importDefault(require("path"));
const agentEnvironment_1 = require("./agentEnvironment");
const pathUtils_1 = require("./pathUtils");
const providerProfiles_1 = require("./providerProfiles");
/**
 * Same precedence as `buildChildProcessEnv`: the agent's own env vars (or the
 * provider-level set it inherits, which REPLACES rather than layers), then
 * Settings -> Environment, then the host env, then the provider default.
 *
 * An SSH agent carries only its custom vars to the remote host, so only that
 * layer counts; the value is a remote path and is returned as is (no `~`
 * expansion on this machine), and `undefined` with none set so the caller
 * keeps its remote default. `undefined` too for a provider with no account dir.
 */
function resolveAgentAccountDir(agent, layers) {
    const config = (0, providerProfiles_1.getProviderProfileConfig)(agent.toolType);
    if (!config)
        return undefined;
    const usable = (value) => typeof value === 'string' && !(0, agentEnvironment_1.isBlankEnvValue)(value);
    const custom = (0, providerProfiles_1.effectiveAgentCustomEnvVars)(agent.customEnvVars, layers.agentLevelEnvVars)[config.envVar];
    if (agent.sshRemote)
        return usable(custom) ? custom.trim() : undefined;
    const chosen = [
        custom,
        layers.globalShellEnvVars?.[config.envVar],
        layers.env?.[config.envVar],
    ].find(usable);
    if (!chosen)
        return path_1.default.join(layers.homeDir, config.defaultSubdir);
    return path_1.default.resolve((0, pathUtils_1.expandTilde)(chosen.trim(), layers.homeDir));
}
