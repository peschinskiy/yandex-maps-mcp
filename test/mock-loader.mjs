export async function resolve(specifier, context, next) {
	if (specifier === "node-fetch") {
		return {
			shortCircuit: true,
			url: new URL("./mock-fetch.mjs", import.meta.url).href,
		};
	}
	return next(specifier, context);
}
