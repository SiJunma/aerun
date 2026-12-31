// @ts-check
import { updateGlobalSettings } from './admin';

/**
 * @param {import('../contracts/top-settings').TopDraft} draft
 * @param {string | undefined} performerId
 */
export function saveTopPageSettings({ enabled, order, disabled }, performerId) {
  /** @satisfies {import('../contracts/top-settings').TopDelta} */
  const patch = { enableTopPage: enabled, topPageConfig: { order, disabled } };
  return updateGlobalSettings(patch, performerId);
}
