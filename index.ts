#!/usr/bin/env node

import { timingSafeEqual } from "node:crypto";
import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
	CallToolRequestSchema,
	ListToolsRequestSchema,
	type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import fetch, { type Response } from "node-fetch";

function getApiKey(): string {
	const apiKey = process.env.YANDEX_MAPS_API_KEY;
	if (!apiKey) {
		console.error("YANDEX_MAPS_API_KEY environment variable is not set");
		process.exit(1);
	}
	return apiKey;
}

function getStaticApiKey(): string {
	const apiKey = process.env.YANDEX_MAPS_STATIC_API_KEY;
	if (!apiKey) {
		console.error("YANDEX_MAPS_STATIC_API_KEY environment variable is not set");
		process.exit(1);
	}
	return apiKey;
}

const YANDEX_MAPS_API_KEY = getApiKey();
const YANDEX_MAPS_STATIC_API_KEY = getStaticApiKey();

// Fetch errors can include the full request URL, including its API key.
function safeError(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return message.replace(/([?&]apikey=)[^&\s]*/gi, "$1[redacted]");
}

const annotations = {
	readOnlyHint: true,
	destructiveHint: false,
	openWorldHint: true,
};
const colors = new Map([
	["red", "rd"],
	["blue", "bl"],
	["green", "gn"],
	["orange", "or"],
	["purple", "vv"],
	["yellow", "yw"],
	["pink", "pn"],
	["white", "wt"],
	["gray", "gr"],
]);
const latitude = { type: "number", minimum: -90, maximum: 90 };
const longitude = { type: "number", minimum: -180, maximum: 180 };
const metadata = {
	type: "boolean",
	description: "Include kind and house match precision when available.",
};
const addressSchema = {
	type: "object" as const,
	properties: {
		location: {
			type: ["object", "null"],
			properties: { lng: longitude, lat: latitude },
			required: ["lng", "lat"],
		},
		formatted_address: { type: "string" },
		address_components: {
			type: "array",
			items: {
				type: "object",
				properties: { kind: { type: "string" }, name: { type: "string" } },
				required: ["kind", "name"],
			},
		},
		kind: { type: "string" },
		precision: { type: "string" },
	},
	required: ["location", "formatted_address", "address_components"],
};

// Tool definitions
const GEOCODE_TOOL: Tool = {
	name: "maps_geocode",
	description:
		"Geocode a free-form query or address components starting with country. Use limit > 1 for ambiguous addresses.",
	annotations,
	outputSchema: {
		type: "object",
		oneOf: [
			addressSchema,
			{
				type: "object",
				properties: { results: { type: "array", items: addressSchema } },
				required: ["results"],
			},
		],
	},
	inputSchema: {
		type: "object",
		properties: {
			query: {
				type: "string",
				description: "Free-form address instead of individual components.",
			},
			limit: {
				type: "integer",
				minimum: 1,
				maximum: 10,
				default: 1,
				description: "Above 1, return a results array.",
			},
			include_metadata: metadata,
			country: {
				type: "string",
				description: "The country name",
			},
			state: {
				type: "string",
				description: "The state, region or province name",
			},
			city: {
				type: "string",
				description: "The city or locality name",
			},
			district: {
				type: "string",
				description: "The district or neighborhood within the city",
			},
			street: {
				type: "string",
				description: "The street name",
			},
			house_number: {
				type: "string",
				description: "The house or building number",
			},
			lang: {
				type: "string",
				description: "Language code, e.g. 'ru_RU', 'en_US'",
			},
		},
		required: ["lang"],
	},
};

const REVERSE_GEOCODE_TOOL: Tool = {
	name: "maps_reverse_geocode",
	description: "Find the nearest address for a latitude and longitude.",
	annotations,
	outputSchema: addressSchema,
	inputSchema: {
		type: "object",
		properties: {
			latitude,
			longitude,
			include_metadata: metadata,
			lang: {
				type: "string",
				description: "Language code, e.g. 'ru_RU', 'en_US'",
			},
		},
		required: ["latitude", "longitude", "lang"],
	},
};

