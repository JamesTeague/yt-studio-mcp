import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerResources } from "./resources.js";
import { registerYoutubeAddToPlaylistTool } from "./tools/youtube-add-to-playlist.js";
import { registerYoutubeCreatePlaylistTool } from "./tools/youtube-create-playlist.js";
import { registerYoutubeListPlaylistsTool } from "./tools/youtube-list-playlists.js";
import { registerYoutubeScheduleLivestreamTool } from "./tools/youtube-schedule-livestream.js";
import { registerYoutubeSetThumbnailTool } from "./tools/youtube-set-thumbnail.js";
import { registerYoutubeUploadCaptionsTool } from "./tools/youtube-upload-captions.js";
import { registerYoutubeUpdateVideoTool } from "./tools/youtube-update-video.js";
import { registerYoutubeUploadTool } from "./tools/youtube-upload.js";

/**
 * Register all yt-studio-mcp tools and resources on the given server.
 */
export function registerAll(server: McpServer): void {
  registerYoutubeUploadTool(server);
  registerYoutubeSetThumbnailTool(server);
  registerYoutubeUploadCaptionsTool(server);
  registerYoutubeListPlaylistsTool(server);
  registerYoutubeAddToPlaylistTool(server);
  registerYoutubeCreatePlaylistTool(server);
  registerYoutubeScheduleLivestreamTool(server);
  registerYoutubeUpdateVideoTool(server);
  registerResources(server);
}
