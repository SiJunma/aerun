import React from 'react';
import { useI18n } from '../../contexts/I18nProvider';
import SpoilerCard from '../common/SpoilerCard';
import { CustomSelect } from '../common/CustomSelect';
import CodeEditorField from './CodeEditorField';

// GatePageCard — one gate page's editor card (Sprint 4 step 4), plus the
// shared-defaults card that sits on top of the tab.
//
// Rendered by GatePagesSettings for the `default` pseudo-page and each of
// the five pages. All state (draft, validity, saving) is owned by the
// parent; this component is a pure form over `draft`. Image fields arrive
// already rendered (`renderImageField`) because the upload plumbing lives
// in the parent.
//
// `isDefault` renders the top card: the ONE source every page inherits
// from. It has no terms fields (terms are register-only; the client
// applies default-page terms only when resolving register). Page cards
// are overrides only: an empty field there means "inherit the default".

export default function GatePageCard({
  page,
  draft,
  open,
  onToggle,
  onSave,
  saving,
  onFieldChange,
  onValidityChange,
  onApplyCode,
  renderImageField,
  isDefault = false,
}) {
  const { t } = useI18n();
  const showTermsHint = page === 'register' && !draft.termsHtml && !draft.termsUrl;
  const showProviders = isDefault || page === 'login' || page === 'register';
  const showLoginLinks = isDefault || page === 'login';

  return (
    <SpoilerCard
      id={`gate-page-${page}`}
      title={t(`gate_pages_settings.page_${page}`)}
      open={open}
      onToggle={onToggle}
      onSave={onSave}
      saving={saving}
    >
      {isDefault && (
        <p className="ui-muted gate-pages-default-hint">
          {t('gate_pages_settings.default_hint')}
        </p>
      )}
      {!isDefault && (
        <p className="ui-muted gate-pages-default-hint">
          {t('gate_pages_settings.page_override_hint')}
        </p>
      )}
      <div className="ui-form__group">
        <label className="ui-form__label" htmlFor={`gate-${page}-title`}>
          {t('gate_pages_settings.title')}
        </label>
        <input
          id={`gate-${page}-title`}
          className="ui-form__control"
          type="text"
          maxLength={200}
          value={draft.title}
          onChange={(event) => onFieldChange(page, 'title', event.target.value)}
        />
      </div>
      <div className="ui-form__group">
        <label className="ui-form__label" htmlFor={`gate-${page}-message`}>
          {t('gate_pages_settings.message')}
        </label>
        <textarea
          id={`gate-${page}-message`}
          className="ui-form__control"
          rows={4}
          maxLength={4000}
          value={draft.message}
          onChange={(event) => onFieldChange(page, 'message', event.target.value)}
        />
      </div>

      {renderImageField(page, 'imageUrl')}
      {renderImageField(page, 'backgroundUrl')}

      <div className="ui-form__group">
        <label className="ui-form__label" htmlFor={`gate-${page}-layout`}>
          {t('gate_pages_settings.layout')}
        </label>
        <CustomSelect
          id={`gate-${page}-layout`}
          value={draft.layout}
          onChange={(next) => onFieldChange(page, 'layout', next)}
          ariaLabel={t('gate_pages_settings.layout')}
          options={[
            { value: '', label: t('gate_pages_settings.layout_auto') },
            { value: 'split', label: t('gate_pages_settings.layout_split') },
            { value: 'centered', label: t('gate_pages_settings.layout_centered') },
          ]}
        />
      </div>
      <div className="ui-form__group">
        <label className="ui-form__label" htmlFor={`gate-${page}-image-position`}>
          {t('gate_pages_settings.image_position')}
        </label>
        <CustomSelect
          id={`gate-${page}-image-position`}
          value={draft.imagePosition}
          onChange={(next) => onFieldChange(page, 'imagePosition', next)}
          ariaLabel={t('gate_pages_settings.image_position')}
          options={[
            { value: 'right', label: t('gate_pages_settings.image_right') },
            { value: 'left', label: t('gate_pages_settings.image_left') },
          ]}
        />
      </div>

      {page === 'register' && (
        <>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor={`gate-${page}-terms-url`}>
              {t('gate_pages_settings.terms_url')}
            </label>
            <input
              id={`gate-${page}-terms-url`}
              className="ui-form__control"
              type="url"
              value={draft.termsUrl}
              onChange={(event) => onFieldChange(page, 'termsUrl', event.target.value)}
            />
          </div>
          <CodeEditorField
            id={`gate-${page}-terms-html`}
            language="html"
            label={t('gate_pages_settings.terms_html')}
            value={draft.termsHtml}
            minHeight={120}
            onChange={(value) => onFieldChange(page, 'termsHtml', value)}
            onValidityChange={(ok) => onValidityChange(page, 'termsHtml', ok)}
          />
          {showTermsHint && (
            <div className="ui-notice ui-notice--alert-warning" role="alert">
              {t('gate_pages_settings.terms_not_configured')}
            </div>
          )}
        </>
      )}

      {showProviders && (
        <div className="ui-form__group">
          <label className="ui-switch" htmlFor={`gate-${page}-show-providers`}>
            <input
              id={`gate-${page}-show-providers`}
              type="checkbox"
              className="ui-switch__input"
              checked={draft.showProviders !== false}
              onChange={(event) => onFieldChange(page, 'showProviders', event.target.checked)}
            />
            <span>{t('gate_pages_settings.show_providers')}</span>
          </label>
        </div>
      )}
      {showLoginLinks && (
        <>
          <div className="ui-form__group">
            <label className="ui-switch" htmlFor={`gate-${page}-show-register-link`}>
              <input
                id={`gate-${page}-show-register-link`}
                type="checkbox"
                className="ui-switch__input"
                checked={draft.showRegisterLink !== false}
                onChange={(event) => onFieldChange(page, 'showRegisterLink', event.target.checked)}
              />
              <span>{t('gate_pages_settings.show_register_link')}</span>
            </label>
          </div>
          <div className="ui-form__group">
            <label className="ui-switch" htmlFor={`gate-${page}-show-forgot-password`}>
              <input
                id={`gate-${page}-show-forgot-password`}
                type="checkbox"
                className="ui-switch__input"
                checked={draft.showForgotPassword !== false}
                onChange={(event) => onFieldChange(page, 'showForgotPassword', event.target.checked)}
              />
              <span>{t('gate_pages_settings.show_forgot_password')}</span>
            </label>
          </div>
        </>
      )}

      <CodeEditorField
        id={`gate-${page}-css`}
        language="css"
        label={t('gate_pages_settings.custom_css')}
        value={draft.customCss}
        minHeight={100}
        onChange={(value) => onFieldChange(page, 'customCss', value)}
        onValidityChange={(ok) => onValidityChange(page, 'customCss', ok)}
        onApplySave={onApplyCode ? (text) => onApplyCode(page, 'customCss', text) : undefined}
        previewTarget={`gate:${page}:css`}
      />
      <CodeEditorField
        id={`gate-${page}-js`}
        language="javascript"
        label={t('gate_pages_settings.custom_js')}
        value={draft.customJs}
        minHeight={100}
        onChange={(value) => onFieldChange(page, 'customJs', value)}
        onValidityChange={(ok) => onValidityChange(page, 'customJs', ok)}
        onApplySave={onApplyCode ? (text) => onApplyCode(page, 'customJs', text) : undefined}
        previewTarget={`gate:${page}:js`}
      />
      <CodeEditorField
        id={`gate-${page}-html`}
        language="html"
        label={t('gate_pages_settings.custom_html')}
        value={draft.customHtml}
        minHeight={100}
        onChange={(value) => onFieldChange(page, 'customHtml', value)}
        onValidityChange={(ok) => onValidityChange(page, 'customHtml', ok)}
        onApplySave={onApplyCode ? (text) => onApplyCode(page, 'customHtml', text) : undefined}
        previewTarget={`gate:${page}:html`}
      />
    </SpoilerCard>
  );
}
