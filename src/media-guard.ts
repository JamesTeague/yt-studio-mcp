import { constants, createReadStream, read } from 'node:fs';
import { once } from 'node:events';
import { lstat, open, realpath } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { basename, isAbsolute, relative, sep } from 'node:path';
import type { Readable } from 'node:stream';

/**
 * Name of the operator-set allowlist root. Declared once so the literal has a
 * single grep-able definition; one root serves video, thumbnail, and captions.
 */
const ALLOWED_UPLOAD_DIR_VAR = 'YT_ALLOWED_UPLOAD_DIR';

/**
 * One identical refusal for every containment / accessibility failure:
 * missing file, outside the root, not a regular file, symlink escape.
 *
 * Differentiating these would turn the guard into a filesystem existence
 * oracle -- a caller could diff error text to probe paths outside the root.
 * It is kind-independent for the same reason, and it never echoes a resolved
 * path.
 */
const REFUSED =
  'Refused: that path did not resolve to a regular file inside the configured upload directory.';

/**
 * Leading bytes sniffed off the validated descriptor. Video and image
 * signatures need only the first 12 bytes, but caption detection is structural
 * and needs several lines, and 4096 also matches the window the thumbnail JPEG
 * SOF0 scan expects.
 */
const SNIFF_BYTES = 4096;

/**
 * Upper bound on how long close() waits for the stream's 'close' event before
 * releasing the descriptor anyway, so a wedged stream can never hang cleanup.
 */
const STREAM_CLOSE_WAIT_MS = 2000;

/**
 * fs implementation handed to the upload stream: real positional reads, and a
 * close that releases nothing. Measured in both Node 26 and Bun 1.3: destroy()
 * on an fd-backed fs.ReadStream closes the fd even with `autoClose: false`.
 * Without this override close() would double-close the descriptor, and if the
 * fd number were reused in between, the second close would hit an unrelated
 * file. With it, the stream can never release the descriptor -- only the
 * FileHandle can.
 */
const BORROWED_DESCRIPTOR_FS = {
  read,
  close(_fd: number, callback: (err: NodeJS.ErrnoException | null) => void) {
    callback(null);
  },
};

export type MediaKind = 'video' | 'image' | 'caption';

export class MediaGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaGuardError';
  }
}

export interface GuardedMedia {
  /**
   * The whole file, streamed off the same descriptor that was validated.
   * Videos are routinely multi-gigabyte, so the bytes are never buffered.
   */
  stream: Readable;
  /** Size from the post-open fstat -- drives upload progress percentages. */
  sizeBytes: number;
  /**
   * The sniffed leading bytes, so callers needing header data (image
   * dimensions, for example) never have to re-open the path a second time.
   */
  head: Buffer;
  /** Basename of the resolved path -- display use only. */
  fileName: string;
  /** Detected MIME type, e.g. 'video/mp4'. Never derived from the extension. */
  contentType: string;
  /** Detected short format name, e.g. 'mp4'. */
  format: string;
  /**
   * Release the descriptor. The CALLER owns this and must invoke it from a
   * `finally` around the upload, so a failed upload cannot leak a descriptor.
   * The stream never closes the descriptor: close() is its sole owner and
   * closes it exactly once, after the stream has released it. Idempotent.
   */
  close(): Promise<void>;
}

function tag(head: Buffer, start: number, end: number): string {
  if (head.length < end) return '';
  return head.subarray(start, end).toString('latin1');
}

function detectVideo(
  head: Buffer,
): { format: string; contentType: string } | null {
  if (tag(head, 4, 8) === 'ftyp')
    return { format: 'mp4', contentType: 'video/mp4' };

  if (
    head.length >= 4 &&
    head[0] === 0x1a &&
    head[1] === 0x45 &&
    head[2] === 0xdf &&
    head[3] === 0xa3
  )
    return { format: 'webm', contentType: 'video/webm' };

  // The `AVI ` pairing is required: `RIFF` alone also starts WAV files.
  if (tag(head, 0, 4) === 'RIFF' && tag(head, 8, 12) === 'AVI ')
    return { format: 'avi', contentType: 'video/x-msvideo' };

  return null;
}

