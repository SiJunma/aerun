import { fetchSingleDesign } from '../api/designs.js';
import { isBuiltinThemeId } from './designForce.js';

// Whether a theme carried over from a guest session may seed a fresh
// account (brief §2). Built-ins are always eligible. A custom design is
// eligible only while custom choice is allowed and the design is active and
// listed. Fail-open: a check that cannot be verified (fetch error, no
// record found) seeds as-is — the resolver and the first-visit rewrite fix
// it afterwards.
export async function isEligibleCarriedTheme(themeId, settings) {
  if (!themeId) return false;
  if (isBuiltinThemeId(themeId)) return true;
  if (settings?.allowUserCustomDesign === false) return false;
  let card;
  try {
    card = await fetchSingleDesign(themeId);
  } catch {
    return true;
  }
  if (!card) return true;
  if (card.isDefaultDesign) return true;
  return Boolean(card.isActive && card.showInList);
}
