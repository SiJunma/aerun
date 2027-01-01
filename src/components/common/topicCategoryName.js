// @ts-check
import { resolveField } from '../../utils/text.js';

/** @param {import('../../contracts/forum-topic').CategoryName} categoryName
 * @param {string} lang
 * @returns {string}
 */
export function topicCategoryName(categoryName, lang) {
  const resolvedCategoryName = resolveField(categoryName, lang);
  return resolvedCategoryName;
}
