import { useDesign } from '../contexts/DesignProvider';

/**
 * The one reader of the navbar logo image.
 *
 * The logo follows the same two-surface chain as the favicon/spinner: the
 * active design card's own logo (migration 1798400000) wins while its
 * `overwrite_navbar_logo` toggle is on, otherwise the forum-wide logo from
 * surface 1 (migration 1798300000, the Designs tab's Forum Title card)
 * applies. `resolveActiveDesign` (api/designs.js) already applies that
 * precedence into `resolvedDesign.navbarLogoUrl` — card > settings > '' —
 * and resolves the relative /api/files path against the backend origin, so
 * this hook is a pass-through: the navbar renders the result raw.
 *
 * Returns '' when no logo is configured at either surface: the navbar then
 * renders its home icon instead.
 */
export const useForumLogo = () => {
  const { resolvedDesign } = useDesign();
  return resolvedDesign?.navbarLogoUrl || '';
};

export default useForumLogo;
