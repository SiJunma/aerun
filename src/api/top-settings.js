// @ts-check
import { updateGlobalSettings } from './admin';

/** @import { TopDraft, TopDelta } from '../contracts/top-settings' */

/**
 * @param {TopDraft} initial
 * @param {TopDraft} draft
 * @returns {TopDelta}
 */
export function topSettingsPatch(initial, { enabled, order, disabled }) {
  /** @type {TopDelta} */
  const patch = {};
  if (enabled !== initial.enabled) patch.enableTopPage = enabled;
  /** @type {NonNullable<TopDelta['topPageConfig']>} */
  const config = {};
  if (order.length !== initial.order.length || order.some((id, i) => id !== initial.order[i])) {
    config.order = order;
  }
  // Re-enabling and then disabling the same top can change list order only.
  if (disabled.length !== initial.disabled.length || disabled.some(id => !initial.disabled.includes(id))) {
    config.disabled = disabled;
  }
  if (config.order || config.disabled) patch.topPageConfig = config;
  return patch;
}

/**
 * @param {TopDelta} patch
 * @param {string | undefined} performerId
 */
export function saveTopPageSettings(patch, performerId) {
  if (!Object.keys(patch).length) return Promise.resolve(null);
  return updateGlobalSettings(patch, performerId);
}
