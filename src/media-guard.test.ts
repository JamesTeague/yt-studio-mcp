import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Readable } from 'node:stream';

import {
  detectMediaKind,
  MediaGuardError,
  openGuardedMedia,
} from './media-guard.js';

/** MP4/MOV: ASCII `ftyp` box tag at offset 4. Zero-padded to `totalSize`. */
function mp4Bytes(totalSize = 64): Buffer {
  const buf = Buffer.alloc(Math.max(totalSize, 12));
  buf.write('ftyp', 4, 'ascii');
  buf.write('isom', 8, 'ascii');
  return buf;
}

/** A genuine-header MP4 followed by a known, non-repeating body. */
function mp4WithBody(bodySize: number): Buffer {
  const header = mp4Bytes(16);
  const body = Buffer.alloc(bodySize);
  for (let i = 0; i < bodySize; i += 1) body[i] = (i * 7 + 3) % 251;
  return Buffer.concat([header, body]);
}

/** Matroska/WebM: EBML magic 1A 45 DF A3. */
function webmBytes(): Buffer {
  const buf = Buffer.alloc(32);
  buf.set([0x1a, 0x45, 0xdf, 0xa3], 0);
  return buf;
}

/** AVI: `RIFF` at 0 and `AVI ` at 8. */
function aviBytes(): Buffer {
  const buf = Buffer.alloc(32);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(24, 4);
  buf.write('AVI ', 8, 'ascii');
  return buf;
}

/** RIFF container that is a WAV, not an AVI -- must NOT pass as video. */
function riffWavBytes(): Buffer {
  const buf = Buffer.alloc(32);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(24, 4);
  buf.write('WAVE', 8, 'ascii');
  return buf;
}

/** Minimal PNG: 8-byte signature + IHDR carrying width/height. 33 bytes. */
function pngBytes(width = 1280, height = 720): Buffer {
  const buf = Buffer.alloc(33);
  buf.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf.set([8, 2, 0, 0, 0], 24);
  return buf;
}

/** Minimal JPEG: SOI + SOF0 frame header carrying height/width. 20 bytes. */
function jpegBytes(width = 1280, height = 720): Buffer {
  const buf = Buffer.alloc(20);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  buf[3] = 0xc0;
  buf.writeUInt16BE(11, 4);
  buf[6] = 8;
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  return buf;
}

function vttText(): string {
  return 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello world\n';
}

function vttBomBytes(): Buffer {
  return Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from(vttText(), 'utf8'),
  ]);
}

function srtText(): string {
  return '1\n00:00:00,000 --> 00:00:02,000\nHello world\n\n2\n00:00:02,000 --> 00:00:04,000\nSecond line\n';
}

function srtCrlfText(): string {
  return srtText().replace(/\n/g, '\r\n');
}

async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

