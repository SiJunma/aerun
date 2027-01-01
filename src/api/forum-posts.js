// @ts-check
/** @import { PostRows, PostList, PostPage, ModerationList, ProfileList, ScheduledList } from '../contracts/forum-posts' */
import { normalizePost } from './forum-post.js';

/** @param {PostRows} res */
export const postItems = (res) => (res?.items || []).map(normalizePost);

/** @param {PostList} res @param {number | string} page @param {number} pageSize @returns {PostPage} */
export const postPage = (res, page, pageSize) => {
  if (res?.deleted) {
    return {
      posts: [],
      total: 0,
      page: 1,
      limit: pageSize,
      deleted: true,
      readCutoff: null,
      targetPostId: null,
      targetFound: null,
      movedToTopicId: null,
      pinnedPost: null,
      queuedPosts: [],
    };
  }
  const items = (res?.items || []).map(normalizePost);
  return {
    posts: items,
    total: res?.posts_count ?? items.length,
    page: res?.page || page || 1,
    limit: res?.per_page || pageSize,
    // Present only in the goLast modes: the read cutoff the SERVER resolved the
    // page against (its own topic_read_states row, not our localStorage map).
    readCutoff: res?.read_cutoff || null,
    targetPostId: res?.target_post_id || null,
    targetFound: res?.target_found ?? null,
    movedToTopicId: res?.moved_to_topic_id || null,
    pinnedPost: res?.pinned_post ? normalizePost(res.pinned_post) : null,
    // The reader's waiting (unapproved) posts, on the last published page
    // only: rendered after the feed, before the draft, WITHOUT a post
    // number. Absent on the wire = nothing waiting for this reader.
    queuedPosts: (res?.queued_posts || []).map(normalizePost)
  };
};

/** @param {ProfileList} res @param {number} page */
export const profilePosts = (res, page) => {
  const items = (res?.items || []).map(normalizePost);
  return {
    posts: items,
    total: res?.total ?? items.length,
    page: res?.page || page,
    totalPages: res?.total_pages ?? 0
  };
};

/** @param {ModerationList} res @param {number} page */
export const moderationQueue = (res, page) => {
  return {
    enabled: res?.enabled === true,
    groups: (res?.groups || []).map((g) => ({
      category_id: g.category_id,
      category_name: g.category_name || '',
      items: (g.items || []).map(normalizePost)
    })),
    pendingTopics: res?.pending_topics || [],
    count: res?.count ?? 0,
    total: res?.total ?? 0,
    page: res?.page ?? page,
    perPage: res?.per_page ?? 0,
    totalPages: res?.total_pages ?? 0
  };
};

/** @param {ScheduledList} res */
export const scheduledPosts = (res) => {
  return {
    items: (res?.items || []).map(normalizePost),
    canSchedule: !!res?.can_schedule,
  };
};
