// Achievement form mapping (owner, 2026-12-31: admin parity with
// awards). The model stays distinct from awards: an achievement is a
// condition plus a threshold, single mode's only rung is level 0,
// levels are numbered from 1 and each carries its own threshold and
// payload legs. Nothing here renumbers levels to the awards
// root-is-level-1 scheme.

export const ACHIEVEMENT_CONDITIONS = [
  'registered',
  'posts',
  'game_posts',
  'topics',
  'account_age_days',
  'streak_days',
  'post_in_topic',
  'post_in_category',
  'reputation',
  'currency_earned',
  'first_purchase',
  'registered_between',
  'visited_between',
];

export const TARGET_CONDITIONS = ['post_in_topic', 'post_in_category'];

// Boolean conditions unlock at 1; the form hides the threshold field
// for them instead of asking for a number that cannot mean anything.
export const BOOLEAN_CONDITIONS = [
  'registered', 'first_purchase', 'post_in_topic', 'post_in_category',
  'registered_between', 'visited_between',
];

// Date-window triggers (owner, 2026-12-31): registration inside the
// window, or a visit inside the window (auto-triggered by presence).
export const RANGE_CONDITIONS = ['registered_between', 'visited_between'];

export const emptyAchievementLevel = () => ({
  threshold: 1,
  titleEn: '',
  titleRu: '',
  descEn: '',
  descRu: '',
  shortEn: '',
  shortRu: '',
  icon: '',
  imageUrl: '',
  payloadItemDefId: '',
  payloadAwardDefId: '',
  payloadCurrency: 0,
});

// A new definition is created disabled, like a new award: the card
// toggle is what makes it live, so a half-configured achievement
// never unlocks or shows in a catalog by accident.
export const emptyAchievementForm = () => ({
  id: '',
  titleEn: '',
  titleRu: '',
  descEn: '',
  descRu: '',
  shortEn: '',
  shortRu: '',
  icon: '',
  imageUrl: '',
  categoryId: '',
  secret: false,
  enabled: false,
  sortOrder: 0,
  conditionType: 'posts',
  conditionTarget: '',
  conditionTargetTitle: '',
  conditionFrom: '',
  conditionTo: '',
  mode: 'single',
  threshold: 1,
  levels: [emptyAchievementLevel()],
  payloadItemDefId: '',
  payloadAwardDefId: '',
  payloadCurrency: 0,
});

export const achievementFormFromDef = (d) => ({
  id: d.id,
  titleEn: d.title?.en || '',
  titleRu: d.title?.ru || '',
  descEn: d.description?.en || '',
  descRu: d.description?.ru || '',
  shortEn: d.short_text?.en || '',
  shortRu: d.short_text?.ru || '',
  icon: d.icon || '',
  imageUrl: d.image_url || '',
  categoryId: d.category_id || '',
  secret: Boolean(d.secret),
  enabled: Boolean(d.enabled),
  sortOrder: d.sort_order ?? 0,
  conditionType: d.condition_type || 'posts',
  conditionTarget: d.condition_target || '',
  conditionTargetTitle: '',
  conditionFrom: d.condition_from || '',
  conditionTo: d.condition_to || '',
  mode: d.mode === 'levels' ? 'levels' : 'single',
  threshold: d.threshold ?? 1,
  levels: (d.levels || []).length > 0
    ? [...d.levels]
      .sort((a, b) => (a.level || 0) - (b.level || 0))
      .map((level) => ({
        threshold: level.threshold ?? 1,
        titleEn: level.title?.en || '',
        titleRu: level.title?.ru || '',
        descEn: level.description?.en || '',
        descRu: level.description?.ru || '',
        shortEn: level.short_text?.en || '',
        shortRu: level.short_text?.ru || '',
        icon: level.icon || '',
        imageUrl: level.image_url || '',
        payloadItemDefId: level.payload_item_def_id || '',
        payloadAwardDefId: level.payload_award_def_id || '',
        payloadCurrency: level.payload_currency ?? 0,
      }))
    : [emptyAchievementLevel()],
  payloadItemDefId: d.payload_item_def_id || '',
  payloadAwardDefId: d.payload_award_def_id || '',
  payloadCurrency: d.payload_currency ?? 0,
});

// Payload placement: single mode carries it on the definition,
// levels mode carries it per level (the unused side is sent empty so
// switching modes never leaves a stale payload behind). The dead
// color field is not sent anymore (owner, 2026-12-31); the column
// stays untouched server-side.
export const achievementBody = (form) => ({
  title: { en: form.titleEn, ru: form.titleRu },
  description: { en: form.descEn, ru: form.descRu },
  short_text: { en: form.shortEn || '', ru: form.shortRu || '' },
  icon: form.icon || '',
  image_url: form.imageUrl || '',
  category_id: form.categoryId || '',
  secret: Boolean(form.secret),
  enabled: form.enabled !== false,
  sort_order: Number(form.sortOrder) || 0,
  condition_type: form.conditionType,
  condition_target: TARGET_CONDITIONS.includes(form.conditionType)
    ? (form.conditionTarget || '').trim()
    : '',
  condition_from: RANGE_CONDITIONS.includes(form.conditionType) ? form.conditionFrom || '' : '',
  condition_to: RANGE_CONDITIONS.includes(form.conditionType) ? form.conditionTo || '' : '',
  mode: form.mode,
  threshold: form.mode === 'single'
    ? (BOOLEAN_CONDITIONS.includes(form.conditionType)
      ? 1
      : Number(form.threshold) || 0)
    : 0,
  levels: form.mode === 'levels'
    ? form.levels.map((level, index) => ({
      level: index + 1,
      threshold: Number(level.threshold) || 0,
      title: { en: level.titleEn || '', ru: level.titleRu || '' },
      description: { en: level.descEn || '', ru: level.descRu || '' },
      short_text: { en: level.shortEn || '', ru: level.shortRu || '' },
      icon: level.icon || '',
      image_url: level.imageUrl || '',
      payload_item_def_id: level.payloadItemDefId || '',
      payload_award_def_id: level.payloadAwardDefId || '',
      payload_currency: Number(level.payloadCurrency) || 0,
    }))
    : [],
  payload_item_def_id: form.mode === 'single' ? form.payloadItemDefId || '' : '',
  payload_award_def_id: form.mode === 'single' ? form.payloadAwardDefId || '' : '',
  payload_currency: form.mode === 'single' ? Number(form.payloadCurrency) || 0 : 0,
});

export const achievementLevelsValid = (form) => {
  if (form.mode !== 'levels') return true;
  const thresholds = form.levels.map((level) => Number(level.threshold) || 0);
  return thresholds.length > 0
    && thresholds.every((threshold, index) => threshold > 0
      && (index === 0 || threshold > thresholds[index - 1]));
};
