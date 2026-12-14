import { pbUrl, sendApi } from './pocketbase.js';

export const DEFAULT_USER_SMILE_GROUP = 'Свои';
export const USER_SMILES_MAX_TOTAL = 10000;
export const USER_SMILES_MAX_PER_GROUP = 10000;
export const SMILE_URL_MAX_LENGTH = 2048;

const ALLOWED_SMILE_IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i;

/**
 * Resolves a smile image URL for <img src>:
 * - PocketBase file paths (/api/files/...) are prefixed with pbUrl
 * - Public folder paths (/smiles/...) stay relative to the frontend origin
 * - External http(s) URLs pass through unchanged
 */
export function resolveSmileUrl(value) {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/api/')) {
    return `${pbUrl.replace(/\/+$/, '')}${trimmed}`;
  }
  return trimmed;
}

/**
 * Validates a user-provided external smile URL on the client before submitting.
 * Mirrors the server's validateUserSmileImageURL rules.
 */
export function validateCustomSmileUrl(raw) {
  if (!raw || typeof raw !== 'string') return { ok: false, reason: 'empty' };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: 'empty' };
  if (trimmed.length > SMILE_URL_MAX_LENGTH) return { ok: false, reason: 'too_long' };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'invalid_url' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'invalid_scheme' };
  }
  if (!ALLOWED_SMILE_IMAGE_EXT.test(parsed.pathname)) {
    return { ok: false, reason: 'invalid_ext' };
  }
  return { ok: true, url: trimmed };
}

/**
 * Normalizes default groups and user custom smiles into:
 * - resolvedGroups: default groups with resolved image URLs
 * - defaultMap: { [code]: resolvedUrl }
 * - smilesMap: { [code]: resolvedUrl } (default wins on collision)
 * - conflictingUserSmileIds: Set<string> of user smiles shadowed by defaults
 * - userGroups: [{ name, items }]
 */
export function buildSmilesState(defaultGroups = [], userSmiles = []) {
  const defaultMap = {};
  const resolvedGroups = (Array.isArray(defaultGroups) ? defaultGroups : []).map((grp) => {
    const items = (Array.isArray(grp?.items) ? grp.items : []).map((it) => {
      const url = resolveSmileUrl(it.image_url);
      if (it.code && url) {
        defaultMap[it.code] = url;
      }
      return {
        ...it,
        url,
      };
    });
    return {
      ...grp,
      items,
    };
  });

  const smilesMap = { ...defaultMap };
  const conflictingUserSmileIds = new Set();
  const groupBuckets = new Map();

  for (const item of Array.isArray(userSmiles) ? userSmiles : []) {
    const groupName = (item.group_name || DEFAULT_USER_SMILE_GROUP).trim() || DEFAULT_USER_SMILE_GROUP;
    const url = resolveSmileUrl(item.image_url);
    const hasConflict = Boolean(item.code && Object.prototype.hasOwnProperty.call(defaultMap, item.code));
    if (hasConflict && item.id) {
      conflictingUserSmileIds.add(item.id);
    } else if (item.code && url) {
      smilesMap[item.code] = url;
    }

    if (!groupBuckets.has(groupName)) {
      groupBuckets.set(groupName, []);
    }
    groupBuckets.get(groupName).push({
      ...item,
      group_name: groupName,
      url,
      hasConflict,
    });
  }

  const userGroups = [];
  for (const [name, items] of groupBuckets.entries()) {
    userGroups.push({ name, items });
  }

  return {
    resolvedGroups,
    defaultMap,
    smilesMap,
    conflictingUserSmileIds,
    userGroups,
  };
}

export async function fetchDefaultSmiles() {
  const res = await sendApi('/api/aerun/smiles');
  return Array.isArray(res?.groups) ? res.groups : [];
}

export async function fetchMySmiles() {
  const res = await sendApi('/api/aerun/me/smiles');
  return {
    items: Array.isArray(res?.items) ? res.items : [],
    maxTotal: res?.max_total ?? USER_SMILES_MAX_TOTAL,
    maxPerGroup: res?.max_per_group ?? USER_SMILES_MAX_PER_GROUP,
  };
}

export async function createMySmile({ group_name, image_url, code }) {
  const res = await sendApi('/api/aerun/me/smiles', {
    method: 'POST',
    body: { group_name, image_url, code },
  });
  return res?.item || null;
}

export async function updateMySmile(id, patch) {
  const res = await sendApi(`/api/aerun/me/smiles/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
  });
  return res?.item || null;
}

export async function deleteMySmile(id) {
  await sendApi(`/api/aerun/me/smiles/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function renameMySmileGroup(old_name, new_name) {
  return sendApi('/api/aerun/me/smiles/groups/rename', {
    method: 'PATCH',
    body: { old_name, new_name },
  });
}

export async function deleteMySmileGroup(group_name) {
  return sendApi(`/api/aerun/me/smiles/groups?group_name=${encodeURIComponent(group_name)}`, {
    method: 'DELETE',
  });
}

// ── Admin API ───────────────────────────────────────────────────────────────

export async function adminFetchSmiles() {
  const res = await sendApi('/api/aerun/admin/smiles');
  return Array.isArray(res?.groups) ? res.groups : [];
}

export async function adminCreateSmileGroup({ name, slug, enabled = true }) {
  const res = await sendApi('/api/aerun/admin/smiles/groups', {
    method: 'POST',
    body: { name, slug, enabled },
  });
  return res?.group || null;
}

export async function adminUpdateSmileGroup(id, patch) {
  const res = await sendApi(`/api/aerun/admin/smiles/groups/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
  });
  return res?.group || null;
}

export async function adminReorderSmileGroups(group_ids) {
  return sendApi('/api/aerun/admin/smiles/groups/reorder', {
    method: 'PUT',
    body: { group_ids },
  });
}

export async function adminDeleteSmileGroup(id) {
  await sendApi(`/api/aerun/admin/smiles/groups/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function adminUploadSmileItem({ group_id, code, enabled = true, file }) {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('group_id', group_id);
  if (code) form.append('code', code);
  form.append('enabled', enabled ? 'true' : 'false');
  const res = await sendApi('/api/aerun/admin/smiles/items', {
    method: 'POST',
    body: form,
  });
  return res?.item || null;
}

export async function importSmilePack(formData) {
  return await sendApi('/api/aerun/admin/smiles/import', {
    method: 'POST',
    body: formData,
  });
}

export async function adminUpdateSmileItem(id, patch) {
  const res = await sendApi(`/api/aerun/admin/smiles/items/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: patch,
  });
  return res?.item || null;
}

export async function adminReorderSmileItems(group_id, item_ids) {
  return sendApi('/api/aerun/admin/smiles/items/reorder', {
    method: 'PUT',
    body: { group_id, item_ids },
  });
}

export async function adminDeleteSmileItem(id) {
  await sendApi(`/api/aerun/admin/smiles/items/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
