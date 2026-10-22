import type { ScheduleLivestreamResult } from "../livestream/types.js";

const MASK = "••••";

/**
 * Mask the OBS stream key for display.
 *
 * The reusable stream key is a persistent secret, and MCP tool results land
 * in session transcripts. Showing only the last 4 chars is enough to
 * eyeball-match against OBS without disclosing the key. Keys of 8 chars or
 * fewer are fully masked -- revealing 4 of them gives away too much.
 */
export function maskStreamKey(streamKey: string): string {
  if (!streamKey) return "(unavailable)";
  if (streamKey.length <= 8) return MASK;
  return MASK + streamKey.slice(-4);
}

/**
 * Render the youtube_schedule_livestream tool result text.
 * `provided` flags distinguish "not provided" from "FAILED" for the optional
 * thumbnail and playlist steps.
 */
export function formatScheduleLivestreamOutput(
  result: ScheduleLivestreamResult,
  provided: { thumbnail: boolean; playlist: boolean },
): string {
  return [
    `Livestream scheduled successfully.`,
    `Broadcast ID: ${result.broadcastId}`,
    `URL: ${result.url}`,
    `Scheduled: ${result.scheduledStartTime}`,
    `Stream key: ${maskStreamKey(result.streamKey)}`,
    `Stream reused: ${result.streamReused}`,
    `Category (Sports): ${result.categorySet ? "set" : "FAILED"}`,
    `Paid promotion: ${result.paidPromotionSet ? "yes" : "no"}`,
    `Monetization: ${result.monetizationEnabled ? "enabled" : "not enabled (see warnings)"}`,
    result.thumbnailSet
      ? `Thumbnail: set`
      : provided.thumbnail
        ? `Thumbnail: FAILED`
        : `Thumbnail: not provided`,
    result.playlistAdded
      ? `Playlist: added`
      : provided.playlist
        ? `Playlist: FAILED`
        : `Playlist: not provided`,
    ...(result.warnings.length > 0
      ? [`Warnings:`, ...result.warnings.map((w) => `  - ${w}`)]
      : []),
  ].join("\n");
}
