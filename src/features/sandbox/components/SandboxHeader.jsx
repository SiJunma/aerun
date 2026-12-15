import React from 'react';
import { Link } from 'react-router-dom';
import { FlaskConical, Monitor, Tablet, Smartphone, Maximize2, ArrowLeft, Shield, Braces, RefreshCw, PanelLeftClose, PanelLeftOpen, Focus, X, Palette } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { CustomSelect } from '../../../components/common/CustomSelect';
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
  custom: Maximize2,
  desktop: Monitor,
  'desktop-wide': Monitor,
  tablet: Tablet,
  mobile: Smartphone,
  'mobile-compact': Smartphone,
  'mobile-standard': Smartphone,
};

const VIEWPORT_ZOOMS = [0.5, 0.75, 1, 1.25];

const SandboxHeader = ({
  card,
  designRef,
  fixtureSettings,
  viewportId,
  onSelectViewport,
  customWidth,
  customHeight,
  onCustomSizeChange,
  onRotateViewport,
  zoom,
  onZoomChange,
  sidebarCollapsed,
  onToggleSidebar,
  focusCanvas,
  onToggleFocus,
  measuredSize,
  mockRole,
  onSelectMockRole,
  mockStatus,
  onSelectMockStatus,
  mockLang,
  onSelectMockLang,
  varsOpen = false,
  onToggleVars,
  outlineOn = false,
  onToggleOutline,
  livePreview = false,
  liveAppliedAt = null,
}) => {
  const { t } = useI18n();
  const { hasPermission, PERMISSIONS } = useAuth();

  const canGoAdmin = hasPermission(PERMISSIONS.ADMIN_ACCESS) || hasPermission(PERMISSIONS.MANAGE_DESIGNS);
  // S10: the hired designer returns to the hub (/themes), deferred since
  // S0. Shown only to edit_assigned_designs holders who are not going to
  // the admin (a manage_designs holder sees the admin link as before).
  const canGoThemes = !canGoAdmin && hasPermission(PERMISSIONS.EDIT_ASSIGNED_DESIGNS);
  const adminHref = card
    ? `/admin?tab=${card.isDefaultDesign ? 'designs-builtin' : 'designs-custom'}&design=${encodeURIComponent(card.isDefaultDesign ? (card.key || card.id) : card.id)}`
    : '/admin?tab=designs';

  const activePreset = VIEWPORT_PRESETS.find((v) => v.id === viewportId) || VIEWPORT_PRESETS[0];
  const displayWidth = activePreset.id === 'custom' ? customWidth : activePreset.width;
  const displayHeight = activePreset.id === 'custom' ? customHeight : activePreset.height;
  const sizeText = displayWidth
    ? `${displayWidth} × ${displayHeight} px`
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
              <label className="asb-header__field" htmlFor="asb-viewport-width">
                <span className="asb-header__field-label">{t('sandbox.viewport_width')}</span>
                <input
                  id="asb-viewport-width"
                  type="number"
                  min="240"
                  max="3840"
                  step="1"
                  className="asb-header__number"
                  value={customWidth ?? displayWidth ?? ''}
                  onChange={(e) => onCustomSizeChange?.('width', e.target.value)}
                />
              </label>
              <label className="asb-header__field" htmlFor="asb-viewport-height">
                <span className="asb-header__field-label">{t('sandbox.viewport_height')}</span>
                <input
                  id="asb-viewport-height"
                  type="number"
                  min="240"
                  max="3840"
                  step="1"
                  className="asb-header__number"
                  value={customHeight ?? displayHeight ?? ''}
                  onChange={(e) => onCustomSizeChange?.('height', e.target.value)}
                />
              </label>
              <button
                type="button"
                className="ui-btn ui-btn--ghost ui-btn--sm asb-header__rotate"
                onClick={onRotateViewport}
                aria-label={t('sandbox.viewport_rotate')}
              >
                <RefreshCw size={15} aria-hidden="true" />
                <span>{t('sandbox.viewport_rotate')}</span>
              </button>
              <label className="asb-header__field" htmlFor="asb-viewport-zoom">
                <span className="asb-header__field-label">{t('sandbox.viewport_zoom')}</span>
                <CustomSelect
                  id="asb-viewport-zoom"
                  className="asb-header__zoom-select"
                  value={String(zoom ?? 1)}
                  onChange={(next) => onZoomChange?.(Number(next))}
                  ariaLabel={t('sandbox.viewport_zoom')}
                  options={VIEWPORT_ZOOMS.map((value) => ({
                    value: String(value),
                    label: `${Math.round(value * 100)}%`,
                  }))}
                />
              </label>
              <button
                type="button"
                className={`ui-btn ui-btn--ghost ui-btn--sm ${sidebarCollapsed ? 'asb-btn--active' : ''}`}
                aria-pressed={Boolean(sidebarCollapsed)}
                onClick={onToggleSidebar}
                aria-label={sidebarCollapsed ? t('sandbox.viewport_expand_sidebar') : t('sandbox.viewport_collapse_sidebar')}
              >
                {sidebarCollapsed ? <PanelLeftOpen size={15} aria-hidden="true" /> : <PanelLeftClose size={15} aria-hidden="true" />}
              </button>
              <button
                type="button"
                className={`ui-btn ui-btn--ghost ui-btn--sm ${focusCanvas ? 'asb-btn--active' : ''}`}
                aria-pressed={Boolean(focusCanvas)}
                onClick={onToggleFocus}
                aria-label={focusCanvas ? t('sandbox.viewport_exit_focus') : t('sandbox.viewport_focus_canvas')}
              >
                {focusCanvas ? <X size={15} aria-hidden="true" /> : <Focus size={15} aria-hidden="true" />}
              </button>
            </div>

            <div className="asb-header__group" role="group" aria-label={t('sandbox.env_group')}>
              <label className="asb-header__field" htmlFor="asb-mock-role">
                <span className="asb-header__field-label">{t('sandbox.role_label')}</span>
                <CustomSelect
                  id="asb-mock-role"
                  className="asb-header__select"
                  value={mockRole}
                  onChange={(next) => onSelectMockRole(next)}
                  ariaLabel={t('sandbox.role_label')}
                  options={SANDBOX_ROLES.map((item) => ({
                    value: item.id,
                    label: t(item.labelKey),
                  }))}
                />
              </label>

              <label className="asb-header__field" htmlFor="asb-mock-status">
                <span className="asb-header__field-label">{t('sandbox.status_label')}</span>
                <CustomSelect
                  id="asb-mock-status"
                  className="asb-header__select"
                  value={isGuest ? 'active' : mockStatus}
                  disabled={isGuest}
                  onChange={(next) => onSelectMockStatus(next)}
                  ariaLabel={t('sandbox.status_label')}
                  options={SANDBOX_STATUSES.map((item) => ({
                    value: item.id,
                    label: t(item.labelKey),
                  }))}
                />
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
          {canGoThemes && (
            <Link to="/themes" className="ui-btn ui-btn--outlined ui-btn--sm">
              <Palette size={15} aria-hidden="true" />
              <span>{t('sandbox.back_to_themes')}</span>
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
          {card && onToggleOutline && (
            <button
              type="button"
              className={`ui-btn ui-btn--outlined ui-btn--sm ${outlineOn ? 'asb-btn--active' : ''}`}
              aria-pressed={outlineOn}
              onClick={onToggleOutline}
            >
              <span>{t('sandbox.outline_toggle')}</span>
            </button>
          )}
          {card && (
            <span className="asb-header__live" aria-live="polite">
              {livePreview
                ? `${t('sandbox.live_preview')}${liveAppliedAt ? ` · ${t('sandbox.live_applied_at', { time: liveAppliedAt.toLocaleTimeString() })}` : ''}`
                : t('sandbox.live_saved')}
            </span>
          )}
        </nav>
      </div>
    </header>
  );
};

export default SandboxHeader;