const RENDER_MAP_TOOL: Tool = {
	name: "maps_render",
	description:
		"Render a map image. Supply center and both spans in degrees, or omit all four to fit the placemarks automatically.",
	annotations,
	inputSchema: {
		type: "object",
		properties: {
			latitude,
			longitude,
			latitude_span: { type: "number", minimum: 0, maximum: 180 },
			longitude_span: { type: "number", minimum: 0, maximum: 360 },
			lang: {
				type: "string",
				description: "Language code, e.g. 'ru_RU', 'en_US'",
			},
			placemarks: {
				type: "array",
				maxItems: 100,
				items: {
					type: "object",
					properties: {
						latitude,
						longitude,
						color: {
							type: ["string", "null"],
							enum: [...colors.keys(), null],
							default: "red",
						},
						number: { type: ["integer", "null"], minimum: 1, maximum: 99 },
					},
					required: ["latitude", "longitude"],
				},
			},
		},
		required: ["lang"],
	},
};

const MAPS_TOOLS = [
	GEOCODE_TOOL,
	REVERSE_GEOCODE_TOOL,
	RENDER_MAP_TOOL,
] as const;

const YANDEX_MAPS_GEOCODER_BASE_URL = "https://geocode-maps.yandex.ru/1.x/";
const YANDEX_MAPS_STATIC_BASE_URL = "https://static-maps.yandex.ru/v1";

type Args = Record<string, unknown>;

function inRange(value: unknown, min: number, max: number): value is number {
	return typeof value === "number" && value >= min && value <= max;
}

// Existing clients may send numbers as strings, which the server has always accepted.
function numeric(value: unknown) {
	return typeof value === "string" && value.trim() ? Number(value) : value;
}

function coordinates(args: Args) {
	const latitude = numeric(args.latitude);
	const longitude = numeric(args.longitude);
	if (!inRange(latitude, -90, 90) || !inRange(longitude, -180, 180)) {
		throw new Error(
			"Expected latitude in [-90, 90] and longitude in [-180, 180]",
		);
	}
	return `${longitude},${latitude}`;
}

// Clients often send "" for unused optional fields. Nulls are dropped before dispatch.
function addressQuery(args: Args) {
	const parts: string[] = [];
	for (const key of [
		"house_number",
		"street",
		"district",
		"city",
		"state",
		"country",
	]) {
		const value =
			key === "house_number" && typeof args[key] === "number"
				? String(args[key])
				: args[key];
		if (value === undefined || value === "") continue;
		if (typeof value !== "string") throw new Error(`${key} must be a string`);
		parts.push(value);
	}
	const { query = "" } = args;
	if (typeof query !== "string") throw new Error("query must be a string");
	if (query.trim()) {
		if (parts.length)
			throw new Error("Supply either query or address components, not both");
		return query;
	}
	if (!parts.length) throw new Error("Supply query or address components");
	return parts.join(", ");
}

// Error codes such as ENOTFOUND identify the cause without exposing the request URL.
function fetchFailure(error: unknown) {
	if (error instanceof SyntaxError) return "Yandex returned invalid JSON";
	const code =
		error instanceof Error && "code" in error ? error.code : undefined;
	return typeof code === "string" && /^[A-Z][A-Z0-9_]*$/.test(code)
		? `Yandex request failed (${code})`
		: "Could not read the Yandex response";
}

