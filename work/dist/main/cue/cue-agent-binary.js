"use strict";
/**
 * Which binary a Cue prompt run executes.
 *
 * Same precedence a tab spawn uses (`process:spawn`): the agent's OWN custom
 * path, then the provider-level one (Settings -> Agents), then whatever
 * detection found. Cue used to skip the first rung, so an agent pinned to a
 * specific binary ran the provider's binary whenever Cue drove it: the same
 * agent executed two different programs depending on who sent the turn.
 *
 * An agent's own path is checked before it is used, exactly as the tab spawn
 * does, and an invalid one falls through with a warning rather than failing
 * the run. Over SSH it is skipped: it names a file on the REMOTE host, which
 * nothing here can check, and the launch plan runs the provider's bare binary
 * name there regardless of the local command.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveCueAgentBinary = resolveCueAgentBinary;
const path_prober_1 = require("../agents/path-prober");
/**
 * Resolve the local binary for a Cue run, or undefined to let the spawn
 * builder fall back to the provider's bare command name.
 */
async function resolveCueAgentBinary(input) {
    const { sessionCustomPath, providerCustomPath, sshEnabled } = input;
    if (sessionCustomPath && !sshEnabled) {
        const detection = await (input.checkPath ?? path_prober_1.checkCustomPath)(sessionCustomPath);
        if (detection.exists && detection.path)
            return detection.path;
        input.onWarn?.(`Ignoring invalid custom path "${sessionCustomPath}" for this agent; using the provider's binary`);
    }
    if (providerCustomPath)
        return providerCustomPath;
    return input.getDetectedPath();
}
