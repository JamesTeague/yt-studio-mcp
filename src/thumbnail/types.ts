export interface ThumbnailOptions {
  /** YouTube video ID to set the thumbnail on */
  videoId: string;
  /** Absolute path to the thumbnail image (PNG/JPG, 1280x720 min, 2MB max) */
  imagePath: string;
}

export interface ThumbnailResult {
  /** YouTube video ID */
  videoId: string;
  /** URL of the set thumbnail */
  thumbnailUrl: string;
}
