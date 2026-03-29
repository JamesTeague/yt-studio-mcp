import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock googleapis before importing module under test
vi.mock('googleapis', () => {
  const listMock = vi.fn();
  const insertMock = vi.fn();
  return {
    google: {
      youtube: vi.fn(() => ({
        liveStreams: { list: listMock, insert: insertMock },
      })),
      auth: { OAuth2: vi.fn() },
    },
    __listMock: listMock,
    __insertMock: insertMock,
  };
});

import { getOrCreateStream } from './get-or-create-stream.js';

const { __listMock: listMock, __insertMock: insertMock } =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await vi.importMock<any>('googleapis');

// Build a fake youtube client from the mocked google.youtube()
const { google } = await import('googleapis');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const youtube = google.youtube({ version: 'v3', auth: {} as any });

describe('getOrCreateStream', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reuses an existing reusable stream without calling insert', async () => {
    (listMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        items: [
          {
            id: 'stream-abc',
            contentDetails: { isReusable: true },
            cdn: {
              ingestionInfo: {
                streamName: 'key-123',
                ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2',
              },
            },
            snippet: { title: "Teague's Take Stream" },
          },
        ],
      },
    });

    const result = await getOrCreateStream(youtube);

    expect(result).toEqual({
      id: 'stream-abc',
      streamKey: 'key-123',
      ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2',
      wasReused: true,
    });
    expect(insertMock).not.toHaveBeenCalled();
  });

  it('creates a new stream when no streams exist', async () => {
    (listMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { items: [] },
    });
    (insertMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        id: 'stream-new',
        cdn: {
          ingestionInfo: {
            streamName: 'new-key-456',
            ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2',
          },
        },
      },
    });

    const result = await getOrCreateStream(youtube);

    expect(result).toEqual({
      id: 'stream-new',
      streamKey: 'new-key-456',
      ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2',
      wasReused: false,
    });
    expect(insertMock).toHaveBeenCalledOnce();
    const args = (insertMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(args.requestBody.snippet.title).toBe("Teague's Take Stream");
    expect(args.requestBody.cdn).toEqual({
      frameRate: 'variable',
      resolution: 'variable',
      ingestionType: 'rtmp',
    });
    expect(args.requestBody.contentDetails).toEqual({ isReusable: true });
    expect(args.part).toEqual(['snippet', 'cdn', 'contentDetails']);
  });

  it('creates a new stream when multiple non-reusable streams exist', async () => {
    (listMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        items: [
          {
            id: 'stream-1',
            contentDetails: { isReusable: false },
            cdn: {
              ingestionInfo: {
                streamName: 'old-key-1',
                ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2',
              },
            },
          },
          {
            id: 'stream-2',
            contentDetails: { isReusable: false },
            cdn: {
              ingestionInfo: {
                streamName: 'old-key-2',
                ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2',
              },
            },
          },
        ],
      },
    });
    (insertMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        id: 'stream-reusable',
        cdn: {
          ingestionInfo: {
            streamName: 'reusable-key',
            ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2',
          },
        },
      },
    });

    const result = await getOrCreateStream(youtube);

    expect(result.id).toBe('stream-reusable');
    expect(result.wasReused).toBe(false);
    expect(insertMock).toHaveBeenCalledOnce();
  });

  it('calls liveStreams.list with correct part and mine params', async () => {
    (listMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        items: [
          {
            id: 'stream-abc',
            contentDetails: { isReusable: true },
            cdn: {
              ingestionInfo: {
                streamName: 'key-123',
                ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2',
              },
            },
          },
        ],
      },
    });

    await getOrCreateStream(youtube);

    expect(listMock).toHaveBeenCalledOnce();
    const args = (listMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(args.part).toEqual(['id', 'cdn', 'contentDetails', 'snippet']);
    expect(args.mine).toBe(true);
  });
});
