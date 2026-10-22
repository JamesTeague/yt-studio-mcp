import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { uploadVideo } from "../upload/index.js";

const inputSchema = {
  // Containment is a filesystem property and cannot be soundly expressed in a
  // zod string schema -- the guard in media-guard.ts enforces it at call time.
  // This description exists so a calling agent learns the constraint before it
  // attempts the call rather than only from the refusal.
  file_path: z
    .string()
    .describe(
      "Absolute path to the video file to upload. The path must resolve inside the directory named by the YT_ALLOWED_UPLOAD_DIR environment variable; anything outside it (including via .. or a symlink) is refused. If that variable is unset, ALL video file uploads are refused. File content is validated by magic bytes (MP4/MOV, MKV/WebM, AVI), not by the extension.",
    ),
  title: z
    .string()
    .describe("Video title (max 100 characters)"),
  description: z
    .string()
    .describe(
      "Video description. Include chapter timestamps (e.g. '0:00 Intro') for YouTube chapters.",
    ),
  tags: z
    .array(z.string())
    .optional()
    .describe("Video tags for search discoverability"),
  category_id: z
    .string()
    .optional()
    .describe("YouTube category ID (default: '17' for Sports)"),
  language: z
    .string()
    .optional()
    .describe("ISO 639-1 language code (default: 'en')"),
  privacy: z
    .enum(["private", "unlisted", "public"])
    .optional()
    .describe("Video visibility (default: 'private')"),
};

interface YoutubeUploadArgs {
  file_path: string;
  title: string;
  description: string;
  tags?: string[];
  category_id?: string;
  language?: string;
  privacy?: "private" | "unlisted" | "public";
}

export function registerYoutubeUploadTool(server: McpServer): void {
  server.registerTool(
    "youtube_upload",
    {
      title: "Upload Video to YouTube",
      description:
        "Upload a video to YouTube with metadata. Returns the video ID and URL. " +
        "Progress is reported to stderr during upload. " +
        "Set privacy to 'private' (default) for review before publishing.",
      inputSchema: inputSchema as any,
    },
    async (args: YoutubeUploadArgs) => {
      try {
        const result = await uploadVideo({
          filePath: args.file_path,
          title: args.title,
          description: args.description,
          tags: args.tags,
          categoryId: args.category_id,
          language: args.language,
          privacy: args.privacy,
        });

        const sizeMB = (result.fileSizeBytes / 1_048_576).toFixed(1);
        const durationSec = (result.durationMs / 1000).toFixed(1);

        return {
          content: [
            {
              type: "text" as const,
              text: [
                `Video uploaded successfully.`,
                `Video ID: ${result.videoId}`,
                `URL: ${result.url}`,
                `File size: ${sizeMB} MB`,
                `Upload duration: ${durationSec}s`,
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
