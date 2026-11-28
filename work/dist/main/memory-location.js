"use strict";
/**
 * Which memory store one Memory Viewer request is about.
 *
 * The store lives under the account dir the agent actually runs as
 * (`CLAUDE_CONFIG_DIR` / `CODEX_HOME`), not under `~/.claude` by assumption: an
 * agent on a second account writes its memories into that account, and a
 * viewer reading the default one shows a store the agent never loads.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveMemoryLayout = resolveMemoryLayout;
const os_1 = __importDefault(require("os"));
const path_1 = __importDefault(require("path"));
const providerProfiles_1 = require("../shared/providerProfiles");
const provider_account_dirs_1 = require("./agents/provider-account-dirs");
const memory_manager_1 = require("./memory-manager");
const instances_1 = require("./stores/instances");
const getters_1 = require("./stores/getters");
function resolveMemoryLayout(target) {
    const { projectPath, toolType, agentId } = target;
    const config = (0, providerProfiles_1.getProviderProfileConfig)(toolType);
    if (!config)
        throw new Error(`Memory viewer is not supported for agent "${toolType}"`);
    const sessions = (0, instances_1.isInitialized)()
        ? (0, getters_1.getSessionsStore)().get('sessions', [])
        : [];
    const session = agentId ? sessions.find((s) => s?.id === agentId) : undefined;
    const sshConfig = session?.sessionSshRemoteConfig;
    if (sshConfig?.enabled) {
        // The store is on the remote host; reading the same path here would show
        // this machine's memories (or none) as if they were the agent's.
        throw new Error('This agent runs on an SSH remote, and its memory lives on that host');
    }
    const accountDir = (agentId && (0, provider_account_dirs_1.resolveAgentAccountDir)(agentId, { sessions })) ||
        path_1.default.join(os_1.default.homedir(), config.defaultSubdir);
    return (0, memory_manager_1.memoryLayoutFor)(toolType, { projectPath, accountDir });
}
