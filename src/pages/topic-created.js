// @ts-check
/** @import { CreatedTopic } from '../contracts/forum-create' */

/** @param {CreatedTopic} newTopic */
export function createdTopicId(newTopic) {
  const newTopicId = newTopic.id;
  if (!newTopicId) {
    throw new Error('The topic was created but the server did not return its id.');
  }
  return newTopicId;
}

/** @param {CreatedTopic} newTopic */
export function pendingOpener(newTopic) {
  return newTopic?.post?.moderation_state === 'pending';
}
