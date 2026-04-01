import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { updateVideo } from "../update/index.js";

const inputSchema = {
  video_id: z
    .string()
    .describe("YouTube video ID of the video to update"),
  title: z
    .string()
    .optional()
    .describe("New video title (max 100 characters). Omit to keep current."),
  description: z
    .string()
    .optional()
    .describe("New video description. Omit to keep current."),
  tags: z
    .array(z.string())
    .optional()
    .describe(
      "New video tags. Replaces all existing tags. Omit to keep current.",
    ),
  category_id: z
    .string()
    .optional()
    .describe("YouTube category ID. Omit to keep current."),
};

interface YoutubeUpdateVideoArgs {
  video_id: string;
  title?: string;
  description?: string;
  tags?: string[];
  category_id?: string;
}

export function registerYoutubeUpdateVideoTool(server: McpServer): void {
  server.registerTool(
    "youtube_update_video",
    {
      title: "Update Video Metadata",
      description:
        "Update an existing YouTube video's metadata (title, description, tags). " +
        "Performs a partial update -- only provided fields are changed, others are preserved. " +
        "Use this to add cross-links or correct metadata after upload.",
      inputSchema: inputSchema as any,
    },
    async (args: YoutubeUpdateVideoArgs) => {
      try {
        const result = await updateVideo({
          videoId: args.video_id,
          title: args.title,
          description: args.description,
          tags: args.tags,
          categoryId: args.category_id,
        });

        return {
          content: [
            {
              type: "text" as const,
              text: [
                "Video updated successfully.",
                `Video ID: ${result.videoId}`,
                `URL: ${result.url}`,
                `Fields updated: ${result.updatedFields.join(", ")}`,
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
