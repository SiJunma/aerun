/**
 * The ONE admin tab header pattern (owner decision, 2026-12-17).
 *
 * Every admin tab surface — level-2 sections and level-3 sub-tabs alike —
 * opens the same way, instead of each tab inventing its own header shape
 * (bare title on the page background here, title embedded in the list card
 * there, action button or view switcher crammed next to the title elsewhere):
 *
 *   1. ONE header card: the tab title, where a description genuinely
 *      helps ONE description line, and the tab's primary action buttons
 *      under it. The title never sits orphaned in its own card when a
 *      description and an action attach to it naturally (owner,
 *      2026-12-27). A tab whose purpose is obvious from its title gets
 *      no description at all.
 *   3. View switchers (list/grid/table mode toggles) belong to the LIST
 *      card's header area, never to this component. Where a tab is one
 *      list with no description, the tab title becomes the list title
 *      (AdminListHead) instead of duplicating it in a header card, and
 *      the create action sits opposite the list title — never alone in
 *      an actions card (owner, 2026-12-27).
 *
 * Forms keep their own submit rows inside their cards; this component is
 * header/layout only and changes no routing, permissions or data flow.
 *
 * Props:
 *   icon               optional lucide icon component, same as the nav icon
 *   title              already-translated tab title (string)
 *   description        optional already-translated description for the
 *                      header card (omit when the actions card carries it
 *                      or when the title says it all)
 *   actionsDescription optional already-translated "what you can do here"
 *                      line for the actions card; only rendered together
 *                      with `actions`, and never alongside `description`
 *                      repeating the same text
 *   actions            optional React node with the primary action buttons
 */
import { Info } from 'lucide-react';
import { TooltipTrigger } from '../common/Tooltip';

export default function AdminTabHeader({
  icon: Icon,
  title,
  titleInfo,
  description,
  actionsDescription,
  actions,
  headerAction,
}) {
  const text = description || actionsDescription;
  return (
    <div className="ui-card admin-tab-header">
      <div className="ui-card__body ui-stack ui-stack--xs admin-tab-header__body">
        <div className="admin-list__head">
          <h2 className="ui-title admin-tab-header__title">
            {Icon ? <Icon size={20} aria-hidden="true" className="admin-tab-header__icon" /> : null}
            <span>{title}</span>
            {titleInfo ? (
              <TooltipTrigger content={titleInfo}>
                <span className="admin-tab-header__info" role="img" aria-label={titleInfo}>
                  <Info size={16} aria-hidden="true" />
                </span>
              </TooltipTrigger>
            ) : null}
          </h2>
          {headerAction}
        </div>
        {text ? <p className="ui-muted admin-tab-header__description">{text}</p> : null}
        {actions ? <div className="ui-actions admin-tab-actions__buttons">{actions}</div> : null}
      </div>
    </div>
  );
}
