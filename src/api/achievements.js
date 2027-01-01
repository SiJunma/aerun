// Achievements module client. A separate gamification system with its
// own master toggle (enableAchievements): it works while the economy,
// rewards and inventory are off, and its badge is the native reward —
// optional item/award/currency payloads ride along only when their
// own system
// is on. Every read and mutation goes through the command layer
// (`sendApi`), never the PocketBase SDK; mutations carry an
// Idempotency-Key exactly like src/api/economy.js, so a double-click
// replays the stored response instead of unlocking or granting twice.

import { sendApi, generateIdempotencyKey } from './pocketbase';

const withKey = (body) => ({
  body,
  headers: { 'Idempotency-Key': generateIdempotencyKey() },
});

// --- Own profile -----------------------------------------------------------

/** { categories: [{id, slug, title, sort_order}],
 *    items: [{ def, unlocked: [{level, unlocked_at, source}],
 *              current_level, progress_current, progress_target|null,
 *              maxed }] }
 *  Secret definitions the account has not unlocked never reach the
 *  client (the server filters them, progress included). */
export const fetchMyAchievements = () => sendApi('/api/aerun/me/achievements');

/** Evaluate every enabled definition now and unlock everything earned
 *  but not yet held (several levels of one achievement at once).
 *  Idempotent: a repeat call unlocks nothing new. Answers
 *  { unlocked: [{def_id, level, title, icon}] } for one summary toast. */
export const checkMyAchievements = () =>
  sendApi('/api/aerun/me/achievements/check', {
    method: 'POST',
    ...withKey({}),
  });

// --- Public profile --------------------------------------------------------

/** Earned badges only, no progress: { items: [{def, level, unlocked_at}] }.
 *  Secret achievements appear here only once earned. */
export const fetchUserAchievements = (userId) =>
  sendApi(`/api/aerun/users/${userId}/achievements`);

// --- Admin -----------------------------------------------------------------

/** { defs: [...], categories: [...] } — the whole configuration surface,
 *  readable while the system is off so it can be set up before enabling. */
export const fetchAdminAchievementDefs = () =>
  sendApi('/api/aerun/admin/achievements/defs');

export const createAchievementDef = (form) =>
  sendApi('/api/aerun/admin/achievements/defs', { method: 'POST', ...withKey(form) });

export const updateAchievementDef = ({ id, ...form }) =>
  sendApi(`/api/aerun/admin/achievements/defs/${id}`, { method: 'PATCH', ...withKey(form) });

export const createAchievementCategory = (form) =>
  sendApi('/api/aerun/admin/achievements/categories', { method: 'POST', ...withKey(form) });

/** Manual unlock / revoke (economy_grant). Level 0 is the single-mode
 *  badge; leveled achievements take the level number. */
export const adminGrantAchievement = ({ userId, defId, level = 0 }) =>
  sendApi('/api/aerun/admin/achievements/grant', {
    method: 'POST',
    ...withKey({ user_id: userId, def_id: defId, level: Number(level) || 0 }),
  });

export const adminRevokeAchievement = ({ userId, defId, level = 0 }) =>
  sendApi('/api/aerun/admin/achievements/revoke', {
    method: 'POST',
    ...withKey({ user_id: userId, def_id: defId, level: Number(level) || 0 }),
  });

/** Sparse enabled toggle: {enabled} only, so a card toggle can never
 *  overwrite another admin's concurrent edit (awards pattern). */
export const toggleAchievementDef = ({ id, enabled }) =>
  sendApi(`/api/aerun/admin/achievements/defs/${id}`, {
    method: 'PATCH',
    ...withKey({ enabled: Boolean(enabled) }),
  });

/** Delete cascades unlock rows (owner, 2026-12-31: like awards). */
export const deleteAchievementDef = (id) =>
  sendApi(`/api/aerun/admin/achievements/defs/${id}`, {
    method: 'DELETE',
    ...withKey({}),
  });

/** Admin holders: per-unlock rows with source, level stats, count.
 *  Either gamification key may read; revoke stays grant-only. */
export const fetchAchievementHolders = (id) =>
  sendApi(`/api/aerun/admin/achievements/defs/${id}/holders`);

/** Public holders for the profile modal. A secret achievement
 *  answers secret:true with no items/count to non-holders. */
export const fetchPublicAchievementHolders = (id) =>
  sendApi(`/api/aerun/achievements/${id}/holders`);

export const updateAchievementCategory = ({ id, ...form }) =>
  sendApi(`/api/aerun/admin/achievements/categories/${id}`, {
    method: 'PATCH',
    ...withKey(form),
  });

/** Deleting a category unassigns its definitions, never deletes them. */
export const deleteAchievementCategory = (id) =>
  sendApi(`/api/aerun/admin/achievements/categories/${id}`, {
    method: 'DELETE',
    ...withKey({}),
  });

/** Convert an award into an achievement (owner, 2026-12-31): holders
 *  transfer as unlocks, the award is deleted — no duplicate badge.
 *  Needs both gamification keys server-side. */
export const convertAwardToAchievement = (body) =>
  sendApi('/api/aerun/admin/achievements/convert-from-award', {
    method: 'POST',
    ...withKey(body),
  });

/** Convert an achievement into an award: holders transfer as grants,
 *  the achievement is deleted. */
export const convertAchievementToAward = (defId) =>
  sendApi('/api/aerun/admin/achievements/convert-to-award', {
    method: 'POST',
    ...withKey({ def_id: defId }),
  });