describe('detectMediaKind', () => {
  it('detects MP4/MOV from the ftyp box at offset 4', () => {
    expect(detectMediaKind(mp4Bytes(), 'video')).toEqual({
      format: 'mp4',
      contentType: 'video/mp4',
    });
  });

  it('detects MKV/WebM from the EBML magic', () => {
    expect(detectMediaKind(webmBytes(), 'video')).toEqual({
      format: 'webm',
      contentType: 'video/webm',
    });
  });

  it('detects AVI from RIFF paired with AVI at offset 8', () => {
    expect(detectMediaKind(aviBytes(), 'video')).toEqual({
      format: 'avi',
      contentType: 'video/x-msvideo',
    });
  });

  it('does not accept a RIFF/WAVE file as AVI video', () => {
    expect(detectMediaKind(riffWavBytes(), 'video')).toBeNull();
  });

  it('detects PNG from its signature', () => {
    expect(detectMediaKind(pngBytes(), 'image')).toEqual({
      format: 'png',
      contentType: 'image/png',
    });
  });

  it('detects JPEG from its signature', () => {
    expect(detectMediaKind(jpegBytes(), 'image')).toEqual({
      format: 'jpeg',
      contentType: 'image/jpeg',
    });
  });

  it('detects WebVTT from a leading WEBVTT marker', () => {
    expect(detectMediaKind(Buffer.from(vttText(), 'utf8'), 'caption')).toEqual({
      format: 'vtt',
      contentType: 'text/vtt',
    });
  });

  it('detects WebVTT behind a UTF-8 BOM', () => {
    expect(detectMediaKind(vttBomBytes(), 'caption')).toEqual({
      format: 'vtt',
      contentType: 'text/vtt',
    });
  });

  it('detects SubRip structurally from an index line and a timestamp line', () => {
    expect(detectMediaKind(Buffer.from(srtText(), 'utf8'), 'caption')).toEqual({
      format: 'srt',
      contentType: 'application/x-subrip',
    });
  });

  it('tolerates CRLF line endings in SubRip', () => {
    expect(
      detectMediaKind(Buffer.from(srtCrlfText(), 'utf8'), 'caption'),
    ).toEqual({
      format: 'srt',
      contentType: 'application/x-subrip',
    });
  });

  it('rejects a caption head containing a NUL byte as binary', () => {
    const binary = Buffer.concat([
      Buffer.from('1\n00:00:00,000 --> 00:00:02,000\n', 'utf8'),
      Buffer.from([0x00, 0x01, 0x02]),
    ]);
    expect(detectMediaKind(binary, 'caption')).toBeNull();
  });

  it('rejects plain prose with no index line and no timestamp line', () => {
    const prose = Buffer.from(
      'These are just some notes about the game.\n',
      'utf8',
    );
    expect(detectMediaKind(prose, 'caption')).toBeNull();
  });

  it('never throws on short buffers and still detects correctly', () => {
    expect(detectMediaKind(jpegBytes(), 'image')?.format).toBe('jpeg');
    expect(detectMediaKind(pngBytes(), 'image')?.format).toBe('png');
    expect(detectMediaKind(Buffer.alloc(0), 'video')).toBeNull();
    expect(detectMediaKind(Buffer.alloc(0), 'image')).toBeNull();
    expect(detectMediaKind(Buffer.alloc(0), 'caption')).toBeNull();
    expect(detectMediaKind(Buffer.from([0xff, 0xd8]), 'image')).toBeNull();
    expect(detectMediaKind(Buffer.from('RIFF', 'ascii'), 'video')).toBeNull();
  });

  it('does not cross kinds', () => {
    expect(detectMediaKind(pngBytes(), 'video')).toBeNull();
    expect(detectMediaKind(mp4Bytes(), 'image')).toBeNull();
    expect(detectMediaKind(Buffer.from(vttText(), 'utf8'), 'video')).toBeNull();
  });
});

