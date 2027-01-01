// @ts-check
/** @import { StatsResponse } from '../contracts/forum-stats' */

/** @param {StatsResponse | null} res @param {string} topicId */
export const topicStats = (res, topicId) => {
  if (!res) return null;
  // Deleted / missing topic answers 200 {deleted: true} instead of a cascade
  // of 404s. Fold into null so the page renders the "Topic Not Found" card
  // via the existing !stats branch in TopicPage. A restricted topic also
  // answers 200 {deleted: true, restricted: true} — that is folded into a
  // stats object carrying the restricted flag so the client can show
  // "Access denied" instead of "Topic not found".
  if (res.deleted && !res.restricted) return null;
  const createdDate = res.created || res.created_at || null;
  const lastPostDate = res.last_post_at || res.last_post_created || createdDate;
  return {
    ...res,
    id: res.topic_id || topicId,
    category_id: res.category_id,
    title: res.title,
    posts_count: res.posts_count ?? 0,
    is_pinned: !!(res.pinned || res.is_pinned),
    is_locked: !!(res.locked || res.is_locked),
    first_post_pinned: !!res.first_post_pinned,
    created: createdDate,
    created_at: createdDate,
    last_post_id: res.last_post_id || null,
    last_post_at: lastPostDate,
    created_at_ms: createdDate ? new Date(createdDate).getTime() : 0,
    last_post_at_ms: lastPostDate ? new Date(lastPostDate).getTime() : 0,
  };
};