function detectImage(
  head: Buffer,
): { format: string; contentType: string } | null {
  if (
    head.length >= 4 &&
    head[0] === 0x89 &&
    head[1] === 0x50 &&
    head[2] === 0x4e &&
    head[3] === 0x47
  )
    return { format: 'png', contentType: 'image/png' };

  if (
    head.length >= 3 &&
    head[0] === 0xff &&
    head[1] === 0xd8 &&
    head[2] === 0xff
  )
    return { format: 'jpeg', contentType: 'image/jpeg' };

  // YouTube accepts only PNG and JPEG for custom thumbnails.
  return null;
}

/** Index line of an SRT cue, CRLF tolerated. */
const SRT_INDEX_LINE = /^\d+\s*$/m;
/** Arrow-form SRT timestamp line: HH:MM:SS,mmm --> HH:MM:SS,mmm. */
const SRT_TIMESTAMP_LINE =
  /^\d{2}:\d{2}:\d{2},\d{3}\s*-->\s*\d{2}:\d{2}:\d{2},\d{3}/m;

function detectCaption(
  head: Buffer,
): { format: string; contentType: string } | null {
  if (head.length === 0) return null;

  // Captions have no magic bytes, so detection is structural. Binary content
  // is refused up front: a `.srt` extension proves nothing about the bytes.
  if (head.includes(0x00)) return null;

  let text = head.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  if (text.startsWith('WEBVTT'))
    return { format: 'vtt', contentType: 'text/vtt' };

  if (SRT_INDEX_LINE.test(text) && SRT_TIMESTAMP_LINE.test(text))
    return { format: 'srt', contentType: 'application/x-subrip' };

  return null;
}

/**
 * Identify a file's kind from its leading bytes. Pure, and directly unit
 * testable. Every offset read is length-checked, so a truncated file that
 * matches a magic prefix refuses gracefully instead of throwing a RangeError.
 *
 * File extensions are attacker-chosen and are never consulted.
 */
export function detectMediaKind(
  head: Buffer,
  kind: MediaKind,
): { format: string; contentType: string } | null {
  switch (kind) {
    case 'video':
      return detectVideo(head);
    case 'image':
      return detectImage(head);
    case 'caption':
      return detectCaption(head);
    default:
      return null;
  }
}

function unsupportedContentMessage(kind: MediaKind): string {
  switch (kind) {
    case 'video':
      return (
        'Refused: that file is not a recognized video format. Content is checked ' +
        'by magic bytes, not by file extension. Supported: MP4/MOV, MKV/WebM, AVI.'
      );
    case 'image':
      return (
        'Refused: that file is not a recognized image format. Content is checked ' +
        'by magic bytes, not by file extension. Supported: PNG, JPEG.'
      );
    default:
      return (
        'Refused: that file is not a recognized caption format. Content is checked ' +
        'by structure, not by file extension. Supported: WebVTT, SubRip (SRT).'
      );
  }
}

/**
 * Separator-aware containment. A bare `realCandidate.startsWith(realRoot)` is
 * the classic bug: root `/allowed` would admit `/allowed-evil/x`. Comparing via
 * `relative()` yields `../allowed-evil/x` for that case, which is rejected.
 *
 * Both arguments must already be realpath'd -- resolving only one side is what
 * lets a symlink living inside the root point out of it.
 */
function isContained(realRoot: string, realCandidate: string): boolean {
  const rel = relative(realRoot, realCandidate);
  if (rel === '') return false; // the root itself is not an uploadable file
  if (isAbsolute(rel)) return false; // different volume / no relative path exists
  if (rel === '..' || rel.startsWith(`..${sep}`) || rel.startsWith('../'))
    return false;
  return true;
}

function resolveAllowedRoot(): Promise<string> {
  const configured = process.env[ALLOWED_UPLOAD_DIR_VAR];

  if (!configured || configured.trim() === '') {
    throw new MediaGuardError(
      `Local file uploads are disabled: ${ALLOWED_UPLOAD_DIR_VAR} is not set. ` +
        `Set it to the absolute path of the directory holding your videos, ` +
        `thumbnails, and caption files to enable file-path uploads.`,
    );
  }

  return realpath(configured.trim()).catch(() => {
    throw new MediaGuardError(
      `Local file uploads are disabled: ${ALLOWED_UPLOAD_DIR_VAR} does not ` +
        `point at an existing directory. Fix the server configuration.`,
    );
  });
}

async function closeQuietly(handle: FileHandle): Promise<void> {
  try {
    await handle.close();
  } catch {
    // The stream never closes the handle, so this is not an expected path.
    // Swallowing stays so a refusal/cleanup path can never throw a raw fs
    // error, which would embed a path.
  }
}

