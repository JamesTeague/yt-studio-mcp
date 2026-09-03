import { google } from 'googleapis';
import { getAuthenticatedClient } from '../auth/index.js';
import type { UpdateVideoOptions, UpdateVideoResult } from './types.js';

/**
 * Update an existing YouTube video's metadata via read-modify-write.
 *
 * YouTube's videos.update API DELETES any property in a submitted part that has
 * an existing value and is omitted from the request body. That applies to every
 * part we send -- `snippet` and `status` alike. To support partial updates we:
 *   1. Fetch the current snippet AND status via videos.list
 *   2. Merge user-provided fields over current values
 *   3. Send both parts back whole via videos.update
 *
 * Fields the caller omits are preserved from the existing video. Both parts are
 * always written, which is what makes a snippet-only update safe for status and
 * a status-only update safe for snippet.
 *
 * MUTABLE-PROPERTY LISTS (official YouTube Data API v3 videos.update docs,
 * checked 2026-09-02). Only these may appear in the request body -- echoing a
 * read-only property back is REJECTED, and omitting a mutable one DELETES it.
 *   snippet: title, description, tags[], categoryId, defaultLanguage
 *   status:  embeddable, license, privacyStatus, publicStatsViewable,
 *            publishAt, selfDeclaredMadeForKids, containsSyntheticMedia
 * `snippet.defaultAudioLanguage` and `status.madeForKids` are NOT on those
 * lists; they are read-only and deliberately never echoed below.
 *
 * TRAP -- the kids declaration: `madeForKids` is READ-ONLY and
 * `selfDeclaredMadeForKids` is its writable counterpart. videos.list returns the
 * former; videos.update accepts only the latter. Echoing `madeForKids` back, or
 * dropping the field entirely, silently wipes a compliance declaration YouTube
 * requires on every video. The merge below reads both and writes only
 * `selfDeclaredMadeForKids`. Do not "simplify" that away.
 *
 * TRAP -- publishAt and privacyStatus are coupled: the API rejects any request
 * body that carries `status.publishAt` without `status.privacyStatus:
 * 'private'`. A stored schedule therefore CANNOT be echoed onto a request that
 * makes the video public or unlisted. See the effective-privacy merge below.
 */
