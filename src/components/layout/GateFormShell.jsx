import React from 'react';

/**
 * GateFormShell — the ONE shared form wrapper for the gate pages and the
 * AuthModal (plan decision 16, Sprint 3 step 1 / Sprint 4 step 5).
 *
 * GateShell gives only the page container; AuthModal gives only the
 * dialog container. The form itself — wrapper, side image, title,
 * message, custom config — lives HERE, once, so the page and the modal
 * can never drift into two copies of the same layout.
 *
 * Sprint 3 state: centred card with the existing `.ui-*` state-page
 * classes, exactly as the pages render today (empty config = current
 * look). Sprint 4 extends this component with the split layout,
 * background, custom CSS/JS/HTML and the no-flash image preload; the
 * modal (Sprint 4 step 7) renders this same component inside its dialog.
 * Do not grow a second copy of this logic anywhere else.
 *
 * Props:
 *   page       gate page key: 'login' | 'register' | 'pending' |
 *              'maintenance' | 'banned' (Sprint 4 reads its config from
 *              gate.gatePages[page])
 *   variant    card width modifier ('--sm' | '--lg' | '--xl' | '')
 *   danger     danger card variant (banned)
 *   warning    warning card variant (pending)
 *   children   the form/content itself
 */
const GateFormShell = ({ page, variant = '', danger = false, warning = false, children }) => {
  const cardClass = [
    'ui-card',
    'ui-state-page__card',
    variant ? `ui-state-page__card${variant}` : '',
    danger ? 'ui-state-page__card--danger' : '',
    warning ? 'ui-state-page__card--warning' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="ui-state-page ui-state-page--container" data-gate-page={page}>
      <div className={cardClass}>
        <div className="ui-card__body ui-state-page__body">
          {children}
        </div>
      </div>
    </div>
  );
};

export default GateFormShell;