// Do not forward upstream bodies or fetch exceptions, which may contain credentials.
async function requestYandex<T>(
	url: URL,
	read: (response: Response) => Promise<T>,
) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 15000);
	try {
		const response = await fetch(url.toString(), { signal: controller.signal });
		if (!response.ok) {
			const reason =
				response.status === 401 || response.status === 403
					? "Check API key and permissions"
					: response.status === 429
						? "Rate limit or quota exceeded"
						: response.status === 400
							? "Request rejected. Check lang and the other parameters"
							: response.status >= 500
								? "Service unavailable"
								: "Request rejected";
			throw new MapsError(`Yandex ${response.status}: ${reason}`);
		}
		return await read(response);
	} catch (error) {
		if (error instanceof MapsError) throw error;
		if (controller.signal.aborted)
			throw new Error("Yandex request timed out after 15 seconds");
		throw new Error(fetchFailure(error));
	} finally {
		clearTimeout(timer);
		controller.abort();
	}
}

class MapsError extends Error {}

function record(value: unknown): value is Args {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function parseAddress(member: unknown, includeMetadata: boolean) {
	const geo = record(member) && member.GeoObject;
	const meta =
		record(geo) &&
		record(geo.metaDataProperty) &&
		geo.metaDataProperty.GeocoderMetaData;
	if (
		!record(geo) ||
		!record(meta) ||
		typeof meta.text !== "string" ||
		!record(meta.Address) ||
		!Array.isArray(meta.Address.Components) ||
		!meta.Address.Components.every(
			(component) =>
				record(component) &&
				typeof component.kind === "string" &&
				typeof component.name === "string",
		)
	) {
		throw new MapsError("Invalid address in Yandex response");
	}
	let location = null;
	if (geo.Point != null) {
		const pos = record(geo.Point) && geo.Point.pos;
		const point =
			typeof pos === "string" ? pos.trim().split(/\s+/).map(Number) : [];
		if (
			point.length !== 2 ||
			!inRange(point[0], -180, 180) ||
			!inRange(point[1], -90, 90)
		) {
			throw new MapsError("Invalid coordinates in Yandex response");
		}
		location = { lng: point[0], lat: point[1] };
	}
	return {
		location,
		formatted_address: meta.text,
		address_components: meta.Address.Components,
		...(includeMetadata &&
			typeof meta.kind === "string" && { kind: meta.kind }),
		...(includeMetadata &&
			typeof meta.precision === "string" && { precision: meta.precision }),
	};
}

function parseCandidates(members: unknown[], includeMetadata: boolean) {
	const results: ReturnType<typeof parseAddress>[] = [];
	let failure: MapsError | undefined;
	for (const member of members) {
		try {
			results.push(parseAddress(member, includeMetadata));
		} catch (error) {
			if (!(error instanceof MapsError)) throw error;
			failure ??= error;
		}
	}
	if (failure && !results.length) throw failure;
	if (failure)
		console.error(
			`Skipped ${members.length - results.length} malformed Yandex candidates`,
		);
	return results;
}

async function geocode(args: Args, lang: string, reverse: boolean) {
	const limit = reverse || args.limit === undefined ? 1 : args.limit;
	if (!inRange(limit, 1, 10) || !Number.isInteger(limit))
		throw new Error("limit must be an integer from 1 to 10");
	if (
		args.include_metadata !== undefined &&
		typeof args.include_metadata !== "boolean"
	) {
		throw new Error("include_metadata must be a boolean");
	}
	const url = new URL(YANDEX_MAPS_GEOCODER_BASE_URL);
	url.search = new URLSearchParams({
		geocode: reverse ? coordinates(args) : addressQuery(args),
		format: "json",
		results: String(limit),
		...(lang && { lang }),
		apikey: YANDEX_MAPS_API_KEY,
	}).toString();
	return requestYandex(url, async (response) => {
		const data = await response.json();
		const collection =
			record(data) &&
			record(data.response) &&
			data.response.GeoObjectCollection;
		if (!record(collection) || !Array.isArray(collection.featureMember)) {
			throw new MapsError("Invalid Yandex geocoder response");
		}
		const results = parseCandidates(
			collection.featureMember.slice(0, limit),
			args.include_metadata === true,
		);
		if (!results.length)
			throw new MapsError(
				reverse
					? "Reverse geocoding failed: No results found"
					: "Geocoding failed: No results found",
			);
		const structuredContent = limit === 1 ? results[0] : { results };
		return {
			content: [
				{
					type: "text" as const,
					text: JSON.stringify(structuredContent, null, 2),
				},
			],
			structuredContent,
			isError: false,
		};
	});
}

function marker(mark: unknown) {
	if (!record(mark)) throw new Error("Expected a placemark object");
	const color = mark.color ?? "red";
	const number = mark.number ?? undefined;
	if (typeof color !== "string" || !colors.has(color))
		throw new Error("Unsupported placemark color");
	if (
		number !== undefined &&
		(!inRange(number, 1, 99) || !Number.isInteger(number))
	) {
		throw new Error("Placemark number must be an integer from 1 to 99");
	}
	return `${coordinates(mark)},pm2${colors.get(color)}m${number ?? ""}`;
}

async function renderMap(args: Args, lang: string) {
	const { latitude, longitude, placemarks = [] } = args;
	const latitude_span = numeric(args.latitude_span);
	const longitude_span = numeric(args.longitude_span);
	if (!Array.isArray(placemarks) || placemarks.length > 100)
		throw new Error("Expected up to 100 placemarks");
	const url = new URL(YANDEX_MAPS_STATIC_BASE_URL);
	// Omitting both ll and spn lets the Static API fit all markers to the viewport.
	if (
		[latitude, longitude, latitude_span, longitude_span].some(
			(value) => value !== undefined,
		)
	) {
		url.searchParams.set("ll", coordinates(args));
		if (!inRange(latitude_span, 0, 180) || !inRange(longitude_span, 0, 360)) {
			throw new Error(
				"Supply non-negative latitude_span and longitude_span in degrees (maximum 180 and 360)",
			);
		}
		url.searchParams.set("spn", `${longitude_span},${latitude_span}`);
	} else if (!placemarks.length) {
		throw new Error("Supply a complete viewport or at least one placemark");
	}
	url.searchParams.set("l", "map");
	if (lang) url.searchParams.set("lang", lang);
	url.searchParams.set("apikey", YANDEX_MAPS_STATIC_API_KEY);
	if (placemarks.length)
		url.searchParams.set("pt", placemarks.map(marker).join("~"));
	return requestYandex(url, async (response) => {
		const mimeType = response.headers.get("content-type") || "image/png";
		if (!/^image\/(png|jpeg)(;|$)/i.test(mimeType))
			throw new MapsError("Expected a Yandex map image");
		const image = Buffer.from(await response.arrayBuffer());
		if (!image.length) throw new MapsError("Empty Yandex map image");
		return {
			content: [
				{ type: "image" as const, data: image.toString("base64"), mimeType },
			],
			isError: false,
		};
	});
}

// Server setup
function createMCPServer() {
	const server = new Server(
		{
			name: "mcp-server/yandex-maps",
			version: "0.3.0",
		},
		{
			capabilities: {
				tools: {},
			},
		},
	);

	// Set up request handlers
	server.setRequestHandler(ListToolsRequestSchema, async () => ({
		tools: MAPS_TOOLS,
	}));

	server.setRequestHandler(CallToolRequestSchema, async (request) => {
		try {
			const { name, arguments: input = {} } = request.params;
			const args: Args = Object.fromEntries(
				Object.entries(input).filter(([, value]) => value !== null),
			);
			if (!MAPS_TOOLS.some((tool) => tool.name === name))
				throw new Error(`Unknown tool: ${name}`);
			// The schema requires lang, but older clients may omit it and get Yandex's default.
			const { lang = "" } = args;
			if (typeof lang !== "string") throw new Error("lang must be a string");
			if (name === "maps_render") return await renderMap(args, lang.trim());
			return await geocode(args, lang.trim(), name === "maps_reverse_geocode");
		} catch (error) {
			return {
				content: [
					{
						type: "text",
						text:
							error instanceof MapsError
								? safeError(error)
								: `Error: ${safeError(error)}`,
					},
				],
				isError: true,
			};
		}
	});

	return server;
}

// Authentication helper for HTTP mode
function authenticateRequest(req: IncomingMessage): boolean {
	const authToken = process.env.MCP_AUTH_TOKEN;

	// If no auth token is configured, allow all requests
	if (!authToken) {
		return true;
	}

	const authHeader = req.headers.authorization;
	if (!authHeader) {
		return false;
	}

	// Support Bearer token format
	const token = authHeader.startsWith("Bearer ")
		? authHeader.slice(7)
		: authHeader;

	const supplied = Buffer.from(token);
	const expected = Buffer.from(authToken);
	return (
		supplied.length === expected.length && timingSafeEqual(supplied, expected)
	);
}

// HTTP request handler
async function handleHTTPRequest(req: IncomingMessage, res: ServerResponse) {
	// Only allow POST requests
	if (req.method !== "POST") {
		res.writeHead(405, { "Content-Type": "application/json" });
		res.end(
			JSON.stringify({
				jsonrpc: "2.0",
				error: {
					code: -32000,
					message: "Method not allowed. Use POST.",
				},
				id: null,
			}),
		);
		return;
	}

	// Authenticate request
	if (!authenticateRequest(req)) {
		res.writeHead(401, { "Content-Type": "application/json" });
		res.end(
			JSON.stringify({
				jsonrpc: "2.0",
				error: {
					code: -32000,
					message: "Unauthorized. Valid Bearer token required.",
				},
				id: null,
			}),
		);
		return;
	}

	// Read request body
	req.setEncoding("utf8");
	let body = "";
	req.on("data", (chunk) => {
		body += chunk;
	});

	req.on("end", async () => {
		try {
			const parsedBody = JSON.parse(body);

			// Create fresh server and transport instances for stateless operation
			const server = createMCPServer();
			const transport = new StreamableHTTPServerTransport({
				sessionIdGenerator: undefined, // Stateless mode
			});

			await server.connect(transport);
			// Register before sending the response, which may close immediately.
			const close = () =>
				void server.close().catch((err) => console.error(safeError(err)));
			if (res.destroyed) return close();
			res.once("close", close);
			await transport.handleRequest(req, res, parsedBody);
		} catch (error) {
			console.error("Error handling MCP request:", safeError(error));
			if (!res.headersSent) {
				res.writeHead(500, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						jsonrpc: "2.0",
						error: {
							code: -32603,
							message: "Internal server error",
						},
						id: null,
					}),
				);
			}
		}
	});
}

