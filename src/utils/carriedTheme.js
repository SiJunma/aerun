import { fetchSingleDesign } from '../api/designs.js';
import { isThemeChoiceAllowed } from './designForce.js';

// Whether a theme carried over from a guest session may seed a fresh
// account (brief §2). While theme choice is allowed, a carried theme is
// eligible when it still resolves (built-ins always; a custom design only
// while active and listed). While choice is off, NOTHING is carried — the
// new account resolves to the admin default like every other visitor.
// Fail-open: a check that cannot be verified (fetch error, no record
// found) seeds as-is — the resolver and the first-visit rewrite fix it
// afterwards.
export async function isEligibleCarriedTheme(themeId, settings) {
  if (!themeId) return false;
  if (!isThemeChoiceAllowed(settings)) return false;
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
