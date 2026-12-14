import React from 'react';
import { Edit2, FlaskConical, Palette } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { TooltipTrigger } from '../common/Tooltip';
import { resolveAvatarUrl } from '../../api/avatars';


// One assigned card on the designer hub (/themes, S10). Presentation
// only: the container owns fetching and the editor; this card renders
// the summary (name, base theme, activation flags) and fires the three
// actions. No create/clone/delete/import/export affordances exist here
// by design — those stay manage_designs-only in the admin.
const ThemeCard = ({ design, baseThemeLabel, onEdit, onPreview, onSandbox }) => {
  const { t } = useI18n();

  return (
    <article className={`themes-card${!design.isActive ? ' themes-card--inactive' : ''}`}>
      {design.bgDefaultUrl ? (
        <div className="themes-card__cover">
          <img
            src={resolveAvatarUrl(design.bgDefaultUrl)}
            alt=""
            className="themes-card__cover-img"
          />
        </div>
      ) : null}
      <div className="themes-card__header">
        <h5 className="themes-card__title">{design.name}</h5>
        <span
          className={`ui-badge ui-badge--inline ${
            design.isActive ? 'themes-card__badge--active' : 'themes-card__badge--inactive'
          }`}
        >
          {design.isActive ? t('themes.active') : t('themes.inactive')}
        </span>
      </div>

      <p className="themes-card__base">
        {t('themes.base_theme')}: {baseThemeLabel}
      </p>
      <p className="themes-card__listed">
        {design.showInList ? t('themes.listed') : t('themes.unlisted')}
      </p>

      <div className="themes-card__actions">
        <TooltipTrigger content={t('themes.preview')}><button
          type="button"
          className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--preview"
          onClick={() => onPreview?.(design)}
          aria-label={t('themes.preview')}
        >
          <Palette size={16} />
        </button></TooltipTrigger>
        <TooltipTrigger content={t('themes.sandbox')}><button
          type="button"
          className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--preview"
          onClick={() => onSandbox?.(design)}
          aria-label={t('themes.sandbox')}
        >
          <FlaskConical size={16} />
        </button></TooltipTrigger>
        <TooltipTrigger content={t('themes.edit')}><button
          type="button"
          className="ui-btn ui-btn--ghost ui-btn--icon"
          onClick={() => onEdit?.(design)}
          aria-label={t('themes.edit')}
        >
          <Edit2 size={16} />
        </button></TooltipTrigger>
      </div>
    </article>
  );
};

export default ThemeCard;