// Run HTTP server
async function runHTTPServer() {
	const port = parseInt(process.env.MCP_PORT || "3000", 10);
	const server = createServer(handleHTTPRequest);

	server.listen(port, () => {
		console.error(`Yandex Maps MCP Server running on HTTP port ${port}`);
		if (process.env.MCP_AUTH_TOKEN) {
			console.error("Authentication enabled");
		} else {
			console.error(
				"WARNING: No authentication token set. Set MCP_AUTH_TOKEN for production use.",
			);
		}
	});

	// Handle graceful shutdown
	process.on("SIGINT", async () => {
		console.error("Shutting down HTTP server...");
		server.close();
		process.exit(0);
	});
}

// Run stdio server
async function runStdioServer() {
	const server = createMCPServer();
	const transport = new StdioServerTransport();
	await server.connect(transport);
	console.error("Yandex Maps MCP Server running on stdio");
}

// Main entry point
async function main() {
	const transportMode = process.env.MCP_TRANSPORT || "stdio";

	if (transportMode === "http") {
		await runHTTPServer();
	} else if (transportMode === "stdio") {
		await runStdioServer();
	} else {
		console.error(
			`Unknown transport mode: ${transportMode}. Use 'stdio' or 'http'.`,
		);
		process.exit(1);
	}
}

main().catch((error) => {
	console.error("Fatal error running server:", error);
	process.exit(1);
});
