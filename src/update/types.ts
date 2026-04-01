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
}

export interface UpdateVideoResult {
  /** YouTube video ID */
  videoId: string;
  /** Short URL: https://youtu.be/{videoId} */
  url: string;
  /** Which fields the user provided (and thus were updated) */
  updatedFields: string[];
}
