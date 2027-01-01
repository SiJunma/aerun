// resolveAchievementPresentation — how one achievement badge looks at
// its current level, mirroring resolveAwardPresentation: a levels-mode
// rung may carry its own title, description, short text, icon and
// image; anything it leaves empty falls back to the definition's own
// field, per field. Achievement levels are numbered from 1 (single
// mode's only rung is level 0 and resolves to the definition
// unchanged); a level beyond the defined rungs keeps the highest
// defined rung's look.
export const resolveAchievementPresentation = (def, level) => {
  const base = {
    title: def?.title,
    description: def?.description,
    shortText: def?.short_text,
    icon: def?.icon || '',
    imageUrl: def?.image_url || '',
  };
  if (def?.mode !== 'levels' || !Array.isArray(def.levels) || def.levels.length === 0) {
    return base;
  }
  const rungs = [...def.levels].sort((a, b) => (a.level || 0) - (b.level || 0));
  const current = Number(level) || 0;
  let rung = null;
  for (const candidate of rungs) {
    if ((candidate.level || 0) <= current) rung = candidate;
  }
  if (!rung) return base;
  const hasText = (value) => value && Object.values(value).some((v) => typeof v === 'string' && v.trim());
  return {
    title: hasText(rung.title) ? rung.title : base.title,
    description: hasText(rung.description) ? rung.description : base.description,
    shortText: hasText(rung.short_text) ? rung.short_text : base.shortText,
    icon: rung.icon || base.icon,
    imageUrl: rung.image_url || base.imageUrl,
  };
};

// conditionSummary — the condition in human words for cards and the
// details modal: label plus threshold(s); boolean conditions carry
// no number (they unlock at 1). Labels live with the admin form keys.
const BOOLEAN_CONDITIONS = [
  'registered', 'first_purchase', 'post_in_topic', 'post_in_category',
];

export const achievementConditionSummary = (def, t) => {
  if (!def?.condition_type) return '';
  const label = t(`admin.achievements.condition_${def.condition_type}`);
  if (def.mode === 'levels') {
    const thresholds = [...(def.levels || [])]
      .sort((a, b) => (a.level || 0) - (b.level || 0))
      .map((level) => level.threshold)
      .join(' / ');
    return thresholds ? `${label}: ${thresholds}` : label;
  }
  if (def.condition_from || def.condition_to) {
    return `${label}: ${def.condition_from || '…'} — ${def.condition_to || '…'}`;
  }
  if (BOOLEAN_CONDITIONS.includes(def.condition_type)) return label;
  return `${label}: ${def.threshold ?? 0}`;
};
