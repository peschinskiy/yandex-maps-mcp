# Yandex Maps MCP Server

[![npm version](https://img.shields.io/npm/v/yandex-maps-mcp)](https://www.npmjs.com/package/yandex-maps-mcp)
[![Monthly downloads](https://img.shields.io/npm/dm/yandex-maps-mcp)](https://www.npmjs.com/package/yandex-maps-mcp)

MCP Server for the Yandex Maps API.

> "Show me the map of Berlin"

> "Show me location of ..."

<p align="center">
  <img src="https://raw.githubusercontent.com/peschinskiy/yandex-maps-mcp/main/example-usage.png" width="60%" alt="Yandex Maps MCP Screenshot">
</p>

## Tools

All tools require `lang`, for example `ru_RU` or `en_US`.

### `maps_geocode`

Supply either a free-form `query` or a `country` with optional `state`, `city`,
`district`, `street` and `house_number`. For ambiguous addresses, request
multiple candidates.

```json
{
  "query": "Springfield, USA",
  "lang": "en_US",
  "limit": 3,
  "include_metadata": true
}
```

With `limit` omitted or set to 1, the result is a single address. Values from
2 to 10 return `{ "results": [...] }` in Yandex's order, even when only one
candidate matches. No matches produce a tool error.

### `maps_reverse_geocode`

Supply `latitude` and `longitude` in degrees to get a single address.
For example, use `{"latitude":55.75,"longitude":37.62,"lang":"ru_RU"}`.

Both geocoding tools return JSON as text and the same object in
`structuredContent`. An address contains `location` (`{ "lng": ..., "lat": ... }`
or `null`), `formatted_address` and `address_components`. Set `include_metadata`
to `true` to include Yandex's `kind` and `precision` when available. For example,
`near` can indicate a nearby house instead of the requested number.
See [Yandex match precision](https://yandex.com/maps-api/docs/geocoder-api/response.html).

### `maps_render`

Returns a map image. To set the viewport explicitly, provide center
`latitude` and `longitude` plus non-negative `latitude_span` and `longitude_span`
in degrees. Placemarks are optional in this mode. Omit all four viewport
fields to let Yandex fit the map to one or more placemarks.

```json
{
  "lang": "ru_RU",
  "placemarks": [
    { "latitude": 55.752, "longitude": 37.617, "number": 1 },
    { "latitude": 55.729, "longitude": 37.601, "color": "blue", "number": 2 }
  ]
}
```

Use up to 100 placemarks. Each requires `latitude` and `longitude`.
Optional fields are `number` (1–99) and `color` (red by default, blue, green,
orange, purple, yellow, pink, white or gray). A null color or number uses the default
red or unnumbered marker, respectively. See [Yandex placemarks](https://yandex.com/maps-api/docs/static-api/request/markers.html).

## Setup

### API Keys
You'll need two Yandex Maps API keys:

1. "JavaScript and Geocoder API" key for geocoding functions
2. Static API key for map rendering

To generate API keys:
1. Open https://developer.tech.yandex.ru/ and authorize
2. Click "Connect APIs". Choose "JavaScript and Geocoder API" and fill the form
3. Navigate to API's dashboard page and copy API key there
4. Repeat from step 2 for Static API.

### Quick start with npm (stdio)

Install Node.js with npm, then add the following entry to your client's
`mcpServers` configuration. Replace both placeholders with your Yandex API keys.
If you already have other servers, keep their entries.

```json
{
  "mcpServers": {
    "yandex-maps": {
      "command": "npx",
      "args": ["-y", "yandex-maps-mcp@latest"],
      "env": {
        "YANDEX_MAPS_API_KEY": "<YOUR_GEOCODER_API_KEY>",
        "YANDEX_MAPS_STATIC_API_KEY": "<YOUR_STATIC_API_KEY>"
      }
    }
  }
}
```

Restart the client and check that `maps_geocode`, `maps_reverse_geocode` and
`maps_render` appear in its tools list.

[ChatGPT](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
connects over HTTP through an HTTPS endpoint or a supported tunnel.
See [Usage as HTTP Server](#usage-as-http-server) for server setup.

### Run from source

1. Clone the repository
2. Install dependencies:
   ```bash
   npm install
   ```
3. Set your API keys:
   ```bash
   export YANDEX_MAPS_API_KEY="your-geocoder-api-key"
   export YANDEX_MAPS_STATIC_API_KEY="your-static-api-key"
   ```
4. Build server
   ```bash
   npm run build
   ```
5. Run the server:
   ```bash
   node dist/index.js
   ```

For a local build, use `node` as the client command and the absolute path to
`dist/index.js` as its only argument.

### Tests

Run `npm run check` to check formatting, imports, lint rules and TypeScript types.
Use `npm run lint` for linting alone and `npm run format` to format the server and tests.

Run `npm test` for offline regression tests. With both API keys exported,
`npm run test:e2e` starts the local server over stdio and calls all three tools.
Use `npm run test:e2e -- --http` to test an already running local HTTP server
with the same port and token. Each live run uses two Geocoder requests and
one Static Maps request. Add `--extended` after the npm argument separator
(for example, `npm run test:e2e -- --extended`) for one additional geocoding
request and one additional map request covering candidates and numbered pins.

### Usage as HTTP Server

The server supports Streamable HTTP transport for remote access and web-based clients like n8n.

#### Starting the HTTP Server

```bash
# Set required environment variables
export YANDEX_MAPS_API_KEY="your-geocoder-api-key"
export YANDEX_MAPS_STATIC_API_KEY="your-static-api-key"
export MCP_TRANSPORT="http"
export MCP_PORT="3000"  # Optional, defaults to 3000
export MCP_AUTH_TOKEN="your-secret-token"  # Optional but recommended

# Run the server
node dist/index.js
```

#### Configuration

The HTTP server is **stateless** and uses the following environment variables:

- `MCP_TRANSPORT`: Set to `"http"` to enable HTTP mode (default: `"stdio"`)
- `MCP_PORT`: Port number for HTTP server (default: `3000`)
- `MCP_AUTH_TOKEN`: Optional Bearer token for authentication. If not set, the server runs without authentication (not recommended for production)
- `YANDEX_MAPS_API_KEY`: Your Yandex Geocoder API key (required)
- `YANDEX_MAPS_STATIC_API_KEY`: Your Yandex Static Maps API key (required)

#### Authentication

When `MCP_AUTH_TOKEN` is set, clients must include it in the `Authorization` header:

```
Authorization: Bearer your-secret-token
```

#### Usage with n8n

To use with n8n, configure the MCP Client node with:
- **Server Transport**: `HTTP Streamable`
- **URL**: `http://your-server:3000` (adjust host and port as needed)
- **Authentication**: Add Bearer token if configured

## Known Limitations

Yandex Maps Places API has no free tier, which means that LLMs cannot retrieve organization addresses and coordinates through the Yandex Maps MCP. It can only geocode places whose addresses or coordinates are already known to the model or retrieved from other sources such as explicit user input, Web Search, or third-party MCPs.

## License

This project is licensed under the MIT License - see the [LICENSE](https://github.com/peschinskiy/yandex-maps-mcp/blob/main/LICENSE) file for details.
