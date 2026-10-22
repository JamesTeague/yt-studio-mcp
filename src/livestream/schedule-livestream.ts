import { google } from 'googleapis';
import { getAuthenticatedClient } from '../auth/index.js';
import { getOrCreateStream } from './get-or-create-stream.js';
import { setThumbnail } from '../thumbnail/set-thumbnail.js';
import { addToPlaylist } from '../playlist/add-to-playlist.js';
import type {
  ScheduleLivestreamOptions,
  ScheduleLivestreamResult,
} from './types.js';

/**
 * Create a YouTube broadcast, bind it to a reusable stream, apply enrichment
 * (category, paid promotion, monetization, thumbnail, playlist), and return
 * everything the caller needs.
 *
 * All contentDetails are set explicitly -- no reliance on API defaults.
 * See BCAST-03 requirements.
 *
 * Enrichment steps are independently error-handled. Failures add warnings
 * to the result rather than throwing (except videos.update for category +
 * paid promotion, which is mandatory).
 */
export async function scheduleLivestream(
  opts: ScheduleLivestreamOptions,
): Promise<ScheduleLivestreamResult> {
  const auth = await getAuthenticatedClient();
  const youtube = google.youtube({ version: 'v3', auth });

  // 1. Ensure a reusable stream exists (find or create)
  const stream = await getOrCreateStream(youtube);

  // 2. Insert broadcast with ALL settings explicit (Pitfall 2: don't rely on defaults)
  const broadcast = await youtube.liveBroadcasts.insert({
    part: ['snippet', 'status', 'contentDetails'],
    requestBody: {
      snippet: {
        title: opts.title,
        description: opts.description,
        scheduledStartTime: opts.scheduledStartTime,
      },
      status: {
        privacyStatus: opts.privacy ?? 'public',
        selfDeclaredMadeForKids: false,
      },
      contentDetails: {
        enableAutoStart: true,
        enableAutoStop: true,
        enableDvr: true,
        enableEmbed: false,
        recordFromStart: true,
        latencyPreference: 'ultraLow',
        closedCaptionsType: 'closedCaptionsDisabled',
      },
    },
  });

  const broadcastId = broadcast.data.id!;

  // 3. Bind broadcast to stream
  await youtube.liveBroadcasts.bind({
    id: broadcastId,
    streamId: stream.id,
    part: ['id'],
  });

  const warnings: string[] = [];

  // 4. videos.update: Sports category (17) + paid promotion flag
  //    ALL snippet fields must be re-sent -- API clears any omitted field
  const hasPaidProductPlacement = opts.paidPromotion ?? false;
  await youtube.videos.update({
    part: ['snippet', 'paidProductPlacementDetails'],
    requestBody: {
      id: broadcastId,
      snippet: {
        title: opts.title,
        description: opts.description,
        categoryId: '17',
        ...(opts.tags && { tags: opts.tags }),
      },
      paidProductPlacementDetails: {
        hasPaidProductPlacement,
      },
    },
  });
  const categorySet = true;
  const paidPromotionSet = hasPaidProductPlacement;

  // 5. liveBroadcasts.update: monetization with mid-roll cuepoints
  //    Wrapped in try/catch -- monetization may be partner-only
  //    DO NOT include 'snippet' in part -- destructive overwrite risk
  let monetizationEnabled = false;
  try {
    await youtube.liveBroadcasts.update({
      part: ['monetizationDetails'],
      requestBody: {
        id: broadcastId,
        monetizationDetails: {
          adsMonetizationStatus: 'on',
          cuepointSchedule: {
            enabled: true,
            creatorCuepointConfig: {
              scheduleStrategy: 'CONCURRENT',
              repeatIntervalSecs: 600,
            },
          },
        } as any, // googleapis types incomplete for monetizationDetails
      },
    });
    monetizationEnabled = true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    warnings.push(`Monetization not set: ${msg}`);
  }

  // 6. Thumbnail (conditional on opts.thumbnailPath)
  //    setThumbnail authenticates internally -- do NOT pass youtube client
  let thumbnailSet = false;
  if (opts.thumbnailPath) {
    try {
      const thumbResult = await setThumbnail({
        videoId: broadcastId,
        imagePath: opts.thumbnailPath,
      });
      thumbnailSet = !!thumbResult.thumbnailUrl;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(`Thumbnail not set: ${msg}`);
    }
  }

  // 7. Playlist (conditional on opts.playlistId)
  //    addToPlaylist authenticates internally -- do NOT pass youtube client
  let playlistAdded = false;
  if (opts.playlistId) {
    const plResult = await addToPlaylist({
      videoId: broadcastId,
      playlistIds: [opts.playlistId],
    });
    const entry = plResult.results[0];
    if (entry?.status === 'success') {
      playlistAdded = true;
    } else {
      warnings.push(`Playlist not added: ${entry?.error ?? 'Unknown error'}`);
    }
  }

  return {
    broadcastId,
    url: `https://youtu.be/${broadcastId}`,
    title: opts.title,
    scheduledStartTime: opts.scheduledStartTime,
    streamKey: stream.streamKey,
    streamReused: stream.wasReused,
    categorySet,
    thumbnailSet,
    playlistAdded,
    paidPromotionSet,
    monetizationEnabled,
    warnings,
  };
}
