import { google } from 'googleapis';
import { createReadStream, statSync, readSync, openSync, closeSync } from 'node:fs';
import { extname } from 'node:path';
import { getAuthenticatedClient } from '../auth/index.js';
import type { ThumbnailOptions, ThumbnailResult } from './types.js';

const MAX_SIZE_BYTES = 2_097_152; // 2MB
const MIN_WIDTH = 1280;
const MIN_HEIGHT = 720;
const VALID_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg']);

/**
 * Read image dimensions from PNG or JPG file headers without loading the full image.
 *
 * PNG: width at byte 16, height at byte 20 (big-endian uint32) in the IHDR chunk.
 * JPG: scan for SOF0 marker (0xFFC0), height at offset+5, width at offset+7 (big-endian uint16).
 */
function readImageDimensions(
  filePath: string,
  ext: string,
): { width: number; height: number } {
  const fd = openSync(filePath, 'r');
  try {
    if (ext === '.png') {
      const buf = Buffer.alloc(24);
      readSync(fd, buf, 0, 24, 0);
      return {
        width: buf.readUInt32BE(16),
        height: buf.readUInt32BE(20),
      };
    }

    // JPG: scan for SOF0 marker (0xFFC0)
    const buf = Buffer.alloc(4096);
    const bytesRead = readSync(fd, buf, 0, 4096, 0);
    for (let i = 0; i < bytesRead - 1; i++) {
      if (buf[i] === 0xff && buf[i + 1] === 0xc0) {
        // SOF0 found: skip marker (2) + length (2) + precision (1) = 5 bytes to height
        if (i + 9 < bytesRead) {
          return {
            height: buf.readUInt16BE(i + 5),
            width: buf.readUInt16BE(i + 7),
          };
        }
      }
    }

    throw new Error('Could not read JPG dimensions: SOF0 marker not found');
  } finally {
    closeSync(fd);
  }
}

/**
 * Set a custom thumbnail on a YouTube video.
 *
 * Validates the image meets YouTube requirements (exists, PNG/JPG, <=2MB,
 * >=1280x720) then uploads via the thumbnails.set API.
 */
export async function setThumbnail(
  opts: ThumbnailOptions,
): Promise<ThumbnailResult> {
  // Validate file exists and check size
  let fileSizeBytes: number;
  try {
    const stat = statSync(opts.imagePath);
    fileSizeBytes = stat.size;
  } catch {
    throw new Error(`Image file not found: ${opts.imagePath}`);
  }

  // Validate extension
  const ext = extname(opts.imagePath).toLowerCase();
  if (!VALID_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported image format: ${ext}. Must be PNG or JPG.`,
    );
  }

  // Validate size
  if (fileSizeBytes > MAX_SIZE_BYTES) {
    throw new Error(
      `Image size (${fileSizeBytes} bytes) exceeds 2MB limit`,
    );
  }

  // Validate dimensions
  const { width, height } = readImageDimensions(opts.imagePath, ext);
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
      body: createReadStream(opts.imagePath),
    },
  });

  return {
    videoId: opts.videoId,
    thumbnailUrl: res.data.items?.[0]?.default?.url ?? '',
  };
}
