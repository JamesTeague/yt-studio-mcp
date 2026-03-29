import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { scheduleLivestream } from "../livestream/index.js";

const inputSchema = {
  title: z
    .string()
    .max(100)
    .describe("Broadcast title (max 100 characters)"),
  description: z
    .string()
    .describe("Broadcast description"),
  scheduled_start_time: z
    .string()
    .describe(
      "Scheduled start time in ISO 8601 with timezone offset " +
        "(e.g. '2026-09-14T20:15:00-05:00' for 8:15 PM Central)",
    ),
  thumbnail_path: z
    .string()
    .optional()
    .describe(
      "Absolute path to thumbnail image (PNG/JPG, 1280x720 min, 2MB max)",
    ),
  playlist_id: z
    .string()
    .optional()
    .describe(
      "Playlist ID to add the broadcast to (e.g. Teague's Take playlist)",
    ),
  paid_promotion: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "Whether broadcast has paid product placement disclosure (default false)",
    ),
  privacy: z
    .enum(["public", "unlisted", "private"])
    .optional()
    .default("public")
    .describe(
      "Broadcast visibility (default public)",
    ),
  tags: z
    .array(z.string())
    .optional()
    .describe(
      "Video tags for search discoverability",
    ),
};

interface YoutubeScheduleLivestreamArgs {
  title: string;
  description: string;
  scheduled_start_time: string;
  thumbnail_path?: string;
  playlist_id?: string;
  paid_promotion?: boolean;
  privacy?: "public" | "unlisted" | "private";
  tags?: string[];
}

export function registerYoutubeScheduleLivestreamTool(
  server: McpServer,
): void {
  server.registerTool(
    "youtube_schedule_livestream",
    {
      title: "Schedule YouTube Livestream",
      description:
        "Schedule a YouTube livestream with all metadata and defaults. " +
        "Binds to a reusable stream (OBS stream key stays the same). " +
        "Sets Sports category, optional thumbnail, optional playlist, " +
        "optional paid promotion flag, and attempts monetization with mid-rolls. " +
        "Defaults: public visibility, DVR on, embed off, auto-start, auto-stop, " +
        "ultra-low latency, record from start.",
      inputSchema: inputSchema as any,
    },
    async (args: YoutubeScheduleLivestreamArgs) => {
      try {
        const result = await scheduleLivestream({
          title: args.title,
          description: args.description,
          scheduledStartTime: args.scheduled_start_time,
          thumbnailPath: args.thumbnail_path,
          playlistId: args.playlist_id,
          paidPromotion: args.paid_promotion,
          privacy: args.privacy,
          tags: args.tags,
        });

        return {
          content: [
            {
              type: "text" as const,
              text: [
                `Livestream scheduled successfully.`,
                `Broadcast ID: ${result.broadcastId}`,
                `URL: ${result.url}`,
                `Scheduled: ${result.scheduledStartTime}`,
                `Stream key: ${result.streamKey}`,
                `Stream reused: ${result.streamReused}`,
                `Category (Sports): ${result.categorySet ? "set" : "FAILED"}`,
                `Paid promotion: ${result.paidPromotionSet ? "set" : "not set"}`,
                `Monetization: ${result.monetizationEnabled ? "enabled" : "not enabled (see warnings)"}`,
                result.thumbnailSet
                  ? `Thumbnail: set`
                  : args.thumbnail_path
                    ? `Thumbnail: FAILED`
                    : `Thumbnail: not provided`,
                result.playlistAdded
                  ? `Playlist: added`
                  : args.playlist_id
                    ? `Playlist: FAILED`
                    : `Playlist: not provided`,
                ...(result.warnings.length > 0
                  ? [`Warnings:`, ...result.warnings.map((w) => `  - ${w}`)]
                  : []),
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
