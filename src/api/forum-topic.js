// @ts-check
/** @import { TopicRow, Topic } from '../contracts/forum-topic' */
import { toMillis } from '../utils/dates.js';

// normalizeTopic maps a server topic row onto the field names the renderers
// read. EXPORTED because three different topic lists exist (the category page,
// /active-topics and the new-replies feed) and each one used to hand its rows to
// a renderer raw — `res.items.map(...)` in two places and no mapping at all in
// the third. Any list that skips this renders `—` for its timestamp and loses
// its pin icon, so the mapping lives here once and every list must go through it.
/**
 * @template {TopicRow | null | undefined} T
 * @overload
 * @param {T} t
 * @returns {T extends TopicRow ? Topic : null}
 */
/** @param {TopicRow | null | undefined} t @returns {Topic | null} */
export function normalizeTopic(t) {
  if (!t) return null;
  const createdDate = t.created || t.created_at;
  const lastPostDate = t.last_post_created || t.last_post_at || createdDate;
  return {
    ...t,
    id: t.id,
    category_id: t.category_id,
    title: t.title,
    posts_count: t.posts_count || 1,
    is_pinned: !!(t.pinned || t.is_pinned),
    is_locked: !!(t.locked || t.is_locked),
    show_edited_note: t.show_edited_note !== false,
    created_at: createdDate,
    last_post_at: lastPostDate,
    created_at_ms: createdDate ? toMillis(createdDate) : 0,
    last_post_at_ms: lastPostDate ? toMillis(lastPostDate) : 0,
  };
}

/** @param {import('../contracts/forum-topic').TopicResponse | null} res */
export const topicDetail = (res) => {
  if (res?.deleted) return null;
  return normalizeTopic(res?.topic);
};
