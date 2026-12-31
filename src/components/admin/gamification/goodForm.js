// @ts-check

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
  kind: goodForm.kind || 'profile_field',
  profile_field_key: goodForm.fieldKey,
  profile_field_value: goodForm.fieldValue,
  style_value: goodForm.styleValue,
  token_key: goodForm.tokenKey,
  sellback_price: Number(goodForm.sellback) || 0,
  enabled: goodForm.enabled !== false,
});
