import { google } from 'googleapis';
import { getAuthenticatedClient } from '../auth/index.js';
import type { CreatePlaylistOptions, CreatePlaylistResult } from './types.js';

/**
 * Create a new playlist on the authenticated YouTube channel.
 *
 * Default privacy is 'public' -- playlists are organizational (not content),
 * so there's no safety concern with public visibility.
 */
export async function createPlaylist(
  opts: CreatePlaylistOptions,
): Promise<CreatePlaylistResult> {
  if (!opts.title) {
    throw new Error('Playlist title is required');
  }

  const auth = await getAuthenticatedClient();
  const youtube = google.youtube({ version: 'v3', auth });

  const response = await youtube.playlists.insert({
    part: ['snippet', 'status'],
    requestBody: {
      snippet: {
        title: opts.title,
        description: opts.description ?? '',
      },
      status: {
        privacyStatus: opts.privacy ?? 'public',
      },
    },
  });

  const playlistId = response.data.id!;

  return {
    playlistId,
    url: `https://www.youtube.com/playlist?list=${playlistId}`,
    title: opts.title,
  };
}
