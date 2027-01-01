// @ts-check
/** @import * as A from '../contracts/avatars' */
import { fileForm } from './file-form.js';
import { pb, pbUrl, sendApi } from './pocketbase.js';

/**
 * Avatar URLs come in three shapes, and every render site has to handle all
 * three at once:
 *
 *  1. A PocketBase file path — "/api/files/<collectionId>/<recordId>/<file>",
 *     stored host-agnostically by the avatar importer so the same rows survive
 *     a domain change. This is what the migrated accounts carry today, and what
 *     a new upload writes back.
 *  2. An absolute remote URL — still used by the DiceBear placeholder avatars
 *     and by the one account whose avatar is hosted elsewhere.
 *  3. An inline data URL — a legacy shape. New uploads no longer produce one
 *     (see uploadMyAvatar), but rows written by the old browser uploader may
 *     still carry it until they are re-saved.
 *
 * resolveAvatarUrl returns something an <img src> can actually load: only the
 * relative PocketBase path needs the backend origin prefixed. Passing it
 * through for the other two shapes is what keeps the migration invisible — no
 * render site has to know which kind of avatar it is showing.
 */
/** @param {unknown} value */
export function resolveAvatarUrl(value) {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) return `${pbUrl.replace(/\/+$/, '')}${trimmed}`;
  return trimmed;
}

/**
 * uploadMyAvatar stores the caller's avatar as a real file and returns the new
 * host-agnostic avatar_url.
 *
 * The bytes go to the server, never into avatar_url: that column is a
 * TextField capped at 512 characters, and an inline data URL is orders of
 * magnitude larger, so a client-side upload could only ever fail validation.
 * The server sniffs the format from the bytes, stores the file on the record
 * and rewrites avatar_url to the /api/files path every render site already
 * knows how to resolve.
 *
 * A Blob is accepted directly (the uploader resizes to a Blob); a File is a
 * Blob, so both work.
 */
/** @param {Blob} blob */
export async function uploadMyAvatar(blob, filename = 'avatar.png') {
  const form = fileForm(['file', blob, filename]);

  /** @type {A.Avatar} */
  const res = await sendApi('/api/aerun/me/avatar', {
    method: 'PUT',
    body: form
    // No Content-Type: the browser must set it with the multipart boundary.
  });

  return res?.avatar_url || '';
}

/**
 * deleteMyAvatar clears the caller's own avatar: the stored file and the
 * avatar_url reference, in one request. DELETE /api/aerun/me/avatar answers
 * 200 with `{ avatar_url: "" }` (idempotent — deleting with no avatar stored
 * still answers 200), so the caller treats the returned value as the new
 * avatar_url, exactly as it does for the upload.
 */
export async function deleteMyAvatar() {
  /** @type {A.Avatar} */
  const res = await sendApi('/api/aerun/me/avatar', /** @satisfies {A.Delete} */ ({ method: 'DELETE' }));
  return res?.avatar_url ?? '';
}

/**
 * deleteUserAvatar clears ANOTHER member's avatar, for a viewer holding
 * `edit_others_avatars`. Same contract as deleteMyAvatar, against the
 * per-user route (DELETE /api/aerun/users/:id/avatar, run.go).
 */
/** @param {string} userId */
export async function deleteUserAvatar(userId) {
  /** @type {A.StaffAvatar} */
  const res = await sendApi(`/api/aerun/users/${encodeURIComponent(userId)}/avatar`, /** @satisfies {A.Delete} */ ({ method: 'DELETE' }));
  return res?.avatar_url ?? '';
}

/**
 * uploadUserAvatar stores ANOTHER member's avatar, for a viewer holding
 * `edit_others_avatars`. Same contract as uploadMyAvatar, against the
 * per-user route (PUT /api/aerun/users/:id/avatar, run.go). Wired to the
 * uploader on foreign profiles (see ProfilePage).
 */
