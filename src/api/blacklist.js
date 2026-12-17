// Blacklist & content filters client (CONCEPT_Blacklist.md). Every
// read and mutation goes through the command layer (`sendApi`), never
// the PocketBase SDK: user_blocks is server-only (nil browser rules).
// While the enable_blacklist forum toggle is off the endpoints refuse
// with 403 and the UI surfaces stay hidden.

import { sendApi, generateIdempotencyKey } from './pocketbase';

const withKey = (body) => ({
  body,
  headers: { 'Idempotency-Key': generateIdempotencyKey() },
});

export const fetchMyBlacklist = () => sendApi('/api/aerun/me/blacklist');

export const addToBlacklist = ({ targetType, targetId, reason = '' }) =>
  sendApi('/api/aerun/me/blacklist', {
    method: 'POST',
    ...withKey({ target_type: targetType, target_id: targetId, reason }),
  });

export const removeFromBlacklist = ({ targetType, targetId }) =>
  sendApi(`/api/aerun/me/blacklist/${targetType}/${targetId}`, {
    method: 'DELETE',
    headers: { 'Idempotency-Key': generateIdempotencyKey() },
  });

export const updateBlacklistPrefs = (prefs) =>
  sendApi('/api/aerun/me/blacklist/prefs', {
    method: 'PUT',
    ...withKey(prefs),
  });
