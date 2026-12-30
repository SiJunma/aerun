// @ts-check
import React from 'react';
import { ChevronDown } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';

// A collapsible settings card: the title row is always visible, the body
// opens on demand. When `onSave` is given, the card saves only its own
// fields (`onSave` receives nothing — the caller closes over its patch)
// and renders its own Save button; without `onSave` there is no Save button
// and the caller saves the card's fields together with the surrounding form.
//
// Universal: the same card carries Default Settings and Secrets &
// Integrations, and any later settings surface that wants per-card saves.
// The title row may carry an extra node next to the title (`headerExtra`,
// e.g. a "Configured" badge) so the state stays visible while collapsed.
/**
 * @param {{
 *   id: string,
 *   title: React.ReactNode,
 *   open: boolean,
 *   onToggle: () => void,
 *   onSave?: () => void,
 *   saving?: boolean,
 *   saveDisabled?: boolean,
 *   saveLabel?: React.ReactNode,
 *   headerExtra?: React.ReactNode,
 *   children: React.ReactNode
 * }} props
 */
export default function SpoilerCard({
  id,
  title,
  open,
  onToggle,
  onSave,
  saving,
  saveDisabled,
  saveLabel,
  headerExtra,
  children,
}) {
  const { t } = useI18n();
  return (
    <section className={`ui-card ui-spoiler-card${open ? ' is-open' : ''}`} data-card={id}>
      <button
        type="button"
        className="ui-spoiler-card__header"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={`spoiler-card-${id}`}
      >
        <span className="ui-spoiler-card__title-row">
          <span className="ui-spoiler-card__title">{title}</span>
          {headerExtra}
        </span>
        <ChevronDown size={18} className="ui-spoiler-card__chevron" aria-hidden="true" />
      </button>
      <div id={`spoiler-card-${id}`} className="ui-card__body ui-form ui-spoiler-card__body">
        {children}
        {onSave && (
          <div className="ui-actions">
            <button
              type="button"
              className="ui-btn ui-btn--primary"
              onClick={onSave}
              disabled={saving || saveDisabled}
            >
              {saving ? t('admin.settings.saving') : (saveLabel || t('common.save'))}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
