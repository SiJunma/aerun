// @ts-check
import { sendApi, generateIdempotencyKey } from './pocketbase';

/**
 * @template T
 * @param {T} body
 */
export const withKey = (body) => ({
  body,
  headers: { 'Idempotency-Key': generateIdempotencyKey() },
});

/** @import { GoodRead, CreateGoodBody, UpdateGoodArgs, UpdateGoodBody } from '../contracts/economy-goods' */
/** @returns {Promise<{ items: GoodRead[], request_id: string }>} */
export const fetchAdminGoods = () => sendApi('/api/aerun/admin/shop/goods');

/** @param {CreateGoodBody} form @returns {Promise<{ good: GoodRead, request_id: string }>} */
export const createAdminGood = (form) =>
  sendApi('/api/aerun/admin/shop/goods', { method: 'POST', ...withKey(form) });

/** @param {UpdateGoodArgs} args @returns {Promise<{ good: GoodRead, request_id: string }>} */
export const updateAdminGood = ({ id, ...form }) =>
  sendApi(`/api/aerun/admin/shop/goods/${id}`, { method: 'PATCH', ...withKey(/** @satisfies {UpdateGoodBody} */ (form)) });

/** @import { RuleRead, CreateRuleBody, UpdateRuleArgs, UpdateRuleBody } from '../contracts/economy-rules' */
/** @returns {Promise<{ items: RuleRead[], request_id: string }>} */
export const fetchAdminRules = () => sendApi('/api/aerun/admin/economy/rules');

/** @param {CreateRuleBody} form @returns {Promise<{ rule: RuleRead, request_id: string }>} */
export const createRule = (form) =>
  sendApi('/api/aerun/admin/economy/rules', { method: 'POST', ...withKey(form) });

/** @param {UpdateRuleArgs} args @returns {Promise<{ rule: RuleRead, request_id: string }>} */
export const updateRule = ({ id, ...form }) =>
  sendApi(`/api/aerun/admin/economy/rules/${id}`, { method: 'PATCH', ...withKey(/** @satisfies {UpdateRuleBody} */ (form)) });

/** @import { AwardRead, CreateAwardBody, UpdateAwardArgs, UpdateAwardBody } from '../contracts/economy-awards' */
/** @returns {Promise<{ items: AwardRead[], request_id: string }>} */
export const fetchAdminAwardDefs = () => sendApi('/api/aerun/admin/economy/awards');

/** @param {CreateAwardBody} form @returns {Promise<{ award_def: AwardRead, request_id: string }>} */
export const createAwardDef = (form) =>
  sendApi('/api/aerun/admin/economy/awards', { method: 'POST', ...withKey(form) });

/** @param {UpdateAwardArgs} args @returns {Promise<{ award_def: AwardRead, request_id: string }>} */
export const updateAwardDef = ({ id, ...form }) =>
  sendApi(`/api/aerun/admin/economy/awards/${id}`, { method: 'PATCH', ...withKey(/** @satisfies {UpdateAwardBody} */ (form)) });