/**
 * Open a local media file only if it provably lives inside the operator's
 * declared allowlist root, and only if its bytes are actually the requested
 * kind. Containment -- not caller honesty -- decides which bytes leave the
 * machine. The env var is read at call time so it is never baked in at import.
 */
export async function openGuardedMedia(
  candidatePath: string,
  kind: MediaKind,
): Promise<GuardedMedia> {
  const realRoot = await resolveAllowedRoot();

  let realCandidate: string;
  try {
    realCandidate = await realpath(candidatePath);
  } catch {
    throw new MediaGuardError(REFUSED);
  }

  if (!isContained(realRoot, realCandidate)) {
    throw new MediaGuardError(REFUSED);
  }

  let preOpen: Stats;
  try {
    preOpen = await lstat(realCandidate);
  } catch {
    throw new MediaGuardError(REFUSED);
  }
  if (!preOpen.isFile()) {
    throw new MediaGuardError(REFUSED);
  }

  // TOCTOU mitigation: resolve-then-open-by-path loses to a symlink swapped in
  // between the check and the read. O_NOFOLLOW refuses a final component that
  // became a symlink, the dev/ino re-check below confirms it is the same inode
  // that was validated, and every byte returned comes off this one descriptor --
  // the path is never opened again.
  let handle: FileHandle;
  try {
    handle = await open(
      realCandidate,
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
  } catch {
    throw new MediaGuardError(REFUSED);
  }

  let sizeBytes: number;
  let head: Buffer;
  try {
    const opened = await handle.stat();
    if (
      !opened.isFile() ||
      opened.dev !== preOpen.dev ||
      opened.ino !== preOpen.ino
    ) {
      throw new MediaGuardError(REFUSED);
    }
    sizeBytes = opened.size;

    // POSITIONAL read: it does not advance the descriptor cursor, so the
    // stream below still sees the file from its first byte. Buffering the
    // whole file here would exhaust memory on a multi-gigabyte video.
    const buf = Buffer.alloc(SNIFF_BYTES);
    const { bytesRead } = await handle.read(buf, 0, SNIFF_BYTES, 0);
    head = buf.subarray(0, bytesRead);
  } catch (error) {
    // Raw fs errors embed the path they failed on -- never let one escape.
    await closeQuietly(handle);
    throw error instanceof MediaGuardError
      ? error
      : new MediaGuardError(REFUSED);
  }

  const detected = detectMediaKind(head, kind);
  if (!detected) {
    // A refused upload must not leak a descriptor.
    await closeQuietly(handle);
    throw new MediaGuardError(unsupportedContentMessage(kind));
  }

  // `start: 0` is what proves the uploaded bytes begin at byte zero of the
  // descriptor that was validated. The stream borrows the raw fd of that same
  // validated FileHandle -- the path is never reopened, so the O_NOFOLLOW +
  // dev/ino TOCTOU guarantee is unchanged. FileHandle.createReadStream is
  // avoided on purpose: googleapis/gaxios uploads that consume it hang
  // indefinitely under Bun (verified 2026-10-05 against the YouTube API and
  // reproduced locally by scripts/bun-upload-hang-probe.mjs), while this
  // fd-borrowing stream completes in both runtimes.
  const stream = createReadStream(null as unknown as string, {
    fd: handle.fd,
    start: 0,
    autoClose: false,
    fs: BORROWED_DESCRIPTOR_FS,
  });
  let streamClosed = false;
  stream.once('close', () => {
    streamClosed = true;
  });

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    if (!streamClosed && stream.closed !== true) {
      // Listen BEFORE destroy(): destroy waits for any in-flight read, so the
      // descriptor is never handed back to the OS while a read is pending on
      // it. The wait is bounded so a wedged stream cannot hang cleanup.
      const streamReleased = once(stream, 'close').catch(() => undefined);
      stream.destroy();
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, STREAM_CLOSE_WAIT_MS);
        timer.unref?.();
      });
      await Promise.race([streamReleased, timeout]);
      clearTimeout(timer);
    }
    await closeQuietly(handle);
  };

  return {
    stream,
    sizeBytes,
    head,
    fileName: basename(realCandidate),
    contentType: detected.contentType,
    format: detected.format,
    close,
  };
}
