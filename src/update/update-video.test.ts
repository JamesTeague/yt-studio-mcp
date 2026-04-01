import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock googleapis before importing the module under test
const listMock = vi.fn();
const updateMock = vi.fn();

vi.mock('googleapis', () => ({
  google: {
    youtube: vi.fn(() => ({
      videos: { list: listMock, update: updateMock },
    })),
    auth: {
      OAuth2: vi.fn(),
    },
  },
}));

// Mock auth module
vi.mock('../auth/index.js', () => ({
  getAuthenticatedClient: vi.fn().mockResolvedValue({ fake: 'auth-client' }),
}));

import { updateVideo } from './update-video.js';

/** Convenience: build a videos.list response with a known snippet */
function makeListResponse(snippet: Record<string, unknown>) {
  return {
    data: {
      items: [{ snippet }],
    },
  };
}

const EXISTING_SNIPPET = {
  title: 'Original Title',
  description: 'Original description',
  tags: ['tag1', 'tag2'],
  categoryId: '17',
};

describe('updateVideo', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Default: video exists with known snippet
    listMock.mockResolvedValue(makeListResponse({ ...EXISTING_SNIPPET }));

    // Default: update succeeds
    updateMock.mockResolvedValue({ data: { id: 'vid-123' } });
  });

  it('calls videos.list with the provided videoId to fetch current snippet', async () => {
    await updateVideo({ videoId: 'vid-123', title: 'New Title' });

    expect(listMock).toHaveBeenCalledOnce();
    expect(listMock).toHaveBeenCalledWith({
      part: ['snippet'],
      id: ['vid-123'],
    });
  });

  it('calls videos.update with merged snippet (user title overrides, existing description preserved)', async () => {
    await updateVideo({ videoId: 'vid-123', title: 'New Title' });

    expect(updateMock).toHaveBeenCalledOnce();
    const callArgs = updateMock.mock.calls[0][0];
    expect(callArgs.requestBody.id).toBe('vid-123');
    expect(callArgs.requestBody.snippet.title).toBe('New Title');
    expect(callArgs.requestBody.snippet.description).toBe('Original description');
    expect(callArgs.requestBody.snippet.tags).toEqual(['tag1', 'tag2']);
    expect(callArgs.requestBody.snippet.categoryId).toBe('17');
  });

  it('preserves title/tags/categoryId when only description is provided', async () => {
    await updateVideo({ videoId: 'vid-123', description: 'Updated desc' });

    const callArgs = updateMock.mock.calls[0][0];
    expect(callArgs.requestBody.snippet.title).toBe('Original Title');
    expect(callArgs.requestBody.snippet.description).toBe('Updated desc');
    expect(callArgs.requestBody.snippet.tags).toEqual(['tag1', 'tag2']);
    expect(callArgs.requestBody.snippet.categoryId).toBe('17');
  });

  it('replaces existing tags when tags are provided (not append)', async () => {
    await updateVideo({ videoId: 'vid-123', tags: ['new-tag'] });

    const callArgs = updateMock.mock.calls[0][0];
    expect(callArgs.requestBody.snippet.tags).toEqual(['new-tag']);
  });

  it('throws when videoId does not exist (videos.list returns empty items)', async () => {
    listMock.mockResolvedValue({ data: { items: [] } });

    await expect(
      updateVideo({ videoId: 'nonexistent' }),
    ).rejects.toThrow('Video not found: nonexistent');
  });

  it('returns UpdateVideoResult with videoId, url, and which fields were updated', async () => {
    const result = await updateVideo({
      videoId: 'vid-123',
      title: 'New Title',
      description: 'New desc',
    });

    expect(result.videoId).toBe('vid-123');
    expect(result.url).toBe('https://youtu.be/vid-123');
    expect(result.updatedFields).toContain('title');
    expect(result.updatedFields).toContain('description');
    expect(result.updatedFields).not.toContain('tags');
    expect(result.updatedFields).not.toContain('categoryId');
  });
});
