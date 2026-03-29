import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Mock googleapis before importing the module under test
vi.mock('googleapis', () => {
  const insertMock = vi.fn();
  return {
    google: {
      youtube: vi.fn(() => ({
        playlistItems: { insert: insertMock },
      })),
    },
    __insertMock: insertMock,
  };
});

// Mock auth module
vi.mock('../auth/index.js', () => ({
  getAuthenticatedClient: vi.fn().mockResolvedValue({ fake: 'auth-client' }),
}));

import { addToPlaylist } from './add-to-playlist.js';

// Access the mock from the vi.mock factory above
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { __insertMock: insertMock } = await vi.importMock<any>('googleapis');

describe('addToPlaylist', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Default insert mock: successful insert
    (insertMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: 'item-123' },
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('throws when playlistIds array is empty', async () => {
    await expect(
      addToPlaylist({ videoId: 'vid-123', playlistIds: [] }),
    ).rejects.toThrow('No playlist IDs provided');
  });

  it('adds video to multiple playlists successfully', async () => {
    const result = await addToPlaylist({
      videoId: 'vid-abc',
      playlistIds: ['PL-one', 'PL-two'],
    });

    expect(result.videoId).toBe('vid-abc');
    expect(result.results).toHaveLength(2);
    expect(result.results[0]).toEqual({ playlistId: 'PL-one', status: 'success' });
    expect(result.results[1]).toEqual({ playlistId: 'PL-two', status: 'success' });

    // Verify API call shape for first playlist
    expect(insertMock).toHaveBeenCalledTimes(2);
    const firstCall = (insertMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(firstCall.part).toEqual(['snippet']);
    expect(firstCall.requestBody.snippet.playlistId).toBe('PL-one');
    expect(firstCall.requestBody.snippet.resourceId).toEqual({
      kind: 'youtube#video',
      videoId: 'vid-abc',
    });
  });

  it('handles partial failures gracefully', async () => {
    // First call succeeds, second fails
    (insertMock as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ data: { id: 'item-ok' } })
      .mockRejectedValueOnce(new Error('Playlist not found'));

    const result = await addToPlaylist({
      videoId: 'vid-partial',
      playlistIds: ['PL-good', 'PL-bad'],
    });

    expect(result.videoId).toBe('vid-partial');
    expect(result.results).toHaveLength(2);

    expect(result.results[0].status).toBe('success');
    expect(result.results[0].playlistId).toBe('PL-good');

    expect(result.results[1].status).toBe('error');
    expect(result.results[1].playlistId).toBe('PL-bad');
    expect(result.results[1].error).toBe('Playlist not found');
  });

  it('handles all failures without throwing', async () => {
    (insertMock as ReturnType<typeof vi.fn>)
      .mockRejectedValue(new Error('Auth expired'));

    const result = await addToPlaylist({
      videoId: 'vid-fail',
      playlistIds: ['PL-a'],
    });

    expect(result.videoId).toBe('vid-fail');
    expect(result.results[0].status).toBe('error');
    expect(result.results[0].error).toBe('Auth expired');
  });
});
