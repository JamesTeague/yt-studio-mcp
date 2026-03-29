import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';

// Mock googleapis before importing the module under test
vi.mock('googleapis', () => {
  const setMock = vi.fn();
  return {
    google: {
      youtube: vi.fn(() => ({
        thumbnails: { set: setMock },
      })),
    },
    __setMock: setMock,
  };
});

// Mock auth module
vi.mock('../auth/index.js', () => ({
  getAuthenticatedClient: vi.fn().mockResolvedValue({ fake: 'auth-client' }),
}));

import { setThumbnail } from './set-thumbnail.js';

// Access the mock from the vi.mock factory above
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { __setMock: setMock } = await vi.importMock<any>('googleapis');

/** Create a minimal valid PNG buffer (1280x720, under 2MB). */
function createTestPng(width = 1280, height = 720): Buffer {
  // PNG header: 8-byte signature + 25-byte IHDR chunk (length=13 + 'IHDR' + data + CRC)
  const buf = Buffer.alloc(33);
  // PNG signature
  buf.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  // IHDR chunk length (13 bytes)
  buf.writeUInt32BE(13, 8);
  // 'IHDR'
  buf.write('IHDR', 12, 'ascii');
  // Width and height as big-endian uint32
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  // Bit depth + color type + compression + filter + interlace
  buf.set([8, 2, 0, 0, 0], 24);
  return buf;
}

/** Create a minimal valid JPG buffer with SOF0 marker for given dimensions. */
function createTestJpg(width = 1280, height = 720): Buffer {
  // SOI (0xFFD8) + SOF0 marker (0xFFC0) + frame header
  const buf = Buffer.alloc(20);
  // SOI
  buf[0] = 0xff;
  buf[1] = 0xd8;
  // SOF0 marker
  buf[2] = 0xff;
  buf[3] = 0xc0;
  // Length (11 bytes: 2 length + 1 precision + 2 height + 2 width + 1 components + 3 component data)
  buf.writeUInt16BE(11, 4);
  // Precision (8 bits)
  buf[6] = 8;
  // Height and width as big-endian uint16
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  return buf;
}

describe('setThumbnail', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'thumb-test-'));

    // Default set mock: successful thumbnail set
    (setMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        items: [{ default: { url: 'https://i.ytimg.com/vi/test-123/default.jpg' } }],
      },
    });
  });

  afterEach(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  it('throws when image file does not exist', async () => {
    await expect(
      setThumbnail({ videoId: 'test-123', imagePath: '/nonexistent/thumb.png' }),
    ).rejects.toThrow('Image file not found: /nonexistent/thumb.png');
  });

  it('throws when image is not PNG or JPG', async () => {
    const gifPath = path.join(tmpDir, 'thumb.gif');
    fs.writeFileSync(gifPath, createTestPng()); // content doesn't matter, extension does
    await expect(
      setThumbnail({ videoId: 'test-123', imagePath: gifPath }),
    ).rejects.toThrow('Unsupported image format');
  });

  it('throws when image exceeds 2MB', async () => {
    const pngPath = path.join(tmpDir, 'big.png');
    // Write a PNG header with valid dimensions, then pad to exceed 2MB
    const header = createTestPng(1280, 720);
    const bigBuf = Buffer.alloc(2_097_153); // 2MB + 1 byte
    header.copy(bigBuf);
    fs.writeFileSync(pngPath, bigBuf);
    await expect(
      setThumbnail({ videoId: 'test-123', imagePath: pngPath }),
    ).rejects.toThrow('exceeds 2MB');
  });

  it('throws when PNG dimensions are below 1280x720', async () => {
    const smallPath = path.join(tmpDir, 'small.png');
    fs.writeFileSync(smallPath, createTestPng(640, 480));
    await expect(
      setThumbnail({ videoId: 'test-123', imagePath: smallPath }),
    ).rejects.toThrow('1280x720');
  });

  it('throws when JPG dimensions are below 1280x720', async () => {
    const smallPath = path.join(tmpDir, 'small.jpg');
    fs.writeFileSync(smallPath, createTestJpg(800, 600));
    await expect(
      setThumbnail({ videoId: 'test-123', imagePath: smallPath }),
    ).rejects.toThrow('1280x720');
  });

  it('calls youtube.thumbnails.set with videoId and media body', async () => {
    const pngPath = path.join(tmpDir, 'valid.png');
    fs.writeFileSync(pngPath, createTestPng(1280, 720));

    await setThumbnail({ videoId: 'vid-abc', imagePath: pngPath });

    expect(setMock).toHaveBeenCalledOnce();
    const callArgs = (setMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(callArgs.videoId).toBe('vid-abc');
    expect(callArgs.media.body).toBeDefined();
  });

  it('returns ThumbnailResult with videoId and thumbnailUrl', async () => {
    const pngPath = path.join(tmpDir, 'valid.png');
    fs.writeFileSync(pngPath, createTestPng(1280, 720));

    const result = await setThumbnail({ videoId: 'vid-abc', imagePath: pngPath });

    expect(result.videoId).toBe('vid-abc');
    expect(result.thumbnailUrl).toBe('https://i.ytimg.com/vi/test-123/default.jpg');
  });

  it('accepts .jpg extension', async () => {
    const jpgPath = path.join(tmpDir, 'valid.jpg');
    fs.writeFileSync(jpgPath, createTestJpg(1920, 1080));

    const result = await setThumbnail({ videoId: 'vid-jpg', imagePath: jpgPath });
    expect(result.videoId).toBe('vid-jpg');
  });

  it('accepts .jpeg extension (case-insensitive)', async () => {
    const jpegPath = path.join(tmpDir, 'valid.JPEG');
    fs.writeFileSync(jpegPath, createTestJpg(1280, 720));

    const result = await setThumbnail({ videoId: 'vid-jpeg', imagePath: jpegPath });
    expect(result.videoId).toBe('vid-jpeg');
  });

  it('returns empty string for thumbnailUrl when API returns no items', async () => {
    (setMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { items: [] },
    });

    const pngPath = path.join(tmpDir, 'valid.png');
    fs.writeFileSync(pngPath, createTestPng(1280, 720));

    const result = await setThumbnail({ videoId: 'vid-empty', imagePath: pngPath });
    expect(result.thumbnailUrl).toBe('');
  });
});
