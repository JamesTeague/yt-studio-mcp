#!/usr/bin/env node

/**
 * Unified entry point for yt-studio-mcp.
 * Routes to auth CLI or MCP server based on argv.
 *
 *   yt-studio-mcp auth          -> CLI auth flow
 *   yt-studio-mcp auth --status -> CLI auth status
 *   yt-studio-mcp               -> MCP stdio server (default)
 */

const command = process.argv[2];

if (command === 'auth') {
  await import('./cli.js');
} else {
  await import('./server.js');
}
