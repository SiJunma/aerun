// @ts-check
/** @import { PostRow, Post } from '../contracts/forum-post' */

// No `sequence`: the per-post ordinal the backend used to invent is gone, and
// the forum orders by `created` then id. Nothing client-side may depend on a
// number that shifts whenever an earlier post is deleted.
/**
 * @template {PostRow | null | undefined} T
 * @overload
 * @param {T} p
 * @returns {T extends PostRow ? Post : null}
 */
/** @param {PostRow | null | undefined} p @returns {Post | null} */
export function normalizePost(p) {
  if (!p) return null;
  return {
    ...p,
    id: p.id,
    topic_id: p.topic_id,
    guest_nickname: p.guest_nickname || '',
    content: p.content || '',
    created_at: p.created,
    // Publication moment (premoderation): for a post born approved it
    // IS `created`; for one approved out of the queue it is the
    // approval time the moderator picked — the feed sorts and stamps
    // by it. `created_at` stays the authorship moment.
    published_at: p.published_at || p.created,
    updated_at: p.updated,
    edited_at: p.edited_at || p.edited || null,
    editor_id: p.editor_id || null,
    created_at_ms: p.created ? new Date(p.created).getTime() : 0,
    published_at_ms: (p.published_at || p.created) ? new Date(p.published_at || p.created).getTime() : 0,
  };
}
