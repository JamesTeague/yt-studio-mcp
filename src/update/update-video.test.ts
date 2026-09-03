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

/** Convenience: build a videos.list response with a known snippet and status */
function makeListResponse(
  snippet: Record<string, unknown>,
  status: Record<string, unknown> = {},
) {
  return {
    data: {
      items: [{ snippet, status }],
    },
  };
}

const EXISTING_SNIPPET = {
  title: 'Original Title',
  description: 'Original description',
  tags: ['tag1', 'tag2'],
  categoryId: '17',
};

const EXISTING_STATUS = {
  privacyStatus: 'private',
  selfDeclaredMadeForKids: false,
  madeForKids: false,
  containsSyntheticMedia: false,
  license: 'youtube',
  embeddable: true,
  publicStatsViewable: true,
};

/** A video that is private AND already carries a pending scheduled publish. */
const SCHEDULED_PUBLISH_AT = '2099-09-10T22:00:00Z';
const SCHEDULED_STATUS = {
  ...EXISTING_STATUS,
  privacyStatus: 'private',
  publishAt: SCHEDULED_PUBLISH_AT,
};

/** A datetime comfortably in the future, regardless of when the suite runs */
const FUTURE_PUBLISH_AT = '2099-09-10T17:00:00-05:00';
/** A datetime comfortably in the past */
const PAST_PUBLISH_AT = '2001-09-10T17:00:00-05:00';

