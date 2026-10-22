import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { setThumbnail } from "../thumbnail/index.js";

const inputSchema = {
  video_id: z
    .string()
    .describe("YouTube video ID"),
  // Containment is a filesystem property and cannot be soundly expressed in a
  // zod string schema -- the guard in media-guard.ts enforces it at call time.
  // This description exists so a calling agent learns the constraint before it
  // attempts the call rather than only from the refusal.
  image_path: z
    .string()
    .describe(
      "Absolute path to the thumbnail image (1280x720 minimum, 2MB maximum). The path must resolve inside the directory named by the YT_ALLOWED_UPLOAD_DIR environment variable; anything outside it (including via .. or a symlink) is refused. If that variable is unset, ALL thumbnail uploads are refused. File content is validated by magic bytes (PNG, JPEG), not by the extension.",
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
