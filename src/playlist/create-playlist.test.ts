import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Mock googleapis before importing the module under test
vi.mock('googleapis', () => {
  const insertMock = vi.fn();
  return {
    google: {
      youtube: vi.fn(() => ({
        playlists: { insert: insertMock },
      })),
    },
    __insertMock: insertMock,
  };
});

// Mock auth module
vi.mock('../auth/index.js', () => ({
  getAuthenticatedClient: vi.fn().mockResolvedValue({ fake: 'auth-client' }),
}));

import { createPlaylist } from './create-playlist.js';

// Access the mock from the vi.mock factory above
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { __insertMock: insertMock } = await vi.importMock<any>('googleapis');

describe('createPlaylist', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Default insert mock: successful playlist creation
    (insertMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: 'PL-new-123' },
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('creates playlist with title, description, privacy and returns playlistId + URL', async () => {
    const result = await createPlaylist({
      title: 'Season 2025 Film',
      description: 'Film breakdowns for the 2025 season',
      privacy: 'unlisted',
    });

    expect(result.playlistId).toBe('PL-new-123');
    expect(result.url).toBe('https://www.youtube.com/playlist?list=PL-new-123');
    expect(result.title).toBe('Season 2025 Film');
  });

  it('uses default privacy "public" when not specified', async () => {
    await createPlaylist({ title: 'My Playlist' });

    const call = (insertMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.requestBody.status.privacyStatus).toBe('public');
  });

  it('throws when title is empty string', async () => {
    await expect(createPlaylist({ title: '' })).rejects.toThrow(
      'Playlist title is required',
    );
  });

  it('passes title and description to YouTube API playlists.insert with correct shape', async () => {
    await createPlaylist({
      title: 'Game Day',
      description: 'Pre-game analysis',
      privacy: 'private',
    });

    expect(insertMock).toHaveBeenCalledTimes(1);
    const call = (insertMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.part).toEqual(['snippet', 'status']);
    expect(call.requestBody.snippet.title).toBe('Game Day');
    expect(call.requestBody.snippet.description).toBe('Pre-game analysis');
    expect(call.requestBody.status.privacyStatus).toBe('private');
  });
});
