// @ts-check

/** @import { AwardRead, AwardDraft, CreateAwardBody, UpdateAwardArgs } from '../../../contracts/economy-awards' */

// Award mode is ONE choice (owner, 2026-12-29): ordinary one-time,
// repeatable counter, or leveled rungs — never a combination. Legacy
// forms/drafts/defs carrying both flags resolve to leveled.
/** @param {Pick<AwardDraft, 'mode' | 'leveled' | 'repeatable'> | null | undefined} form */
export const awardModeOf = (form) => {
  if (form?.mode === 'leveled' || form?.leveled) return 'leveled';
  if (form?.mode === 'repeatable' || form?.repeatable) return 'repeatable';
  return 'single';
};

/** @param {AwardDraft} awardForm @returns {CreateAwardBody} */
export const awardBody = (awardForm) => ({
  title: { en: awardForm.titleEn, ru: awardForm.titleRu },
  description: { en: awardForm.descEn, ru: awardForm.descRu },
  short_text: { en: awardForm.shortEn || '', ru: awardForm.shortRu || '' },
  icon: awardForm.icon || '',
  image_url: awardForm.imageUrl || '',
  color: awardForm.color || '',
  rarity_tier: awardForm.rarityTier || '',
  category_id: awardForm.categoryId || '',
  // One mode only: leveled stores repeatable=false (the grant path
  // treats leveled as the counter); server normalises the same way.
  repeatable: awardModeOf(awardForm) === 'repeatable',
  secret: Boolean(awardForm.secret),
  leveled: awardModeOf(awardForm) === 'leveled',
  grant_mode: awardForm.grantMode || 'both',
  enabled: awardForm.enabled !== false,
  sort_order: Number(awardForm.sortOrder) || 0,
  // Levels are numbered by position; the server stores none for a
  // regular award.
  levels: awardModeOf(awardForm) === 'leveled'
    ? (awardForm.levels || []).map((lv, index) => ({
      level: index + 2,
      title: { en: lv.titleEn || '', ru: lv.titleRu || '' },
      description: { en: lv.descEn || '', ru: lv.descRu || '' },
      short_text: { en: lv.shortEn || '', ru: lv.shortRu || '' },
      icon: lv.icon || '',
      image_url: lv.imageUrl || '',
    }))
    : [],
});

/** @param {AwardRead} d @param {boolean} next @returns {UpdateAwardArgs} */
export const awardToggle = (d, next) => ({
  id: d.id,
  title: d.title || {},
  description: d.description || {},
  short_text: d.short_text || {},
  icon: d.icon || '',
  image_url: d.image_url || '',
  color: d.color || '',
  rarity_tier: d.rarity_tier || '',
  category_id: d.category_id || '',
  repeatable: Boolean(d.repeatable && !d.leveled),
  secret: Boolean(d.secret),
  leveled: Boolean(d.leveled),
  grant_mode: d.grant_mode || 'both',
  enabled: next,
  sort_order: d.sort_order ?? 0,
  levels: d.levels || [],
});
