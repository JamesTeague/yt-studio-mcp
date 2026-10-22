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
        // Containment is a filesystem property and cannot be soundly expressed
        // in a zod string schema -- the guard in media-guard.ts enforces it at
        // call time. This description exists so a calling agent learns the
        // constraint before it attempts the call rather than from the refusal.
        file_path: z
          .string()
          .describe(
            "Absolute path to the caption file. The path must resolve inside the directory named by the YT_ALLOWED_UPLOAD_DIR environment variable; anything outside it (including via .. or a symlink) is refused. If that variable is unset, ALL caption uploads are refused. Format is detected from the file's content (SubRip or WebVTT), not from the extension. If any one entry is refused, nothing is uploaded.",
          ),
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
        "Upload SubRip (SRT) or WebVTT caption tracks to a YouTube video. " +
        "The format of each track is detected from its content, not its extension. " +
        "Supports multiple languages in a single call. " +
        "At least one English track is required. " +
        "Every file must resolve inside YT_ALLOWED_UPLOAD_DIR; a refusal on any " +
        "one entry means nothing is uploaded.",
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
