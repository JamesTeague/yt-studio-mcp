export interface ScheduleLivestreamOptions {
  /** Broadcast title (max 100 chars) */
  title: string;
  /** Broadcast description */
  description: string;
  /** ISO 8601 datetime with timezone offset */
  scheduledStartTime: string;
  /** Absolute path to thumbnail image (PNG/JPG, 1280x720 min, 2MB max) */
  thumbnailPath?: string;
  /** Playlist ID to add broadcast to */
  playlistId?: string;
  /** Paid promotion disclosure (default false) */
  paidPromotion?: boolean;
  /** Broadcast privacy: public, unlisted, or private (default public) */
  privacy?: 'public' | 'unlisted' | 'private';
  /** Video tags for search discoverability */
  tags?: string[];
}

export interface StreamInfo {
  /** YouTube stream ID */
  id: string;
  /** Stream key for OBS */
  streamKey: string;
  /** RTMP ingestion URL */
  ingestionAddress: string;
  /** Whether an existing stream was reused (vs newly created) */
  wasReused: boolean;
}

export interface ScheduleLivestreamResult {
  /** Broadcast/video ID (they are the same) */
  broadcastId: string;
  /** Watch URL: https://youtu.be/{broadcastId} */
  url: string;
  /** Title as scheduled */
  title: string;
  /** Scheduled start time as confirmed by API */
  scheduledStartTime: string;
  /** Stream key for OBS verification */
  streamKey: string;
  /** Whether existing stream was reused */
  streamReused: boolean;
  /** Whether Sports category (17) was set via videos.update */
  categorySet: boolean;
  /** Whether custom thumbnail was uploaded */
  thumbnailSet: boolean;
  /** Whether broadcast was added to playlist */
  playlistAdded: boolean;
  /** Value of hasPaidProductPlacement written via videos.update */
  paidPromotionSet: boolean;
  /** Whether monetization (mid-roll cuepoints) was enabled */
  monetizationEnabled: boolean;
  /** Warnings from non-fatal enrichment failures */
  warnings: string[];
}
