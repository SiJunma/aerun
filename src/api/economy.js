// Economy module client (CONCEPT_ECONOMY.md). Every read and mutation
// goes through the command layer (`sendApi`), never the PocketBase SDK:
// the economy collections are server-only (nil browser rules), exactly
// like reputation_votes. `sendApi` attaches an Idempotency-Key to every
// mutation automatically, so a double-click replays the stored response
// instead of minting or debiting twice.

import { sendApi, generateIdempotencyKey } from './pocketbase';

const withKey = (body) => ({
  body,
  headers: { 'Idempotency-Key': generateIdempotencyKey() },
});

// --- Wallet --------------------------------------------------------------

export const fetchMyEconomy = () => sendApi('/api/aerun/me/economy');

export const fetchMyEconomyHistory = ({ page = 1, limit = 50 } = {}) =>
  sendApi(`/api/aerun/me/economy/history?page=${page}&limit=${limit}`);

// --- Manual grants -------------------------------------------------------

/** Grant (positive) or debit (negative) a wallet. `force` permits going
 * below zero and must be an explicit admin confirmation (§4). */
export const grantCurrency = ({ userId, amount, reason, force = false, sourceId = '' }) =>
  sendApi('/api/aerun/admin/economy/grant', {
    method: 'POST',
    ...withKey({ user_id: userId, amount, reason, force, source_id: sourceId }),
  });

export const grantPostAuthor = ({ postId, amount, reason, force = false }) =>
  sendApi(`/api/aerun/posts/${postId}/economy/grant`, {
    method: 'POST',
    ...withKey({ amount, reason, force }),
  });

export const reverseLedgerRow = ({ ledgerId, reason }) =>
  sendApi(`/api/aerun/admin/economy/ledger/${ledgerId}/reverse`, {
    method: 'POST',
    ...withKey({ reason }),
  });

// --- Admin: settings -----------------------------------------------------

export const fetchEconomySettings = () => sendApi('/api/aerun/admin/economy/settings');

export const updateEconomySettings = (patch) =>
  sendApi('/api/aerun/admin/economy/settings', {
    method: 'PATCH',
    ...withKey(patch),
  });

// --- Admin: journal ------------------------------------------------------

export const fetchLedger = (params = {}) => {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') qs.set(key, String(value));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return sendApi(`/api/aerun/admin/economy/ledger${suffix}`);
};

export const bulkWelcomePreview = () =>
  sendApi('/api/aerun/admin/economy/bulk-welcome/preview');

export const bulkWelcomeGrant = ({ reason }) =>
  sendApi('/api/aerun/admin/economy/bulk-welcome', {
    method: 'POST',
    ...withKey({ reason }),
  });

// --- Widgets (phase 2) ---------------------------------------------------

export const createPostWidget = ({ postId, spec }) =>
  sendApi(`/api/aerun/posts/${postId}/economy-widgets`, {
    method: 'POST',
    ...withKey(spec),
  });

export const respondToWidget = ({ widgetId, action }) =>
  sendApi(`/api/aerun/economy-widgets/${widgetId}/respond`, {
    method: 'POST',
    ...withKey({ action }),
  });

export const cancelWidget = ({ widgetId }) =>
  sendApi(`/api/aerun/economy-widgets/${widgetId}/cancel`, {
    method: 'POST',
    ...withKey({}),
  });

export const donateToWidget = ({ widgetId, amount, amountHidden = false, message = '' }) =>
  sendApi(`/api/aerun/economy-widgets/${widgetId}/donate`, {
    method: 'POST',
    ...withKey({ amount, amount_hidden: amountHidden, message }),
  });

export const pullRaffleTicket = ({ widgetId }) =>
  sendApi(`/api/aerun/economy-widgets/${widgetId}/pull`, {
    method: 'POST',
    ...withKey({}),
  });

export const redeemCode = ({ code }) =>
  sendApi('/api/aerun/me/economy/redeem', {
    method: 'POST',
    ...withKey({ code }),
  });

