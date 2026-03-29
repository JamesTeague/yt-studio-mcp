import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { publishWorkflow as publishWorkflowContent } from "./embedded-resources.js";

export function registerResources(server: McpServer): void {

  server.resource(
    "Publish Workflow",
    "resource:///publish-workflow",
    {
      description:
        "Step-by-step guide for publishing a complete YouTube video via MCP tools. " +
        "Covers upload, thumbnail, captions, and playlist attachment. " +
        "Load this when the user wants to publish an episode.",
      mimeType: "text/markdown",
    },
    (uri) => ({
      contents: [
        {
          uri: uri.href,
          text: publishWorkflowContent,
          mimeType: "text/markdown",
        },
      ],
    }),
  );
}
