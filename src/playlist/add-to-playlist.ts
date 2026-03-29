import { google } from 'googleapis';
import { getAuthenticatedClient } from '../auth/index.js';
import type {
  AddToPlaylistOptions,
  AddToPlaylistResult,
  PlaylistAddEntry,
} from './types.js';

/**
 * Add a video to one or more YouTube playlists.
 *
 * Inserts a playlistItem for each playlist ID. Handles partial failures:
 * if some playlists fail, results include error status without throwing.
 */
export async function addToPlaylist(
  opts: AddToPlaylistOptions,
): Promise<AddToPlaylistResult> {
  if (opts.playlistIds.length === 0) {
    throw new Error('No playlist IDs provided');
  }

  const auth = await getAuthenticatedClient();
  const youtube = google.youtube({ version: 'v3', auth });

  const results: PlaylistAddEntry[] = [];

  for (const playlistId of opts.playlistIds) {
    try {
      await youtube.playlistItems.insert({
        part: ['snippet'],
        requestBody: {
          snippet: {
            playlistId,
            resourceId: {
              kind: 'youtube#video',
              videoId: opts.videoId,
            },
          },
        },
      });

      results.push({ playlistId, status: 'success' });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : String(error);
      results.push({ playlistId, status: 'error', error: message });
    }
  }

  return { videoId: opts.videoId, results };
}
