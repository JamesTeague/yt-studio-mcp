export interface PlaylistInfo {
  /** YouTube playlist ID */
  playlistId: string;
  /** Playlist title */
  title: string;
  /** Playlist description */
  description: string;
  /** Number of videos in the playlist */
  videoCount: number;
}

export interface ListPlaylistsResult {
  /** All playlists on the authenticated channel */
  playlists: PlaylistInfo[];
}

export interface AddToPlaylistOptions {
  /** YouTube video ID to add */
  videoId: string;
  /** Playlist IDs to add the video to */
  playlistIds: string[];
}

export interface PlaylistAddEntry {
  /** Playlist ID this result is for */
  playlistId: string;
  /** Whether the video was added successfully */
  status: 'success' | 'error';
  /** Error message (present on failure) */
  error?: string;
}

export interface AddToPlaylistResult {
  /** YouTube video ID that was added */
  videoId: string;
  /** Results for each playlist */
  results: PlaylistAddEntry[];
}

export interface CreatePlaylistOptions {
  /** Playlist title (required, non-empty) */
  title: string;
  /** Playlist description */
  description?: string;
  /** Privacy status (default: 'public' -- playlists are organizational, not content) */
  privacy?: 'public' | 'private' | 'unlisted';
}

export interface CreatePlaylistResult {
  /** YouTube playlist ID */
  playlistId: string;
  /** Playlist URL */
  url: string;
  /** Playlist title */
  title: string;
}
