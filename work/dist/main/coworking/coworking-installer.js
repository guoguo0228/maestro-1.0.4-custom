"use strict";
/**
 * Coworking installer orchestrator. Public surface for the Settings UI:
 *   - `getInstallStatus()` - list per-agent install state for the panel
 *   - `installFor(agentId)` - write the user-level MCP config entry
 *   - `uninstallFor(agentId)` - remove it
 *   - `installForAll()` / `uninstallForAll()` - convenience for the
 *     "Install for all detected agents" button
 *
 * Knows how to build the `CoworkingMcpServerSpec` from the bundled-script
 * path + bridge socket env var.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getInstallStatus = getInstallStatus;
exports.installFor = installFor;
exports.uninstallFor = uninstallFor;
exports.installForAll = installForAll;
const logger_1 = require("../utils/logger");
const coworking_bridge_1 = require("./coworking-bridge");
const coworking_server_paths_1 = require("./coworking-server-paths");
const installers_1 = require("./installers");
const LOG_CTX = '[Coworking][Installer]';
/** Build the spec that strategies write into agent config files. */
async function buildSpec() {
    await (0, coworking_server_paths_1.ensureCoworkingServerScript)(); // refresh the bundled script if needed
    const env = (0, coworking_bridge_1.getBridgeEnvVar)();
    return await (0, coworking_server_paths_1.buildMcpServerSpec)({ [env.name]: env.value });
}
/** List install status for every supported agent. */
async function getInstallStatus() {
    const out = [];
    for (const agentId of installers_1.COWORKING_SUPPORTED_AGENTS) {
        const inst = (0, installers_1.getInstaller)(agentId);
        if (!inst)
            continue;
        let installed = false;
        try {
            installed = await inst.isInstalled();
        }
        catch (err) {
            logger_1.logger.warn(`${LOG_CTX} isInstalled(${agentId}) failed: ${err instanceof Error ? err.message : String(err)}`, 'Coworking');
        }
        out.push({ agentId, configPath: inst.configPath(), installed });
    }
    return out;
}
/** Install for a single agent. Idempotent. Throws on filesystem failure. */
async function installFor(agentId) {
    const inst = (0, installers_1.getInstaller)(agentId);
    if (!inst)
        throw new Error(`Coworking installer: unsupported agent '${agentId}'`);
    const spec = await buildSpec();
    await inst.install(spec);
    logger_1.logger.info(`${LOG_CTX} installed for ${agentId} at ${inst.configPath()}`, 'Coworking');
}
/** Uninstall for a single agent. Idempotent. */
async function uninstallFor(agentId) {
    const inst = (0, installers_1.getInstaller)(agentId);
    if (!inst)
        throw new Error(`Coworking installer: unsupported agent '${agentId}'`);
    await inst.uninstall();
    logger_1.logger.info(`${LOG_CTX} uninstalled for ${agentId}`, 'Coworking');
}
/**
 * Install for all supported agents. Returns per-agent results so the UI can
 * surface partial failures. Continues past errors instead of aborting.
 */
async function installForAll() {
    const spec = await buildSpec();
    const out = [];
    for (const agentId of installers_1.COWORKING_SUPPORTED_AGENTS) {
        const inst = (0, installers_1.getInstaller)(agentId);
        if (!inst)
            continue;
        try {
            await inst.install(spec);
            out.push({ agentId, ok: true });
        }
        catch (err) {
            out.push({ agentId, ok: false, error: err instanceof Error ? err.message : String(err) });
        }
    }
    return out;
}
