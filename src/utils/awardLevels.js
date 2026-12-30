// resolveAwardPresentation — how one earned award looks at its current
// level. A leveled definition may give each rung its own title,
// description, icon and image; anything the rung leaves empty falls
// back to the definition's own field, per field (a level with only an
// image still shows the definition title). A level beyond the defined
// rungs keeps the highest defined rung's look. Regular awards resolve
// to the definition unchanged.
export const resolveAwardPresentation = (def, level) => {
  const base = {
    title: def?.title,
    description: def?.description,
    shortText: def?.short_text,
    icon: def?.icon || '',
    imageUrl: def?.image_url || '',
  };
  if (!def?.leveled || !Array.isArray(def.levels) || def.levels.length === 0) {
    return base;
  }
  const rungs = [...def.levels].sort((a, b) => (a.level || 0) - (b.level || 0));
  const current = Number(level) || 1;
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
