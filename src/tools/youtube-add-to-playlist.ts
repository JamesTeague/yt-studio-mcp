import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { addToPlaylist } from "../playlist/index.js";

const inputSchema = {
  video_id: z
    .string()
    .describe("YouTube video ID"),
  playlist_ids: z
    .array(z.string())
    .describe("Playlist IDs to add the video to"),
};

interface YoutubeAddToPlaylistArgs {
  video_id: string;
  playlist_ids: string[];
}

export function registerYoutubeAddToPlaylistTool(server: McpServer): void {
  server.registerTool(
    "youtube_add_to_playlist",
    {
      title: "Add Video to Playlist",
      description:
        "Add a YouTube video to one or more playlists. " +
        "Handles partial failures: returns per-playlist success/error status.",
      inputSchema: inputSchema as any,
    },
    async (args: YoutubeAddToPlaylistArgs) => {
      try {
        const result = await addToPlaylist({
          videoId: args.video_id,
          playlistIds: args.playlist_ids,
        });

        const lines = result.results.map((r) => {
          if (r.status === 'success') {
            return `  ${r.playlistId}: success`;
          }
          return `  ${r.playlistId}: error (${r.error})`;
        });

        return {
          content: [
            {
              type: "text" as const,
              text: [
                `Video ${result.videoId} playlist results:`,
                "",
                ...lines,
              ].join("\n"),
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
