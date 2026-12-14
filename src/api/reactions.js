import { sendApi } from './pocketbase.js';
import { canReceiveSignals, subscribeToRealtimeSignals } from './realtime-signals.js';
import { resolveSmileUrl } from './smiles.js';

export const resolveReactionUrl = resolveSmileUrl;

export async function fetchReactionCatalog() {
  const res = await sendApi('/api/aerun/reactions/catalog');
  return {
    groups: Array.isArray(res?.groups) ? res.groups : [],
    items: Array.isArray(res?.items) ? res.items : [],
    recentKeys: Array.isArray(res?.recent_keys) ? res.recent_keys : [],
  };
}

export async function togglePostReaction(postId, reactionKey) {
  return await sendApi(`/api/aerun/posts/${postId}/reactions`, {
    method: 'POST',
    body: { reaction_key: reactionKey },
  });
}

export async function fetchPostReactions(postId, reactionKey = '') {
  const basePath = `/api/aerun/posts/${postId}/reactions`;
  const res = await sendApi(
    reactionKey ? `${basePath}?key=${encodeURIComponent(reactionKey)}` : basePath
  );
  return {
    reactions: Array.isArray(res?.reactions) ? res.reactions : [],
    total: Number(res?.total || 0),
  };
}

export function subscribeToTopicReactions(topicId, onUpdate) {
  if (!topicId || !canReceiveSignals()) {
    return () => {};
  }
  let timer = null;
  const unsub = subscribeToRealtimeSignals((signalTopic, entityId) => {
    if (signalTopic !== 'topic.reaction') return;
    if (entityId && entityId !== topicId) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onUpdate?.();
    }, 250);
  });
  return () => {
    if (timer) clearTimeout(timer);
    unsub();
  };
}

/* ── Admin API ─────────────────────────────────────────────────────────────── */

export async function fetchAdminReactions() {
  const res = await sendApi('/api/aerun/admin/reactions');
  return {
    groups: Array.isArray(res?.groups) ? res.groups : [],
    items: Array.isArray(res?.items) ? res.items : [],
  };
}

export async function createReactionGroup(payload) {
  const res = await sendApi('/api/aerun/admin/reaction-groups', {
    method: 'POST',
    body: payload,
  });
  return res?.group;
}

export async function updateReactionGroup(id, payload) {
  const res = await sendApi(`/api/aerun/admin/reaction-groups/${id}`, {
    method: 'PATCH',
    body: payload,
  });
  return res?.group;
}

export async function deleteReactionGroup(id) {
  return await sendApi(`/api/aerun/admin/reaction-groups/${id}`, {
    method: 'DELETE',
  });
}

export async function reorderReactionGroups(groupIds) {
  return await sendApi('/api/aerun/admin/reaction-groups/reorder', {
    method: 'POST',
    body: { group_ids: groupIds },
  });
}

export async function createReactionItem(payload) {
  const res = await sendApi('/api/aerun/admin/reaction-items', {
    method: 'POST',
    body: payload,
  });
  return res?.item;
}

export async function uploadReactionImage(formData) {
  const res = await sendApi('/api/aerun/admin/reaction-items', {
    method: 'POST',
    body: formData,
  });
  return res?.item;
}

export async function importReactionPack(formData) {
  return await sendApi('/api/aerun/admin/reaction-items/import', {
    method: 'POST',
    body: formData,
  });
}

export async function updateReactionItem(id, payload) {
  const res = await sendApi(`/api/aerun/admin/reaction-items/${id}`, {
    method: 'PATCH',
    body: payload,
  });
  return res?.item;
}

export async function deleteReactionItem(id) {
  return await sendApi(`/api/aerun/admin/reaction-items/${id}`, {
    method: 'DELETE',
  });
}

export async function reorderReactionItems(groupId, itemIds) {
  return await sendApi('/api/aerun/admin/reaction-items/reorder', {
    method: 'POST',
    body: { group_id: groupId, item_ids: itemIds },
  });
}
