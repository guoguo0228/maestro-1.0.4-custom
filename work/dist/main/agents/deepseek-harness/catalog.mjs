// Ask the current headless provider for the same catalog and reasoning metadata its own picker uses.
export const name = 'maestro-headless-catalog';
export const inject = ['llm', 'agentDefaultModel', 'appExit'];
async function list(ctx) {
	await ctx.get('loader')?.await();
	const defaults = ctx.get('agentDefaultModel').currentSelection();
	const providers = ctx.llm
		.listProviders()
		.filter((p) => p.id === defaults.provider || p.id === 'openai');
	const groups = await Promise.all(
		providers.map(async (provider) => {
			const models = await ctx.llm.listModels(provider.id);
			return Promise.all(
				models.map(async (model) => {
					const info = await ctx.llm.resolveModelInfo(provider.id, model.id);
					const id = provider.id === 'openai' ? 'openai/' + model.id : model.id;
					return {
						id,
						efforts: info.reasoning?.efforts.map((e) => e.id) || [],
						isDefault: provider.id === defaults.provider && model.id === defaults.model,
					};
				})
			);
		})
	);
	const rows = groups.flat();
	process.stdout.write('MAESTRO_DSH_CATALOG ' + JSON.stringify(rows) + '\n');
}
export function apply(ctx) {
	void list(ctx).then(
		() => ctx.get('appExit')(0),
		() => ctx.get('appExit')(1)
	);
}
