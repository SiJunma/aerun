// The list response is a read-only baseline. Only controls the administrator
// actually changed contribute to the PATCH. The server merges nested keys.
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

export function ruleRequest(form) {
  const current = {
    title: { en: form.titleEn || '', ru: form.titleRu || '' },
    trigger: form.trigger || 'post_created',
    conditions: { min_signs: Number(form.minSigns) || 0 },
    rewards: { currency_fixed: Number(form.reward) || 0 },
    cap_total_per_user: Number(form.cap) || 0,
    enabled: form.enabled !== false,
  };
  if (!form.original) return { ...current, mode: 'all' };

  const original = form.original;
  const patch = { id: original.id, version: original.version };
  for (const [key, value] of Object.entries(current)) {
    if (typeof value === 'object') {
      for (const [field, next] of Object.entries(value)) {
        if (next !== (original[key]?.[field] ?? (key === 'title' ? '' : 0))) {
          patch[key] = { ...patch[key], [field]: next };
        }
      }
    } else if (value !== original[key]) {
      patch[key] = value;
    }
  }
  return patch;
}
