// @ts-check
import { updateGlobalSettings } from './admin';

/** @import { CurrencyInput, CurrencyDraft, CurrencyBody, CurrencyDelta, SystemDraft, SystemDelta } from '../contracts/gamification-settings' */

/**
 * @param {CurrencyInput} [s]
 * @returns {CurrencyDraft}
 */
export const economySettingsFormFrom = (s = {}) => ({
  name_ru_one: s.names?.ru_one || '',
  name_ru_few: s.names?.ru_few || '',
  name_ru_many: s.names?.ru_many || '',
  name_en_one: s.names?.en_one || '',
  name_en_other: s.names?.en_other || '',
  // Simplified currency icon (owner, 2026-12-30): text OR image,
  // before/after the number. Legacy emoji becomes the text.
  icon_mode: s.icon_mode === 'image' || (!s.icon_mode && s.icon_url) ? 'image' : 'text',
  icon_position: s.icon_position === 'after' ? 'after' : 'before',
  icon_text: s.icon_text ?? s.symbol ?? s.icon_emoji ?? '',
  icon_image: s.icon_image ?? s.icon_url ?? '',
  show_in_posts: Boolean(s.show_in_posts),
  show_in_members: Boolean(s.show_in_members),
  show_in_navbar: Boolean(s.show_in_navbar),
  balance_visibility: s.balance_visibility || 'members',
  starting_balance: s.starting_balance ?? 0,
  max_transfer_amount: s.max_transfer_amount ?? 0,
  daily_transfer_limit: s.daily_transfer_limit ?? 0,
  enable_transfers: s.enable_transfers !== false,
  enable_shop: s.enable_shop !== false,
  enable_automation: s.enable_automation !== false,
});

/**
 * @param {CurrencyDraft} form
 * @returns {CurrencyBody}
 */
const currencyValues = (form) => ({
  name_ru_one: form.name_ru_one,
  name_ru_few: form.name_ru_few,
  name_ru_many: form.name_ru_many,
  name_en_one: form.name_en_one,
  name_en_other: form.name_en_other,
  icon_mode: form.icon_mode,
  icon_position: form.icon_position,
  icon_text: form.icon_text,
  icon_image: form.icon_image,
  show_in_posts: form.show_in_posts,
  show_in_members: form.show_in_members,
  show_in_navbar: form.show_in_navbar,
  balance_visibility: form.balance_visibility,
  starting_balance: Number(form.starting_balance) || 0,
  max_transfer_amount: Number(form.max_transfer_amount) || 0,
  daily_transfer_limit: Number(form.daily_transfer_limit) || 0,
  enable_transfers: form.enable_transfers,
  enable_shop: form.enable_shop,
  enable_automation: form.enable_automation,
});

/**
 * @template {object} T
 * @param {T} initial
 * @param {T} values
 * @returns {Partial<T>}
 */
function changedFields(initial, values) {
  /** @type {Partial<T>} */
  const patch = {};
  for (const key in values) {
    if (values[key] !== initial[key]) patch[key] = values[key];
  }
  return patch;
}

/**
 * Compare the serialized values so entering "0" for an existing 0 is a no-op.
 * @param {CurrencyDraft} initial
 * @param {CurrencyDraft} form
 * @returns {CurrencyDelta}
 */
export function economySettingsPayload(initial, form) {
  return changedFields(currencyValues(initial), currencyValues(form));
}

/**
 * @param {SystemDraft['key']} key
 * @param {SystemDraft['next']} next
 * @param {string | undefined} performerId
 */
export function saveSystemToggle(key, next, performerId) {
  /** @satisfies {SystemDelta} */
  const patch = { [key]: next };
  return updateGlobalSettings(patch, performerId);
}
