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
  let tmpDir: string;
  let enSrtPath: string;
  let esSrtPath: string;

  const sampleSrt = `1
00:00:00,000 --> 00:00:02,000
Hello world

2
00:00:02,000 --> 00:00:04,000
Test caption
`;

  beforeEach(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'caption-test-'));
    enSrtPath = path.join(tmpDir, 'en.srt');
    esSrtPath = path.join(tmpDir, 'es.srt');
    fs.writeFileSync(enSrtPath, sampleSrt);
    fs.writeFileSync(esSrtPath, sampleSrt);

    // Default insert mock: successful caption insert
    (insertMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: 'caption-id-123' },
    });
  });

  afterEach(async () => {
    await fsp.rm(tmpDir, { recursive: true, force: true });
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

  it('throws when a caption file does not exist', async () => {
    await expect(
      uploadCaptions({
        videoId: 'vid-123',
        captions: [
          { filePath: enSrtPath, language: 'en' },
          { filePath: '/nonexistent/captions.srt', language: 'fr' },
        ],
      }),
    ).rejects.toThrow('Caption file not found: /nonexistent/captions.srt');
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
