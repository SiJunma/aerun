// @ts-check
/** @import { Asset, Stats, Saved, Delete, Removed } from '../contracts/assets' */
import { assetForm, replacementForm } from './file-form.js';
import { sendApi } from './pocketbase.js';

// Forum assets (Appearance → Forum Assets): admin-uploaded images for use
// across the forum. The list carries the stored size per asset; the stats
// answer adds the uploaded total and the server's disk space.

export const listAssets = async () => {
  /** @type {{ assets: Asset[], request_id: string }} */
  const res = await sendApi('/api/aerun/forum-assets');
  return Array.isArray(res?.assets) ? res.assets : [];
};

export const getAssetStats = async () => {
  /** @type {Stats & {request_id: string}} */
  const res = await sendApi('/api/aerun/forum-assets/stats');
  return {
    count: res?.count ?? 0,
    totalBytes: res?.totalBytes ?? 0,
    diskFreeBytes: res?.diskFreeBytes ?? 0,
    diskTotalBytes: res?.diskTotalBytes ?? 0,
  };
};

/** @param {File} file */
export const uploadAsset = async (file) => {
  const form = assetForm(['file', file, file.name], ['name', file.name]);
  /** @type {Saved | null} */
  const res = await sendApi('/api/aerun/forum-assets', {
    method: 'POST',
    body: form,
  });
  return res?.asset || null;
};

// Replace swaps the stored bytes under the same record and file name, so
// the public link never changes (owner, 2026-12-30).
/** @param {string} id @param {File} file */
export const replaceAsset = async (id, file) => {
  const form = replacementForm(['file', file, file.name]);
  /** @type {Saved | null} */
  const res = await sendApi(`/api/aerun/forum-assets/${id}/replace`, {
    method: 'POST',
    body: form,
  });
  return res?.asset || null;
};

/** @param {string} id */
export const deleteAsset = async (id) => {
  /** @type {Promise<Removed>} */
  const request = sendApi(`/api/aerun/forum-assets/${id}`, /** @satisfies {Delete} */ ({
    method: 'DELETE',
  }));
  await request;
};
