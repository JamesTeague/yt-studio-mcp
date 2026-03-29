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

describe('uploadVideo', () => {
  let tmpDir: string;
  let testFilePath: string;
  const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'upload-test-'));
    testFilePath = path.join(tmpDir, 'test-video.mp4');
    // Create a small test file (1000 bytes)
    fs.writeFileSync(testFilePath, Buffer.alloc(1000, 'x'));

    // Default insert mock: successful upload
    (insertMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: 'test-video-123' },
      status: 200,
    });

    stderrSpy.mockClear();
  });

  afterEach(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  it('throws when filePath does not exist', async () => {
    await expect(
      uploadVideo({
        filePath: '/nonexistent/video.mp4',
        title: 'Test',
        description: 'Test desc',
      }),
    ).rejects.toThrow('Video file not found: /nonexistent/video.mp4');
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
    fs.writeFileSync(largeFilePath, Buffer.alloc(1_000_000, 'x'));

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
