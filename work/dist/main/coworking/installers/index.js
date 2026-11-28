"use strict";
/**
 * Per-agent installer dispatcher. Picks the right strategy by agentId.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.COWORKING_SUPPORTED_AGENTS = void 0;
exports.getInstaller = getInstaller;
const claude_code_1 = require("./claude-code");
const codex_1 = require("./codex");
const opencode_1 = require("./opencode");
const factory_droid_1 = require("./factory-droid");
const INSTALLERS = {
    [claude_code_1.claudeCodeInstaller.agentId]: claude_code_1.claudeCodeInstaller,
    [codex_1.codexInstaller.agentId]: codex_1.codexInstaller,
    [opencode_1.opencodeInstaller.agentId]: opencode_1.opencodeInstaller,
    [factory_droid_1.factoryDroidInstaller.agentId]: factory_droid_1.factoryDroidInstaller,
};
/** All agent ids the coworking installer supports. Drives the Settings UI rows. */
exports.COWORKING_SUPPORTED_AGENTS = Object.keys(INSTALLERS);
function getInstaller(agentId) {
    return INSTALLERS[agentId] ?? null;
}