export async function updateVideo(
  opts: UpdateVideoOptions,
): Promise<UpdateVideoResult> {
  const warnings: string[] = [];

  // Step 0a: A call with no updatable field would still rewrite BOTH parts --
  // 50 quota units to re-send data the caller never asked to touch, running the
  // full destructive-by-omission merge for nothing. Return before any API call.
  const hasUpdate = [
    opts.title,
    opts.description,
    opts.tags,
    opts.categoryId,
    opts.privacyStatus,
    opts.publishAt,
  ].some((v) => v !== undefined);
  if (!hasUpdate) {
    return {
      videoId: opts.videoId,
      url: `https://youtu.be/${opts.videoId}`,
      updatedFields: [],
      warnings: [
        'No fields to update -- nothing was sent to YouTube. Provide at least one of ' +
          'title, description, tags, categoryId, privacyStatus, publishAt.',
      ],
    };
  }

  // Step 0b: Validate before any network call -- fail fast, never a partial write.
  let publishAtDate: Date | undefined;
  if (opts.publishAt !== undefined) {
    if (opts.privacyStatus !== 'private') {
      throw new Error(
        "publishAt requires privacyStatus 'private' in the same request -- the " +
          "videos.update request body must set status.privacyStatus to 'private' " +
          'whenever status.publishAt is set.',
      );
    }

    publishAtDate = new Date(opts.publishAt);
    if (Number.isNaN(publishAtDate.getTime())) {
      throw new Error(
        `Invalid publishAt value: ${opts.publishAt}. Expected an RFC 3339 datetime ` +
          'with a timezone offset, e.g. 2026-09-10T17:00:00-05:00.',
      );
    }
  }

  const auth = await getAuthenticatedClient();
  const youtube = google.youtube({ version: 'v3', auth });

  // Step 1: Fetch current metadata for both parts we intend to write
  const listRes = await youtube.videos.list({
    part: ['snippet', 'status'],
    id: [opts.videoId],
  });

  const items = listRes.data.items ?? [];
  if (items.length === 0) {
    throw new Error(`Video not found: ${opts.videoId}`);
  }

  const current = items[0].snippet;
  if (!current) {
    throw new Error(
      `videos.list returned no snippet for ${opts.videoId}; cannot perform a ` +
        'read-modify-write update without the current values to merge over.',
    );
  }
  const currentStatus = items[0].status ?? {};

  // Post-fetch validation: publishAt requires a video that has NEVER been published.
  // What this check actually reads is CURRENT PRIVACY, not publication history --
  // the API exposes no first-publish flag, and snippet.publishedAt is set at upload
  // time even for a video that never went live. KNOWN FALSE NEGATIVE: a video that
  // WAS published and has since been flipped back to 'private' passes this guard and
  // gets rejected by YouTube instead of here. We cannot detect that case locally.
  if (opts.publishAt !== undefined && currentStatus.privacyStatus !== 'private') {
    throw new Error(
      `publishAt requires a video that has never been published, and ${opts.videoId} is ` +
        `currently '${currentStatus.privacyStatus}' rather than 'private'. Set its privacy ` +
        'to private first, or omit publishAt and set the visibility directly.',
    );
  }

  // Step 2: Merge -- user-provided fields override, others preserved
  const merged = {
    title: opts.title ?? current.title,
    description: opts.description ?? current.description,
    tags: opts.tags ?? current.tags,
    categoryId: opts.categoryId ?? current.categoryId,
    // Mutable on videos.update and therefore destroyed by omission like every
    // other snippet property. The caller cannot set it, but we must echo it.
    // `defaultAudioLanguage` is NOT on the mutable list -- it stays out.
    defaultLanguage: current.defaultLanguage,
  };

  // The effective privacy is what the request body will actually carry: the
  // caller's value if given, otherwise the stored one. Both publishAt rules key
  // off THIS, not off what the caller happened to type.
  const effectivePrivacyStatus = opts.privacyStatus ?? currentStatus.privacyStatus;

  // A pending schedule cannot coexist with a non-private privacyStatus in the
  // API's data model, so "keep the schedule" is not one of the outcomes on
  // offer -- the alternative to dropping it is a 400 that updates nothing.
  // Dropping it is also what the caller asked for: "make this public now" means
  // "cancel the pending schedule", which is exactly what YouTube itself does
  // when a scheduled video goes live. The warning below keeps it non-silent.
  const effectivePublishAt =
    effectivePrivacyStatus === 'private'
      ? (publishAtDate?.toISOString() ?? currentStatus.publishAt ?? undefined)
      : undefined;

  if (
    opts.publishAt === undefined &&
    currentStatus.publishAt != null &&
    effectivePublishAt === undefined
  ) {
    warnings.push(
      `Cleared the pending scheduled publish (${currentStatus.publishAt}) because ` +
        `privacyStatus is '${effectivePrivacyStatus}'. A video that is not private ` +
        'cannot hold a scheduled publish time.',
    );
  }

  // Read-only `madeForKids` is what videos.list returns to non-owners; the
  // writable `selfDeclaredMadeForKids` is only returned to the video owner. Fall
  // back to the read-only value so a status-part write never wipes a required
  // compliance declaration. `madeForKids` itself is deliberately NOT written
  // below -- it is read-only and echoing it back is rejected.
  //
  // Terminal case: when NEITHER is returned (or `madeForKids` comes back as
  // null, which survives JSON.stringify and would be sent as an explicit null),
  // there is no honest value to write. Omit the key and say so, rather than
  // transmitting null and having YouTube interpret it.
  const kidsDeclaration =
    typeof currentStatus.selfDeclaredMadeForKids === 'boolean'
      ? currentStatus.selfDeclaredMadeForKids
      : typeof currentStatus.madeForKids === 'boolean'
        ? currentStatus.madeForKids
        : undefined;

  if (kidsDeclaration === undefined) {
    warnings.push(
      `videos.list returned no kids declaration for ${opts.videoId} (neither ` +
        'selfDeclaredMadeForKids nor madeForKids). The field was omitted from the ' +
        'update rather than written as null; if this video carried a declaration, ' +
        're-set "Made for kids" in YouTube Studio.',
    );
  }

  // Every field below is on the videos.update status mutable-property list
  // (verified 2026-09-02 against the official docs -- see the list in the module
  // docblock), so echoing them back is correct and required.
  const mergedStatus = {
    privacyStatus: effectivePrivacyStatus,
    ...(effectivePublishAt !== undefined
      ? { publishAt: effectivePublishAt }
      : {}),
    ...(kidsDeclaration !== undefined
      ? { selfDeclaredMadeForKids: kidsDeclaration }
      : {}),
    containsSyntheticMedia: currentStatus.containsSyntheticMedia,
    license: currentStatus.license,
    embeddable: currentStatus.embeddable,
    publicStatsViewable: currentStatus.publicStatsViewable,
  };

  // Step 3: Write back both parts complete
  await youtube.videos.update({
    part: ['snippet', 'status'],
    requestBody: {
      id: opts.videoId,
      snippet: merged,
      status: mergedStatus,
    },
  });

  // Step 4: Track which fields the caller explicitly provided
  const updatedFields: string[] = [];
  if (opts.title !== undefined) updatedFields.push('title');
  if (opts.description !== undefined) updatedFields.push('description');
  if (opts.tags !== undefined) updatedFields.push('tags');
  if (opts.categoryId !== undefined) updatedFields.push('categoryId');
  if (opts.privacyStatus !== undefined) updatedFields.push('privacyStatus');
  if (opts.publishAt !== undefined) updatedFields.push('publishAt');

  if (publishAtDate !== undefined && publishAtDate.getTime() < Date.now()) {
    warnings.push(
      `publishAt ${opts.publishAt} is in the past -- YouTube will publish this video immediately.`,
    );
  }

  return {
    videoId: opts.videoId,
    url: `https://youtu.be/${opts.videoId}`,
    updatedFields,
    warnings,
  };
}