describe('updateVideo', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Default: video exists with known snippet and status
    listMock.mockResolvedValue(
      makeListResponse({ ...EXISTING_SNIPPET }, { ...EXISTING_STATUS }),
    );

    // Default: update succeeds
    updateMock.mockResolvedValue({ data: { id: 'vid-123' } });
  });

  it('calls videos.list with the provided videoId to fetch current snippet', async () => {
    await updateVideo({ videoId: 'vid-123', title: 'New Title' });

    expect(listMock).toHaveBeenCalledOnce();
    expect(listMock).toHaveBeenCalledWith({
      part: ['snippet', 'status'],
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
      updateVideo({ videoId: 'nonexistent', title: 'New Title' }),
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

  describe('status part: fetch and write', () => {
    it('calls videos.list with part [snippet, status]', async () => {
      await updateVideo({ videoId: 'vid-123', privacyStatus: 'public' });

      const callArgs = listMock.mock.calls[0][0];
      expect(callArgs.part).toEqual(['snippet', 'status']);
    });

    it('calls videos.update with part [snippet, status]', async () => {
      await updateVideo({ videoId: 'vid-123', privacyStatus: 'public' });

      const callArgs = updateMock.mock.calls[0][0];
      expect(callArgs.part).toEqual(['snippet', 'status']);
    });

    it('flips privacyStatus to the caller-provided value', async () => {
      await updateVideo({ videoId: 'vid-123', privacyStatus: 'public' });

      const callArgs = updateMock.mock.calls[0][0];
      expect(callArgs.requestBody.status.privacyStatus).toBe('public');
    });
  });

  describe('status merge: destructive-by-omission protection', () => {
    // REGRESSION: videos.update DELETES any property in a submitted part that
    // has an existing value and is omitted from the request body. Dropping
    // selfDeclaredMadeForKids silently wipes a required compliance declaration.
    it('sends selfDeclaredMadeForKids on a privacy-only update (never undefined, never omitted)', async () => {
      await updateVideo({ videoId: 'vid-123', privacyStatus: 'public' });

      const body = updateMock.mock.calls[0][0].requestBody;
      expect(body.status).toHaveProperty('selfDeclaredMadeForKids');
      expect(body.status.selfDeclaredMadeForKids).toBe(false);
      expect(body.status.selfDeclaredMadeForKids).not.toBeUndefined();
    });

    it('preserves containsSyntheticMedia, license, embeddable, publicStatsViewable on a privacy-only update', async () => {
      await updateVideo({ videoId: 'vid-123', privacyStatus: 'public' });

      const status = updateMock.mock.calls[0][0].requestBody.status;
      expect(status.containsSyntheticMedia).toBe(false);
      expect(status.license).toBe('youtube');
      expect(status.embeddable).toBe(true);
      expect(status.publicStatsViewable).toBe(true);
    });

    it('preserves all four snippet fields on a privacy-only update', async () => {
      await updateVideo({ videoId: 'vid-123', privacyStatus: 'public' });

      const snippet = updateMock.mock.calls[0][0].requestBody.snippet;
      expect(snippet.title).toBe('Original Title');
      expect(snippet.description).toBe('Original description');
      expect(snippet.tags).toEqual(['tag1', 'tag2']);
      expect(snippet.categoryId).toBe('17');
    });

    it('does NOT send madeForKids in the request body (read-only field)', async () => {
      await updateVideo({ videoId: 'vid-123', privacyStatus: 'public' });

      const status = updateMock.mock.calls[0][0].requestBody.status;
      expect(status).not.toHaveProperty('madeForKids');
    });

    it('falls back to madeForKids when selfDeclaredMadeForKids is absent from the list response', async () => {
      listMock.mockResolvedValue(
        makeListResponse(
          { ...EXISTING_SNIPPET },
          { privacyStatus: 'private', madeForKids: true },
        ),
      );

      await updateVideo({ videoId: 'vid-123', privacyStatus: 'public' });

      const status = updateMock.mock.calls[0][0].requestBody.status;
      expect(status.selfDeclaredMadeForKids).toBe(true);
      expect(status).not.toHaveProperty('madeForKids');
    });

    it('preserves privacyStatus on a snippet-only update', async () => {
      await updateVideo({ videoId: 'vid-123', title: 'New Title' });

      const status = updateMock.mock.calls[0][0].requestBody.status;
      expect(status.privacyStatus).toBe('private');
    });
  });

  describe('publishAt validation', () => {
    it('rejects publishAt without privacyStatus, before any API write', async () => {
      await expect(
        updateVideo({ videoId: 'vid-123', publishAt: FUTURE_PUBLISH_AT }),
      ).rejects.toThrow(/publishAt[\s\S]*privacyStatus/);

      expect(updateMock).not.toHaveBeenCalled();
    });

    it("rejects publishAt with privacyStatus 'public', before any API write", async () => {
      await expect(
        updateVideo({
          videoId: 'vid-123',
          privacyStatus: 'public',
          publishAt: FUTURE_PUBLISH_AT,
        }),
      ).rejects.toThrow(/publishAt[\s\S]*privacyStatus/);

      expect(updateMock).not.toHaveBeenCalled();
    });

    it('rejects an unparseable publishAt before any API write', async () => {
      await expect(
        updateVideo({
          videoId: 'vid-123',
          privacyStatus: 'private',
          publishAt: 'next tuesday',
        }),
      ).rejects.toThrow(/next tuesday/);

      expect(updateMock).not.toHaveBeenCalled();
    });

    it('rejects publishAt against an already-published video', async () => {
      listMock.mockResolvedValue(
        makeListResponse(
          { ...EXISTING_SNIPPET },
          { ...EXISTING_STATUS, privacyStatus: 'public' },
        ),
      );

      await expect(
        updateVideo({
          videoId: 'vid-123',
          privacyStatus: 'private',
          publishAt: FUTURE_PUBLISH_AT,
        }),
      ).rejects.toThrow(/never been published/);

      expect(updateMock).not.toHaveBeenCalled();
    });

    it('sends a valid future publishAt and returns no warnings', async () => {
      const result = await updateVideo({
        videoId: 'vid-123',
        privacyStatus: 'private',
        publishAt: FUTURE_PUBLISH_AT,
      });

      const status = updateMock.mock.calls[0][0].requestBody.status;
      // WR-02: what was validated is what is sent -- the normalized ISO instant,
      // not the caller's raw string.
      expect(status.publishAt).toBe(new Date(FUTURE_PUBLISH_AT).toISOString());
      expect(status.privacyStatus).toBe('private');
      expect(result.warnings).toEqual([]);
    });

    it('still updates but warns when publishAt is in the past', async () => {
      const result = await updateVideo({
        videoId: 'vid-123',
        privacyStatus: 'private',
        publishAt: PAST_PUBLISH_AT,
      });

      expect(updateMock).toHaveBeenCalledOnce();
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toMatch(/immediately/);
      expect(result.warnings[0]).toContain(PAST_PUBLISH_AT);
    });
  });

  describe('updatedFields for status fields', () => {
    it('includes privacyStatus and publishAt when the caller provided them', async () => {
      const result = await updateVideo({
        videoId: 'vid-123',
        privacyStatus: 'private',
        publishAt: FUTURE_PUBLISH_AT,
      });

      expect(result.updatedFields).toContain('privacyStatus');
      expect(result.updatedFields).toContain('publishAt');
    });

    it('includes neither when the caller provided only snippet fields', async () => {
      const result = await updateVideo({
        videoId: 'vid-123',
        title: 'New Title',
      });

      expect(result.updatedFields).not.toContain('privacyStatus');
      expect(result.updatedFields).not.toContain('publishAt');
      expect(result.warnings).toEqual([]);
    });
  });

  // CR-01: a pending publishAt cannot coexist with a non-private privacyStatus.
  // YouTube rejects the pair, so the schedule must be dropped from the request body
  // whenever the EFFECTIVE privacy (caller value, else stored value) is not 'private'.
  describe('CR-01: publishAt is dropped when effective privacy is not private', () => {
    beforeEach(() => {
      listMock.mockResolvedValue(
        makeListResponse({ ...EXISTING_SNIPPET }, { ...SCHEDULED_STATUS }),
      );
    });

    it("omits publishAt when the caller flips a scheduled video to 'public'", async () => {
      const result = await updateVideo({
        videoId: 'vid-123',
        privacyStatus: 'public',
      });

      const status = updateMock.mock.calls[0][0].requestBody.status;
      expect(status.privacyStatus).toBe('public');
      expect(status).not.toHaveProperty('publishAt');
      expect(JSON.parse(JSON.stringify(status))).not.toHaveProperty('publishAt');
      expect(result.warnings.some((w) => w.includes(SCHEDULED_PUBLISH_AT))).toBe(
        true,
      );
    });

    it("omits publishAt when the caller flips a scheduled video to 'unlisted'", async () => {
      const result = await updateVideo({
        videoId: 'vid-123',
        privacyStatus: 'unlisted',
      });

      const status = updateMock.mock.calls[0][0].requestBody.status;
      expect(status.privacyStatus).toBe('unlisted');
      expect(status).not.toHaveProperty('publishAt');
      expect(result.warnings.some((w) => w.includes(SCHEDULED_PUBLISH_AT))).toBe(
        true,
      );
    });

    it('preserves publishAt on a snippet-only edit while privacy stays private', async () => {
      const result = await updateVideo({
        videoId: 'vid-123',
        title: 'New Title',
      });

      const status = updateMock.mock.calls[0][0].requestBody.status;
      expect(status.privacyStatus).toBe('private');
      expect(status.publishAt).toBe(SCHEDULED_PUBLISH_AT);
      expect(result.warnings).toEqual([]);
    });

    it('omits a stale stored publishAt on a snippet-only edit to an already-public video', async () => {
      listMock.mockResolvedValue(
        makeListResponse(
          { ...EXISTING_SNIPPET },
          { ...SCHEDULED_STATUS, privacyStatus: 'public' },
        ),
      );

      const result = await updateVideo({
        videoId: 'vid-123',
        title: 'New Title',
      });

      const status = updateMock.mock.calls[0][0].requestBody.status;
      expect(status.privacyStatus).toBe('public');
      expect(status).not.toHaveProperty('publishAt');
      expect(result.warnings.some((w) => w.includes(SCHEDULED_PUBLISH_AT))).toBe(
        true,
      );
    });
  });

  // CR-02: snippet is destructive-by-omission just like status.
  describe('CR-02: snippet fields outside the four the caller can set', () => {
    it('preserves snippet.defaultLanguage on a title-only update', async () => {
      listMock.mockResolvedValue(
        makeListResponse(
          { ...EXISTING_SNIPPET, defaultLanguage: 'en' },
          { ...EXISTING_STATUS },
        ),
      );

      await updateVideo({ videoId: 'vid-123', title: 'New Title' });

      const snippet = updateMock.mock.calls[0][0].requestBody.snippet;
      expect(snippet.defaultLanguage).toBe('en');
    });

    it('does NOT echo snippet.defaultAudioLanguage (not update-mutable)', async () => {
      listMock.mockResolvedValue(
        makeListResponse(
          { ...EXISTING_SNIPPET, defaultAudioLanguage: 'en-US' },
          { ...EXISTING_STATUS },
        ),
      );

      await updateVideo({ videoId: 'vid-123', title: 'New Title' });

      const snippet = updateMock.mock.calls[0][0].requestBody.snippet;
      expect(snippet).not.toHaveProperty('defaultAudioLanguage');
    });
  });

  // WR-01: the kids declaration must never be written as null, and must never be
  // silently dropped without saying so.
  describe('WR-01: kids declaration terminal cases', () => {
    it('omits selfDeclaredMadeForKids and warns when neither field is returned', async () => {
      listMock.mockResolvedValue(
        makeListResponse({ ...EXISTING_SNIPPET }, { privacyStatus: 'private' }),
      );

      const result = await updateVideo({
        videoId: 'vid-123',
        privacyStatus: 'public',
      });

      const status = updateMock.mock.calls[0][0].requestBody.status;
      const serialized = JSON.parse(JSON.stringify(status));
      expect(serialized).not.toHaveProperty('selfDeclaredMadeForKids');
      expect(
        result.warnings.some((w) => w.includes('selfDeclaredMadeForKids')),
      ).toBe(true);
    });

    it('never writes selfDeclaredMadeForKids as null when madeForKids is null', async () => {
      listMock.mockResolvedValue(
        makeListResponse(
          { ...EXISTING_SNIPPET },
          { privacyStatus: 'private', madeForKids: null },
        ),
      );

      await updateVideo({ videoId: 'vid-123', privacyStatus: 'public' });

      const status = updateMock.mock.calls[0][0].requestBody.status;
      const serialized = JSON.parse(JSON.stringify(status));
      expect(serialized).not.toHaveProperty('selfDeclaredMadeForKids');
      expect(status.selfDeclaredMadeForKids).not.toBeNull();
    });

    it('sends the declaration for a normal video (present in the serialized body)', async () => {
      await updateVideo({ videoId: 'vid-123', privacyStatus: 'public' });

      const status = updateMock.mock.calls[0][0].requestBody.status;
      const serialized = JSON.parse(JSON.stringify(status));
      expect(serialized).toHaveProperty('selfDeclaredMadeForKids');
      expect(serialized.selfDeclaredMadeForKids).toBe(false);
    });
  });

  describe('WR-04 / WR-05: defensive guards', () => {
    it('throws a message naming the video id when videos.list returns no snippet', async () => {
      listMock.mockResolvedValue({
        data: { items: [{ status: { ...EXISTING_STATUS } }] },
      });

      await expect(
        updateVideo({ videoId: 'vid-123', title: 'New Title' }),
      ).rejects.toThrow(/no snippet for vid-123/);

      expect(updateMock).not.toHaveBeenCalled();
    });

    it('performs no API call at all when no updatable field was provided', async () => {
      const result = await updateVideo({ videoId: 'vid-123' });

      expect(listMock).not.toHaveBeenCalled();
      expect(updateMock).not.toHaveBeenCalled();
      expect(result.updatedFields).toEqual([]);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toMatch(/no fields/i);
    });
  });

  describe('WR-07: the publishAt guard describes what it actually checked', () => {
    it('reports the observed current privacy rather than asserting publication history', async () => {
      listMock.mockResolvedValue(
        makeListResponse(
          { ...EXISTING_SNIPPET },
          { ...EXISTING_STATUS, privacyStatus: 'unlisted' },
        ),
      );

      await expect(
        updateVideo({
          videoId: 'vid-123',
          privacyStatus: 'private',
          publishAt: FUTURE_PUBLISH_AT,
        }),
      ).rejects.toThrow(/currently 'unlisted' rather than 'private'/);
    });

    it('justifies the pre-fetch guard with the request-body rule, not the current-state rule', async () => {
      await expect(
        updateVideo({
          videoId: 'vid-123',
          privacyStatus: 'public',
          publishAt: FUTURE_PUBLISH_AT,
        }),
      ).rejects.toThrow(/request body/);
    });
  });
});
