export interface CaptionEntry {
  /** Absolute path to the SRT caption file */
  filePath: string;
  /** BCP-47 language code (e.g., "en", "en-US", "es") */
  language: string;
  /** Optional display name for the caption track */
  name?: string;
}

export interface CaptionOptions {
  /** YouTube video ID to add captions to */
  videoId: string;
  /** Caption tracks to upload */
  captions: CaptionEntry[];
}

export interface CaptionTrackResult {
  /** Language code for this track */
  language: string;
  /** YouTube caption ID (present on success) */
  captionId?: string;
  /** Whether the track was uploaded successfully */
  status: 'success' | 'error';
  /** Error message (present on failure) */
  error?: string;
}

export interface CaptionResult {
  /** YouTube video ID */
  videoId: string;
  /** Results for each caption track */
  tracks: CaptionTrackResult[];
}
