#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerAll } from "./exports.js";

const server = new McpServer({
  name: "yt-studio-mcp",
  version: "0.1.0",
});

registerAll(server);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error("yt-studio-mcp server running on stdio");
}

main().catch((error: unknown) => {
  console.error(
    "Fatal error:",
    error instanceof Error ? error.message : String(error),
  );
  process.exit(1);
});
