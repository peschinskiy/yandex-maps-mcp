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

test("stdio preserves handshake, tool names, response shapes and protects keys", {
	timeout: 10000,
}, async (t) => {
	const child = start(t, { MCP_TRANSPORT: "stdio" });
	const lines = createInterface({ input: child.stdout })[
		Symbol.asyncIterator
	]();
	async function send(method, params) {
		child.stdin.write(`${rpc(method, params)}\n`);
		return JSON.parse((await lines.next()).value).result;
	}
	const info = await send("initialize", init);
	assert.equal(info.protocolVersion, init.protocolVersion);
	assert.equal(info.serverInfo.version, "0.2.2");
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
					authorization,
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
				},
			});
		if (token)
			assert.equal((await post(rpc("tools/list"), "wrong")).status, 401);
		const response = await post(
			rpc("initialize", init),
			token && `Bearer ${token}`,
		);
		assert.equal(response.status, 200);
		assert.match(await response.text(), /2025-06-18/);
		const tools = await post(rpc("tools/list"), token);
		assert.equal(tools.status, 200);
		assert.match(await tools.text(), /maps_geocode/);
	});
}
