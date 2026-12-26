import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import test from "node:test";

const init = {
	protocolVersion: "2025-06-18",
	capabilities: {},
	clientInfo: { name: "test", version: "1" },
};
let id = 0;
const rpc = (method, params) =>
	JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params });
const names = ["maps_geocode", "maps_reverse_geocode", "maps_render"];

function start(t, env) {
	const child = spawn(
		process.execPath,
		["--experimental-loader", "./test/mock-loader.mjs", "dist/index.js"],
		{
			env: {
				...process.env,
				YANDEX_MAPS_API_KEY: "secret",
				YANDEX_MAPS_STATIC_API_KEY: "static",
				...env,
			},
		},
	);
	if (env.MCP_TRANSPORT === "stdio") child.stderr.pipe(process.stderr);
	t.after(() => child.kill());
	return child;
}

function stdio(t) {
	const child = start(t, { MCP_TRANSPORT: "stdio" });
	const lines = createInterface({ input: child.stdout })[
		Symbol.asyncIterator
	]();
	async function send(method, params) {
		child.stdin.write(`${rpc(method, params)}\n`);
		return JSON.parse((await lines.next()).value).result;
	}
	return send;
}

test("stdio preserves handshake, tool names, response shapes and protects keys", {
	timeout: 10000,
}, async (t) => {
	const send = stdio(t);
	const info = await send("initialize", init);
	assert.equal(info.protocolVersion, init.protocolVersion);
	assert.equal(info.serverInfo.version, "0.3.0");
	assert.deepEqual(
		(await send("tools/list")).tools.map((tool) => tool.name),
		names,
	);
	const call = (name, args) =>
		send("tools/call", { name, arguments: { lang: "en_US", ...args } });
	const coords = { latitude: 55, longitude: 37 };
	for (const [name, args, address] of [
		[names[0], { country: "Россия" }, "Россия"],
		[names[1], coords, "37,55"],
	]) {
		const result = await call(name, args);
		assert.deepEqual(
			result.structuredContent,
			JSON.parse(result.content[0].text),
		);
		assert.deepEqual(JSON.parse(result.content[0].text), {
			location: { lng: 37, lat: 55 },
			formatted_address: address,
			address_components: [],
		});
	}
	const image = await call(names[2], {
		...coords,
		latitude_span: 1,
		longitude_span: 1,
	});
	assert.deepEqual(image.content, [
		{ type: "image", mimeType: "image/png", data: "aW1hZ2U=" },
	]);
	const failure = await call(names[0], { country: "fail" });
	assert.equal(failure.isError, true);
	assert.doesNotMatch(failure.content[0].text, /secret/);
});

