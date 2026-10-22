import { describe, it, expect } from 'vitest';
import type { ScheduleLivestreamResult } from '../livestream/types.js';
import {
  maskStreamKey,
  formatScheduleLivestreamOutput,
} from './format-schedule-livestream.js';

// Fake fixture key -- never a real OBS key.
const FAKE_KEY = 'abcd-efgh-ijkl-mnop-7quy';

const baseResult: ScheduleLivestreamResult = {
  broadcastId: 'bcast_123',
  url: 'https://youtu.be/bcast_123',
  title: 'Test Broadcast',
  scheduledStartTime: '2026-09-14T20:15:00-05:00',
  streamKey: FAKE_KEY,
  streamReused: true,
  categorySet: true,
  thumbnailSet: false,
  playlistAdded: false,
  paidPromotionSet: false,
  monetizationEnabled: true,
  warnings: [],
};

const noneProvided = { thumbnail: false, playlist: false };

describe('maskStreamKey', () => {
  it('shows four bullets plus the last 4 chars for a long key', () => {
    const masked = maskStreamKey(FAKE_KEY);
    expect(masked).toBe('••••7quy');
    expect(masked).not.toContain(FAKE_KEY.slice(0, -4));
  });

  it('fully masks keys of 8 chars or fewer', () => {
    expect(maskStreamKey('sk_abc')).toBe('••••');
    expect(maskStreamKey('12345678')).toBe('••••');
  });

  it('returns (unavailable) for an empty key', () => {
    expect(maskStreamKey('')).toBe('(unavailable)');
  });
});

describe('formatScheduleLivestreamOutput', () => {
  it('masks the stream key and never includes the full key', () => {
    const text = formatScheduleLivestreamOutput(baseResult, noneProvided);
    expect(text).toContain('Stream key: ••••7quy');
    expect(text).not.toContain(FAKE_KEY);
    expect(text).not.toContain(FAKE_KEY.slice(0, -4));
  });

  it('reports stream reuse as true/false', () => {
    expect(formatScheduleLivestreamOutput(baseResult, noneProvided)).toContain(
      'Stream reused: true',
    );
    expect(
      formatScheduleLivestreamOutput(
        { ...baseResult, streamReused: false },
        noneProvided,
      ),
    ).toContain('Stream reused: false');
  });

  it('reports paid promotion as yes/no, never "set"', () => {
    const no = formatScheduleLivestreamOutput(baseResult, noneProvided);
    const yes = formatScheduleLivestreamOutput(
      { ...baseResult, paidPromotionSet: true },
      noneProvided,
    );
    expect(no).toContain('Paid promotion: no');
    expect(yes).toContain('Paid promotion: yes');
    expect(no).not.toContain('Paid promotion: set');
    expect(yes).not.toContain('Paid promotion: set');
  });

  it('preserves header lines in order', () => {
    const lines = formatScheduleLivestreamOutput(baseResult, noneProvided).split('\n');
    expect(lines.slice(0, 4)).toEqual([
      'Livestream scheduled successfully.',
      'Broadcast ID: bcast_123',
      'URL: https://youtu.be/bcast_123',
      'Scheduled: 2026-09-14T20:15:00-05:00',
    ]);
    expect(lines).toContain('Category (Sports): set');
    expect(lines).toContain('Monetization: enabled');
  });

  it('renders thumbnail tri-state', () => {
    expect(formatScheduleLivestreamOutput(baseResult, noneProvided)).toContain(
      'Thumbnail: not provided',
    );
    expect(
      formatScheduleLivestreamOutput(baseResult, { thumbnail: true, playlist: false }),
    ).toContain('Thumbnail: FAILED');
    expect(
      formatScheduleLivestreamOutput(
        { ...baseResult, thumbnailSet: true },
        { thumbnail: true, playlist: false },
      ),
    ).toContain('Thumbnail: set');
  });

  it('renders playlist tri-state', () => {
    expect(formatScheduleLivestreamOutput(baseResult, noneProvided)).toContain(
      'Playlist: not provided',
    );
    expect(
      formatScheduleLivestreamOutput(baseResult, { thumbnail: false, playlist: true }),
    ).toContain('Playlist: FAILED');
    expect(
      formatScheduleLivestreamOutput(
        { ...baseResult, playlistAdded: true },
        { thumbnail: false, playlist: true },
      ),
    ).toContain('Playlist: added');
  });

  it('renders warnings block only when warnings exist', () => {
    expect(formatScheduleLivestreamOutput(baseResult, noneProvided)).not.toContain(
      'Warnings:',
    );
    const text = formatScheduleLivestreamOutput(
      { ...baseResult, monetizationEnabled: false, warnings: ['Monetization not set: nope'] },
      noneProvided,
    );
    expect(text).toContain('Monetization: not enabled (see warnings)');
    expect(text.endsWith('Warnings:\n  - Monetization not set: nope')).toBe(true);
  });
});
