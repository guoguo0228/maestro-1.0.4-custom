"use strict";
/**
 * Runtime agent registry.
 *
 * Maestro's built-in agents live in a compile-time tuple (`AGENT_IDS`) so the
 * type system can enforce exhaustiveness across capabilities, parsers, storage,
 * and error patterns. That static guarantee is valuable and we keep it: this
 * registry does NOT replace the tuple, it layers runtime-registered agents
 * (contributed by tier-1 plugins) ALONGSIDE the built-in core.
 *
 * The split is deliberate:
 *   - Built-in agents: known at build time, fully type-checked, always present.
 *   - Runtime agents: discovered from enabled plugins at run time, identified by
 *     plain string ids, looked up here rather than through the `AgentId` union.
 *
 * Anything that needs to answer "is this a real agent id?" or "how do I launch
 * it?" consults the registry, which merges both sources. This is a pure,
 * bundle-safe module - no fs, no Electron. SPAWNING a runtime agent (executing
 * its `binaryName`) is a separate, security-reviewed wiring step and is NOT
 * enabled by registration alone.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createAgentRegistry = createAgentRegistry;
exports.emptyAgentRegistry = emptyAgentRegistry;
const agentIds_1 = require("../agentIds");
/**
 * Build a registry from the runtime agents a set of plugins contributed. On a
 * collision (a runtime id equal to a built-in id, or two plugins claiming the
 * same namespaced id - already prevented upstream by aggregation) the built-in
 * always wins and the duplicate runtime entry is dropped: a plugin must never be
 * able to shadow or impersonate a first-party agent.
 */
function createAgentRegistry(runtimeAgents, builtInIds = agentIds_1.AGENT_IDS) {
    const builtIn = new Set(builtInIds);
    const runtime = new Map();
    for (const agent of runtimeAgents) {
        if (builtIn.has(agent.id))
            continue; // never let a plugin shadow a built-in
        if (runtime.has(agent.id))
            continue; // first registration wins
        runtime.set(agent.id, agent);
    }
    const builtInList = Object.freeze([...builtInIds]);
    const runtimeList = Object.freeze([...runtime.keys()]);
    return Object.freeze({
        builtInIds: builtInList,
        runtimeIds: runtimeList,
        isBuiltIn: (id) => builtIn.has(id),
        isRuntime: (id) => runtime.has(id),
        isKnown: (id) => builtIn.has(id) || runtime.has(id),
        getRuntime: (id) => runtime.get(id),
        listRuntime: () => [...runtime.values()],
        listAll: () => [...builtInList, ...runtimeList],
    });
}
/** An empty registry (built-ins only). Useful as a default before plugins load. */
function emptyAgentRegistry() {
    return createAgentRegistry([]);
}
