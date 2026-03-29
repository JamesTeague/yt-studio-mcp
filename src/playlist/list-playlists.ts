import { google } from 'googleapis';
import { getAuthenticatedClient } from '../auth/index.js';
import type { ListPlaylistsResult, PlaylistInfo } from './types.js';

/**
 * List all playlists on the authenticated YouTube channel.
 *
 * Fetches playlists with snippet and contentDetails parts, paginating
 * through all results (YouTube returns max 50 per page).
 */
export async function listPlaylists(): Promise<ListPlaylistsResult> {
  const auth = await getAuthenticatedClient();
  const youtube = google.youtube({ version: 'v3', auth });

  const playlists: PlaylistInfo[] = [];
  let pageToken: string | undefined;

  do {
    const res = await youtube.playlists.list({
      part: ['snippet', 'contentDetails'],
      mine: true,
      maxResults: 50,
      pageToken,
    });

    const items = res.data.items ?? [];
    for (const item of items) {
      playlists.push({
        playlistId: item.id ?? '',
        title: item.snippet?.title ?? '',
        description: item.snippet?.description ?? '',
        videoCount: item.contentDetails?.itemCount ?? 0,
      });
    }

    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  return { playlists };
}
