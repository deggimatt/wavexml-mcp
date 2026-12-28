#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { SERVER_NAME, SERVER_VERSION, createWaveXmlServer } from "./server.js";

const HELP_TEXT = `${SERVER_NAME} v${SERVER_VERSION}
Official stdio-to-HTTP MCP bridge for the local WaveXML desktop app.

Usage:
  wavexml-mcp [options]

Options:
  -h, --help      Show this help message and exit
  -v, --version   Show version and exit

Environment variables:
  WAVEXML_MCP_URL               Local WaveXML Streamable HTTP URL (default: http://127.0.0.1:47390/mcp)
  WAVEXML_MCP_PROBE_TIMEOUT_MS  Timeout in ms for discovery/session probes (default: 1500)
  WAVEXML_MCP_TIMEOUT_MS        Timeout in ms for tool calls (default: 600000)

More info: https://wavexml.com/ai
`;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--version") || args.includes("-v")) {
    process.stdout.write(`${SERVER_VERSION}\n`);
    return;
  }
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(HELP_TEXT);
    return;
  }

  const server = createWaveXmlServer();
  const transport = new StdioServerTransport();

  const shutdown = async () => {
    try {
      await server.close();
    } finally {
      process.exit(0);
    }
  };

  process.once("SIGINT", () => {
    void shutdown();
  });
  process.once("SIGTERM", () => {
    void shutdown();
  });

  await server.connect(transport);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.stack ?? err.message : String(err);
  process.stderr.write(`[${SERVER_NAME}] Fatal startup error: ${message}\n`);
  process.exit(1);
});