export const createRedeemCode = ({ code, amount, maxRedemptions = 0, expiresAt = '', reason = '' }) =>
  sendApi('/api/aerun/admin/economy/redeem-codes', {
    method: 'POST',
    ...withKey({
      code,
      amount,
      max_redemptions: maxRedemptions,
      expires_at: expiresAt,
      reason,
    }),
  });

export const fetchAccrualRequests = () =>
  sendApi('/api/aerun/admin/economy/requests');

// --- Shop (phase 3) ------------------------------------------------------

export const fetchShopGoods = () => sendApi('/api/aerun/shop');

export const fetchShopCategories = () => sendApi('/api/aerun/shop/categories');

// A transport error may hide a committed order. Reuse the key for retries
// of this exact purchase, including simultaneous clicks and a tab reload.
const purchases = new Map();

export const buyGood = ({ buyerId, goodId, recipientId = '', anonymous = false, giftMessage = '' }) => {
  const body = { good_id: goodId, recipient_id: recipientId, anonymous, gift_message: giftMessage };
  const attempt = 'shop:purchase:' + JSON.stringify([buyerId, body]);
  const pending = purchases.get(attempt);
  if (pending?.request) return pending.request;
  let key = pending?.key;
  try {
    key ||= globalThis.sessionStorage?.getItem(attempt);
  } catch { /* Storage can be disabled. Keep the in-memory key. */ }
  key ||= generateIdempotencyKey();
  try {
    globalThis.sessionStorage?.setItem(attempt, key);
  } catch { /* Memory fallback. */ }
  const finish = () => {
    purchases.delete(attempt);
    try {
      globalThis.sessionStorage?.removeItem(attempt);
    } catch { /* Memory fallback. */ }
  };
  const request = sendApi('/api/aerun/shop/buy', {
    method: 'POST',
    body,
    headers: { 'Idempotency-Key': key },
  }).then((result) => {
    if (!result?.order?.id) throw new Error();
    finish();
    return result;
  }).catch((error) => {
    const status = error?.status;
    if (status >= 400 && status < 500 && ![408, 425, 429].includes(status) && !error.retryable) {
      finish();
    } else {
      purchases.set(attempt, { key });
    }
    throw error;
  });
  purchases.set(attempt, { key, request });
  return request;
};

export const sellBackGood = ({ orderId }) =>
  sendApi('/api/aerun/shop/sell-back', {
    method: 'POST',
    ...withKey({ order_id: orderId }),
  });

export const fetchMyOrders = () => sendApi('/api/aerun/me/shop/orders');

export const wearProfileField = ({ fieldKey, value }) =>
  sendApi('/api/aerun/me/economy/wear', {
    method: 'POST',
    ...withKey({ field_key: fieldKey, value }),
  });

export const fetchAdminGoods = () => sendApi('/api/aerun/admin/shop/goods');

export const createAdminGood = (form) =>
  sendApi('/api/aerun/admin/shop/goods', { method: 'POST', ...withKey(form) });

export const updateAdminGood = ({ id, ...form }) =>
  sendApi(`/api/aerun/admin/shop/goods/${id}`, { method: 'PATCH', ...withKey(form) });

export const createShopCategory = (form) =>
  sendApi('/api/aerun/admin/shop/categories', { method: 'POST', ...withKey(form) });

// --- Inventory (phase 4) ---------------------------------------------------

export const fetchMyInventory = () => sendApi('/api/aerun/me/economy/inventory');

export const fetchUserInventory = (userId) =>
  sendApi(`/api/aerun/users/${userId}/economy/inventory`);

export const fetchRarityTiers = () => sendApi('/api/aerun/economy/rarity-tiers');

export const giftItem = ({ itemId, recipientId, quantity = 1, message = '' }) =>
  sendApi(`/api/aerun/me/economy/items/${itemId}/gift`, {
    method: 'POST',
    ...withKey({ recipient_id: recipientId, quantity, message }),
  });

export const equipItem = (itemId) =>
  sendApi(`/api/aerun/me/economy/items/${itemId}/equip`, {
    method: 'POST',
    ...withKey({}),
  });

export const unequipItem = (itemId) =>
  sendApi(`/api/aerun/me/economy/items/${itemId}/unequip`, {
    method: 'POST',
    ...withKey({}),
  });

