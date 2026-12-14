import React from 'react';
import { Link } from 'react-router-dom';
import { FlaskConical, Monitor, Tablet, Smartphone, Maximize2, ArrowLeft, Shield, Braces } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { resolveDesignBaseTheme } from '../../../api/designs';
import {
  VIEWPORT_PRESETS,
  SANDBOX_ROLES,
  SANDBOX_STATUSES,
  SANDBOX_LANGUAGES,
} from '../constants';

const VIEWPORT_ICONS = {
  fluid: Maximize2,
  desktop: Monitor,
  tablet: Tablet,
  mobile: Smartphone,
};

const SandboxHeader = ({
  card,
  designRef,
  fixtureSettings,
  viewportId,
  onSelectViewport,
  measuredSize,
  mockRole,
  onSelectMockRole,
  mockStatus,
  onSelectMockStatus,
  mockLang,
  onSelectMockLang,
  varsOpen = false,
  onToggleVars,
}) => {
  const { t } = useI18n();
  const { hasPermission, PERMISSIONS } = useAuth();

  const canGoAdmin = hasPermission(PERMISSIONS.ADMIN_ACCESS) || hasPermission(PERMISSIONS.MANAGE_DESIGNS);
  const adminHref = card
    ? `/admin?tab=${card.isDefaultDesign ? 'designs-builtin' : 'designs-custom'}&design=${encodeURIComponent(card.isDefaultDesign ? (card.key || card.id) : card.id)}`
    : '/admin?tab=designs';

  const activePreset = VIEWPORT_PRESETS.find((v) => v.id === viewportId) || VIEWPORT_PRESETS[0];
  const sizeText = activePreset.width
    ? `${activePreset.width} × ${activePreset.height} px`
    : (measuredSize?.width ? `${measuredSize.width} × ${measuredSize.height} px` : t('sandbox.viewport_fluid'));

  const baseThemeKey = card
    ? (card.isDefaultDesign ? (card.key || 'dark') : resolveDesignBaseTheme(card, fixtureSettings))
    : null;

  const isGuest = mockRole === 'guest';

  return (
    <header className="asb-header">
      <div className="asb-header__identity">
        <span className="asb-header__brand">
          <FlaskConical size={18} aria-hidden="true" />
          <span>{t('sandbox.title')}</span>
        </span>

        {card ? (
          <>
            <h1 className="asb-header__card-name">{card.name || designRef}</h1>
            <div className="asb-header__badges">
              <span
                className={`ui-badge ui-badge--inline ${
                  card.isDefaultDesign ? 'asb-badge--default' : 'asb-badge--custom'
                }`}
              >
                {card.isDefaultDesign ? t('sandbox.kind_default') : t('sandbox.kind_custom')}
              </span>

              {!card.isDefaultDesign && (
                <span
                  className={`ui-badge ui-badge--inline ${
                    card.isActive ? 'asb-badge--active' : 'asb-badge--muted'
                  }`}
                >
                  {card.isActive ? t('sandbox.status_active') : t('sandbox.status_inactive')}
                </span>
              )}

              <span
                className={`ui-badge ui-badge--inline ${
                  card.showInList ? 'asb-badge--active' : 'asb-badge--muted'
                }`}
              >
                {card.showInList ? t('sandbox.listed') : t('sandbox.unlisted')}
              </span>

              {baseThemeKey && (
                <span className="ui-badge ui-badge--inline asb-badge--muted">
                  {t('sandbox.base_theme')}: {t(`sandbox.theme_${baseThemeKey}`, baseThemeKey)}
                </span>
              )}
            </div>
          </>
        ) : (
          <span className="asb-header__card-name">{designRef}</span>
        )}
      </div>

      <div className="asb-header__toolbar">
        {card && (
          <>
            <div className="asb-header__group" role="group" aria-label={t('sandbox.viewport_group')}>
              {VIEWPORT_PRESETS.map((preset) => {
                const Icon = VIEWPORT_ICONS[preset.id] || Monitor;
                const isSelected = preset.id === activePreset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`ui-btn ui-btn--ghost ui-btn--sm ${isSelected ? 'asb-btn--active' : ''}`}
                    aria-pressed={isSelected}
                    onClick={() => onSelectViewport(preset.id)}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span>{t(preset.labelKey)}</span>
                  </button>
                );
              })}
              <span className="asb-header__size" aria-live="polite">{sizeText}</span>
            </div>

            <div className="asb-header__group" role="group" aria-label={t('sandbox.env_group')}>
              <label className="asb-header__field" htmlFor="asb-mock-role">
                <span className="asb-header__field-label">{t('sandbox.role_label')}</span>
                <select
                  id="asb-mock-role"
                  className="ui-form__select asb-header__select"
                  value={mockRole}
                  onChange={(e) => onSelectMockRole(e.target.value)}
                >
                  {SANDBOX_ROLES.map((item) => (
                    <option key={item.id} value={item.id}>
                      {t(item.labelKey)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="asb-header__field" htmlFor="asb-mock-status">
                <span className="asb-header__field-label">{t('sandbox.status_label')}</span>
                <select
                  id="asb-mock-status"
                  className="ui-form__select asb-header__select"
                  value={isGuest ? 'active' : mockStatus}
                  disabled={isGuest}
                  onChange={(e) => onSelectMockStatus(e.target.value)}
                >
                  {SANDBOX_STATUSES.map((item) => (
                    <option key={item.id} value={item.id}>
                      {t(item.labelKey)}
                    </option>
                  ))}
                </select>
              </label>

              <div className="asb-header__lang-switch" role="group" aria-label={t('sandbox.lang_label')}>
                {SANDBOX_LANGUAGES.map((item) => {
                  const isActiveLang = mockLang === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`ui-btn ui-btn--ghost ui-btn--sm ${isActiveLang ? 'asb-btn--active' : ''}`}
                      aria-pressed={isActiveLang}
                      onClick={() => onSelectMockLang(item.id)}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}

        <nav className="asb-header__nav" aria-label={t('sandbox.navigation')}>
          <Link to="/" className="ui-btn ui-btn--outlined ui-btn--sm">
            <ArrowLeft size={15} aria-hidden="true" />
            <span>{t('sandbox.back_to_forum')}</span>
          </Link>
          {canGoAdmin && (
            <Link to={adminHref} className="ui-btn ui-btn--outlined ui-btn--sm">
              <Shield size={15} aria-hidden="true" />
              <span>{t('sandbox.back_to_admin')}</span>
            </Link>
          )}
          {card && onToggleVars && (
            <button
              type="button"
              className={`ui-btn ui-btn--outlined ui-btn--sm ${varsOpen ? 'asb-btn--active' : ''}`}
              aria-pressed={varsOpen}
              onClick={onToggleVars}
            >
              <Braces size={15} aria-hidden="true" />
              <span>{t('sandbox.vars_toggle')}</span>
            </button>
          )}
        </nav>
      </div>
    </header>
  );
};

export default SandboxHeader;
