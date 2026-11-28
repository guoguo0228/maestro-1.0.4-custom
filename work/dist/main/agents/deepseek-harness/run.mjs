// Loaded by the installed Harness inside its own headless process.
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const requireFromHarness = createRequire(process.argv[1]);
const native = await import(
	pathToFileURL(requireFromHarness.resolve('@deepseek-ai/dsh-headless')).href
);
export const name = 'maestro-headless-selection';
export const Config = native.Config;
export const inject = [...native.inject, 'llm'];

async function start(ctx, config) {
	await ctx.get('loader')?.await();
	const defaults = ctx.get('agentDefaultModel').currentSelection();
	const pick = process.env.MAESTRO_DSH_MODEL || '';
	const model = pick.startsWith('openai/') ? pick.slice(7) : pick || defaults.model;
	const effort = process.env.MAESTRO_DSH_EFFORT;
	const provider = pick.startsWith('openai/') ? 'openai' : defaults.provider;
	const info = await ctx.llm.resolveModelInfo(provider, model);
	const supported = info.reasoning?.efforts.map((e) => e.id) || [];
	const reasoningEffort =
		(supported.includes(effort) && effort) ||
		(supported.includes(defaults.reasoningEffort)
			? defaults.reasoningEffort
			: info.reasoning?.defaultEffort);
	const selected = { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) };
	// Give only the native one-shot runner this view. The profile and other processes keep their defaults.
	const scoped = ctx.isolate('agentDefaultModel');
	scoped.provide('agentDefaultModel', { currentSelection: () => ({ ...selected }) });
	native.apply(scoped, config);
}

export function apply(ctx, config) {
	void start(ctx, config).catch((error) => {
		process.stdout.write(
			JSON.stringify({ type: 'error', message: String(error.message || error) }) + '\n'
		);
		ctx.get('appExit')(1);
	});
}