/** @param {string} userId @param {Blob} blob */
export async function uploadUserAvatar(userId, blob, filename = 'avatar.png') {
  const form = fileForm(['file', blob, filename]);

  /** @type {A.StaffAvatar} */
  const res = await sendApi(`/api/aerun/users/${encodeURIComponent(userId)}/avatar`, {
    method: 'PUT',
    body: form
    // No Content-Type: the browser must set it with the multipart boundary.
  });

  return res?.avatar_url || '';
}

/**
 * uploadMyHero stores the caller's profile hero (cover banner) and returns the
 * new host-agnostic hero_url. Same multipart contract as uploadMyAvatar, with
 * the same 2 MB ceiling.
 */
/** @param {Blob} blob */
export async function uploadMyHero(blob, filename = 'hero.png') {
  const form = fileForm(['file', blob, filename]);

  /** @type {A.Hero} */
  const res = await sendApi('/api/aerun/me/hero', {
    method: 'PUT',
    body: form
    // No Content-Type: the browser must set it with the multipart boundary.
  });

  return res?.hero_url || '';
}

/**
 * deleteMyHero clears the caller's own hero (stored file + hero_url), like
 * deleteMyAvatar: DELETE answers 200 with `{ hero_url: "" }`, idempotently.
 */
export async function deleteMyHero() {
  /** @type {A.Hero} */
  const res = await sendApi('/api/aerun/me/hero', /** @satisfies {A.Delete} */ ({ method: 'DELETE' }));
  return res?.hero_url ?? '';
}

/**
 * deleteUserHero clears ANOTHER member's hero, for a viewer holding
 * `edit_others_avatars`. Same contract as deleteMyHero, against the per-user
 * route.
 */
/** @param {string} userId */
export async function deleteUserHero(userId) {
  /** @type {A.StaffHero} */
  const res = await sendApi(`/api/aerun/users/${encodeURIComponent(userId)}/hero`, /** @satisfies {A.Delete} */ ({ method: 'DELETE' }));
  return res?.hero_url ?? '';
}

/**
 * uploadUserHero stores ANOTHER member's hero, for a viewer holding
 * `edit_others_avatars`. Same contract as uploadMyHero, against the per-user
 * route.
 */
/** @param {string} userId @param {Blob} blob */
export async function uploadUserHero(userId, blob, filename = 'hero.png') {
  const form = fileForm(['file', blob, filename]);

  /** @type {A.StaffHero} */
  const res = await sendApi(`/api/aerun/users/${encodeURIComponent(userId)}/hero`, {
    method: 'PUT',
    body: form
    // No Content-Type: the browser must set it with the multipart boundary.
  });

  return res?.hero_url || '';
}

/**
 * recordAvatarUrl is the PocketBase-native way to address a file that the
 * record itself owns: it returns the same /api/files path the importer wrote
 * into avatar_url, built from the live record so a re-uploaded avatar is picked
 * up without a stale copy being cached anywhere. Used for the caller's own
 * profile, where the full record is at hand.
 */
/** @param {A.ProfilePicture | null | undefined} record @param {'avatar' | 'hero'} [field] */
export function recordAvatarUrl(record, field = 'avatar') {
  if (!record) return '';
  const filename = record[field];
  if (!filename) return resolveAvatarUrl(record.avatar_url);
  return pb.files.getURL(record, filename);
}

/**
 * recordHeroUrl is recordAvatarUrl for the profile hero: an uploaded banner
 * is addressed through the record's own `hero` file, a by-URL banner through
 * the `hero_url` column (external URL, or a host-agnostic /api/files path
 * written by the upload). One helper, so the header never re-derives which
 * shape it is holding.
 */
/** @param {A.ProfilePicture | null | undefined} record */
export function recordHeroUrl(record) {
  if (!record) return '';
  const filename = record.hero;
  if (!filename) return resolveAvatarUrl(record.hero_url);
  const byFile = pb.files.getURL(record, filename);
  // The public profile DTO carries the file NAME but no collectionId, and
  // getURL() returns "" without one — so a hero uploaded by anyone renders
  // through the stored hero_url path instead (the server rewrites it to the
  // same /api/files path on upload). Only a record that DOES know its
  // collection (the auth-store snapshot) gets the file-first URL.
  return byFile || resolveAvatarUrl(record.hero_url);
}