for (const token of ["", "test-token"]) {
	test("stateless HTTP " +
		(token ? "with authentication" : "without authentication"), {
		timeout: 10000,
	}, async (t) => {
		const probe = createServer().listen(0, "127.0.0.1");
		await once(probe, "listening");
		const { port } = probe.address();
		await new Promise((resolve) => probe.close(resolve));
		const child = start(t, {
			MCP_TRANSPORT: "http",
			MCP_PORT: String(port),
			MCP_AUTH_TOKEN: token,
		});
		for await (const line of createInterface({ input: child.stderr })) {
			if (line.includes("running on HTTP")) break;
		}
		const post = (body, authorization) =>
			fetch(`http://127.0.0.1:${port}/mcp`, {
				method: "POST",
				body,
				headers: {
					Connection: "close",
					authorization,
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
				},
			});
		if (token) {
			const rejected = await post(rpc("tools/list"), "wrong");
			await rejected.text();
			assert.equal(rejected.status, 401);
		}
		const response = await post(
			rpc("initialize", init),
			token && `Bearer ${token}`,
		);
		assert.equal(response.status, 200);
		assert.match(await response.text(), /2025-06-18/);
		const tools = await post(rpc("tools/list"), token);
		assert.equal(tools.status, 200);
		assert.match(await tools.text(), /maps_geocode/);
		const lookup = await post(
			rpc("tools/call", {
				name: names[0],
				arguments: { query: "Москва", lang: "ru_RU", limit: 2 },
			}),
			token,
		);
		assert.equal(lookup.status, 200);
		assert.match(await lookup.text(), /"structuredContent":\s*\{"results":/);
	});
}

test("address candidates, metadata, marker encoding and validation", {
	timeout: 10000,
}, async (t) => {
	const send = stdio(t);
	await send("initialize", init);
	const { tools } = await send("tools/list");
	assert(tools.every((tool) => tool.annotations.readOnlyHint));
	assert(tools[0].outputSchema && tools[1].outputSchema);
	const call = (name, args) =>
		send("tools/call", { name, arguments: { lang: "ru_RU", ...args } });
	const query = "Москва, Тверская 16";
	const single = await call(names[0], { query, limit: 1 });
	assert.equal(single.structuredContent.formatted_address, query);
	assert(!("precision" in single.structuredContent));
	const multiple = await call(names[0], {
		query,
		limit: 3,
		include_metadata: true,
	});
	assert.deepEqual(
		multiple.structuredContent,
		JSON.parse(multiple.content[0].text),
	);
	assert.deepEqual(
		multiple.structuredContent.results.map((r) => [
			r.location.lng,
			r.precision,
			r.kind,
		]),
		[
			[37, "near", "house"],
			[38, "near", "house"],
		],
	);
	const coords = { latitude: 55, longitude: 37 };
	const reverse = await call(names[1], { ...coords, include_metadata: true });
	assert.equal(reverse.structuredContent.precision, "near");
	const placemarks = [
		coords,
		{ latitude: 56, longitude: 38, color: "blue", number: 2 },
	];
	const viewport = { ...coords, latitude_span: 2, longitude_span: 3 };
	for (const [args, center, span] of [
		[{}, null, null],
		[viewport, "37,55", "3,2"],
	]) {
		const result = await call(names[2], { ...args, placemarks });
		assert.deepEqual(
			JSON.parse(Buffer.from(result.content[0].data, "base64").toString()),
			[center, span, "37,55,pm2rdm~38,56,pm2blm2"],
		);
	}
	for (const [name, args] of [
		[names[0], {}],
		[names[0], { query, country: "RU" }],
		[names[0], { query, limit: 1.5 }],
		[names[1], { ...coords, latitude: 91 }],
		[names[2], {}],
		[names[2], { placemarks, latitude: 2 }],
		[names[2], { ...viewport, latitude_span: -1 }],
		[names[2], { ...viewport, longitude_span: -1 }],
		[names[2], { placemarks: [{ ...coords, number: 100 }] }],
		[names[2], { placemarks: [{ ...coords, color: "unknown" }] }],
	])
		assert.equal((await call(name, args)).isError, true, JSON.stringify(args));
	for (const [query, reason] of [
		["400", /Check lang/],
		["403", /API key/],
		["429", /quota/],
		["503", /unavailable/],
		["dns", /ENOTFOUND/],
		["malformed", /invalid JSON/],
		["slow", /timed out/],
		["invalid", /Invalid/],
		["empty", /No results/],
	]) {
		const result = await call(names[0], { query });
		assert.equal(result.isError, true);
		assert.match(result.content[0].text, reason);
		assert.doesNotMatch(result.content[0].text, /secret/);
	}
});

test("optional address fields tolerate empty, null and numeric values", {
	timeout: 10000,
}, async (t) => {
	const send = stdio(t);
	await send("initialize", init);
	const call = (name, args) =>
		send("tools/call", { name, arguments: { lang: "en_US", ...args } });
	for (const [args, address] of [
		[{ country: "Russia", city: "Moscow", query: "" }, "Moscow, Russia"],
		[
			{ country: "Russia", street: "Tverskaya", house_number: 16 },
			"16, Tverskaya, Russia",
		],
		[{ country: "Russia", state: null, query: null, limit: null }, "Russia"],
		[{ query: "Moscow", country: "", city: null }, "Moscow"],
	]) {
		const result = await call(names[0], args);
		assert.equal(
			result.structuredContent?.formatted_address,
			address,
			result.content[0].text,
		);
	}
	const wrongType = await call(names[0], { country: "Russia", city: 5 });
	assert.equal(wrongType.isError, true);
	assert.match(wrongType.content[0].text, /city must be a string/);
	const html = await call(names[2], {
		lang: "html",
		placemarks: [{ latitude: 55, longitude: 37 }],
	});
	assert.equal(html.isError, true);
	assert.match(html.content[0].text, /Expected a Yandex map image/);
});

test("malformed candidates do not discard usable ones", {
	timeout: 10000,
}, async (t) => {
	const send = stdio(t);
	await send("initialize", init);
	const call = (query) =>
		send("tools/call", {
			name: names[0],
			arguments: { lang: "en_US", query, limit: 3 },
		});
	const unusable = await call("unusable");
	assert.equal(unusable.isError, true);
	assert.match(unusable.content[0].text, /Invalid address/);
	const mixed = await call("mixed");
	assert.deepEqual(
		mixed.structuredContent?.results.map((r) => r.location.lng),
		[38],
		mixed.content[0].text,
	);
});

test("requests accepted by 0.2.2 but outside the schema still work", {
	timeout: 10000,
}, async (t) => {
	const send = stdio(t);
	await send("initialize", init);
	const call = (name, args) => send("tools/call", { name, arguments: args });
	const coords = { latitude: "55.5", longitude: "37" };
	for (const [args, address] of [
		[{ city: "Moscow", lang: "en_US" }, "Moscow"],
		[{ country: "Russia" }, "Russia"],
		[{ country: "Russia", lang: "" }, "Russia"],
	]) {
		const result = await call(names[0], args);
		assert.equal(
			result.structuredContent?.formatted_address,
			address,
			result.content[0].text,
		);
	}
	const reverse = await call(names[1], coords);
	assert.equal(
		reverse.structuredContent?.formatted_address,
		"37,55.5",
		reverse.content[0].text,
	);
	const image = await call(names[2], {
		...coords,
		latitude_span: "1",
		longitude_span: "2",
		placemarks: [coords],
	});
	assert.deepEqual(
		JSON.parse(Buffer.from(image.content[0].data ?? "", "base64").toString()),
		["37,55.5", "2,1", "37,55.5,pm2rdm"],
	);
	for (const latitude of ["", "north", "91"]) {
		assert.equal(
			(await call(names[1], { ...coords, latitude })).isError,
			true,
			latitude,
		);
	}
});

test("explicit zero spans and null marker styles preserve legacy rendering", {
	timeout: 10000,
}, async (t) => {
	const send = stdio(t);
	await send("initialize", init);
	const coords = { latitude: 55, longitude: 37 };
	const placemarks = [
		{ ...coords, color: null, number: null },
		{ ...coords, color: "blue", number: null },
		{ ...coords, color: null, number: 2 },
	];
	for (const [latitude_span, longitude_span] of [
		[0, 1],
		[1, 0],
		[0, 0],
	]) {
		const result = await send("tools/call", {
			name: "maps_render",
			arguments: {
				...coords,
				latitude_span,
				longitude_span,
				placemarks,
				lang: "ru_RU",
			},
		});
		assert.equal(result.isError, false, result.content[0].text);
		const params = JSON.parse(
			Buffer.from(result.content[0].data, "base64").toString(),
		);
		assert.deepEqual(params, [
			"37,55",
			`${longitude_span},${latitude_span}`,
			"37,55,pm2rdm~37,55,pm2blm~37,55,pm2rdm2",
		]);
	}
});
