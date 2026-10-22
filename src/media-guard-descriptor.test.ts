import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fstatSync } from 'node:fs';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';

/**
 * Descriptor-ownership regression tests for openGuardedMedia.
 *
 * Every FileHandle the guard opens is tracked: its numeric fd at open time and
 * each call to its close(). Node defines FileHandle.close as an own instance
 * property, not a prototype method, so closes are counted by wrapping the
 * close of each handle returned from a mocked open().
 */
interface TrackedHandle {
  fd: number;
  closeCalls: number;
  outcomes: Array<'fulfilled' | string>;
}

const registry = vi.hoisted(() => ({ handles: [] as TrackedHandle[] }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const open = async (...args: Parameters<typeof actual.open>) => {
    const handle: FileHandle = await actual.open(...args);
    const tracked: TrackedHandle = {
      fd: handle.fd,
      closeCalls: 0,
      outcomes: [],
    };
    registry.handles.push(tracked);
    const originalClose = handle.close.bind(handle);
    handle.close = () => {
      tracked.closeCalls += 1;
      const result = originalClose();
      result.then(
        () => tracked.outcomes.push('fulfilled'),
        (err: NodeJS.ErrnoException) =>
          tracked.outcomes.push(err?.code ?? 'rejected'),
      );
      return result;
    };
    return handle;
  };
  return { ...actual, open, default: { ...actual, open } };
});

const { MediaGuardError, openGuardedMedia } = await import('./media-guard.js');

/** JPEG magic followed by a non-repeating random body. */
function jpegBytes(totalSize: number): Buffer {
  const buf = randomBytes(totalSize);
  buf[0] = 0xff;
  buf[1] = 0xd8;
  buf[2] = 0xff;
  return buf;
}

function fdIsOpen(fd: number): boolean {
  try {
    fstatSync(fd);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EBADF') return false;
    throw err;
  }
}

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

const tick = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));

describe('openGuardedMedia descriptor ownership', () => {
  let root: string;
  const originalEnv = process.env.YT_ALLOWED_UPLOAD_DIR;
  const warnings: Error[] = [];
  const onWarning = (w: Error) => warnings.push(w);

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'yt-guard-fd-')));
    process.env.YT_ALLOWED_UPLOAD_DIR = root;
    registry.handles.length = 0;
    warnings.length = 0;
    process.on('warning', onWarning);
  });

  afterEach(async () => {
    process.off('warning', onWarning);
    await rm(root, { recursive: true, force: true });
    if (originalEnv === undefined) delete process.env.YT_ALLOWED_UPLOAD_DIR;
    else process.env.YT_ALLOWED_UPLOAD_DIR = originalEnv;
    expect(warnings).toEqual([]);
  });

  async function guardedImage(size = 200 * 1024) {
    const bytes = jpegBytes(size);
    const file = join(root, 'thumb.jpg');
    await writeFile(file, bytes);
    const guarded = await openGuardedMedia(file, 'image');
    expect(registry.handles).toHaveLength(1);
    return { bytes, guarded, tracked: registry.handles[0] };
  }

  it('streams a file larger than the sniff window and highWaterMark byte-for-byte from offset 0', async () => {
    const { bytes, guarded } = await guardedImage();
    try {
      const streamed = await readAll(guarded.stream);
      expect(streamed.length).toBe(bytes.length);
      expect(streamed.equals(bytes)).toBe(true);
    } finally {
      await guarded.close();
    }
  });

  it('keeps the fd alive after the stream ends; close() closes it exactly once', async () => {
    const { guarded, tracked } = await guardedImage();
    await readAll(guarded.stream);
    await tick();
    expect(fdIsOpen(tracked.fd)).toBe(true);
    expect(tracked.closeCalls).toBe(0);

    await guarded.close();
    expect(fdIsOpen(tracked.fd)).toBe(false);
    await tick();
    expect(tracked.closeCalls).toBe(1);
    expect(tracked.outcomes).toEqual(['fulfilled']);
  });

  it('closes exactly once when the stream was never consumed', async () => {
    const { guarded, tracked } = await guardedImage();
    await tick();
    expect(fdIsOpen(tracked.fd)).toBe(true);

    await guarded.close();
    expect(fdIsOpen(tracked.fd)).toBe(false);
    await tick();
    expect(tracked.closeCalls).toBe(1);
    expect(tracked.outcomes).toEqual(['fulfilled']);
  });

  it('closes exactly once mid-read without an error event', async () => {
    const { guarded, tracked } = await guardedImage();
    const errors: Error[] = [];
    guarded.stream.on('error', (e) => errors.push(e));
    await new Promise((resolve) => guarded.stream.once('data', resolve));

    await guarded.close();
    expect(fdIsOpen(tracked.fd)).toBe(false);
    await tick();
    expect(errors).toEqual([]);
    expect(tracked.closeCalls).toBe(1);
    expect(tracked.outcomes).toEqual(['fulfilled']);
  });

  it('settles promptly and closes once when the consumer already destroyed the stream', async () => {
    const { guarded, tracked } = await guardedImage();
    guarded.stream.destroy();
    await tick();
    expect(fdIsOpen(tracked.fd)).toBe(true);

    const started = Date.now();
    await guarded.close();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(fdIsOpen(tracked.fd)).toBe(false);
    await tick();
    expect(tracked.closeCalls).toBe(1);
    expect(tracked.outcomes).toEqual(['fulfilled']);
  });

  it('is idempotent: a second close() does not close the handle again', async () => {
    const { guarded, tracked } = await guardedImage();
    await readAll(guarded.stream);
    await guarded.close();
    await guarded.close();
    await tick();
    expect(tracked.closeCalls).toBe(1);
    expect(tracked.outcomes).toEqual(['fulfilled']);
  });

  it('closes the opened handle exactly once on a content refusal', async () => {
    const file = join(root, 'notes.jpg');
    await writeFile(file, 'just some text, not an image\n'.repeat(50));

    await expect(openGuardedMedia(file, 'image')).rejects.toBeInstanceOf(
      MediaGuardError,
    );
    expect(registry.handles).toHaveLength(1);
    const [tracked] = registry.handles;
    await tick();
    expect(tracked.closeCalls).toBe(1);
    expect(tracked.outcomes).toEqual(['fulfilled']);
    expect(fdIsOpen(tracked.fd)).toBe(false);
  });
});
