import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';

// Mock googleapis before importing the module under test
vi.mock('googleapis', () => {
  const insertMock = vi.fn();
  return {
    google: {
      youtube: vi.fn(() => ({
        videos: { insert: insertMock },
      })),
      auth: {
        OAuth2: vi.fn(),
      },
    },
    __insertMock: insertMock,
  };
});

// Mock auth module
vi.mock('../auth/index.js', () => ({
  getAuthenticatedClient: vi.fn().mockResolvedValue({ fake: 'auth-client' }),
}));

import { uploadVideo } from './upload-video.js';

// Access the mock from the vi.mock factory above
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { __insertMock: insertMock } = await vi.importMock<any>('googleapis');

/** Genuine MP4 bytes: ASCII `ftyp` box tag at offset 4, zero-padded. */
function mp4Bytes(totalSize: number): Buffer {
  const buf = Buffer.alloc(Math.max(totalSize, 12));
  buf.write('ftyp', 4, 'ascii');
  buf.write('isom', 8, 'ascii');
  return buf;
}

describe('uploadVideo', () => {
  const ORIGINAL_ROOT = process.env.YT_ALLOWED_UPLOAD_DIR;
  let tmpDir: string;
  let testFilePath: string;
  const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

  beforeEach(async () => {
    // macOS: /var is a symlink to /private/var, so the allowlist root must be
    // realpath'd or a CORRECT guard refuses every happy-path file here.
    tmpDir = await fsp.realpath(
      await fsp.mkdtemp(path.join(os.tmpdir(), 'upload-test-')),
    );
    process.env.YT_ALLOWED_UPLOAD_DIR = tmpDir;

    testFilePath = path.join(tmpDir, 'test-video.mp4');
    // Create a small genuine-MP4 test file (1000 bytes)
    fs.writeFileSync(testFilePath, mp4Bytes(1000));

    // Default insert mock: successful upload
    (insertMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: 'test-video-123' },
      status: 200,
    });

    stderrSpy.mockClear();
  });

  afterEach(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true });
    if (ORIGINAL_ROOT === undefined) delete process.env.YT_ALLOWED_UPLOAD_DIR;
    else process.env.YT_ALLOWED_UPLOAD_DIR = ORIGINAL_ROOT;
    vi.clearAllMocks();
  });

  it('refuses a nonexistent path without leaking it and without uploading', async () => {
    const candidate = path.join(tmpDir, 'nope', 'video.mp4');

    let message = '';
    try {
      await uploadVideo({
        filePath: candidate,
        title: 'Test',
        description: 'Test desc',
      });
      throw new Error('expected uploadVideo to refuse');
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).toContain('did not resolve to a regular file');
    expect(message).not.toContain(candidate);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('refuses without uploading when YT_ALLOWED_UPLOAD_DIR is unset', async () => {
    delete process.env.YT_ALLOWED_UPLOAD_DIR;

    await expect(
      uploadVideo({
        filePath: testFilePath,
        title: 'Test',
        description: 'desc',
      }),
    ).rejects.toThrow('YT_ALLOWED_UPLOAD_DIR');

    expect(insertMock).not.toHaveBeenCalled();
  });

  it('refuses without uploading when the path is outside the root', async () => {
    const outsideDir = await fsp.realpath(
      await fsp.mkdtemp(path.join(os.tmpdir(), 'upload-outside-')),
    );
    const outside = path.join(outsideDir, 'secret.mp4');
    fs.writeFileSync(outside, mp4Bytes(64));

    try {
      await expect(
        uploadVideo({
          filePath: outside,
          title: 'Test',
          description: 'desc',
        }),
      ).rejects.toThrow(/did not resolve to a regular file/);

      expect(insertMock).not.toHaveBeenCalled();
    } finally {
      await fsp.rm(outsideDir, { recursive: true, force: true });
    }
  });

  it('refuses a text file named .mp4 without uploading', async () => {
    const fake = path.join(tmpDir, 'fake.mp4');
    fs.writeFileSync(fake, 'this is prose, not a video\n');

    await expect(
      uploadVideo({ filePath: fake, title: 'Test', description: 'desc' }),
    ).rejects.toThrow('not by file extension');

    expect(insertMock).not.toHaveBeenCalled();
  });

  it('calls youtube.videos.insert with correct snippet metadata', async () => {
    await uploadVideo({
      filePath: testFilePath,
      title: 'My Video',
      description: 'Great description',
      tags: ['football', 'alabama'],
      categoryId: '24',
      language: 'es',
    });

    expect(insertMock).toHaveBeenCalledOnce();
    const callArgs = (insertMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(callArgs.requestBody.snippet.title).toBe('My Video');
    expect(callArgs.requestBody.snippet.description).toBe('Great description');
    expect(callArgs.requestBody.snippet.tags).toEqual(['football', 'alabama']);
    expect(callArgs.requestBody.snippet.categoryId).toBe('24');
    expect(callArgs.requestBody.snippet.defaultLanguage).toBe('es');
  });

  it('sends the guard-owned stream as the media body', async () => {
    await uploadVideo({
      filePath: testFilePath,
      title: 'Stream Test',
      description: 'desc',
    });

    const callArgs = (insertMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(callArgs.media.body).toBeDefined();
    expect(typeof callArgs.media.body.pipe).toBe('function');
  });

  it('calls youtube.videos.insert with correct status', async () => {
    await uploadVideo({
      filePath: testFilePath,
      title: 'Public Video',
      description: 'desc',
      privacy: 'public',
    });

    const callArgs = (insertMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(callArgs.requestBody.status.privacyStatus).toBe('public');
  });

  it('uses default categoryId "17" when not provided', async () => {
    await uploadVideo({
      filePath: testFilePath,
      title: 'Test',
      description: 'desc',
    });

    const callArgs = (insertMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(callArgs.requestBody.snippet.categoryId).toBe('17');
  });

  it('uses default language "en" when not provided', async () => {
    await uploadVideo({
      filePath: testFilePath,
      title: 'Test',
      description: 'desc',
    });

    const callArgs = (insertMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(callArgs.requestBody.snippet.defaultLanguage).toBe('en');
  });

  it('uses default privacy "private" when not provided', async () => {
    await uploadVideo({
      filePath: testFilePath,
      title: 'Test',
      description: 'desc',
    });

    const callArgs = (insertMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(callArgs.requestBody.status.privacyStatus).toBe('private');
  });

  it('returns UploadResult with videoId, url, title, fileSizeBytes, durationMs', async () => {
    const result = await uploadVideo({
      filePath: testFilePath,
      title: 'Result Test',
      description: 'desc',
    });

    expect(result.videoId).toBe('test-video-123');
    expect(result.url).toBe('https://youtu.be/test-video-123');
    expect(result.title).toBe('Result Test');
    expect(result.fileSizeBytes).toBe(1000);
    expect(typeof result.durationMs).toBe('number');
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('reports progress to stderr at 10% intervals', async () => {
    // Create a larger test file for progress tracking
    const largeFilePath = path.join(tmpDir, 'large-video.mp4');
    fs.writeFileSync(largeFilePath, mp4Bytes(1_000_000));

    // Mock insert to call onUploadProgress with simulated byte values
    (insertMock as ReturnType<typeof vi.fn>).mockImplementation(
      (_params: unknown, options: { onUploadProgress?: (evt: { bytesRead: number }) => void }) => {
        if (options?.onUploadProgress) {
          // Simulate progress at 25%, 50%, 75%, 100%
          options.onUploadProgress({ bytesRead: 250_000 });
          options.onUploadProgress({ bytesRead: 500_000 });
          options.onUploadProgress({ bytesRead: 750_000 });
          options.onUploadProgress({ bytesRead: 1_000_000 });
        }
        return Promise.resolve({ data: { id: 'progress-vid' }, status: 200 });
      },
    );

    await uploadVideo({
      filePath: largeFilePath,
      title: 'Progress Test',
      description: 'desc',
    });

    // Filter progress lines (exclude "Upload complete")
    const progressCalls = stderrSpy.mock.calls
      .map((c) => c[0] as string)
      .filter((s) => s.startsWith('Upload progress:'));

    // Should have logged at 20%, 50%, 70%, 100% buckets
    expect(progressCalls.length).toBeGreaterThanOrEqual(3);
    expect(progressCalls.some((s) => s.includes('%'))).toBe(true);

    // Verify "Upload complete" was logged
    const completeCalls = stderrSpy.mock.calls
      .map((c) => c[0] as string)
      .filter((s) => s.includes('Upload complete'));
    expect(completeCalls.length).toBe(1);
  });
});
