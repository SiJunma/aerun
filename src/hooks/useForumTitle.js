import { useAuth } from '../contexts/AuthProvider';
import { useDesign } from '../contexts/DesignProvider';
import { useI18n } from '../contexts/I18nProvider';
import { resolveField } from '../utils/text';

/**
 * The one reader of the forum's display name.
 *
 * The name lives in TWO places with an explicit precedence: the active
 * design card's own title (DesignsTab "Forum title" — a per-theme override)
 * wins over the global settings name (`forum_settings.forum_name`, the row the
 * admin panel edits). `resolveActiveDesign` (api/designs.js) already applies
 * that precedence into `resolvedDesign.forumTitle` — including the ultimate
 * 'Aerun Forum' fallback — so this hook is mostly a pass-through:
 *
 *   resolvedDesign.forumTitle || resolveField(settings.forumName, lang) || 'Aerun Forum'
 *
 * The tail of that chain is defensive only (a snapshot that still carries the
 * old bilingual {en, ru} shape, or a boot literal before settings land). It
 * stays so every consumer keeps the exact behaviour the navbar brand had:
 * the visible name never flickers to empty and never disagrees between the
 * breadcrumbs, the home heading, the footer copyright and <title>.
 *
 * Must be used inside AuthProvider + I18nProvider + DesignProvider — every
 * chrome surface (Layout, Navbar, breadcrumbs, MainPage via Layout) is.
 */
export const useForumTitle = () => {
  const { settings } = useAuth();
  const { resolvedDesign } = useDesign();
  const { lang } = useI18n();

  return resolvedDesign?.forumTitle
    || resolveField(settings?.forumName, lang)
    || 'Aerun Forum';
};

export default useForumTitle;
