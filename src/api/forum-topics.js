// @ts-check
/** @import { TopicList, CategoryPage, Feed } from '../contracts/forum-topics' */
import { normalizeTopic } from './forum-topic.js';

/** @param {TopicList} res */
export const topicItems = (res) => (res?.items || []).map(normalizeTopic);

/** @param {TopicList} res */
export const latestInCategory = (res) => normalizeTopic(res?.items?.[0] || null);

/** @param {TopicList} res @param {number} page @param {number} pageSize @returns {CategoryPage} */
export const categoryTopics = (res, page, pageSize) => {
  const items = (res?.items || []).map(normalizeTopic);
  return {
    pinned: items.filter(t => t.is_pinned),
    topics: items.filter(t => !t.is_pinned),
    total: res?.total ?? items.length,
    page: res?.page || page,
    limit: res?.per_page || pageSize,
    restricted: res?.restricted || false,
    message: res?.message || ''
  };
};

/** @param {TopicList} res @param {number} pageSize @returns {Feed} */
export const topicFeed = (res, pageSize) => {
  return {
    topics: (res?.items || []).map(normalizeTopic),
    // The server's count over the WHOLE list, not this page — it is what the
    // pager divides by. Falling back to this page's length would make the pager
    // claim one page whenever the first page happened to be full, which is how a
    // truncated list ends up looking complete.
    total: res?.total ?? 0,
    perPage: res?.per_page || pageSize,
  };
};
