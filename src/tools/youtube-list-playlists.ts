import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { listPlaylists } from "../playlist/index.js";

export function registerYoutubeListPlaylistsTool(server: McpServer): void {
  server.registerTool(
    "youtube_list_playlists",
    {
      title: "List Channel Playlists",
      description:
        "List all playlists on the authenticated YouTube channel. " +
        "Returns playlist IDs, titles, descriptions, and video counts.",
      inputSchema: {} as any,
    },
    async () => {
      try {
        const result = await listPlaylists();

        if (result.playlists.length === 0) {
          return {
            content: [
              { type: "text" as const, text: "No playlists found on this channel." },
            ],
          };
        }

        const lines = result.playlists.map((p) => {
          const desc = p.description.length > 100
            ? p.description.slice(0, 100) + "..."
            : p.description;
          return `${p.title} (${p.playlistId}) - ${p.videoCount} videos\n  ${desc}`;
        });

        return {
          content: [
            {
              type: "text" as const,
              text: `Playlists on channel:\n\n${lines.join("\n\n")}`,
            },
          ],
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);
        return {
          content: [{ type: "text" as const, text: message }],
          isError: true,
        };
      }
    },
  );
}
