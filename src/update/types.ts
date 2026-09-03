export interface UpdateVideoOptions {
  /** YouTube video ID of the video to update */
  videoId: string;
  /** New title (omit to keep current) */
  title?: string;
  /** New description (omit to keep current) */
  description?: string;
  /** New tags -- replaces all existing tags (omit to keep current) */
  tags?: string[];
  /** YouTube category ID (omit to keep current) */
  categoryId?: string;
  /**
   * New visibility (omit to keep current). Setting this to 'public' or
   * 'unlisted' also cancels any pending scheduled publish -- the API forbids a
   * publishAt on a non-private video -- and returns a warning saying so.
   */
  privacyStatus?: 'private' | 'unlisted' | 'public';
  /**
   * Scheduled publish time as an RFC 3339 / ISO 8601 datetime
   * (e.g. 2026-09-10T17:00:00-05:00). Requires `privacyStatus: 'private'` and
   * a video that has never been published. (omit to keep current)
   */
  publishAt?: string;
}

export interface UpdateVideoResult {
  /** YouTube video ID */
  videoId: string;
  /** Short URL: https://youtu.be/{videoId} */
  url: string;
  /** Which fields the user provided (and thus were updated) */
  updatedFields: string[];
  /**
   * Non-fatal advisories about the update -- a past-dated publishAt that YouTube
   * will act on immediately, a pending schedule cancelled by a privacy change,
   * a kids declaration that videos.list did not return. Always present; empty
   * when there is nothing to flag.
   */
  warnings: string[];
}
