// Shorten the server's 15-second request timeout so tests can exercise it.
const { setTimeout } = globalThis;
globalThis.setTimeout = (run, delay, ...args) =>
	setTimeout(run, delay === 15000 ? 50 : delay, ...args);

export default async function fetch(url, { signal } = {}) {
	const { hostname, searchParams } = new URL(url);
	if (hostname === "static-maps.yandex.ru") {
		if (searchParams.get("lang") === "html") {
			return new Response("<html>", {
				headers: { "Content-Type": "text/html" },
			});
		}
		// Echo only public rendering parameters for assertions on styled maps.
		const params = ["ll", "spn", "pt"].map((key) => searchParams.get(key));
		const body = searchParams.has("pt") ? JSON.stringify(params) : "image";
		return new Response(body, { headers: { "Content-Type": "image/png" } });
	}
	const query = searchParams.get("geocode");
	if (query === "fail") throw new Error(`request failed ${url}`);
	if (query === "dns")
		throw Object.assign(new Error(`request failed ${url}`), {
			code: "ENOTFOUND",
		});
	if (query === "malformed") return new Response("<html>");
	if (query === "slow") {
		return new Promise((_, reject) =>
			signal.addEventListener("abort", () =>
				reject(new Error(`aborted ${url}`)),
			),
		);
	}
	if (["400", "403", "429", "503"].includes(query))
		return new Response(url, { status: Number(query) });
	if (query === "invalid") return Response.json({ response: {} });
	const count =
		query === "empty" ? 0 : Math.min(Number(searchParams.get("results")), 2);
	const featureMember = Array.from({ length: count }, (_, i) => ({
		GeoObject: {
			Point: { pos: `${37 + i} 55` },
			metaDataProperty: {
				GeocoderMetaData: {
					text: query,
					kind: "house",
					precision: "near",
					Address: { Components: [] },
				},
			},
		},
	}));
	// The first candidate, or every candidate, lacks the metadata an address needs.
	if (query === "mixed") featureMember[0] = { GeoObject: {} };
	if (query === "unusable") featureMember.fill({ GeoObject: {} });
	return Response.json({
		response: { GeoObjectCollection: { featureMember } },
	});
}
