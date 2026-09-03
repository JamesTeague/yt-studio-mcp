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
  privacy: z
    .enum(["private", "unlisted", "public"])
    .optional()
    .describe("New video visibility. Omit to keep current."),
  publish_at: z
    .string()
    .optional()
    .describe(
      "Scheduled publish time as an RFC 3339 datetime with timezone offset " +
        '(e.g. 2026-09-10T17:00:00-05:00). Requires privacy: "private" in the ' +
        "same call, and only works on a video that has never been published. " +
        "A past-dated value publishes immediately. Setting privacy to public or " +
        "unlisted cancels any pending schedule and reports it as a warning.",
    ),
};

interface YoutubeUpdateVideoArgs {
  video_id: string;
  title?: string;
  description?: string;
  tags?: string[];
  category_id?: string;
  privacy?: "private" | "unlisted" | "public";
  publish_at?: string;
}

export function registerYoutubeUpdateVideoTool(server: McpServer): void {
  server.registerTool(
    "youtube_update_video",
    {
      title: "Update Video Metadata",
      description:
        "Update an existing YouTube video's metadata (title, description, tags), " +
        "its visibility (private/unlisted/public), or schedule it to publish later. " +
        "Performs a partial update -- only provided fields are changed, others are preserved. " +
        "Use this to add cross-links, correct metadata, or publish a staged video after upload.",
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
          privacyStatus: args.privacy,
          publishAt: args.publish_at,
        });

        const lines = [
          result.updatedFields.length > 0
            ? "Video updated successfully."
            : "No update was sent.",
          `Video ID: ${result.videoId}`,
          `URL: ${result.url}`,
          result.updatedFields.length > 0
            ? `Fields updated: ${result.updatedFields.join(", ")}`
            : "Fields updated: none",
        ];
        // Warnings are how side effects reach the caller -- a cancelled schedule,
        // an immediate publish, a missing kids declaration. Always render them.
        for (const warning of result.warnings) {
          lines.push(`Warning: ${warning}`);
        }

        return {
          content: [
            {
              type: "text" as const,
              text: lines.join("\n"),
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