describe('openGuardedMedia', () => {
  const ORIGINAL_ROOT = process.env.YT_ALLOWED_UPLOAD_DIR;
  let root: string;

  beforeEach(async () => {
    // macOS: /var is a symlink to /private/var, so the root must be realpath'd
    // or a CORRECT guard fails every happy-path test here.
    root = await realpath(await mkdtemp(join(tmpdir(), 'yt-media-guard-')));
    process.env.YT_ALLOWED_UPLOAD_DIR = root;
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    if (ORIGINAL_ROOT === undefined) delete process.env.YT_ALLOWED_UPLOAD_DIR;
    else process.env.YT_ALLOWED_UPLOAD_DIR = ORIGINAL_ROOT;
  });

  async function refusalMessage(
    candidate: string,
    kind: 'video' | 'image' | 'caption' = 'video',
  ): Promise<string> {
    let guarded;
    try {
      guarded = await openGuardedMedia(candidate, kind);
    } catch (error) {
      expect(error).toBeInstanceOf(MediaGuardError);
      return (error as Error).message;
    }
    await guarded.close();
    throw new Error('expected openGuardedMedia to refuse');
  }

  it('accepts a genuine video inside the root', async () => {
    const file = join(root, 'clip.mp4');
    await writeFile(file, mp4Bytes(128));

    const guarded = await openGuardedMedia(file, 'video');
    expect(guarded.format).toBe('mp4');
    expect(guarded.contentType).toBe('video/mp4');
    expect(guarded.fileName).toBe('clip.mp4');
    expect(guarded.sizeBytes).toBe(128);
    await guarded.close();
  });

  it('accepts a genuine image inside the root', async () => {
    const file = join(root, 'thumb.png');
    await writeFile(file, pngBytes());

    const guarded = await openGuardedMedia(file, 'image');
    expect(guarded.format).toBe('png');
    expect(guarded.contentType).toBe('image/png');
    await guarded.close();
  });

  it('accepts a genuine caption inside the root', async () => {
    const file = join(root, 'en.srt');
    await writeFile(file, srtText());

    const guarded = await openGuardedMedia(file, 'caption');
    expect(guarded.format).toBe('srt');
    await guarded.close();
  });

  it('accepts a file in a nested subdirectory of the root', async () => {
    await mkdir(join(root, 'a', 'b'), { recursive: true });
    const file = join(root, 'a', 'b', 'nested.mp4');
    await writeFile(file, mp4Bytes(64));

    const guarded = await openGuardedMedia(file, 'video');
    expect(guarded.format).toBe('mp4');
    await guarded.close();
  });

  it('reports text/vtt for WebVTT and application/x-subrip for SubRip', async () => {
    const vttPath = join(root, 'en.vtt');
    const srtPath = join(root, 'en.srt');
    await writeFile(vttPath, vttText());
    await writeFile(srtPath, srtText());

    const vtt = await openGuardedMedia(vttPath, 'caption');
    expect(vtt.contentType).toBe('text/vtt');
    await vtt.close();

    const srt = await openGuardedMedia(srtPath, 'caption');
    expect(srt.contentType).toBe('application/x-subrip');
    await srt.close();
  });

  it('returns sizeBytes equal to the real file size', async () => {
    const file = join(root, 'sized.mp4');
    const bytes = mp4WithBody(3_000);
    await writeFile(file, bytes);

    const guarded = await openGuardedMedia(file, 'video');
    expect(guarded.sizeBytes).toBe(bytes.length);
    await guarded.close();
  });

  it('streams the FULL file from offset 0 even past the sniff window', async () => {
    const file = join(root, 'big.mp4');
    const bytes = mp4WithBody(8_192);
    await writeFile(file, bytes);

    const guarded = await openGuardedMedia(file, 'video');
    const streamed = await collect(guarded.stream);
    await guarded.close();

    expect(streamed.length).toBe(bytes.length);
    expect(streamed.equals(bytes)).toBe(true);
  });

  it('exposes the sniffed head so callers need not re-open by path', async () => {
    const file = join(root, 'head.png');
    const bytes = pngBytes(1920, 1080);
    await writeFile(file, bytes);

    const guarded = await openGuardedMedia(file, 'image');
    expect(guarded.head.subarray(0, bytes.length).equals(bytes)).toBe(true);
    await guarded.close();
  });

  it('close() is idempotent', async () => {
    const file = join(root, 'twice.mp4');
    await writeFile(file, mp4Bytes(64));

    const guarded = await openGuardedMedia(file, 'video');
    await guarded.close();
    await expect(guarded.close()).resolves.toBeUndefined();
  });

  it('rejects .. traversal out of the root', async () => {
    const outside = join(root, '..', 'outside-escape.mp4');
    await writeFile(outside, mp4Bytes(64));
    try {
      await refusalMessage(join(root, '..', 'outside-escape.mp4'));
    } finally {
      await rm(outside, { force: true });
    }
  });

  it('rejects a symlink inside the root that points outside it', async () => {
    const outside = join(root, '..', 'outside-target.mp4');
    await writeFile(outside, mp4Bytes(64));
    const link = join(root, 'innocent.mp4');
    await symlink(outside, link);
    try {
      await refusalMessage(link);
    } finally {
      await rm(outside, { force: true });
    }
  });

  it('rejects the sibling-prefix case that a bare startsWith would admit', async () => {
    const allowed = join(root, 'allowed');
    const evil = join(root, 'allowed-evil');
    await mkdir(allowed);
    await mkdir(evil);
    const file = join(evil, 'x.mp4');
    await writeFile(file, mp4Bytes(64));
    process.env.YT_ALLOWED_UPLOAD_DIR = allowed;

    await refusalMessage(file);
  });

  it('rejects the root directory itself', async () => {
    await refusalMessage(root);
  });

  it('rejects a directory inside the root', async () => {
    const dir = join(root, 'subdir');
    await mkdir(dir);
    await refusalMessage(dir);
  });

  it('refuses and names the variable when YT_ALLOWED_UPLOAD_DIR is unset', async () => {
    const file = join(root, 'clip.mp4');
    await writeFile(file, mp4Bytes(64));
    delete process.env.YT_ALLOWED_UPLOAD_DIR;

    const message = await refusalMessage(file);
    expect(message).toContain('YT_ALLOWED_UPLOAD_DIR');
  });

  it('refuses and names the variable when YT_ALLOWED_UPLOAD_DIR is whitespace-only', async () => {
    const file = join(root, 'clip.mp4');
    await writeFile(file, mp4Bytes(64));
    process.env.YT_ALLOWED_UPLOAD_DIR = '   ';

    const message = await refusalMessage(file);
    expect(message).toContain('YT_ALLOWED_UPLOAD_DIR');
  });

  it('names the variable without leaking a path when the root does not exist', async () => {
    const missingRoot = join(root, 'no-such-directory');
    process.env.YT_ALLOWED_UPLOAD_DIR = missingRoot;

    const message = await refusalMessage(join(missingRoot, 'clip.mp4'));
    expect(message).toContain('YT_ALLOWED_UPLOAD_DIR');
    expect(message).not.toContain(missingRoot);
  });

  it('rejects a text file named .mp4', async () => {
    const file = join(root, 'fake.mp4');
    await writeFile(file, 'this is just prose, not a video\n');

    const message = await refusalMessage(file, 'video');
    expect(message).toContain('not by file extension');
    expect(message).not.toContain(file);
  });

  it('rejects a text file named .png', async () => {
    const file = join(root, 'fake.png');
    await writeFile(file, 'this is just prose, not an image\n');

    const message = await refusalMessage(file, 'image');
    expect(message).toContain('not by file extension');
  });

  it('rejects a binary blob named .srt', async () => {
    const file = join(root, 'fake.srt');
    await writeFile(file, Buffer.from([0x00, 0x01, 0x02, 0x03, 0x00, 0xff]));

    const message = await refusalMessage(file, 'caption');
    expect(message).toContain('not by file extension');
  });

  it('rejects a genuine VTT passed with kind video', async () => {
    const file = join(root, 'en.vtt');
    await writeFile(file, vttText());

    await refusalMessage(file, 'video');
  });

  it('rejects a genuine MP4 passed with kind caption', async () => {
    const file = join(root, 'clip.mp4');
    await writeFile(file, mp4Bytes(64));

    await refusalMessage(file, 'caption');
  });

  it('produces ONE identical refusal for every containment failure, leaking nothing', async () => {
    const outside = join(root, '..', 'oracle-target.mp4');
    await writeFile(outside, mp4Bytes(64));
    const link = join(root, 'oracle-link.mp4');
    await symlink(outside, link);
    const dir = join(root, 'oracle-dir');
    await mkdir(dir);
    const missing = join(root, 'oracle-missing.mp4');

    try {
      const messages = [
        await refusalMessage(missing),
        await refusalMessage(join(root, '..', 'oracle-target.mp4')),
        await refusalMessage(dir),
        await refusalMessage(link),
      ];

      expect(new Set(messages).size).toBe(1);
      for (const message of messages) {
        expect(message).not.toContain(root);
        expect(message).not.toContain(outside);
        expect(message).not.toContain(dir);
        expect(message).not.toContain(missing);
      }
    } finally {
      await rm(outside, { force: true });
    }
  });
});
