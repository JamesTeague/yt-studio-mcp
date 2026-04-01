import { google } from 'googleapis';
import { getAuthenticatedClient } from '../auth/index.js';
import type { UpdateVideoOptions, UpdateVideoResult } from './types.js';

/**
 * Update an existing YouTube video's metadata via read-modify-write.
 *
 * YouTube's videos.update API clears any snippet field not included in the
 * request body. To support partial updates we:
 *   1. Fetch the current snippet via videos.list
 *   2. Merge user-provided fields over current values
 *   3. Send the complete merged snippet via videos.update
 *
 * Fields the caller omits are preserved from the existing video.
 */
export async function updateVideo(
  opts: UpdateVideoOptions,
): Promise<UpdateVideoResult> {
  const auth = await getAuthenticatedClient();
  const youtube = google.youtube({ version: 'v3', auth });

  // Step 1: Fetch current metadata
  const listRes = await youtube.videos.list({
    part: ['snippet'],
    id: [opts.videoId],
  });

  const items = listRes.data.items ?? [];
  if (items.length === 0) {
    throw new Error(`Video not found: ${opts.videoId}`);
  }

  const current = items[0].snippet!;

  // Step 2: Merge -- user-provided fields override, others preserved
  const merged = {
    title: opts.title ?? current.title,
    description: opts.description ?? current.description,
    tags: opts.tags ?? current.tags,
    categoryId: opts.categoryId ?? current.categoryId,
  };

  // Step 3: Write back the complete snippet
  await youtube.videos.update({
    part: ['snippet'],
    requestBody: {
      id: opts.videoId,
      snippet: merged,
    },
  });

  // Step 4: Track which fields the caller explicitly provided
  const updatedFields: string[] = [];
  if (opts.title !== undefined) updatedFields.push('title');
  if (opts.description !== undefined) updatedFields.push('description');
  if (opts.tags !== undefined) updatedFields.push('tags');
  if (opts.categoryId !== undefined) updatedFields.push('categoryId');

  return {
    videoId: opts.videoId,
    url: `https://youtu.be/${opts.videoId}`,
    updatedFields,
  };
}
