import type { youtube_v3 } from 'googleapis';
import type { StreamInfo } from './types.js';

export async function getOrCreateStream(
  youtube: youtube_v3.Youtube,
): Promise<StreamInfo> {
  const list = await youtube.liveStreams.list({
    part: ['id', 'cdn', 'contentDetails', 'snippet'],
    mine: true,
  });

  const reusable = list.data.items?.find(
    (s) => s.contentDetails?.isReusable === true,
  );

  if (reusable) {
    return {
      id: reusable.id!,
      streamKey: reusable.cdn?.ingestionInfo?.streamName ?? '',
      ingestionAddress: reusable.cdn?.ingestionInfo?.ingestionAddress ?? '',
      wasReused: true,
    };
  }

  const created = await youtube.liveStreams.insert({
    part: ['snippet', 'cdn', 'contentDetails'],
    requestBody: {
      snippet: { title: "Teague's Take Stream" },
      cdn: {
        frameRate: 'variable',
        resolution: 'variable',
        ingestionType: 'rtmp',
      },
      contentDetails: { isReusable: true },
    },
  });

  return {
    id: created.data.id!,
    streamKey: created.data.cdn?.ingestionInfo?.streamName ?? '',
    ingestionAddress: created.data.cdn?.ingestionInfo?.ingestionAddress ?? '',
    wasReused: false,
  };
}
