// Object.entries loses the key/value correlation. Keep this loop outside
// strict checking until it can be reviewed independently.
/**
 * @param {import('../../../contracts/economy-rules').EditableRule} original
 * @param {import('../../../contracts/economy-rules').RuleValues} current
 * @returns {import('../../../contracts/economy-rules').UpdateRuleArgs}
 */
export function rulePatch(original, current) {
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
