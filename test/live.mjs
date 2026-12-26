import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const client = new Client({ name: "maps-live-test", version: "1.0.0" });
const {
	YANDEX_MAPS_API_KEY,
	YANDEX_MAPS_STATIC_API_KEY,
	MCP_AUTH_TOKEN,
	MCP_PORT = "3000",
} = process.env;
const http = process.argv.includes("--http");
if (!http)
	assert(
		YANDEX_MAPS_API_KEY && YANDEX_MAPS_STATIC_API_KEY,
		"Set both Yandex API keys",
	);
const transport = http
	? new StreamableHTTPClientTransport(
			new URL(`http://127.0.0.1:${Number(MCP_PORT)}`),
			{
				requestInit: {
					headers: MCP_AUTH_TOKEN
						? { Authorization: `Bearer ${MCP_AUTH_TOKEN}` }
						: {},
				},
			},
		)
	: new StdioClientTransport({
			command: process.execPath,
			args: ["dist/index.js"],
			env: {
				MCP_TRANSPORT: "stdio",
				YANDEX_MAPS_API_KEY,
				YANDEX_MAPS_STATIC_API_KEY,
			},
		});

async function call(name, args) {
	const result = await client.callTool({
		name,
		arguments: { lang: "ru_RU", ...args },
	});
	if (result.isError) {
		const message = result.content[0]?.text ?? "";
		const reason = message.match(
			/ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|timed out|invalid JSON|\b[45]\d\d\b|forbidden|invalid (?:api )?key|no results found|unauthorized/i,
		);
		throw new Error(reason?.[0] ?? "check API access and quota");
	}
	if (name !== "maps_render" && process.argv.includes("--extended")) {
		assert.deepEqual(
			result.structuredContent,
			JSON.parse(result.content[0].text),
		);
	}
	return result.content[0];
}

function address(item) {
	assert.equal(item.type, "text");
	const { location, formatted_address } = JSON.parse(item.text);
	assert(
		formatted_address?.length &&
			Math.abs(location.lat - 55.75) < 0.1 &&
			Math.abs(location.lng - 37.62) < 0.1,
		"Expected a Moscow address and coordinates",
	);
	return { latitude: location.lat, longitude: location.lng };
}

try {
	await client.connect(transport);
	const { tools } = await client.listTools();
	for (const name of ["maps_geocode", "maps_reverse_geocode", "maps_render"]) {
		assert(
			tools.some((tool) => tool.name === name),
			`Missing ${name}`,
		);
	}
	console.log(
		"Connected via " +
			(http ? "HTTP" : "stdio") +
			", discovered all three tools",
	);
	let coords = { latitude: 55.7539, longitude: 37.6208 };
	await check("maps_geocode", async () => {
		coords = address(
			await call("maps_geocode", {
				country: "Россия",
				city: "Москва",
				street: "Красная площадь",
			}),
		);
	});
	await check("maps_reverse_geocode", async () => {
		address(await call("maps_reverse_geocode", coords));
	});
	await check("maps_render", async () => {
		const image = await call("maps_render", {
			...coords,
			latitude_span: 0.01,
			longitude_span: 0.01,
			placemarks: [coords],
		});
		verifyImage(image);
	});
	if (process.argv.includes("--extended")) {
		await check("free-form candidates", async () => {
			const item = await call("maps_geocode", {
				query: "Красная площадь, Москва",
				limit: 3,
				include_metadata: true,
			});
			const { results } = JSON.parse(item.text);
			assert(results.length >= 1 && results.length <= 3);
			assert.equal(typeof results[0].kind, "string");
			address({ type: "text", text: JSON.stringify(results[0]) });
		});
		await check("automatic map viewport", async () => {
			verifyImage(
				await call("maps_render", {
					placemarks: [
						{ ...coords, number: 1 },
						{ latitude: 55.729, longitude: 37.601, color: "blue", number: 2 },
					],
				}),
			);
		});
	}
} finally {
	await client.close();
}

async function check(name, run) {
	try {
		await run();
		console.log("PASS", name);
	} catch (error) {
		console.error("FAIL", name, error.message);
		process.exitCode = 1;
	}
}

function verifyImage(image) {
	assert.equal(image.type, "image");
	assert.match(image.mimeType, /^image\//);
	const bytes = Buffer.from(image.data, "base64");
	assert(
		bytes.length > 100 &&
			/^(89504e470d0a1a0a|ffd8ff)/.test(bytes.toString("hex", 0, 8)),
		"Expected PNG or JPEG",
	);
	console.log("Received map image, %d bytes", bytes.length);
}
