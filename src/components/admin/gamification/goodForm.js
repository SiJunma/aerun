// @ts-check

/** @param {string | undefined} value */
function requiredDefinitionId(value) {
  const id = value?.trim();
  if (!id) throw new Error('Missing shop definition');
  return id;
}

/**
 * @param {Pick<import('../../../contracts/economy-goods').GoodRead, 'id' | 'kind'>} good
 * @param {string} definitionId
 * @returns {import('../../../contracts/economy-goods').RepairGoodArgs}
 */
export function repairGoodLink(good, definitionId) {
  const id = requiredDefinitionId(definitionId);
  if (good.kind === 'item') return { id: good.id, item_def_id: id };
  if (good.kind === 'award') return { id: good.id, award_def_id: id };
  throw new Error('Unsupported good kind for definition repair');
}

/** @param {import('../../../contracts/economy-goods').GoodDraft} draft
 * @returns {import('../../../contracts/economy-goods').GoodDelivery}
 */
function delivery({ kind = 'profile_field', definitionId }) {
  if (kind !== 'item' && kind !== 'award') return { kind };
  const id = requiredDefinitionId(definitionId);
  return kind === 'item' ? { kind, item_def_id: id } : { kind, award_def_id: id };
}

/**
 * @param {import('../../../contracts/economy-goods').GoodDraft} goodForm
 * @returns {import('../../../contracts/economy-goods').CreateGoodBody}
 */
export const goodBody = (goodForm) => ({
  title: { en: goodForm.titleEn, ru: goodForm.titleRu },
  description: { en: goodForm.descEn, ru: goodForm.descRu },
  price: Number(goodForm.price) || 0,
  stock: Number(goodForm.stock) || 0,
  unlimited_stock: Boolean(goodForm.unlimited),
  per_user_limit: Number(goodForm.limit) || 0,
  ...delivery(goodForm),
  profile_field_key: goodForm.fieldKey,
  profile_field_value: goodForm.fieldValue,
  style_value: goodForm.styleValue,
  token_key: goodForm.tokenKey,
  sellback_price: Number(goodForm.sellback) || 0,
  enabled: goodForm.enabled !== false,
});
