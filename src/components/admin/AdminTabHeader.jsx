/**
 * The ONE admin tab header pattern (owner decision, 2026-12-17).
 *
 * Every admin tab surface — level-2 sections and level-3 sub-tabs alike —
 * opens the same way, instead of each tab inventing its own header shape
 * (bare title on the page background here, title embedded in the list card
 * there, action button or view switcher crammed next to the title elsewhere):
 *
 *   1. Header card: the tab title and, where a description genuinely helps,
 *      ONE description line. Nothing else lives here — no action buttons,
 *      no view switchers.
 *   2. Actions card (only when the tab has primary actions): a short
 *      "what you can do here" line plus the action buttons. The description
 *      lives in exactly ONE of the two cards — if the header card already
 *      carries it, the actions card does not repeat it, and vice versa.
 *      A tab whose purpose is obvious from its title gets no description
 *      at all; descriptions are never duplicated for the sake of having one.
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
export default function AdminTabHeader({
  icon: Icon,
  title,
  description,
  actionsDescription,
  actions,
  headerAction,
}) {
  return (
    <>
      <div className="ui-card admin-tab-header">
        <div className="ui-card__body ui-stack ui-stack--xs admin-tab-header__body">
          <div className="admin-list__head">
            <h2 className="ui-title admin-tab-header__title">
              {Icon ? <Icon size={20} aria-hidden="true" className="admin-tab-header__icon" /> : null}
              <span>{title}</span>
            </h2>
            {headerAction}
          </div>
          {description ? <p className="ui-muted admin-tab-header__description">{description}</p> : null}
        </div>
      </div>
      {actions ? (
        <div className="ui-card admin-tab-actions">
          <div className="ui-card__body ui-stack admin-tab-actions__body">
            {actionsDescription ? (
              <p className="ui-muted admin-tab-actions__description">{actionsDescription}</p>
            ) : null}
            <div className="ui-actions admin-tab-actions__buttons">{actions}</div>
          </div>
        </div>
      ) : null}
    </>
  );
}
