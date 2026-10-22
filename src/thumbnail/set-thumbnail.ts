import { google } from 'googleapis';
import { getAuthenticatedClient } from '../auth/index.js';
import { openGuardedMedia } from '../media-guard.js';
import type { ThumbnailOptions, ThumbnailResult } from './types.js';

const MAX_SIZE_BYTES = 2_097_152; // 2MB
const MIN_WIDTH = 1280;
const MIN_HEIGHT = 720;

/**
 * Read image dimensions from PNG or JPEG header bytes.
 *
 * PURE over the guard's already-sniffed head buffer. It deliberately does not
 * touch the filesystem: opening the path a second time would reintroduce the
 * TOCTOU hole the guard closes.
 *
 * PNG: width at byte 16, height at byte 20 (big-endian uint32) in the IHDR chunk.
 * JPEG: scan for SOF0 marker (0xFFC0), height at offset+5, width at offset+7.
 *
 * Every offset read is bounds-checked, so a magic-byte-matching but truncated
 * file refuses with a clear message instead of throwing a RangeError.
 */
function readImageDimensions(
  head: Buffer,
  format: string,
): { width: number; height: number } {
  if (format === 'png') {
    if (head.length < 24) {
      throw new Error('Could not read PNG dimensions: header is truncated');
    }
    return {
      width: head.readUInt32BE(16),
      height: head.readUInt32BE(20),
    };
  }

  // JPEG: scan for SOF0 marker (0xFFC0)
  for (let i = 0; i + 9 < head.length; i += 1) {
    if (head[i] === 0xff && head[i + 1] === 0xc0) {
      // SOF0 found: skip marker (2) + length (2) + precision (1) = 5 bytes to height
      return {
        height: head.readUInt16BE(i + 5),
        width: head.readUInt16BE(i + 7),
      };
    }
  }

  throw new Error('Could not read JPG dimensions: SOF0 marker not found');
}

/**
 * Set a custom thumbnail on a YouTube video.
 *
 * The image must resolve inside YT_ALLOWED_UPLOAD_DIR and must actually be a
 * PNG or JPEG by magic bytes -- the extension is never consulted. Size and
 * dimension limits are then checked against YouTube's requirements (<=2MB,
 * >=1280x720) before the thumbnails.set call.
 */
export async function setThumbnail(
  opts: ThumbnailOptions,
): Promise<ThumbnailResult> {
  const guarded = await openGuardedMedia(opts.imagePath, 'image');

  try {
    // Validate size
    if (guarded.sizeBytes > MAX_SIZE_BYTES) {
      throw new Error(
        `Image size (${guarded.sizeBytes} bytes) exceeds 2MB limit`,
      );
    }

    // Validate dimensions from the head the guard already read
    const { width, height } = readImageDimensions(guarded.head, guarded.format);
    if (width < MIN_WIDTH || height < MIN_HEIGHT) {
      throw new Error(
        `Image dimensions ${width}x${height} are below minimum 1280x720`,
      );
    }

    const auth = await getAuthenticatedClient();
    const youtube = google.youtube({ version: 'v3', auth });

    const res = await youtube.thumbnails.set({
      videoId: opts.videoId,
      media: {
        body: guarded.stream,
      },
    });

    return {
      videoId: opts.videoId,
      thumbnailUrl: res.data.items?.[0]?.default?.url ?? '',
    };
  } finally {
    // The caller owns the descriptor: a rejected image must not leak one.
    await guarded.close();
  }
}
