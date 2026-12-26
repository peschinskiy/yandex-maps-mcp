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

1. `maps_geocode`
   - Convert address to coordinates
   - Inputs:
     - `country` (string) - The country name
     - `lang` (string) - Language code (e.g., 'ru_RU', 'en_US')
     - `state` (string, optional) - The state, region or province name
     - `city` (string, optional) - The city or locality name
     - `district` (string, optional) - The district or neighborhood within the city
     - `street` (string, optional) - The street name
     - `house_number` (string, optional) - The house or building number
   - Returns: location, formatted_address, address_components

2. `maps_reverse_geocode`
   - Convert coordinates to address
   - Inputs:
     - `latitude` (number)
     - `longitude` (number)
     - `lang` (string) - Language code (e.g., 'ru_RU', 'en_US')
   - Returns: location, formatted_address, address_components

3. `maps_render`
   - Render a map as a png image
   - Inputs:
     - `latitude` (number) - Latitude coordinate of map center
     - `longitude` (number) - Longitude coordinate of map center
     - `latitude_span` (number) - Height of map image in degrees
     - `longitude_span` (number) - Width of map image in degrees
     - `lang` (string) - Language code (e.g., 'ru_RU', 'en_US')
     - `placemarks` (array, optional) - Array of placemarks to display on the map with style "pm2rdm"
       - Each placemark should have `latitude` and `longitude` properties
   - Returns: PNG image of the map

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
one Static Maps request.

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