export const setShowEquippedInPosts = (show) =>
  sendApi('/api/aerun/me/economy/show-equipped', {
    method: 'POST',
    ...withKey({ show }),
  });

export const fetchAdminItemDefs = () => sendApi('/api/aerun/admin/economy/items');

export const createItemDef = (form) =>
  sendApi('/api/aerun/admin/economy/items', { method: 'POST', ...withKey(form) });

export const updateItemDef = ({ id, ...form }) =>
  sendApi(`/api/aerun/admin/economy/items/${id}`, { method: 'PATCH', ...withKey(form) });

export const adminGrantItem = ({ userId, itemDefId, quantity = 1 }) =>
  sendApi('/api/aerun/admin/economy/items/grant', {
    method: 'POST',
    ...withKey({ user_id: userId, item_def_id: itemDefId, quantity }),
  });

export const createRarityTier = (form) =>
  sendApi('/api/aerun/admin/economy/rarity-tiers', { method: 'POST', ...withKey(form) });

// --- Automation rules (phase 5) --------------------------------------------

export const fetchAdminRules = () => sendApi('/api/aerun/admin/economy/rules');

export const createRule = (form) =>
  sendApi('/api/aerun/admin/economy/rules', { method: 'POST', ...withKey(form) });

export const updateRule = ({ id, ...form }) =>
  sendApi(`/api/aerun/admin/economy/rules/${id}`, { method: 'PATCH', ...withKey(form) });

export const fetchRetroPreview = (ruleId) =>
  sendApi(`/api/aerun/admin/economy/rules/${ruleId}/retro-preview`);

export const runRetroactive = (ruleId) =>
  sendApi(`/api/aerun/admin/economy/rules/${ruleId}/retroactive`, {
    method: 'POST',
    ...withKey({}),
  });

export const fetchPostClawbackPreview = (postId) =>
  sendApi(`/api/aerun/posts/${postId}/economy-clawback-preview`);

// --- Awards (phase 6) --------------------------------------------------------

export const fetchAwardDefs = () => sendApi('/api/aerun/economy/awards');

export const fetchUserAwards = (userId) =>
  sendApi(`/api/aerun/users/${userId}/economy/awards`);

// Public holders + stats for the profile award modal. A secret award
// returns secret:true with no items/count/percent for non-staff.
export const fetchAwardHoldersPublic = (awardDefId) =>
  sendApi(`/api/aerun/economy/awards/${awardDefId}/holders`);

export const grantPostAward = ({ postId, awardDefId, reason, level = 0 }) =>
  sendApi(`/api/aerun/posts/${postId}/economy/grant-award`, {
    method: 'POST',
    ...withKey({ award_def_id: awardDefId, reason, level }),
  });

export const fetchAdminAwardDefs = () => sendApi('/api/aerun/admin/economy/awards');

export const createAwardDef = (form) =>
  sendApi('/api/aerun/admin/economy/awards', { method: 'POST', ...withKey(form) });

export const updateAwardDef = ({ id, ...form }) =>
  sendApi(`/api/aerun/admin/economy/awards/${id}`, { method: 'PATCH', ...withKey(form) });

export const deleteAwardDef = (id) =>
  sendApi(`/api/aerun/admin/economy/awards/${id}`, { method: 'DELETE', ...withKey({}) });

export const adminGrantAward = ({ userId, awardDefId, reason, level = 0 }) =>
  sendApi('/api/aerun/admin/economy/awards/grant', {
    method: 'POST',
    ...withKey({ user_id: userId, award_def_id: awardDefId, reason, level }),
  });

export const fetchAwardHolders = (awardDefId) =>
  sendApi(`/api/aerun/admin/economy/awards/${awardDefId}/holders`);

export const adminRevokeAward = ({ userId, awardDefId, reason }) =>
  sendApi('/api/aerun/admin/economy/awards/revoke', {
    method: 'POST',
    ...withKey({ user_id: userId, award_def_id: awardDefId, reason }),
  });

export const createAwardCategory = (form) =>
  sendApi('/api/aerun/admin/economy/award-categories', { method: 'POST', ...withKey(form) });
