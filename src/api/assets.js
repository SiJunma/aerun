import { sendApi } from './pocketbase.js';

// Forum assets (Appearance → Forum Assets): admin-uploaded images for use
// across the forum. The list carries the stored size per asset; the stats
// answer adds the uploaded total and the server's disk space.

export const listAssets = async () => {
  const res = await sendApi('/api/aerun/forum-assets');
  return Array.isArray(res?.assets) ? res.assets : [];
};

export const getAssetStats = async () => {
  const res = await sendApi('/api/aerun/forum-assets/stats');
  return {
    count: res?.count ?? 0,
    totalBytes: res?.totalBytes ?? 0,
    diskFreeBytes: res?.diskFreeBytes ?? 0,
    diskTotalBytes: res?.diskTotalBytes ?? 0,
  };
};

export const uploadAsset = async (file) => {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('name', file.name);
  const res = await sendApi('/api/aerun/forum-assets', {
    method: 'POST',
    body: form,
  });
  return res?.asset || null;
};

// Replace swaps the stored bytes under the same record and file name, so
// the public link never changes (owner, 2026-12-30).
export const replaceAsset = async (id, file) => {
  const form = new FormData();
  form.append('file', file, file.name);
  const res = await sendApi(`/api/aerun/forum-assets/${id}/replace`, {
    method: 'POST',
    body: form,
  });
  return res?.asset || null;
};

export const deleteAsset = async (id) => {
  await sendApi(`/api/aerun/forum-assets/${id}`, {
    method: 'DELETE',
  });
};
