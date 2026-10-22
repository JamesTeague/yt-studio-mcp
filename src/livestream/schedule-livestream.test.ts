import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock googleapis before importing module under test
vi.mock('googleapis', () => {
  const broadcastInsertMock = vi.fn();
  const broadcastBindMock = vi.fn();
  const broadcastUpdateMock = vi.fn();
  const videosUpdateMock = vi.fn();
  return {
    google: {
      youtube: vi.fn(() => ({
        liveBroadcasts: {
          insert: broadcastInsertMock,
          bind: broadcastBindMock,
          update: broadcastUpdateMock,
        },
        videos: {
          update: videosUpdateMock,
        },
      })),
      auth: { OAuth2: vi.fn() },
    },
    __broadcastInsertMock: broadcastInsertMock,
    __broadcastBindMock: broadcastBindMock,
    __broadcastUpdateMock: broadcastUpdateMock,
    __videosUpdateMock: videosUpdateMock,
  };
});

// Mock auth module
vi.mock('../auth/index.js', () => ({
  getAuthenticatedClient: vi.fn().mockResolvedValue({ fake: 'auth-client' }),
}));

// Mock getOrCreateStream
vi.mock('./get-or-create-stream.js', () => ({
  getOrCreateStream: vi.fn().mockResolvedValue({
    id: 'stream-123',
    streamKey: 'sk_abc',
    ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2',
    wasReused: true,
  }),
}));

// Mock setThumbnail
vi.mock('../thumbnail/set-thumbnail.js', () => ({
  setThumbnail: vi.fn().mockResolvedValue({
    videoId: 'broadcast-abc',
    thumbnailUrl: 'https://i.ytimg.com/vi/broadcast-abc/default.jpg',
  }),
}));

// Mock addToPlaylist
vi.mock('../playlist/add-to-playlist.js', () => ({
  addToPlaylist: vi.fn().mockResolvedValue({
    videoId: 'broadcast-abc',
    results: [{ playlistId: 'PL_test', status: 'success' }],
  }),
}));

import { scheduleLivestream } from './schedule-livestream.js';
import { getOrCreateStream } from './get-or-create-stream.js';
import { setThumbnail } from '../thumbnail/set-thumbnail.js';
import { addToPlaylist } from '../playlist/add-to-playlist.js';

const {
  __broadcastInsertMock: insertMock,
  __broadcastBindMock: bindMock,
  __broadcastUpdateMock: broadcastUpdateMock,
  __videosUpdateMock: videosUpdateMock,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} = await vi.importMock<any>('googleapis');

