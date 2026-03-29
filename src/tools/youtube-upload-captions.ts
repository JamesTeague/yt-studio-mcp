import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { uploadCaptions } from "../captions/index.js";

const inputSchema = {
  video_id: z
    .string()
    .describe("YouTube video ID"),
  captions: z
    .array(
      z.object({
        file_path: z.string().describe("Absolute path to the SRT caption file"),
        language: z
          .string()
          .describe("BCP-47 language code (e.g., 'en', 'en-US', 'es')"),
        name: z
          .string()
          .optional()
          .describe("Optional display name for the caption track"),
      }),
    )
    .describe(
      "Caption tracks to upload. At least one English track (language starting with 'en') is required.",
    ),
};

interface YoutubeUploadCaptionsArgs {
  video_id: string;
  captions: { file_path: string; language: string; name?: string }[];
}

export function registerYoutubeUploadCaptionsTool(server: McpServer): void {
  server.registerTool(
    "youtube_upload_captions",
    {
      title: "Upload Captions to Video",
      description:
        "Upload SRT caption tracks to a YouTube video. " +
        "Supports multiple languages in a single call. " +
        "At least one English track is required.",
      inputSchema: inputSchema as any,
    },
    async (args: YoutubeUploadCaptionsArgs) => {
      try {
        const mapped = args.captions.map((c) => ({
          filePath: c.file_path,
          language: c.language,
          name: c.name,
        }));

        const result = await uploadCaptions({
          videoId: args.video_id,
          captions: mapped,
        });

        const trackLines = result.tracks.map((t) => {
          if (t.status === 'success') {
            return `  ${t.language}: success (${t.captionId})`;
          }
          return `  ${t.language}: error (${t.error})`;
        });

        return {
          content: [
            {
              type: "text" as const,
              text: [
                "Captions uploaded.",
                `Video ID: ${result.videoId}`,
                "",
                ...trackLines,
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
