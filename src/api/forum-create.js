// @ts-check
/** @import { CreateReply, CreatedTopic } from '../contracts/forum-create' */
import { broadcastForumMutation } from './cross-tab.js';
import { normalizeTopic } from './forum-topic.js';
import { normalizePost } from './forum-post.js';

/** @param {Partial<CreateReply> | null} res
 * @param {{ category_id: string }} topicData
 * @returns {CreatedTopic}
 */
export const createdTopic = (res, topicData) => {
  const id = res?.topic?.id || res?.topic_id || '';
  if (!id) {
    // The write already happened; only the response was unusable. Saying so
    // matters: a plain "failed" would send the member off to retry and create
    // the topic twice.
    /** @type {Error & { code?: string }} */
    const err = new Error('The topic was created but the server did not return its id.');
    err.code = 'missing_topic_id';
    throw err;
  }

  broadcastForumMutation({ kind: 'topic-created', topicId: id, categoryId: topicData.category_id });

  return {
    id,
    topic: normalizeTopic(res?.topic),
    post: normalizePost(res?.first_post || res?.post)
  };
};
