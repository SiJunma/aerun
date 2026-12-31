// @ts-check
import { rulePatch } from './rulePatch.js';

/** @import { EditableRule, EditRuleDraft, NewRuleDraft, RuleValues, CreateRuleBody, UpdateRuleArgs } from '../../../contracts/economy-rules' */

// The list response is a read-only baseline. Only controls the administrator
// actually changed contribute to the PATCH. The server merges nested keys.
/** @param {EditableRule} original @returns {EditRuleDraft} */
export const ruleDraft = (original) => ({
  original,
  id: original.id,
  titleEn: original.title?.en ?? '',
  titleRu: original.title?.ru ?? '',
  trigger: original.trigger,
  minSigns: original.conditions?.min_signs ?? 0,
  reward: original.rewards?.currency_fixed ?? 0,
  cap: original.cap_total_per_user ?? 0,
  enabled: Boolean(original.enabled),
});

/** @overload @param {EditRuleDraft} form @returns {UpdateRuleArgs} */
/** @overload @param {NewRuleDraft} form @returns {CreateRuleBody} */
/**
 * @param {NewRuleDraft | EditRuleDraft} form
 * @returns {CreateRuleBody | UpdateRuleArgs}
 */
export function ruleRequest(form) {
  /** @type {RuleValues} */
  const current = {
    title: { en: form.titleEn || '', ru: form.titleRu || '' },
    trigger: form.trigger || 'post_created',
    conditions: { min_signs: Number(form.minSigns) || 0 },
    rewards: { currency_fixed: Number(form.reward) || 0 },
    cap_total_per_user: Number(form.cap) || 0,
    enabled: form.enabled !== false,
  };
  if (!form.original) return /** @satisfies {CreateRuleBody} */ ({ ...current, mode: 'all' });

  const original = form.original;
  return rulePatch(original, current);
}
