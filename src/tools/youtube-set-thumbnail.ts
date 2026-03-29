import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { setThumbnail } from "../thumbnail/index.js";

const inputSchema = {
  video_id: z
    .string()
    .describe("YouTube video ID"),
  image_path: z
    .string()
    .describe(
      "Absolute path to thumbnail image (PNG/JPG, 1280x720 min, 2MB max)",
    ),
};

interface YoutubeSetThumbnailArgs {
  video_id: string;
  image_path: string;
}

export function registerYoutubeSetThumbnailTool(server: McpServer): void {
  server.registerTool(
    "youtube_set_thumbnail",
    {
      title: "Set Video Thumbnail",
      description:
        "Set a custom thumbnail on a YouTube video. " +
        "Image must be PNG or JPG, at least 1280x720, and under 2MB.",
      inputSchema: inputSchema as any,
    },
    async (args: YoutubeSetThumbnailArgs) => {
      try {
        const result = await setThumbnail({
          videoId: args.video_id,
          imagePath: args.image_path,
        });

        return {
          content: [
            {
              type: "text" as const,
              text: [
                "Thumbnail set successfully.",
                `Video ID: ${result.videoId}`,
                `Thumbnail URL: ${result.thumbnailUrl}`,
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
