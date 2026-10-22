import { google } from 'googleapis';
import { getAuthenticatedClient } from '../auth/index.js';
import { openGuardedMedia } from '../media-guard.js';
import type { GuardedMedia } from '../media-guard.js';
import type {
  CaptionOptions,
  CaptionResult,
  CaptionTrackResult,
} from './types.js';

/**
 * Upload SubRip or WebVTT caption tracks to a YouTube video.
 *
 * Validates that at least one English track is present and that every file
 * resolves inside YT_ALLOWED_UPLOAD_DIR and is actually a caption file, then
 * uploads each track via captions.insert. Handles partial failures: if some
 * tracks fail, results include error status without throwing.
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

  // Fail fast: every entry is guarded BEFORE anything is uploaded, so a refused
  // entry can never leave a partially uploaded set behind.
  const guards: GuardedMedia[] = [];

  try {
    for (const entry of opts.captions) {
      guards.push(await openGuardedMedia(entry.filePath, 'caption'));
    }

    const auth = await getAuthenticatedClient();
    const youtube = google.youtube({ version: 'v3', auth });

    const tracks: CaptionTrackResult[] = [];

    for (let i = 0; i < opts.captions.length; i += 1) {
      const entry = opts.captions[i];
      const guarded = guards[i];

      try {
        let res;
        try {
          res = await youtube.captions.insert({
            part: ['snippet'],
            requestBody: {
              snippet: {
                videoId: opts.videoId,
                language: entry.language,
                name: entry.name ?? '',
              },
            },
            media: {
              // Detected from the bytes: a WebVTT track must not be announced
              // as SubRip just because the old code hardcoded one type.
              mimeType: guarded.contentType,
              body: guarded.stream,
            },
          });
        } finally {
          // Inside the per-track try/catch, so the error branch below cannot
          // leak this descriptor either.
          await guarded.close();
        }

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
  } finally {
    // Closes every guard opened so far -- including on the fail-fast path,
    // where a later entry was refused after earlier ones were opened.
    // close() is idempotent, so the per-track close above is not undone.
    await Promise.all(guards.map((guarded) => guarded.close()));
  }
}
