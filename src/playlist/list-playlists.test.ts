import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Mock googleapis before importing the module under test
vi.mock('googleapis', () => {
  const listMock = vi.fn();
  return {
    google: {
      youtube: vi.fn(() => ({
        playlists: { list: listMock },
      })),
    },
    __listMock: listMock,
  };
});

// Mock auth module
vi.mock('../auth/index.js', () => ({
  getAuthenticatedClient: vi.fn().mockResolvedValue({ fake: 'auth-client' }),
}));

import { listPlaylists } from './list-playlists.js';

// Access the mock from the vi.mock factory above
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { __listMock: listMock } = await vi.importMock<any>('googleapis');

describe('listPlaylists', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('returns mapped playlist info from API response', async () => {
    (listMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        items: [
          {
            id: 'PL-abc',
            snippet: { title: 'Game Film', description: 'Alabama game breakdowns' },
            contentDetails: { itemCount: 12 },
          },
          {
            id: 'PL-def',
            snippet: { title: 'Clips', description: 'Short highlights' },
            contentDetails: { itemCount: 5 },
          },
        ],
        nextPageToken: undefined,
      },
    });

    const result = await listPlaylists();

    expect(result.playlists).toHaveLength(2);
    expect(result.playlists[0]).toEqual({
      playlistId: 'PL-abc',
      title: 'Game Film',
      description: 'Alabama game breakdowns',
      videoCount: 12,
    });
    expect(result.playlists[1]).toEqual({
      playlistId: 'PL-def',
      title: 'Clips',
      description: 'Short highlights',
      videoCount: 5,
    });

    // Verify API call shape
    expect(listMock).toHaveBeenCalledOnce();
    const callArgs = (listMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(callArgs.part).toEqual(['snippet', 'contentDetails']);
    expect(callArgs.mine).toBe(true);
    expect(callArgs.maxResults).toBe(50);
  });

  it('returns empty array when channel has no playlists', async () => {
    (listMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        items: [],
        nextPageToken: undefined,
      },
    });

    const result = await listPlaylists();

    expect(result.playlists).toEqual([]);
  });

  it('handles pagination across multiple pages', async () => {
    // Page 1: has nextPageToken
    (listMock as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: {
        items: [
          {
            id: 'PL-page1',
            snippet: { title: 'Page One', description: 'First page' },
            contentDetails: { itemCount: 3 },
          },
        ],
        nextPageToken: 'TOKEN_PAGE2',
      },
    });

    // Page 2: no nextPageToken (last page)
    (listMock as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: {
        items: [
          {
            id: 'PL-page2',
            snippet: { title: 'Page Two', description: 'Second page' },
            contentDetails: { itemCount: 7 },
          },
        ],
        nextPageToken: undefined,
      },
    });

    const result = await listPlaylists();

    expect(result.playlists).toHaveLength(2);
    expect(result.playlists[0].playlistId).toBe('PL-page1');
    expect(result.playlists[1].playlistId).toBe('PL-page2');

    // Verify second call includes pageToken
    expect(listMock).toHaveBeenCalledTimes(2);
    const secondCallArgs = (listMock as ReturnType<typeof vi.fn>).mock.calls[1][0];
    expect(secondCallArgs.pageToken).toBe('TOKEN_PAGE2');
  });

  it('handles null items in API response', async () => {
    (listMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        items: null,
        nextPageToken: undefined,
      },
    });

    const result = await listPlaylists();
    expect(result.playlists).toEqual([]);
  });
});
