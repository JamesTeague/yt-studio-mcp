import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createPlaylist } from "../playlist/index.js";

const inputSchema = {
  title: z
    .string()
    .describe("Playlist title"),
  description: z
    .string()
    .optional()
    .describe("Playlist description"),
  privacy: z
    .enum(["public", "private", "unlisted"])
    .optional()
    .describe("Privacy status (default: public)"),
};

interface YoutubeCreatePlaylistArgs {
  title: string;
  description?: string;
  privacy?: "public" | "private" | "unlisted";
}

export function registerYoutubeCreatePlaylistTool(server: McpServer): void {
  server.registerTool(
    "youtube_create_playlist",
    {
      title: "Create YouTube Playlist",
      description:
        "Create a new playlist on the authenticated YouTube channel. " +
        "Returns playlist ID and URL. Default privacy is 'public' (playlists are organizational).",
      inputSchema: inputSchema as any,
    },
    async (args: YoutubeCreatePlaylistArgs) => {
      try {
        const result = await createPlaylist({
          title: args.title,
          description: args.description,
          privacy: args.privacy,
        });

        return {
          content: [
            {
              type: "text" as const,
              text: `Playlist created successfully.\nPlaylist ID: ${result.playlistId}\nURL: ${result.url}`,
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
