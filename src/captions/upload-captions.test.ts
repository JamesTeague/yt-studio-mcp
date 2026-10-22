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
        captions: { insert: insertMock },
      })),
    },
    __insertMock: insertMock,
  };
});

// Mock auth module
vi.mock('../auth/index.js', () => ({
  getAuthenticatedClient: vi.fn().mockResolvedValue({ fake: 'auth-client' }),
}));

import { uploadCaptions } from './upload-captions.js';

// Access the mock from the vi.mock factory above
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { __insertMock: insertMock } = await vi.importMock<any>('googleapis');

describe('uploadCaptions', () => {
  const ORIGINAL_ROOT = process.env.YT_ALLOWED_UPLOAD_DIR;
  let tmpDir: string;
  let enSrtPath: string;
  let esSrtPath: string;
  let enVttPath: string;

  const sampleSrt = `1
00:00:00,000 --> 00:00:02,000
Hello world

2
00:00:02,000 --> 00:00:04,000
Test caption
`;

  const sampleVtt = `WEBVTT

00:00:00.000 --> 00:00:02.000
Hello world
`;

  beforeEach(async () => {
    // macOS: /var is a symlink to /private/var, so the allowlist root must be
    // realpath'd or a CORRECT guard refuses every happy-path file here.
    tmpDir = await fsp.realpath(
      await fsp.mkdtemp(path.join(os.tmpdir(), 'caption-test-')),
    );
    process.env.YT_ALLOWED_UPLOAD_DIR = tmpDir;

    enSrtPath = path.join(tmpDir, 'en.srt');
    esSrtPath = path.join(tmpDir, 'es.srt');
    enVttPath = path.join(tmpDir, 'en.vtt');
    fs.writeFileSync(enSrtPath, sampleSrt);
    fs.writeFileSync(esSrtPath, sampleSrt);
    fs.writeFileSync(enVttPath, sampleVtt);

    // Default insert mock: successful caption insert
    (insertMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: 'caption-id-123' },
    });
  });

  afterEach(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true });
    if (ORIGINAL_ROOT === undefined) delete process.env.YT_ALLOWED_UPLOAD_DIR;
    else process.env.YT_ALLOWED_UPLOAD_DIR = ORIGINAL_ROOT;
    vi.clearAllMocks();
  });

  it('throws when no caption entries are provided', async () => {
    await expect(
      uploadCaptions({ videoId: 'vid-123', captions: [] }),
    ).rejects.toThrow('No caption entries provided');
  });

  it('throws when no English track is present', async () => {
    await expect(
      uploadCaptions({
        videoId: 'vid-123',
        captions: [{ filePath: esSrtPath, language: 'es' }],
      }),
    ).rejects.toThrow('At least one English caption track is required');
  });

  it('refuses a nonexistent entry without leaking the path and uploads NOTHING', async () => {
    const candidate = path.join(tmpDir, 'nope', 'captions.srt');

    let message = '';
    try {
      await uploadCaptions({
        videoId: 'vid-123',
        captions: [
          { filePath: enSrtPath, language: 'en' },
          { filePath: candidate, language: 'fr' },
        ],
      });
      throw new Error('expected uploadCaptions to refuse');
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).toContain('did not resolve to a regular file');
    expect(message).not.toContain(candidate);
    // Fail-fast: entry 1 must NOT have been partially uploaded.
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('refuses without uploading when YT_ALLOWED_UPLOAD_DIR is unset', async () => {
    delete process.env.YT_ALLOWED_UPLOAD_DIR;

    await expect(
      uploadCaptions({
        videoId: 'vid-123',
        captions: [{ filePath: enSrtPath, language: 'en' }],
      }),
    ).rejects.toThrow('YT_ALLOWED_UPLOAD_DIR');
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('refuses without uploading when an entry is outside the root', async () => {
    const outsideDir = await fsp.realpath(
      await fsp.mkdtemp(path.join(os.tmpdir(), 'caption-outside-')),
    );
    const outside = path.join(outsideDir, 'secret.srt');
    fs.writeFileSync(outside, sampleSrt);

    try {
      await expect(
        uploadCaptions({
          videoId: 'vid-123',
          captions: [
            { filePath: enSrtPath, language: 'en' },
            { filePath: outside, language: 'fr' },
          ],
        }),
      ).rejects.toThrow(/did not resolve to a regular file/);
      expect(insertMock).not.toHaveBeenCalled();
    } finally {
      await fsp.rm(outsideDir, { recursive: true, force: true });
    }
  });

  it('refuses a binary blob named .srt without uploading', async () => {
    const binaryPath = path.join(tmpDir, 'binary.srt');
    fs.writeFileSync(binaryPath, Buffer.from([0x00, 0x01, 0x02, 0x00, 0xff]));

    await expect(
      uploadCaptions({
        videoId: 'vid-123',
        captions: [{ filePath: binaryPath, language: 'en' }],
      }),
    ).rejects.toThrow('not by file extension');
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('calls youtube.captions.insert per entry with correct snippet', async () => {
    await uploadCaptions({
      videoId: 'vid-abc',
      captions: [
        { filePath: enSrtPath, language: 'en', name: 'English' },
        { filePath: esSrtPath, language: 'es' },
      ],
    });

    expect(insertMock).toHaveBeenCalledTimes(2);

    const firstCall = (insertMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(firstCall.requestBody.snippet.videoId).toBe('vid-abc');
    expect(firstCall.requestBody.snippet.language).toBe('en');
    expect(firstCall.requestBody.snippet.name).toBe('English');
    expect(firstCall.part).toEqual(['snippet']);
    expect(firstCall.media.mimeType).toBe('application/x-subrip');

    const secondCall = (insertMock as ReturnType<typeof vi.fn>).mock.calls[1][0];
    expect(secondCall.requestBody.snippet.language).toBe('es');
    expect(secondCall.requestBody.snippet.name).toBe('');
  });

  it('sends a detected WebVTT track as text/vtt', async () => {
    await uploadCaptions({
      videoId: 'vid-vtt',
      captions: [{ filePath: enVttPath, language: 'en' }],
    });

    const call = (insertMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.media.mimeType).toBe('text/vtt');
  });

  it('sends the detected mime type per entry in a mixed set', async () => {
    await uploadCaptions({
      videoId: 'vid-mixed',
      captions: [
        { filePath: enVttPath, language: 'en' },
        { filePath: esSrtPath, language: 'es' },
      ],
    });

    const calls = (insertMock as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls[0][0].media.mimeType).toBe('text/vtt');
    expect(calls[1][0].media.mimeType).toBe('application/x-subrip');
  });

  it('returns CaptionResult with videoId and per-track results', async () => {
    const result = await uploadCaptions({
      videoId: 'vid-abc',
      captions: [{ filePath: enSrtPath, language: 'en' }],
    });

    expect(result.videoId).toBe('vid-abc');
    expect(result.tracks).toHaveLength(1);
    expect(result.tracks[0].language).toBe('en');
    expect(result.tracks[0].captionId).toBe('caption-id-123');
    expect(result.tracks[0].status).toBe('success');
  });

  it('handles partial failures gracefully', async () => {
    // First call succeeds, second fails
    (insertMock as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ data: { id: 'cap-en' } })
      .mockRejectedValueOnce(new Error('Quota exceeded'));

    const result = await uploadCaptions({
      videoId: 'vid-partial',
      captions: [
        { filePath: enSrtPath, language: 'en' },
        { filePath: esSrtPath, language: 'es' },
      ],
    });

    expect(result.videoId).toBe('vid-partial');
    expect(result.tracks).toHaveLength(2);

    expect(result.tracks[0].status).toBe('success');
    expect(result.tracks[0].captionId).toBe('cap-en');

    expect(result.tracks[1].status).toBe('error');
    expect(result.tracks[1].error).toBe('Quota exceeded');
    expect(result.tracks[1].captionId).toBeUndefined();
  });

  it('accepts en-US as valid English track', async () => {
    const result = await uploadCaptions({
      videoId: 'vid-enus',
      captions: [{ filePath: enSrtPath, language: 'en-US' }],
    });

    expect(result.tracks[0].status).toBe('success');
  });
});
