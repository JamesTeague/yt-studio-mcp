import { google } from 'googleapis';
import { createReadStream, statSync } from 'node:fs';
import { getAuthenticatedClient } from '../auth/index.js';
import type {
  CaptionOptions,
  CaptionResult,
  CaptionTrackResult,
} from './types.js';

/**
 * Upload SRT caption tracks to a YouTube video.
 *
 * Validates that at least one English track is present and all files exist,
 * then uploads each track via captions.insert. Handles partial failures:
 * if some tracks fail, results include error status without throwing.
 */
export async function uploadCaptions(
  opts: CaptionOptions,
): Promise<CaptionResult> {
  // Validate non-empty
  if (opts.captions.length === 0) {
    throw new Error('No caption entries provided');
  }

  // Validate at least one English track
  const hasEnglish = opts.captions.some((c) =>
    c.language.toLowerCase().startsWith('en'),
  );
  if (!hasEnglish) {
    throw new Error('At least one English caption track is required');
  }

  // Validate all files exist
  for (const entry of opts.captions) {
    try {
      statSync(entry.filePath);
    } catch {
      throw new Error(`Caption file not found: ${entry.filePath}`);
    }
  }

  const auth = await getAuthenticatedClient();
  const youtube = google.youtube({ version: 'v3', auth });

  const tracks: CaptionTrackResult[] = [];

  for (const entry of opts.captions) {
    try {
      const res = await youtube.captions.insert({
        part: ['snippet'],
        requestBody: {
          snippet: {
            videoId: opts.videoId,
            language: entry.language,
            name: entry.name ?? '',
          },
        },
        media: {
          mimeType: 'application/x-subrip',
          body: createReadStream(entry.filePath),
        },
      });

      tracks.push({
        language: entry.language,
        captionId: res.data.id ?? undefined,
        status: 'success',
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : String(error);
      tracks.push({
        language: entry.language,
        status: 'error',
        error: message,
      });
    }
  }

  return {
    videoId: opts.videoId,
    tracks,
  };
}