describe('scheduleLivestream', () => {
  const defaultOpts = {
    title: 'Teague Takes on Bama',
    description: 'Film breakdown of the LSU game',
    scheduledStartTime: '2026-09-14T20:15:00-05:00',
  };

  beforeEach(() => {
    vi.clearAllMocks();

    // Default: successful broadcast insert
    (insertMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        id: 'broadcast-abc',
        snippet: {
          title: defaultOpts.title,
          scheduledStartTime: defaultOpts.scheduledStartTime,
        },
      },
    });

    // Default: successful bind
    (bindMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: 'broadcast-abc' },
    });

    // Default: successful videos.update
    (videosUpdateMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: 'broadcast-abc' },
    });

    // Default: successful liveBroadcasts.update (monetization)
    (broadcastUpdateMock as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { id: 'broadcast-abc' },
    });

    // Default: successful setThumbnail
    (setThumbnail as ReturnType<typeof vi.fn>).mockResolvedValue({
      videoId: 'broadcast-abc',
      thumbnailUrl: 'https://i.ytimg.com/vi/broadcast-abc/default.jpg',
    });

    // Default: successful addToPlaylist
    (addToPlaylist as ReturnType<typeof vi.fn>).mockResolvedValue({
      videoId: 'broadcast-abc',
      results: [{ playlistId: 'PL_test', status: 'success' }],
    });
  });

  it('calls liveBroadcasts.insert with correct part and requestBody', async () => {
    await scheduleLivestream(defaultOpts);

    expect(insertMock).toHaveBeenCalledOnce();
    const args = (insertMock as ReturnType<typeof vi.fn>).mock.calls[0][0];

    expect(args.part).toEqual(['snippet', 'status', 'contentDetails']);

    // Snippet
    expect(args.requestBody.snippet.title).toBe(defaultOpts.title);
    expect(args.requestBody.snippet.description).toBe(defaultOpts.description);
    expect(args.requestBody.snippet.scheduledStartTime).toBe(
      defaultOpts.scheduledStartTime,
    );

    // Status
    expect(args.requestBody.status.privacyStatus).toBe('public');
    expect(args.requestBody.status.selfDeclaredMadeForKids).toBe(false);

    // ContentDetails (BCAST-03 -- all explicit, not defaults)
    const cd = args.requestBody.contentDetails;
    expect(cd.enableAutoStart).toBe(true);
    expect(cd.enableAutoStop).toBe(true);
    expect(cd.enableDvr).toBe(true);
    expect(cd.enableEmbed).toBe(false);
    expect(cd.recordFromStart).toBe(true);
    expect(cd.latencyPreference).toBe('ultraLow');
    expect(cd.closedCaptionsType).toBe('closedCaptionsDisabled');
  });

  it('calls liveBroadcasts.bind with broadcast ID and stream ID', async () => {
    await scheduleLivestream(defaultOpts);

    expect(bindMock).toHaveBeenCalledOnce();
    const args = (bindMock as ReturnType<typeof vi.fn>).mock.calls[0][0];

    expect(args.id).toBe('broadcast-abc');
    expect(args.streamId).toBe('stream-123');
    expect(args.part).toEqual(['id']);
  });

  it('calls getOrCreateStream before liveBroadcasts.insert', async () => {
    const callOrder: string[] = [];

    (getOrCreateStream as ReturnType<typeof vi.fn>).mockImplementation(
      async () => {
        callOrder.push('getOrCreateStream');
        return {
          id: 'stream-123',
          streamKey: 'sk_abc',
          ingestionAddress: 'rtmp://a.rtmp.youtube.com/live2',
          wasReused: true,
        };
      },
    );
    (insertMock as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      callOrder.push('liveBroadcasts.insert');
      return {
        data: {
          id: 'broadcast-abc',
          snippet: {
            title: defaultOpts.title,
            scheduledStartTime: defaultOpts.scheduledStartTime,
          },
        },
      };
    });

    await scheduleLivestream(defaultOpts);

    expect(callOrder.indexOf('getOrCreateStream')).toBeLessThan(
      callOrder.indexOf('liveBroadcasts.insert'),
    );
  });

  it('returns result with broadcastId, url, title, scheduledStartTime, streamKey, streamReused', async () => {
    const result = await scheduleLivestream(defaultOpts);

    expect(result.broadcastId).toBe('broadcast-abc');
    expect(result.url).toBe('https://youtu.be/broadcast-abc');
    expect(result.title).toBe(defaultOpts.title);
    expect(result.scheduledStartTime).toBe(defaultOpts.scheduledStartTime);
    expect(result.streamKey).toBe('sk_abc');
    expect(result.streamReused).toBe(true);
  });

  it('propagates error when liveBroadcasts.insert fails', async () => {
    (insertMock as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('Insert API error'),
    );

    await expect(scheduleLivestream(defaultOpts)).rejects.toThrow(
      'Insert API error',
    );
  });

  it('propagates error when liveBroadcasts.bind fails', async () => {
    (bindMock as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error('Bind API error'),
    );

    await expect(scheduleLivestream(defaultOpts)).rejects.toThrow(
      'Bind API error',
    );
  });

  // ===== Phase 34 enrichment tests =====

  describe('enrichment: videos.update (category + paid promotion)', () => {
    it('calls videos.update with categoryId 17, title, and paidPromotion=false by default', async () => {
      await scheduleLivestream(defaultOpts);

      expect(videosUpdateMock).toHaveBeenCalledOnce();
      const args = (videosUpdateMock as ReturnType<typeof vi.fn>).mock.calls[0][0];

      expect(args.part).toEqual(['snippet', 'paidProductPlacementDetails']);
      expect(args.requestBody.id).toBe('broadcast-abc');
      expect(args.requestBody.snippet.title).toBe(defaultOpts.title);
      expect(args.requestBody.snippet.categoryId).toBe('17');
      expect(
        args.requestBody.paidProductPlacementDetails.hasPaidProductPlacement,
      ).toBe(false);
    });

    it('sets paidPromotion=true when opts.paidPromotion is true', async () => {
      await scheduleLivestream({ ...defaultOpts, paidPromotion: true });

      const args = (videosUpdateMock as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(
        args.requestBody.paidProductPlacementDetails.hasPaidProductPlacement,
      ).toBe(true);
    });
  });

  describe('enrichment: monetization (liveBroadcasts.update)', () => {
    it('calls liveBroadcasts.update with monetizationDetails', async () => {
      await scheduleLivestream(defaultOpts);

      expect(broadcastUpdateMock).toHaveBeenCalledOnce();
      const args = (broadcastUpdateMock as ReturnType<typeof vi.fn>).mock.calls[0][0];

      expect(args.part).toEqual(['monetizationDetails']);
      expect(args.requestBody.id).toBe('broadcast-abc');
      expect(args.requestBody.monetizationDetails.cuepointSchedule.enabled).toBe(true);
      expect(
        args.requestBody.monetizationDetails.cuepointSchedule.creatorCuepointConfig.scheduleStrategy,
      ).toBe('CONCURRENT');
    });

    it('does not throw when monetization update fails; sets monetizationEnabled=false with warning', async () => {
      (broadcastUpdateMock as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error('Monetization not available'),
      );

      const result = await scheduleLivestream(defaultOpts);

      expect(result.monetizationEnabled).toBe(false);
      expect(result.warnings).toContain(
        'Monetization not set: Monetization not available',
      );
    });
  });

  describe('enrichment: thumbnail', () => {
    it('calls setThumbnail with broadcastId when thumbnailPath provided', async () => {
      await scheduleLivestream({
        ...defaultOpts,
        thumbnailPath: '/tmp/thumb.png',
      });

      expect(setThumbnail).toHaveBeenCalledOnce();
      expect(setThumbnail).toHaveBeenCalledWith({
        videoId: 'broadcast-abc',
        imagePath: '/tmp/thumb.png',
      });
    });

    it('does not call setThumbnail when thumbnailPath omitted', async () => {
      await scheduleLivestream(defaultOpts);

      expect(setThumbnail).not.toHaveBeenCalled();
    });

    it('does not throw when setThumbnail fails; sets thumbnailSet=false with warning', async () => {
      (setThumbnail as ReturnType<typeof vi.fn>).mockRejectedValue(
        new Error('Image too small'),
      );

      const result = await scheduleLivestream({
        ...defaultOpts,
        thumbnailPath: '/tmp/thumb.png',
      });

      expect(result.thumbnailSet).toBe(false);
      expect(result.warnings).toContain('Thumbnail not set: Image too small');
    });
  });

  describe('enrichment: playlist', () => {
    it('calls addToPlaylist with broadcastId when playlistId provided', async () => {
      await scheduleLivestream({
        ...defaultOpts,
        playlistId: 'PL_test',
      });

      expect(addToPlaylist).toHaveBeenCalledOnce();
      expect(addToPlaylist).toHaveBeenCalledWith({
        videoId: 'broadcast-abc',
        playlistIds: ['PL_test'],
      });
    });

    it('does not call addToPlaylist when playlistId omitted', async () => {
      await scheduleLivestream(defaultOpts);

      expect(addToPlaylist).not.toHaveBeenCalled();
    });

    it('sets playlistAdded=false with warning when addToPlaylist returns error status', async () => {
      (addToPlaylist as ReturnType<typeof vi.fn>).mockResolvedValue({
        videoId: 'broadcast-abc',
        results: [{ playlistId: 'PL_test', status: 'error', error: 'Quota exceeded' }],
      });

      const result = await scheduleLivestream({
        ...defaultOpts,
        playlistId: 'PL_test',
      });

      expect(result.playlistAdded).toBe(false);
      expect(result.warnings).toContain('Playlist not added: Quota exceeded');
    });
  });

  describe('enrichment: result shape', () => {
    it('includes all enrichment status booleans and empty warnings on full success', async () => {
      const result = await scheduleLivestream({
        ...defaultOpts,
        thumbnailPath: '/tmp/thumb.png',
        playlistId: 'PL_test',
        paidPromotion: true,
      });

      expect(result.categorySet).toBe(true);
      expect(result.thumbnailSet).toBe(true);
      expect(result.playlistAdded).toBe(true);
      expect(result.paidPromotionSet).toBe(true);
      expect(result.monetizationEnabled).toBe(true);
      expect(result.warnings).toEqual([]);
    });

    it('sets thumbnailSet=false and playlistAdded=false when not provided', async () => {
      const result = await scheduleLivestream(defaultOpts);

      expect(result.thumbnailSet).toBe(false);
      expect(result.playlistAdded).toBe(false);
      expect(result.warnings).toEqual([]);
    });

    it('reports paidPromotionSet=false when paidPromotion is omitted', async () => {
      const result = await scheduleLivestream(defaultOpts);

      expect(result.paidPromotionSet).toBe(false);
    });

    it('reports paidPromotionSet=false when paidPromotion is explicitly false', async () => {
      const result = await scheduleLivestream({ ...defaultOpts, paidPromotion: false });

      expect(result.paidPromotionSet).toBe(false);
    });
  });
});
