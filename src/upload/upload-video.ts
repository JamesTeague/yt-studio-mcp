import { google } from 'googleapis';
import { getAuthenticatedClient } from '../auth/index.js';
import { openGuardedMedia } from '../media-guard.js';
import type { UploadOptions, UploadResult } from './types.js';

/**
 * Upload a video to YouTube with full metadata and progress reporting.
 *
 * Uses googleapis resumable upload. Progress is logged to stderr
 * at 10% increments so Claude Code can surface it during execution.
 *
 * The bytes come only from the media guard: the path must resolve inside
 * YT_ALLOWED_UPLOAD_DIR and the file must actually be a video.
 */
export async function uploadVideo(opts: UploadOptions): Promise<UploadResult> {
  const guarded = await openGuardedMedia(opts.filePath, 'video');
  // The guard's post-open fstat size drives both the progress percentages and
  // the reported result, so no second stat by path is needed.
  const fileSizeBytes = guarded.sizeBytes;

  try {
    const auth = await getAuthenticatedClient();
    const youtube = google.youtube({ version: 'v3', auth });

    const startTime = Date.now();
    let lastReportedPercent = -1;

    const res = await youtube.videos.insert(
      {
        part: ['snippet', 'status'],
        requestBody: {
          snippet: {
            title: opts.title,
            description: opts.description,
            tags: opts.tags,
            categoryId: opts.categoryId ?? '17',
            defaultLanguage: opts.language ?? 'en',
          },
          status: {
            privacyStatus: opts.privacy ?? 'private',
          },
        },
        media: {
          body: guarded.stream,
        },
      },
      {
        onUploadProgress: (evt: { bytesRead: number }) => {
          const percent = Math.floor((evt.bytesRead / fileSizeBytes) * 100);
          const bucket = Math.floor(percent / 10) * 10;
          if (bucket > lastReportedPercent) {
            lastReportedPercent = bucket;
            const readMB = (evt.bytesRead / 1_048_576).toFixed(1);
            const totalMB = (fileSizeBytes / 1_048_576).toFixed(1);
            process.stderr.write(
              `Upload progress: ${bucket}% (${readMB} MB / ${totalMB} MB)\n`,
            );
          }
        },
      },
    );

    const durationMs = Date.now() - startTime;

    process.stderr.write('Upload complete\n');

    const videoId = res.data.id;
    if (!videoId) {
      throw new Error(
        `YouTube API returned no video ID. Status: ${res.status}`,
      );
    }

    return {
      videoId,
      url: `https://youtu.be/${videoId}`,
      title: opts.title,
      fileSizeBytes,
      durationMs,
    };
  } finally {
    // The caller owns the descriptor: a failed upload must not leak one.
    await guarded.close();
  }
}
