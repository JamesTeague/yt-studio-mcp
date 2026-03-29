export interface UploadOptions {
  /** Absolute path to the video file */
  filePath: string;
  /** Video title (max 100 chars) */
  title: string;
  /** Video description (may include chapter timestamps) */
  description: string;
  /** Optional tags for the video */
  tags?: string[];
  /** YouTube category ID (default "17" for Sports) */
  categoryId?: string;
  /** ISO 639-1 language code (default "en") */
  language?: string;
  /** Video visibility (default "private" for safety) */
  privacy?: 'private' | 'unlisted' | 'public';
}

export interface UploadResult {
  /** YouTube video ID */
  videoId: string;
  /** Short URL: https://youtu.be/{videoId} */
  url: string;
  /** Title as uploaded */
  title: string;
  /** File size in bytes */
  fileSizeBytes: number;
  /** Upload wall-clock time in milliseconds */
  durationMs: number;
}
