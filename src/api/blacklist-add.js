// @ts-check
import { sendApi, generateIdempotencyKey } from './pocketbase';

/** @import { BlockArgs, BlockBody, BlockResult } from '../contracts/blacklist-add' */

/** @template T @param {T} body */
export const withKey = (body) => ({
  body,
  headers: { 'Idempotency-Key': generateIdempotencyKey() },
});

/** @param {BlockArgs} args @returns {Promise<BlockResult>} */
export const addToBlacklist = ({ targetType, targetId, reason = '' }) =>
  sendApi('/api/aerun/me/blacklist', {
    method: 'POST',
    ...withKey(/** @satisfies {BlockBody} */ ({ target_type: targetType, target_id: targetId, reason })),
  });
