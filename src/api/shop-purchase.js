// @ts-check
import { sendApi, generateIdempotencyKey } from './pocketbase';

/** @import { PurchaseArgs, PurchaseBody, PurchaseResult, ShopGood, ShopOrder } from '../contracts/shop-purchase' */

/** @returns {Promise<{ items: ShopGood[], request_id: string }>} */
export const fetchShopGoods = () => sendApi('/api/aerun/shop');

/** @returns {Promise<{ items: ShopOrder[], request_id: string }>} */
export const fetchMyOrders = () => sendApi('/api/aerun/me/shop/orders');

// A transport error may hide a committed order. Reuse the key for retries
// of this exact purchase, including simultaneous clicks and a tab reload.
/** @type {Map<string, { key: string, request?: Promise<PurchaseResult> }>} */
const purchases = new Map();

/** @param {PurchaseArgs} args @returns {Promise<PurchaseResult>} */
export const buyGood = ({ buyerId, goodId, recipientId = '', anonymous = false, giftMessage = '' }) => {
  /** @type {PurchaseBody} */
  const body = { good_id: goodId, recipient_id: recipientId, anonymous, gift_message: giftMessage };
  const attempt = 'shop:purchase:' + JSON.stringify([buyerId, body]);
  const pending = purchases.get(attempt);
  if (pending?.request) return pending.request;
  /** @type {string | null | undefined} */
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
  const request = sendApi('/api/aerun/shop/buy', /** @satisfies {{ method: 'POST', body: PurchaseBody, headers: { 'Idempotency-Key': string } }} */ ({
    method: 'POST',
    body,
    headers: { 'Idempotency-Key': key },
  })).then(/** @param {PurchaseResult} result */ (result) => {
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
